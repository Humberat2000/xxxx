import re
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import DB_PATH, HISTORY_HEADER, HISTORY_TXT_PATH, now_timestamp

_db_lock = threading.RLock()
_conn: Optional[sqlite3.Connection] = None
_initialized = False


def strip_ext_lower(filename: str) -> str:
    return Path(filename.strip()).stem.lower()


def extract_x_pair_or_id(filename: str, platform_id: str) -> Tuple[Optional[str], Optional[str]]:
    m_pair = re.search(r"(?:^|[^0-9])(\d{15,20})_(\d{1,3})(?:[^0-9]|$)", filename or "")
    if m_pair:
        return f"{m_pair.group(1)}_{m_pair.group(2)}", None
    if platform_id.startswith("x:"):
        raw = platform_id[2:].strip()
        if re.match(r"^\d{15,20}_\d{1,3}$", raw):
            return raw, None
        if re.match(r"^\d{15,20}$", raw):
            return None, raw
    m_tid = re.search(r"(?:^|[^0-9])(\d{15,20})(?:[^0-9]|$)", filename or "")
    if m_tid:
        return None, m_tid.group(1)
    return None, None


def _get_conn() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        _conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
        _conn.row_factory = sqlite3.Row
        _conn.execute("PRAGMA journal_mode=WAL")
        _conn.execute("PRAGMA synchronous=NORMAL")
    return _conn


def init_db() -> None:
    global _initialized
    with _db_lock:
        if _initialized:
            return
        conn = _get_conn()
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS history_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                stem TEXT NOT NULL,
                platform TEXT NOT NULL,
                platform_id TEXT NOT NULL,
                x_pair_key TEXT DEFAULT '',
                x_tweet_id TEXT DEFAULT '',
                tg_key TEXT DEFAULT '',
                url TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_history_stem ON history_records(stem);
            CREATE INDEX IF NOT EXISTS idx_history_pid ON history_records(platform_id);
            CREATE INDEX IF NOT EXISTS idx_history_tg_key ON history_records(tg_key);

            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                platform TEXT NOT NULL,
                task_type TEXT NOT NULL,
                status TEXT NOT NULL,
                command TEXT DEFAULT '',
                target_summary TEXT DEFAULT '',
                output_dir TEXT DEFAULT '',
                downloaded_count INTEGER DEFAULT 0,
                skipped_count INTEGER DEFAULT 0,
                error_count INTEGER DEFAULT 0,
                exit_code INTEGER,
                started_at TEXT NOT NULL,
                finished_at TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS task_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id INTEGER NOT NULL,
                ts TEXT NOT NULL,
                level TEXT NOT NULL,
                text TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_task_logs_task_id ON task_logs(task_id);

            CREATE TABLE IF NOT EXISTS custom_lexicon (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_key TEXT NOT NULL,
                source_display TEXT DEFAULT '',
                source_lang TEXT NOT NULL DEFAULT '',
                target_lang TEXT NOT NULL,
                terms_json TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE(source_key, target_lang)
            );
            CREATE INDEX IF NOT EXISTS idx_custom_lexicon_key ON custom_lexicon(source_key);

            CREATE TABLE IF NOT EXISTS ai_filter_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                verdict TEXT NOT NULL,
                x_pair_key TEXT DEFAULT '',
                x_tweet_id TEXT DEFAULT '',
                author TEXT DEFAULT '',
                filename TEXT DEFAULT '',
                media_url TEXT DEFAULT '',
                thumb_url TEXT DEFAULT '',
                orig_url TEXT DEFAULT '',
                source_url TEXT DEFAULT '',
                reason TEXT DEFAULT '',
                model TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                UNIQUE(verdict, x_pair_key)
            );
            CREATE INDEX IF NOT EXISTS idx_ai_filter_verdict_tid ON ai_filter_records(verdict, x_tweet_id);
            """
        )
        conn.commit()
        _import_legacy_txt_if_needed(conn)
        _initialized = True


def _parse_history_parts(filename: str, platform_id: str) -> Tuple[str, str, str, str, str]:
    stem = strip_ext_lower(filename) if filename else ""
    if platform_id.startswith("tg:"):
        return stem, "telegram", "", "", platform_id[3:].strip()
    pair, tid = extract_x_pair_or_id(filename, platform_id)
    return stem, "x", pair or "", tid or "", ""


def _import_legacy_txt_if_needed(conn: sqlite3.Connection) -> None:
    row = conn.execute("SELECT COUNT(*) AS cnt FROM history_records").fetchone()
    if row and int(row["cnt"]) > 0:
        return
    if not HISTORY_TXT_PATH.exists():
        return
    try:
        lines = HISTORY_TXT_PATH.read_text(encoding="utf-8").splitlines()
    except Exception:
        return
    to_insert: List[Tuple[str, str, str, str, str, str, str, str, str]] = []
    seen_stems: set = set()
    seen_tg: set = set()
    for raw_line in lines:
        trimmed = raw_line.strip()
        if not trimmed or trimmed.startswith("#"):
            continue
        parts = [p.strip() for p in (trimmed.split(" | ") if " | " in trimmed else trimmed.split("\t"))]
        fname = parts[0] if len(parts) > 0 else ""
        pid = parts[1] if len(parts) > 1 else ""
        url = parts[2] if len(parts) > 2 else ""
        ts = parts[3] if len(parts) > 3 else now_timestamp()
        if not fname and not pid and not url:
            continue
        stem, platform, pair, tid, tg_key = _parse_history_parts(fname, pid)
        if tg_key and tg_key in seen_tg:
            continue
        if stem and stem in seen_stems:
            continue
        if tg_key:
            seen_tg.add(tg_key)
        if stem:
            seen_stems.add(stem)
        to_insert.append((fname, stem, platform, pid, pair, tid, tg_key, url, ts))
    if to_insert:
        conn.executemany(
            """
            INSERT INTO history_records (
                filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            to_insert,
        )
        conn.commit()


def _sync_history_txt_from_db(conn: sqlite3.Connection) -> None:
    rows = conn.execute(
        "SELECT filename, platform_id, url, created_at FROM history_records ORDER BY id ASC"
    ).fetchall()
    HISTORY_TXT_PATH.parent.mkdir(parents=True, exist_ok=True)
    lines = [HISTORY_HEADER]
    for r in rows:
        lines.append(f"{r['filename']} | {r['platform_id']} | {r['url']} | {r['created_at']}")
    HISTORY_TXT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


def load_history_index() -> Dict[str, Any]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT id, filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at FROM history_records ORDER BY id ASC"
        ).fetchall()

    entries: List[Dict[str, Any]] = []
    stems: set = set()
    x_stems: set = set()
    tg_stems: set = set()
    x_pair_keys: set = set()
    x_tweet_ids: set = set()
    tg_keys: set = set()
    urls: set = set()

    for idx, r in enumerate(rows):
        fname = r["filename"]
        pid = r["platform_id"]
        plat = r["platform"]
        url = r["url"]
        ts = r["created_at"]
        raw = f"{fname} | {pid} | {url} | {ts}"
        entries.append({
            "id": int(r["id"]),
            "lineIndex": idx,
            "filename": fname,
            "platformId": pid,
            "url": url,
            "timestamp": ts,
            "raw": raw,
        })
        if r["stem"]:
            stems.add(r["stem"])
            if plat == "telegram":
                tg_stems.add(r["stem"])
            else:
                x_stems.add(r["stem"])
        if url:
            urls.add(url)
        if r["tg_key"]:
            tg_keys.add(r["tg_key"])
        if r["x_pair_key"]:
            x_pair_keys.add(r["x_pair_key"])
        elif r["x_tweet_id"]:
            x_tweet_ids.add(r["x_tweet_id"])

    return {
        "total": len(entries),
        "path": str(HISTORY_TXT_PATH),
        "db_path": str(DB_PATH),
        "entries": entries,
        "stems": stems,
        "x_stems": x_stems,
        "tg_stems": tg_stems,
        "x_pair_keys": x_pair_keys,
        "x_tweet_ids": x_tweet_ids,
        "tg_keys": tg_keys,
        "urls": urls,
    }


def append_history_entry(filename: str, platform_id: str, url: str = "", timestamp: str = "") -> bool:
    init_db()
    fname = re.sub(r"[\r\n|]+", "_", (filename or "")).strip()
    pid = re.sub(r"[\r\n|]+", "_", (platform_id or "")).strip()
    clean_url = re.sub(r"[\r\n|]+", " ", (url or "")).strip()
    ts = (timestamp or now_timestamp()).strip()
    if not fname and not pid:
        return False

    stem, platform, pair, tid, tg_key = _parse_history_parts(fname, pid)
    with _db_lock:
        conn = _get_conn()
        if tg_key:
            hit = conn.execute("SELECT 1 FROM history_records WHERE tg_key = ? LIMIT 1", (tg_key,)).fetchone()
            if hit:
                return False
        if stem:
            hit_stem = conn.execute(
                "SELECT 1 FROM history_records WHERE stem = ? AND platform = ? LIMIT 1",
                (stem, platform),
            ).fetchone()
            if hit_stem:
                return False

        conn.execute(
            """
            INSERT INTO history_records (
                filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (fname, stem, platform, pid, pair, tid, tg_key, clean_url, ts),
        )
        conn.commit()

        HISTORY_TXT_PATH.parent.mkdir(parents=True, exist_ok=True)
        needs_header = (not HISTORY_TXT_PATH.exists()) or HISTORY_TXT_PATH.stat().st_size == 0
        line = f"{fname} | {pid} | {clean_url} | {ts}\n"
        with HISTORY_TXT_PATH.open("a", encoding="utf-8") as fp:
            if needs_header:
                fp.write(f"{HISTORY_HEADER}\n")
            fp.write(line)
    return True


def delete_history_entry(
    record_id: Optional[int] = None,
    line_index: Optional[int] = None,
    raw: Optional[str] = None,
    clear_all: bool = False,
) -> Dict[str, int]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        if clear_all:
            cnt_row = conn.execute("SELECT COUNT(*) AS cnt FROM history_records").fetchone()
            removed = int(cnt_row["cnt"]) if cnt_row else 0
            conn.execute("DELETE FROM history_records")
            conn.commit()
            _sync_history_txt_from_db(conn)
            return {"removed": removed, "total": 0}

        removed = 0
        if record_id is not None:
            cur = conn.execute("DELETE FROM history_records WHERE id = ?", (record_id,))
            removed = cur.rowcount
        else:
            rows = conn.execute(
                "SELECT id, filename, platform_id, url, created_at FROM history_records ORDER BY id ASC"
            ).fetchall()
            target_id: Optional[int] = None
            for idx, r in enumerate(rows):
                r_raw = f"{r['filename']} | {r['platform_id']} | {r['url']} | {r['created_at']}"
                if (line_index is not None and idx == line_index) or (raw and r_raw.strip() == raw.strip()):
                    target_id = int(r["id"])
                    break
            if target_id is not None:
                cur = conn.execute("DELETE FROM history_records WHERE id = ?", (target_id,))
                removed = cur.rowcount

        if removed > 0:
            conn.commit()
            _sync_history_txt_from_db(conn)
        total_row = conn.execute("SELECT COUNT(*) AS cnt FROM history_records").fetchone()
        return {"removed": removed, "total": int(total_row["cnt"]) if total_row else 0}


def create_task_run(
    platform: str,
    task_type: str,
    command: str = "",
    target_summary: str = "",
    output_dir: str = "",
) -> int:
    init_db()
    with _db_lock:
        conn = _get_conn()
        cur = conn.execute(
            """
            INSERT INTO tasks (platform, task_type, status, command, target_summary, output_dir, started_at)
            VALUES (?, ?, 'running', ?, ?, ?, ?)
            """,
            (platform, task_type, command, target_summary, output_dir, now_timestamp()),
        )
        conn.commit()
        return int(cur.lastrowid)


def append_task_log_db(task_id: Optional[int], ts: str, level: str, text: str) -> None:
    if not task_id:
        return
    init_db()
    with _db_lock:
        conn = _get_conn()
        conn.execute(
            "INSERT INTO task_logs (task_id, ts, level, text) VALUES (?, ?, ?, ?)",
            (task_id, ts, level, text),
        )
        conn.commit()


def finish_task_run(
    task_id: Optional[int],
    status: str,
    downloaded: int,
    skipped: int,
    errors: int,
    exit_code: Optional[int],
) -> None:
    if not task_id:
        return
    init_db()
    with _db_lock:
        conn = _get_conn()
        conn.execute(
            """
            UPDATE tasks
            SET status = ?, downloaded_count = ?, skipped_count = ?, error_count = ?, exit_code = ?, finished_at = ?
            WHERE id = ?
            """,
            (status, downloaded, skipped, errors, exit_code, now_timestamp(), task_id),
        )
        conn.commit()


def list_task_runs(limit: int = 50) -> List[Dict[str, Any]]:
    init_db()
    safe_limit = max(1, min(int(limit), 200))
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            """
            SELECT id, platform, task_type, status, command, target_summary, output_dir,
                   downloaded_count, skipped_count, error_count, exit_code, started_at, finished_at
            FROM tasks
            ORDER BY id DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_task_logs_db(task_id: int, limit: int = 500) -> List[Dict[str, Any]]:
    init_db()
    safe_limit = max(1, min(int(limit), 2000))
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT id, ts, level, text FROM task_logs WHERE task_id = ? ORDER BY id ASC LIMIT ?",
            (task_id, safe_limit),
        ).fetchall()
    return [dict(r) for r in rows]


# ---------------- Personal Lexicon Persistence ----------------
def normalize_lexicon_source_key(raw: str) -> str:
    s = str(raw or "").strip()
    s = re.sub(r"^#+", "", s).strip()
    s = s.strip('"').strip().lower()
    return s


def _clean_custom_lexicon_terms(terms: List[str]) -> List[str]:
    out: List[str] = []
    seen: set = set()
    for raw in terms or []:
        cleaned = str(raw or "").strip().strip('"').strip()
        cleaned = re.sub(r"^#+", "", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if not cleaned:
            continue
        k = cleaned.lower()
        if k in seen:
            continue
        seen.add(k)
        out.append(cleaned)
    return out


def get_custom_lexicon_for_source(raw_source: str) -> Dict[str, List[str]]:
    init_db()
    source_key = normalize_lexicon_source_key(raw_source)
    if not source_key:
        return {}
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT target_lang, terms_json FROM custom_lexicon WHERE source_key = ?",
            (source_key,),
        ).fetchall()
    result: Dict[str, List[str]] = {}
    import json

    for r in rows:
        try:
            parsed = json.loads(r["terms_json"])
            if isinstance(parsed, list):
                cleaned = _clean_custom_lexicon_terms([str(x or "") for x in parsed])
                if cleaned:
                    result[str(r["target_lang"])] = cleaned
        except Exception:
            continue
    return result


def upsert_custom_lexicon_entry(
    source_text: str,
    target_lang: str,
    terms: List[str],
    source_lang: str = "",
) -> Optional[Dict[str, Any]]:
    init_db()
    import json

    source_display = str(source_text or "").strip()
    source_key = normalize_lexicon_source_key(source_display)
    tl = str(target_lang or "").strip().lower()
    sl = str(source_lang or "").strip().lower()
    cleaned_terms = _clean_custom_lexicon_terms(terms)
    if not source_key or not tl or not cleaned_terms:
        return None

    now = now_timestamp()
    terms_json = json.dumps(cleaned_terms, ensure_ascii=False)
    with _db_lock:
        conn = _get_conn()
        conn.execute(
            """
            INSERT INTO custom_lexicon (source_key, source_display, source_lang, target_lang, terms_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(source_key, target_lang) DO UPDATE SET
                source_display = excluded.source_display,
                source_lang = CASE WHEN excluded.source_lang != '' THEN excluded.source_lang ELSE custom_lexicon.source_lang END,
                terms_json = excluded.terms_json,
                updated_at = excluded.updated_at
            """,
            (source_key, source_display or source_key, sl, tl, terms_json, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon WHERE source_key = ? AND target_lang = ?",
            (source_key, tl),
        ).fetchone()
    if not row:
        return None
    return {
        "id": int(row["id"]),
        "source_key": row["source_key"],
        "source_display": row["source_display"],
        "source_lang": row["source_lang"],
        "target_lang": row["target_lang"],
        "terms": cleaned_terms,
        "updated_at": row["updated_at"],
    }


def delete_custom_lexicon_entry(
    record_id: Optional[int] = None,
    source_text: Optional[str] = None,
    source_key: Optional[str] = None,
    target_lang: Optional[str] = None,
    clear_all: bool = False,
) -> Dict[str, int]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        removed = 0
        if clear_all:
            cur = conn.execute("DELETE FROM custom_lexicon")
            removed = cur.rowcount
        elif record_id is not None:
            cur = conn.execute("DELETE FROM custom_lexicon WHERE id = ?", (int(record_id),))
            removed = cur.rowcount
        else:
            sk = normalize_lexicon_source_key(source_key or source_text or "")
            tl = str(target_lang or "").strip().lower()
            if sk and tl:
                cur = conn.execute(
                    "DELETE FROM custom_lexicon WHERE source_key = ? AND target_lang = ?",
                    (sk, tl),
                )
                removed = cur.rowcount
            elif sk:
                cur = conn.execute("DELETE FROM custom_lexicon WHERE source_key = ?", (sk,))
                removed = cur.rowcount
        if removed > 0:
            conn.commit()
        cnt_row = conn.execute("SELECT COUNT(*) AS cnt FROM custom_lexicon").fetchone()
        return {"removed": removed, "total": int(cnt_row["cnt"]) if cnt_row else 0}


def list_custom_lexicon_entries(query: str = "") -> Dict[str, Any]:
    init_db()
    import json

    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT id, source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon ORDER BY updated_at DESC, id DESC"
        ).fetchall()
    all_entries: List[Dict[str, Any]] = []
    for r in rows:
        terms: List[str] = []
        try:
            parsed = json.loads(r["terms_json"])
            if isinstance(parsed, list):
                terms = _clean_custom_lexicon_terms([str(x or "") for x in parsed])
        except Exception:
            terms = []
        all_entries.append({
            "id": int(r["id"]),
            "source_key": r["source_key"],
            "source_display": r["source_display"] or r["source_key"],
            "source_lang": r["source_lang"] or "",
            "target_lang": r["target_lang"],
            "terms": terms,
            "updated_at": r["updated_at"],
        })
    q = query.strip().lower()
    filtered = (
        [
            e
            for e in all_entries
            if q in e["source_key"]
            or q in e["source_display"].lower()
            or any(q in t.lower() for t in e["terms"])
        ]
        if q
        else all_entries
    )
    return {"total": len(all_entries), "entries": filtered[:500]}


def export_all_custom_lexicon_entries() -> List[Dict[str, Any]]:
    init_db()
    import json

    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon ORDER BY id ASC"
        ).fetchall()
    out: List[Dict[str, Any]] = []
    for r in rows:
        terms: List[str] = []
        try:
            parsed = json.loads(r["terms_json"])
            if isinstance(parsed, list):
                terms = _clean_custom_lexicon_terms([str(x or "") for x in parsed])
        except Exception:
            terms = []
        if not terms:
            continue
        out.append({
            "source_key": r["source_key"],
            "source_display": r["source_display"] or r["source_key"],
            "source_lang": r["source_lang"] or "",
            "target_lang": r["target_lang"],
            "terms": terms,
            "updated_at": r["updated_at"],
        })
    return out


def replace_custom_lexicon_entries(entries: List[Dict[str, Any]], mode: str = "merge") -> Dict[str, int]:
    init_db()
    import json

    imported = 0
    with _db_lock:
        conn = _get_conn()
        if mode == "overwrite":
            conn.execute("DELETE FROM custom_lexicon")
        now = now_timestamp()
        for item in entries or []:
            if not isinstance(item, dict):
                continue
            source_display = str(item.get("source_display") or item.get("source_text") or item.get("source_key") or "").strip()
            source_key = normalize_lexicon_source_key(str(item.get("source_key") or source_display))
            tl = str(item.get("target_lang") or "").strip().lower()
            sl = str(item.get("source_lang") or "").strip().lower()
            raw_terms = item.get("terms") if isinstance(item.get("terms"), list) else []
            cleaned_terms = _clean_custom_lexicon_terms([str(x or "") for x in raw_terms])
            if not source_key or tl not in ("zh", "en", "ja", "ko") or not cleaned_terms:
                continue
            terms_json = json.dumps(cleaned_terms, ensure_ascii=False)
            conn.execute(
                """
                INSERT INTO custom_lexicon (source_key, source_display, source_lang, target_lang, terms_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(source_key, target_lang) DO UPDATE SET
                    source_display = excluded.source_display,
                    source_lang = CASE WHEN excluded.source_lang != '' THEN excluded.source_lang ELSE custom_lexicon.source_lang END,
                    terms_json = excluded.terms_json,
                    updated_at = excluded.updated_at
                """,
                (source_key, source_display or source_key, sl, tl, terms_json, str(item.get("updated_at") or now)),
            )
            imported += 1
        conn.commit()
        cnt_row = conn.execute("SELECT COUNT(*) AS cnt FROM custom_lexicon").fetchone()
        total_cnt = int(cnt_row["cnt"]) if cnt_row else 0
        return {
            "imported": imported,
            "total": total_cnt,
            "importedCount": imported,
            "totalCount": total_cnt,
        }


# ---------------- AI Vision Filter Records (Passed / Rejected) ----------------
def get_ai_filter_counts() -> Dict[str, int]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT verdict, COUNT(*) AS cnt FROM ai_filter_records GROUP BY verdict"
        ).fetchall()
    counts = {"passed": 0, "rejected": 0}
    for r in rows:
        v = str(r["verdict"] or "").strip().lower()
        if v in counts:
            counts[v] = int(r["cnt"])
    return counts


def load_ai_filter_index() -> Dict[str, Any]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        rows = conn.execute(
            "SELECT verdict, x_pair_key, x_tweet_id FROM ai_filter_records"
        ).fetchall()
    passed_pairs: set = set()
    passed_ids: set = set()
    rejected_pairs: set = set()
    rejected_ids: set = set()
    passed_cnt = 0
    rejected_cnt = 0
    for r in rows:
        v = str(r["verdict"] or "").strip().lower()
        pk = str(r["x_pair_key"] or "").strip()
        tid = str(r["x_tweet_id"] or "").strip()
        if v == "passed":
            passed_cnt += 1
            if pk:
                passed_pairs.add(pk)
            elif tid:
                passed_ids.add(tid)
        elif v == "rejected":
            rejected_cnt += 1
            if pk:
                rejected_pairs.add(pk)
            elif tid:
                rejected_ids.add(tid)
    return {
        "passed_pairs": passed_pairs,
        "passed_ids": passed_ids,
        "rejected_pairs": rejected_pairs,
        "rejected_ids": rejected_ids,
        "counts": {"passed": passed_cnt, "rejected": rejected_cnt},
    }


def upsert_ai_filter_record(
    verdict: str,
    x_pair_key: str,
    x_tweet_id: str = "",
    author: str = "",
    filename: str = "",
    media_url: str = "",
    thumb_url: str = "",
    orig_url: str = "",
    source_url: str = "",
    reason: str = "",
    model: str = "",
    created_at: str = "",
) -> None:
    init_db()
    v = "passed" if str(verdict or "").strip().lower() == "passed" else "rejected"
    pk = str(x_pair_key or x_tweet_id or filename or media_url or "").strip()[:160]
    if not pk:
        return
    tid = str(x_tweet_id or "").strip()[:64]
    ts = (created_at or now_timestamp()).strip()
    with _db_lock:
        conn = _get_conn()
        if v == "passed":
            conn.execute(
                "DELETE FROM ai_filter_records WHERE verdict = 'rejected' AND x_pair_key = ?",
                (pk,),
            )
        conn.execute(
            """
            INSERT INTO ai_filter_records (
                verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(verdict, x_pair_key) DO UPDATE SET
                x_tweet_id = CASE WHEN excluded.x_tweet_id != '' THEN excluded.x_tweet_id ELSE ai_filter_records.x_tweet_id END,
                author = CASE WHEN excluded.author != '' THEN excluded.author ELSE ai_filter_records.author END,
                filename = CASE WHEN excluded.filename != '' THEN excluded.filename ELSE ai_filter_records.filename END,
                media_url = CASE WHEN excluded.media_url != '' THEN excluded.media_url ELSE ai_filter_records.media_url END,
                thumb_url = CASE WHEN excluded.thumb_url != '' THEN excluded.thumb_url ELSE ai_filter_records.thumb_url END,
                orig_url = CASE WHEN excluded.orig_url != '' THEN excluded.orig_url ELSE ai_filter_records.orig_url END,
                source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE ai_filter_records.source_url END,
                reason = excluded.reason,
                model = excluded.model,
                created_at = excluded.created_at
            """,
            (
                v,
                pk,
                tid,
                str(author or "").strip()[:120],
                str(filename or "").strip()[:255],
                str(media_url or "").strip()[:600],
                str(thumb_url or "").strip()[:600],
                str(orig_url or "").strip()[:600],
                str(source_url or "").strip()[:400],
                str(reason or "").strip()[:300],
                str(model or "").strip()[:120],
                ts,
            ),
        )
        conn.commit()


def list_ai_filter_records(verdict: str = "all", query: str = "") -> Dict[str, Any]:
    init_db()
    v = str(verdict or "all").strip().lower()
    with _db_lock:
        conn = _get_conn()
        if v in ("passed", "rejected"):
            rows = conn.execute(
                """
                SELECT id, verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, created_at
                FROM ai_filter_records
                WHERE verdict = ?
                ORDER BY id DESC
                """,
                (v,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, created_at
                FROM ai_filter_records
                ORDER BY id DESC
                """
            ).fetchall()
    counts = get_ai_filter_counts()
    records = [dict(r) for r in rows]
    ql = query.strip().lower()
    if ql:
        records = [
            r
            for r in records
            if ql in str(r.get("x_pair_key") or "").lower()
            or ql in str(r.get("x_tweet_id") or "").lower()
            or ql in str(r.get("author") or "").lower()
            or ql in str(r.get("filename") or "").lower()
            or ql in str(r.get("reason") or "").lower()
            or ql in str(r.get("source_url") or "").lower()
            or ql in str(r.get("model") or "").lower()
        ]
    return {"counts": counts, "records": records[:500]}


def delete_ai_filter_records(
    record_id: Optional[int] = None,
    verdict: Optional[str] = None,
    clear_all: bool = False,
) -> Dict[str, Any]:
    init_db()
    with _db_lock:
        conn = _get_conn()
        removed = 0
        if clear_all:
            v = str(verdict or "").strip().lower()
            if v in ("passed", "rejected"):
                cur = conn.execute("DELETE FROM ai_filter_records WHERE verdict = ?", (v,))
            else:
                cur = conn.execute("DELETE FROM ai_filter_records")
            removed = cur.rowcount
        elif record_id is not None:
            cur = conn.execute("DELETE FROM ai_filter_records WHERE id = ?", (int(record_id),))
            removed = cur.rowcount
        if removed > 0:
            conn.commit()
    return {"removed": removed, "counts": get_ai_filter_counts()}


