from __future__ import annotations

import base64
import ctypes
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote, urlparse

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
INDEX_HTML_PATH = BASE_DIR / "index.html"
SETTINGS_FILE = BASE_DIR / "user_settings.json"
RUNTIME_CONFIG_FILE = BASE_DIR / "runtime_config.json"
RUNTIME_URLS_FILE = BASE_DIR / "runtime_urls.txt"
RUNTIME_SKIP_STEMS_FILE = BASE_DIR / "runtime_skip_stems.txt"
X_BROWSER_PROFILE_DIR = BASE_DIR / "x_browser_profile"

DEFAULT_SIZES = ["orig", "4096x4096", "large", "medium"]
FILE_LINE_RE = re.compile(r"^[^\[\]#\s].+\.[a-zA-Z0-9]{2,5}$")
IGNORED_SCAN_EXTS = {
    ".txt",
    ".json",
    ".sqlite3",
    ".sqlite",
    ".db",
    ".part",
    ".tmp",
    ".crdownload",
    ".aria2",
    ".log",
}


class SettingsPayload(BaseModel):
    auth_token: str = ""
    proxy: str = ""


class OpenFolderPayload(BaseModel):
    path: str = "./downloads"


class XBrowserLaunchPayload(BaseModel):
    mode: Literal["split_windows", "dual_tabs"] = "split_windows"
    x_url: str = "https://x.com"
    console_url: str = "http://127.0.0.1:8765"


class XBrowserNavigatePayload(BaseModel):
    url: str = "https://x.com"


class ExtensionTokenPayload(BaseModel):
    auth_token: str = ""


class RunTaskPayload(BaseModel):
    mode: Literal["search", "links"] = "search"
    # Search mode fields
    keyword: str = ""
    author: str = ""
    lang: str = ""
    langs: list[str] = Field(default_factory=list)
    media_filter: str = ""
    exclude_replies: bool = True
    exclude_retweets: bool = True
    # Links mode fields
    urls: list[str] = Field(default_factory=list)
    batch_mode: bool = False
    links_keyword: str = ""
    links_langs: list[str] = Field(default_factory=list)
    links_media_filter: str = ""
    links_exclude_replies: bool = False
    links_exclude_retweets: bool = False
    # Step 2 core options
    output_dir: str = "./downloads"
    folder_mode: Literal["flat", "author"] = "flat"
    caption_mode: Literal["none", "txt", "json"] = "txt"
    use_archive: bool = True
    skip_existing_by_name: bool = True
    # Advanced group 1: X content scope
    retweets: Literal["false", "true", "original"] = "false"
    replies: Literal["false", "true", "self"] = "false"
    quoted: bool = False
    conversations: bool = False
    pinned: bool = False
    filter_ads: bool = True
    videos: bool = True
    include: str = "default"
    size_preset: str = "orig,4096x4096,large,medium"
    # Advanced group 2: Media filter
    media_type_filter: Literal["all", "images", "videos"] = "all"
    custom_filter: str = ""
    filesize_min: str = ""
    filesize_max: str = ""
    range_limit: str = ""
    # Advanced group 3: Naming, archive & rate limit
    filename_template: str = "{tweet_id}_{num}.{extension}"
    sync_mtime: bool = True
    abort_after: int = 0
    no_skip: bool = False
    windows_filenames: bool = True
    sleep_request: str = "1.0"
    sleep: str = ""
    rate_limit: str = ""
    ratelimit_strategy: Literal["wait", "abort"] = "wait"
    # Execution mode
    simulate: bool = False


def load_settings(settings_path: Path | None = None) -> dict[str, str]:
    target_path = settings_path or SETTINGS_FILE
    if not target_path.exists():
        return {"auth_token": "", "proxy": ""}
    try:
        data = json.loads(target_path.read_text(encoding="utf-8"))
        return {
            "auth_token": str(data.get("auth_token", "")).strip(),
            "proxy": str(data.get("proxy", "")).strip(),
        }
    except Exception:
        return {"auth_token": "", "proxy": ""}


def save_settings(auth_token: str, proxy: str, settings_path: Path | None = None) -> dict[str, str]:
    target_path = settings_path or SETTINGS_FILE
    cleaned = {
        "auth_token": auth_token.strip(),
        "proxy": normalize_proxy_url(proxy),
    }
    target_path.write_text(
        json.dumps(cleaned, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return cleaned


def normalize_proxy_url(proxy: str) -> str:
    value = proxy.strip()
    if not value:
        return ""
    if "://" not in value:
        return f"http://{value}"
    return value


def parse_windows_proxy_server(proxy_enable: int, proxy_server: str) -> str:
    if not proxy_enable or not proxy_server:
        return ""
    raw = proxy_server.strip()
    if not raw:
        return ""
    # Windows ProxyServer may look like "127.0.0.1:7890" or "http=127.0.0.1:7890;https=127.0.0.1:7890"
    if "=" in raw:
        entries = [part.strip() for part in raw.split(";") if part.strip()]
        mapping: dict[str, str] = {}
        for entry in entries:
            if "=" in entry:
                proto, addr = entry.split("=", 1)
                mapping[proto.strip().lower()] = addr.strip()
        if "http" in mapping:
            return normalize_proxy_url(mapping["http"])
        if "https" in mapping:
            return normalize_proxy_url(mapping["https"])
        if "socks" in mapping:
            addr = mapping["socks"]
            return addr if "://" in addr else f"socks5://{addr}"
        first_val = next(iter(mapping.values()), "")
        return normalize_proxy_url(first_val)
    return normalize_proxy_url(raw)


def read_windows_system_proxy() -> dict[str, Any]:
    if sys.platform != "win32":
        return {"enabled": False, "proxy": "", "detail": "当前非 Windows 系统，无法读取注册表代理"}
    try:
        import urllib.request
        import winreg

        candidate_keys = [
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            r"Software\Microsoft\CurrentVersion\Internet Settings",
        ]

        proxy_enable = 0
        proxy_server = ""
        auto_config_url = ""

        for key_path in candidate_keys:
            try:
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path) as key:
                    try:
                        proxy_enable, _ = winreg.QueryValueEx(key, "ProxyEnable")
                    except FileNotFoundError:
                        proxy_enable = 0
                    try:
                        proxy_server, _ = winreg.QueryValueEx(key, "ProxyServer")
                    except FileNotFoundError:
                        proxy_server = ""
                    try:
                        auto_config_url, _ = winreg.QueryValueEx(key, "AutoConfigURL")
                    except FileNotFoundError:
                        auto_config_url = ""
                break
            except FileNotFoundError:
                continue

        parsed = parse_windows_proxy_server(int(proxy_enable), str(proxy_server))
        if int(proxy_enable) == 1 and parsed:
            return {"enabled": True, "proxy": parsed, "detail": f"已读取 Windows 系统代理: {parsed}"}

        env_proxies = urllib.request.getproxies()
        fallback_proxy = env_proxies.get("https") or env_proxies.get("http") or ""
        if fallback_proxy:
            normalized = normalize_proxy_url(fallback_proxy)
            return {"enabled": True, "proxy": normalized, "detail": f"已读取系统/环境代理: {normalized}"}

        if auto_config_url:
            return {
                "enabled": False,
                "proxy": "",
                "detail": "检测到系统当前使用 PAC 自动代理脚本，请手动填写本地代理端口（如 http://127.0.0.1:7890）",
            }
        return {
            "enabled": False,
            "proxy": "",
            "detail": "Windows 系统代理当前未开启，请先打开代理软件或手动填写（如 http://127.0.0.1:7890）",
        }
    except Exception as exc:
        return {"enabled": False, "proxy": "", "detail": f"读取系统代理失败: {exc}"}


def find_gallery_dl(base_dir: Path = BASE_DIR) -> str | None:
    local_candidates = [
        base_dir / "gallery-dl.exe",
        base_dir / "gallery-dl",
    ]
    for candidate in local_candidates:
        if candidate.is_file():
            return str(candidate)
    for cmd in ("gallery-dl.exe", "gallery-dl"):
        found = shutil.which(cmd)
        if found:
            return found
    return None


def resolve_output_dir(output_dir: str, base_dir: Path = BASE_DIR) -> Path:
    raw = (output_dir or "./downloads").strip() or "./downloads"
    path = Path(raw)
    if not path.is_absolute():
        path = (base_dir / path).resolve()
    return path


def build_search_url(payload: RunTaskPayload) -> str:
    parts: list[str] = []
    if payload.keyword.strip():
        parts.append(payload.keyword.strip())
    if payload.author.strip():
        author_clean = payload.author.strip().lstrip("@")
        if author_clean:
            parts.append(f"from:{author_clean}")
    lang_clauses = [item.strip() for item in (payload.langs or []) if item and item.strip()]
    if lang_clauses:
        if len(lang_clauses) == 1:
            parts.append(lang_clauses[0])
        else:
            parts.append("(" + " OR ".join(lang_clauses) + ")")
    elif payload.lang.strip():
        parts.append(payload.lang.strip())
    if payload.media_filter.strip():
        parts.append(payload.media_filter.strip())
    if payload.exclude_replies:
        parts.append("-filter:replies")
    if payload.exclude_retweets:
        parts.append("-filter:nativeretweets")

    query = " ".join(parts).strip()
    if not query:
        raise ValueError("请至少填写一个搜索关键词、标签或作者用户名")
    return f"https://x.com/search?q={quote(query)}&f=live"


def resolve_target_urls(payload: RunTaskPayload) -> list[str]:
    if payload.mode == "search":
        return [build_search_url(payload)]

    cleaned = [u.strip() for u in payload.urls if u and u.strip()]
    if not cleaned:
        raise ValueError("请至少粘贴一条 X / Twitter 链接")
    return cleaned


def _parse_tri_state(value: str) -> bool | str:
    if value == "true":
        return True
    if value == "false":
        return False
    return value


def build_twitter_config(payload: RunTaskPayload, settings: dict[str, str]) -> dict[str, Any]:
    sizes = [s.strip() for s in payload.size_preset.split(",") if s.strip()]
    if not sizes:
        sizes = list(DEFAULT_SIZES)

    if payload.mode == "links":
        retweets_val: bool | str = (
            False
            if payload.links_exclude_retweets
            else (_parse_tri_state(payload.retweets) if payload.retweets in ("true", "original") else True)
        )
        replies_val: bool | str = (
            False
            if payload.links_exclude_replies
            else (_parse_tri_state(payload.replies) if payload.replies in ("true", "self") else True)
        )
    else:
        retweets_val = _parse_tri_state(payload.retweets)
        replies_val = _parse_tri_state(payload.replies)

    twitter_cfg: dict[str, Any] = {
        "retweets": retweets_val,
        "replies": replies_val,
        "quoted": bool(payload.quoted),
        "conversations": bool(payload.conversations),
        "pinned": bool(payload.pinned),
        "ads": not bool(payload.filter_ads),
        "videos": bool(payload.videos),
        "size": sizes,
        "ratelimit": payload.ratelimit_strategy,
        "filename": payload.filename_template.strip() or "{tweet_id}_{num}.{extension}",
    }

    if payload.include and payload.include != "default":
        twitter_cfg["include"] = payload.include

    auth_token = settings.get("auth_token", "").strip()
    if auth_token:
        twitter_cfg["cookies"] = {"auth_token": auth_token}

    postprocessors: list[dict[str, Any]] = []
    if payload.caption_mode == "txt":
        postprocessors.append(
            {
                "name": "metadata",
                "event": "post",
                "mode": "custom",
                "filename": "{tweet_id}.txt",
                "content-format": (
                    "作者: @{author[name]}\n"
                    "时间: {date}\n"
                    "链接: https://x.com/{author[name]}/status/{tweet_id}\n\n"
                    "{content}"
                ),
            }
        )
    if payload.sync_mtime:
        postprocessors.append({"name": "mtime", "event": "post"})

    if postprocessors:
        twitter_cfg["postprocessors"] = postprocessors

    return {"extractor": {"twitter": twitter_cfg}}


def _tokenize_keyword_query(raw: str) -> list[str]:
    tokens: list[str] = []
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch.isspace():
            i += 1
            continue
        if ch in ("(", ")"):
            tokens.append(ch)
            i += 1
            continue
        if ch == '"':
            end = raw.find('"', i + 1)
            if end == -1:
                tokens.append(raw[i:].strip('"'))
                break
            tokens.append(raw[i : end + 1])
            i = end + 1
            continue
        start = i
        while i < n and not raw[i].isspace() and raw[i] not in ("(", ")"):
            if raw[i] == '"':
                end = raw.find('"', i + 1)
                if end == -1:
                    i = n
                    break
                i = end + 1
            else:
                i += 1
        tokens.append(raw[start:i])
    return [t for t in tokens if t]


def _term_to_filter_expr(term: str) -> str:
    negated = False
    cleaned = term.strip()
    if cleaned.startswith("-") and len(cleaned) > 1:
        negated = True
        cleaned = cleaned[1:].strip()

    if len(cleaned) >= 2 and cleaned.startswith('"') and cleaned.endswith('"'):
        cleaned = cleaned[1:-1]

    lower = cleaned.lower()
    if not lower:
        return ""

    if lower.startswith("min_faves:") and lower.split(":", 1)[1].isdigit():
        num = int(lower.split(":", 1)[1])
        return f"(locals().get('favorite_count') or 0) >= {num}"
    if lower.startswith("min_retweets:") and lower.split(":", 1)[1].isdigit():
        num = int(lower.split(":", 1)[1])
        return f"(locals().get('retweet_count') or 0) >= {num}"

    op = "not in" if negated else "in"
    return f"({repr(lower)} {op} (locals().get('content') or '').lower())"


def build_keyword_filter_expression(raw_keyword: str) -> str:
    raw = (raw_keyword or "").strip()
    if not raw:
        return ""
    tokens = _tokenize_keyword_query(raw)
    if not tokens:
        return ""

    pos = 0

    def parse_or() -> str:
        nonlocal pos
        parts = [parse_and()]
        while pos < len(tokens) and tokens[pos] == "OR":
            pos += 1
            rhs = parse_and()
            if rhs:
                parts.append(rhs)
        valid = [p for p in parts if p]
        if not valid:
            return ""
        if len(valid) == 1:
            return valid[0]
        return "(" + " or ".join(valid) + ")"

    def parse_and() -> str:
        nonlocal pos
        parts: list[str] = []
        while pos < len(tokens) and tokens[pos] not in (")", "OR"):
            atom = parse_atom()
            if atom:
                parts.append(atom)
        if not parts:
            return ""
        if len(parts) == 1:
            return parts[0]
        return "(" + " and ".join(parts) + ")"

    def parse_atom() -> str:
        nonlocal pos
        if pos >= len(tokens):
            return ""
        tok = tokens[pos]
        if tok == "(":
            pos += 1
            inner = parse_or()
            if pos < len(tokens) and tokens[pos] == ")":
                pos += 1
            return inner
        if tok == ")":
            pos += 1
            return ""
        pos += 1
        return _term_to_filter_expr(tok)

    return parse_or()


def build_links_filter_clauses(payload: RunTaskPayload) -> list[str]:
    if payload.mode != "links":
        return []
    clauses: list[str] = []

    kw_expr = build_keyword_filter_expression(payload.links_keyword)
    if kw_expr:
        clauses.append(kw_expr)

    lang_codes: list[str] = []
    for item in payload.links_langs or []:
        code = (item or "").strip().lower()
        if code.startswith("lang:"):
            code = code[5:].strip()
        if code and code not in lang_codes:
            lang_codes.append(code)
    if len(lang_codes) == 1:
        clauses.append(f"locals().get('lang') == {repr(lang_codes[0])}")
    elif len(lang_codes) > 1:
        clauses.append(f"locals().get('lang') in {repr(tuple(lang_codes))}")

    media_f = (payload.links_media_filter or "").strip()
    if media_f == "filter:images":
        clauses.append("locals().get('extension', '') in ('jpg','jpeg','png','webp','gif')")
    elif media_f == "filter:videos":
        clauses.append("locals().get('extension', '') in ('mp4','m4v','mov')")

    if payload.links_exclude_replies:
        clauses.append("not locals().get('reply_id')")
    if payload.links_exclude_retweets:
        clauses.append("not locals().get('retweet_id')")

    return clauses


def build_filter_expression(
    media_type_filter: str,
    custom_filter: str,
    extra_clauses: list[str] | None = None,
) -> str:
    clauses: list[str] = []
    if media_type_filter == "images":
        clauses.append("extension in ('jpg','jpeg','png','webp')")
    elif media_type_filter == "videos":
        clauses.append("extension == 'mp4'")

    for extra in extra_clauses or []:
        cleaned = (extra or "").strip()
        if cleaned:
            clauses.append(cleaned)

    custom = custom_filter.strip()
    if custom:
        clauses.append(custom)

    if len(clauses) > 1:
        return " and ".join(f"({c})" for c in clauses)
    if len(clauses) == 1:
        return clauses[0]
    return ""


def scan_existing_file_stems(output_dir: Path) -> list[str]:
    if not output_dir.exists():
        return []
    stems: set[str] = set()
    try:
        for entry in output_dir.rglob("*"):
            if not entry.is_file():
                continue
            if entry.suffix.lower() in IGNORED_SCAN_EXTS:
                continue
            stem = entry.stem.strip().lower()
            if stem:
                stems.add(stem)
    except OSError:
        return []
    return sorted(stems)


def derive_stem_template(filename_template: str) -> str:
    tpl = (filename_template or "{tweet_id}_{num}.{extension}").strip()
    if tpl.endswith(".{extension}"):
        return tpl[: -len(".{extension}")]
    if tpl.endswith("{extension}"):
        return tpl[: -len("{extension}")].rstrip(".")
    cleaned = re.sub(r"\.?\{extension(?::[^}]*)?\}", "", tpl).strip(".")
    return cleaned or "{tweet_id}_{num}"


def build_stem_expr(filename_template: str, windows_filenames: bool = True) -> str:
    stem_tpl = derive_stem_template(filename_template)
    if stem_tpl == "{tweet_id}_{num}":
        raw_expr = "(f\"{locals().get('tweet_id')}_{locals().get('num') or 1}\" if locals().get('tweet_id') else '')"
    elif stem_tpl == "{author[name]}_{tweet_id}_{num}":
        raw_expr = (
            "(f\"{(locals().get('author') or {}).get('name', '')}_"
            "{locals().get('tweet_id')}_{locals().get('num') or 1}\" "
            "if locals().get('tweet_id') else '')"
        )
    elif stem_tpl == "{date:%Y%m%d}_{author[name]}_{tweet_id}_{num}":
        raw_expr = (
            "(f\"{locals().get('date').strftime('%Y%m%d') if hasattr(locals().get('date'), 'strftime') else ''}_"
            "{(locals().get('author') or {}).get('name', '')}_"
            "{locals().get('tweet_id')}_{locals().get('num') or 1}\" "
            "if locals().get('tweet_id') else '')"
        )
    else:
        req_keys = sorted(set(re.findall(r"\{([a-zA-Z_][a-zA-Z0-9_]*)", stem_tpl)))
        req_tuple = repr(tuple(req_keys))
        raw_expr = (
            f"({repr(stem_tpl)}.format_map(locals()) "
            f"if all(k in locals() for k in {req_tuple}) else '')"
        )

    if windows_filenames:
        return f"(__import__('re').sub(r'[<>:\"/\\\\|?*]', '_', {raw_expr}).lower() if {raw_expr} else '')"
    return f"({raw_expr}.lower() if {raw_expr} else '')"


def build_skip_by_name_filter_clause(
    stems_file: Path,
    filename_template: str,
    windows_filenames: bool = True,
    cache_key: str = "",
) -> str:
    stem_expr = build_stem_expr(filename_template, windows_filenames=windows_filenames)
    stems_path_repr = repr(str(stems_file))
    key_repr = repr(cache_key or str(stems_file))
    cache_expr = (
        "(getattr(__import__('builtins'), '_gdl_skip_stems_cache', None) "
        f"if getattr(__import__('builtins'), '_gdl_skip_stems_key', None) == {key_repr} "
        "else ("
        f"setattr(__import__('builtins'), '_gdl_skip_stems_key', {key_repr}), "
        "setattr(__import__('builtins'), '_gdl_skip_stems_cache', "
        f"frozenset((lambda _f: (_f.read().splitlines(), _f.close())[0])(open({stems_path_repr}, encoding='utf-8'))))"
        ") and getattr(__import__('builtins'), '_gdl_skip_stems_cache'))"
    )
    return f"({stem_expr} not in {cache_expr})"


def build_cli_args(
    exe_path: str,
    payload: RunTaskPayload,
    settings: dict[str, str],
    config_path: Path,
    urls: list[str],
    output_dir: Path,
    urls_path: Path | None = None,
    extra_filter_clauses: list[str] | None = None,
) -> list[str]:
    args: list[str] = [exe_path, "-c", str(config_path)]

    if payload.folder_mode == "flat":
        args.extend(["-D", str(output_dir)])
    else:
        args.extend(["-d", str(output_dir)])

    proxy = settings.get("proxy", "").strip()
    if proxy:
        args.extend(["--proxy", normalize_proxy_url(proxy)])

    if payload.use_archive:
        args.extend(["--download-archive", str(output_dir / "archive.sqlite3")])

    if payload.abort_after > 0:
        args.extend(["-A", str(payload.abort_after)])

    if payload.no_skip:
        args.append("--no-skip")

    if payload.windows_filenames:
        args.append("--windows-filenames")

    extra_clauses = build_links_filter_clauses(payload)
    if extra_filter_clauses:
        extra_clauses.extend(extra_filter_clauses)
    filter_expr = build_filter_expression(
        payload.media_type_filter,
        payload.custom_filter,
        extra_clauses=extra_clauses,
    )
    if filter_expr:
        args.extend(["--filter", filter_expr])

    if payload.filesize_min.strip():
        args.extend(["--filesize-min", payload.filesize_min.strip()])

    if payload.filesize_max.strip():
        args.extend(["--filesize-max", payload.filesize_max.strip()])

    if payload.range_limit.strip():
        args.extend(["--range", payload.range_limit.strip()])

    if payload.sleep_request.strip():
        args.extend(["--sleep-request", payload.sleep_request.strip()])

    if payload.sleep.strip():
        args.extend(["--sleep", payload.sleep.strip()])

    if payload.rate_limit.strip():
        args.extend(["-r", payload.rate_limit.strip()])

    if payload.caption_mode == "json":
        args.append("--write-metadata")

    if payload.simulate:
        args.append("-s")

    if urls_path is not None and (payload.batch_mode or len(urls) > 1):
        args.extend(["-i", str(urls_path)])
    else:
        args.extend(urls)

    return args


def classify_log_line(line: str, simulate: bool = False) -> tuple[str, str]:
    stripped = line.strip()
    if not stripped:
        return "info", ""

    lower = stripped.lower()
    if (
        "[error]" in lower
        or "traceback" in lower
        or "httperror" in lower
        or "http error" in lower
        or "unauthorized" in lower
        or "could not authenticate" in lower
        or stripped.startswith("[错误]")
    ):
        return "error", "error"

    if "[warning]" in lower or "ratelimit" in lower or "rate limit" in lower or "waiting" in lower and "minute" in lower:
        return "warn", "none"

    if stripped.startswith("# "):
        if simulate:
            return "simulate", "downloaded" if ("http" in lower or "." in stripped) else "none"
        return "skip", "skipped"

    if FILE_LINE_RE.match(stripped) or (
        not stripped.startswith("[")
        and not stripped.startswith("=")
        and ("\\" in stripped or "/" in stripped)
        and "." in stripped.split("/")[-1].split("\\")[-1]
    ):
        return "success", "downloaded"

    return "info", "none"


class TaskManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.process: subprocess.Popen[str] | None = None
        self.status: str = "idle"
        self.task_type: str = "idle"
        self.logs: list[dict[str, str]] = []
        self.stats: dict[str, int] = {"downloaded": 0, "skipped": 0, "errors": 0}
        self.exit_code: int | None = None

    def _append_log(self, text: str, level: str = "info", stat_delta: str = "none") -> None:
        timestamp = time.strftime("%H:%M:%S")
        with self._lock:
            self.logs.append({"ts": timestamp, "level": level, "text": text})
            if len(self.logs) > 5000:
                self.logs = self.logs[-4000:]
            if stat_delta in self.stats:
                self.stats[stat_delta] += 1

    def is_running(self) -> bool:
        with self._lock:
            return self.status == "running" and self.process is not None and self.process.poll() is None

    def start_process(
        self,
        cmd: list[str],
        task_type: str,
        simulate: bool = False,
        display_cmd: str = "",
        pre_logs: list[str] | None = None,
    ) -> None:
        with self._lock:
            if self.status == "running" and self.process is not None and self.process.poll() is None:
                raise RuntimeError("当前已有任务正在运行，请先停止或等待其完成")

            self.status = "running"
            self.task_type = task_type
            self.logs = []
            self.stats = {"downloaded": 0, "skipped": 0, "errors": 0}
            self.exit_code = None

        if display_cmd:
            self._append_log(f"执行命令: {display_cmd}", "cmd")
        for msg in pre_logs or []:
            if msg:
                self._append_log(msg, "info")

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"

        creationflags = 0
        if sys.platform == "win32":
            creationflags = subprocess.CREATE_NEW_PROCESS_GROUP

        proc = subprocess.Popen(
            cmd,
            cwd=str(BASE_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
            creationflags=creationflags,
        )

        with self._lock:
            self.process = proc

        def _reader() -> None:
            try:
                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    line = raw_line.rstrip("\r\n")
                    if not line:
                        continue
                    level, stat_delta = classify_log_line(line, simulate=simulate)
                    self._append_log(line, level=level, stat_delta=stat_delta)
            except Exception as exc:
                self._append_log(f"[读取输出异常] {exc}", level="error", stat_delta="errors")
            finally:
                rc = proc.wait()
                with self._lock:
                    was_stopped = self.status == "stopped"
                    self.exit_code = rc
                    self.process = None
                    if not was_stopped:
                        self.status = "completed" if rc == 0 else "error"
                if was_stopped:
                    self._append_log("任务已由用户手动停止。", level="warn")
                elif rc == 0:
                    self._append_log("任务执行完毕 (退出码 0)。", level="success")
                else:
                    self._append_log(f"任务结束，退出码: {rc}", level="error", stat_delta="errors")

        thread = threading.Thread(target=_reader, daemon=True)
        thread.start()

    def stop(self) -> bool:
        with self._lock:
            proc = self.process
            if proc is None or proc.poll() is not None:
                return False
            self.status = "stopped"

        try:
            if sys.platform == "win32":
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            else:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        return True

    def get_status(self, offset: int = 0) -> dict[str, Any]:
        with self._lock:
            safe_offset = max(0, min(offset, len(self.logs)))
            return {
                "status": self.status,
                "task_type": self.task_type,
                "stats": dict(self.stats),
                "logs": self.logs[safe_offset:],
                "next_offset": len(self.logs),
                "exit_code": self.exit_code,
            }


def _query_windows_app_path(exe_name: str) -> str | None:
    if sys.platform != "win32":
        return None
    try:
        import winreg

        subkey = rf"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"
        for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(hive, subkey) as key:
                    val, _ = winreg.QueryValueEx(key, "")
                    candidate = str(val).strip().strip('"')
                    if candidate and Path(candidate).is_file():
                        return candidate
            except OSError:
                continue
    except Exception:
        pass
    return None


def find_google_chrome() -> str | None:
    if sys.platform == "win32":
        env_dirs = [
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            os.environ.get("LocalAppData", ""),
        ]
        for root in env_dirs:
            if not root:
                continue
            exe = Path(root) / r"Google\Chrome\Application\chrome.exe"
            if exe.is_file():
                return str(exe)
        reg_hit = _query_windows_app_path("chrome.exe")
        if reg_hit:
            return reg_hit
        found = shutil.which("chrome.exe")
        if found:
            return found
        return None

    for cmd in ("google-chrome", "chromium"):
        found = shutil.which(cmd)
        if found:
            return found
    return None


def find_chromium_browser() -> dict[str, str] | None:
    chrome_path = find_google_chrome()
    if chrome_path:
        return {"name": "Google Chrome", "path": chrome_path}

    if sys.platform == "win32":
        env_dirs = [
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            os.environ.get("LocalAppData", ""),
        ]
        for root in env_dirs:
            if not root:
                continue
            exe = Path(root) / r"Microsoft\Edge\Application\msedge.exe"
            if exe.is_file():
                return {"name": "Microsoft Edge", "path": str(exe)}
        reg_edge = _query_windows_app_path("msedge.exe")
        if reg_edge:
            return {"name": "Microsoft Edge", "path": reg_edge}
        found = shutil.which("msedge.exe")
        if found:
            return {"name": "Microsoft Edge", "path": found}
        return None

    found = shutil.which("microsoft-edge")
    if found:
        return {"name": "Microsoft Edge", "path": found}
    return None


def open_in_regular_chrome(url: str, new_window: bool = False) -> bool:
    chrome_path = find_google_chrome()
    if chrome_path:
        try:
            creationflags = 0
            if sys.platform == "win32":
                creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
            cmd = [chrome_path]
            if new_window:
                cmd.append("--new-window")
            cmd.append(url)
            subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                stdin=subprocess.DEVNULL,
                creationflags=creationflags,
            )
            return True
        except Exception:
            pass
    return bool(webbrowser.open(url))


def get_windows_work_area() -> tuple[int, int, int, int]:
    if sys.platform == "win32":
        try:
            class RECT(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long),
                    ("top", ctypes.c_long),
                    ("right", ctypes.c_long),
                    ("bottom", ctypes.c_long),
                ]

            rect = RECT()
            ok = ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0)
            if ok:
                w = max(800, rect.right - rect.left)
                h = max(600, rect.bottom - rect.top)
                return int(rect.left), int(rect.top), int(w), int(h)
        except Exception:
            pass
    return 0, 0, 1440, 900


def compute_split_bounds(work_area: tuple[int, int, int, int]) -> tuple[dict[str, Any], dict[str, Any]]:
    left, top, width, height = work_area
    half_w = width // 2
    left_bounds = {
        "left": left,
        "top": top,
        "width": half_w,
        "height": height,
        "windowState": "normal",
    }
    right_bounds = {
        "left": left + half_w,
        "top": top,
        "width": width - half_w,
        "height": height,
        "windowState": "normal",
    }
    return left_bounds, right_bounds


def validate_x_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        return "https://x.com"
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("仅支持 http:// 或 https:// 链接")
    return cleaned


def extract_auth_token_from_cookies(cookies: list[dict[str, Any]]) -> str:
    candidates = [c for c in cookies if c.get("name") == "auth_token" and str(c.get("value", "")).strip()]
    if not candidates:
        return ""
    for cookie in candidates:
        domain = str(cookie.get("domain", "")).lower()
        if "x.com" in domain:
            return str(cookie["value"]).strip()
    return str(candidates[0]["value"]).strip()


def select_x_target(targets: list[dict[str, Any]], preferred_id: str | None = None) -> dict[str, Any] | None:
    pages = [t for t in targets if t.get("type") == "page"]
    if preferred_id:
        for t in pages:
            if t.get("id") == preferred_id:
                return t
    for t in pages:
        url = str(t.get("url", "")).lower()
        if "x.com" in url or "twitter.com" in url:
            return t
    return None


def select_console_target(targets: list[dict[str, Any]], preferred_id: str | None = None) -> dict[str, Any] | None:
    pages = [t for t in targets if t.get("type") == "page"]
    if preferred_id:
        for t in pages:
            if t.get("id") == preferred_id:
                return t
    for t in pages:
        url = str(t.get("url", "")).lower()
        if "127.0.0.1:8765" in url or "localhost:8765" in url:
            return t
    return None


def build_ws_frame(text: str) -> bytes:
    payload = text.encode("utf-8")
    header = bytearray([0x81])
    length = len(payload)
    if length < 126:
        header.append(0x80 | length)
    elif length <= 0xFFFF:
        header.append(0x80 | 126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(0x80 | 127)
        header.extend(struct.pack("!Q", length))
    mask = os.urandom(4)
    header.extend(mask)
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return bytes(header) + masked


def _read_exact(sock: socket.socket, buf: bytearray, count: int) -> bytes:
    while len(buf) < count:
        chunk = sock.recv(max(4096, count - len(buf)))
        if not chunk:
            raise ConnectionError("WebSocket connection closed")
        buf.extend(chunk)
    out = bytes(buf[:count])
    del buf[:count]
    return out


def read_ws_message(sock: socket.socket, buf: bytearray) -> tuple[int, bytes]:
    chunks: list[bytes] = []
    first_opcode = 0x1
    while True:
        b1, b2 = _read_exact(sock, buf, 2)
        fin = (b1 & 0x80) != 0
        opcode = b1 & 0x0F
        if opcode != 0x0:
            first_opcode = opcode
        masked = (b2 & 0x80) != 0
        length = b2 & 0x7F
        if length == 126:
            (length,) = struct.unpack("!H", _read_exact(sock, buf, 2))
        elif length == 127:
            (length,) = struct.unpack("!Q", _read_exact(sock, buf, 8))
        mask = _read_exact(sock, buf, 4) if masked else b""
        payload = _read_exact(sock, buf, length) if length else b""
        if masked and payload:
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))

        if opcode == 0x8:
            return 0x8, payload
        if opcode == 0x9:
            # Respond to ping with pong
            pong = bytearray([0x8A, 0x80 | min(len(payload), 125)])
            pong_mask = os.urandom(4)
            pong.extend(pong_mask)
            pong.extend(b ^ pong_mask[i % 4] for i, b in enumerate(payload[:125]))
            sock.sendall(bytes(pong))
            continue
        if opcode == 0xA:
            continue

        chunks.append(payload)
        if fin:
            return first_opcode, b"".join(chunks)


def cdp_ws_call(ws_url: str, calls: list[tuple[str, dict[str, Any]]], timeout: float = 5.0) -> dict[int, dict[str, Any]]:
    parsed = urlparse(ws_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 80
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"

    ws_key = base64.b64encode(os.urandom(16)).decode("ascii")
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {ws_key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    ).encode("ascii")

    results: dict[int, dict[str, Any]] = {}
    with socket.create_connection((host, port), timeout=timeout) as sock:
        sock.settimeout(timeout)
        sock.sendall(req)
        buf = bytearray()
        while b"\r\n\r\n" not in buf:
            chunk = sock.recv(4096)
            if not chunk:
                raise ConnectionError("WebSocket handshake failed")
            buf.extend(chunk)
        header_end = buf.index(b"\r\n\r\n")
        header_text = buf[:header_end].decode("latin-1", errors="replace")
        del buf[: header_end + 4]
        if " 101 " not in header_text.splitlines()[0]:
            raise ConnectionError(f"WebSocket handshake rejected: {header_text.splitlines()[0]}")

        pending_ids: set[int] = set()
        for idx, (method, params) in enumerate(calls, start=1):
            pending_ids.add(idx)
            sock.sendall(build_ws_frame(json.dumps({"id": idx, "method": method, "params": params})))

        deadline = time.monotonic() + timeout
        while pending_ids and time.monotonic() < deadline:
            opcode, data = read_ws_message(sock, buf)
            if opcode == 0x8:
                break
            try:
                msg = json.loads(data.decode("utf-8", errors="replace"))
            except Exception:
                continue
            msg_id = msg.get("id")
            if isinstance(msg_id, int) and msg_id in pending_ids:
                results[msg_id] = msg
                pending_ids.remove(msg_id)
    return results


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class XBrowserManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.mode: Literal["split_windows", "dual_tabs"] = "split_windows"
        self.port: int | None = None
        self.process: subprocess.Popen[Any] | None = None
        self.browser_name: str = ""
        self.browser_path: str = ""
        self.console_target_id: str | None = None
        self.x_target_id: str | None = None
        self.token_synced: bool = False
        self.last_sync_at: str = ""
        self.last_x_url: str = "https://x.com"
        self._watcher_started = False
        self._stop_event = threading.Event()

    def _adopt_existing_cdp_port(self) -> None:
        port_file = X_BROWSER_PROFILE_DIR / "DevToolsActivePort"
        if not port_file.is_file():
            return
        try:
            lines = port_file.read_text(encoding="utf-8", errors="ignore").splitlines()
            if lines and lines[0].strip().isdigit():
                candidate_port = int(lines[0].strip())
                url = f"http://127.0.0.1:{candidate_port}/json/version"
                with urllib.request.urlopen(url, timeout=0.6) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                if isinstance(data, dict) and data.get("webSocketDebuggerUrl"):
                    self.port = candidate_port
        except Exception:
            pass

    def _cdp_get_json(self, path: str, timeout: float = 1.2) -> Any:
        if not self.port:
            return None
        url = f"http://127.0.0.1:{self.port}{path}"
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _is_cdp_alive(self) -> bool:
        if not self.port:
            self._adopt_existing_cdp_port()
        if not self.port:
            return False
        try:
            data = self._cdp_get_json("/json/version", timeout=0.8)
            return isinstance(data, dict) and bool(data.get("webSocketDebuggerUrl"))
        except Exception:
            self._adopt_existing_cdp_port()
            if not self.port:
                return False
            try:
                data = self._cdp_get_json("/json/version", timeout=0.8)
                return isinstance(data, dict) and bool(data.get("webSocketDebuggerUrl"))
            except Exception:
                return False

    def _get_targets(self) -> list[dict[str, Any]]:
        try:
            data = self._cdp_get_json("/json/list", timeout=1.2)
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _get_browser_ws(self) -> str:
        data = self._cdp_get_json("/json/version", timeout=1.2)
        if isinstance(data, dict):
            return str(data.get("webSocketDebuggerUrl", ""))
        return ""

    def _apply_split_bounds(self, browser_ws: str, console_id: str | None, x_id: str | None) -> None:
        if not browser_ws:
            return
        left_bounds, right_bounds = compute_split_bounds(get_windows_work_area())
        if console_id:
            res = cdp_ws_call(browser_ws, [("Browser.getWindowForTarget", {"targetId": console_id})], timeout=3.0)
            win_id = res.get(1, {}).get("result", {}).get("windowId")
            if win_id is not None:
                cdp_ws_call(browser_ws, [("Browser.setWindowBounds", {"windowId": win_id, "bounds": left_bounds})], timeout=3.0)
        if x_id:
            res = cdp_ws_call(browser_ws, [("Browser.getWindowForTarget", {"targetId": x_id})], timeout=3.0)
            win_id = res.get(1, {}).get("result", {}).get("windowId")
            if win_id is not None:
                cdp_ws_call(browser_ws, [("Browser.setWindowBounds", {"windowId": win_id, "bounds": right_bounds})], timeout=3.0)

    def _spawn_browser(self, initial_urls: list[str], app_url: str | None = None, new_window: bool = False) -> None:
        info = find_chromium_browser()
        if not info:
            raise FileNotFoundError("未在本机检测到 Google Chrome 或 Microsoft Edge")

        self.browser_name = info["name"]
        self.browser_path = info["path"]
        X_BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)

        if not self.port or not self._is_cdp_alive():
            self.port = _find_free_port()

        cmd = [
            info["path"],
            f"--remote-debugging-port={self.port}",
            f"--user-data-dir={X_BROWSER_PROFILE_DIR}",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        settings = load_settings()
        if settings.get("proxy"):
            cmd.append(f"--proxy-server={normalize_proxy_url(settings['proxy'])}")

        if app_url:
            left, top, width, height = get_windows_work_area()
            half_w = width // 2
            cmd.extend([f"--window-position={left},{top}", f"--window-size={half_w},{height}", "--new-window", app_url])
        else:
            if new_window:
                cmd.append("--new-window")
            cmd.extend(initial_urls)

        creationflags = 0
        if sys.platform == "win32":
            creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP

        self.process = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            creationflags=creationflags,
        )

    def _wait_for_cdp(self, timeout: float = 8.0) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self._is_cdp_alive():
                return True
            time.sleep(0.2)
        return False

    def _wait_for_page_targets(self, timeout: float = 2.5) -> list[dict[str, Any]]:
        deadline = time.monotonic() + timeout
        targets = self._get_targets()
        while time.monotonic() < deadline:
            if any(t.get("type") == "page" for t in targets):
                return targets
            time.sleep(0.15)
            targets = self._get_targets()
        return targets

    def launch_workspace(
        self,
        mode: Literal["split_windows", "dual_tabs"] = "split_windows",
        x_url: str = "https://x.com",
        console_url: str = "http://127.0.0.1:8765",
    ) -> dict[str, Any]:
        safe_x_url = validate_x_url(x_url)
        browser_info = find_chromium_browser()
        if not browser_info:
            webbrowser.open(safe_x_url)
            return {
                "ok": True,
                "fallback": True,
                "mode": mode,
                "message": "未找到 Chrome 或 Edge，已改用系统默认浏览器打开 X。",
            }

        with self._lock:
            self.mode = mode
            self.last_x_url = safe_x_url
            # Always use the user's real everyday Chrome profile (with existing accounts, bookmarks, and extensions).
            open_in_regular_chrome(safe_x_url, new_window=(mode == "split_windows"))
            msg = (
                "已用你当前已登录的 Chrome 新窗口打开 X（使用原有账号与书签）。建议加载「拆分视图插件」以实现一键左右自动排布与搜索实时联动。"
                if mode == "split_windows"
                else "已用你当前已登录的 Chrome 打开 X 标签页（使用原有账号与书签）。直接在标签栏右键「拆分视图」即可并排；加载「拆分视图插件」后可自动联动。"
            )
            return {
                "ok": True,
                "real_chrome": True,
                "mode": mode,
                "message": msg,
            }

    def navigate_x(self, url: str) -> dict[str, Any]:
        safe_url = validate_x_url(url)
        browser_info = find_chromium_browser()
        if not browser_info:
            webbrowser.open(safe_url)
            return {"ok": True, "fallback": True, "url": safe_url}

        with self._lock:
            self.last_x_url = safe_url
            open_in_regular_chrome(safe_url, new_window=False)
            return {"ok": True, "real_chrome": True, "url": safe_url}

    def sync_token_once(self) -> dict[str, Any]:
        with self._lock:
            if not self._is_cdp_alive():
                return {"ok": False, "synced": False, "detail": "X 浏览窗口尚未开启"}
            targets = self._get_targets()
            target = select_x_target(targets, self.x_target_id) or next(
                (t for t in targets if t.get("type") == "page" and t.get("webSocketDebuggerUrl")), None
            )
            if not target or not target.get("webSocketDebuggerUrl"):
                return {"ok": False, "synced": False, "detail": "未找到可读取 Cookie 的页面"}

            try:
                res = cdp_ws_call(
                    str(target["webSocketDebuggerUrl"]),
                    [("Network.getCookies", {"urls": ["https://x.com", "https://twitter.com"]})],
                    timeout=3.0,
                )
                cookies = res.get(1, {}).get("result", {}).get("cookies", [])
                token = extract_auth_token_from_cookies(cookies if isinstance(cookies, list) else [])
                if not token:
                    return {"ok": True, "synced": False, "detail": "尚未检测到 X 登录状态（请在右侧窗口登录后重试）"}

                current = load_settings()
                if token != current.get("auth_token", ""):
                    save_settings(token, current.get("proxy", ""))
                self.token_synced = True
                self.last_sync_at = time.strftime("%H:%M:%S")
                return {"ok": True, "synced": True, "detail": "已自动同步 auth_token"}
            except Exception as exc:
                return {"ok": False, "synced": False, "detail": f"读取 Cookie 失败: {exc}"}

    def start_background_watcher(self) -> None:
        with self._lock:
            if self._watcher_started:
                return
            self._watcher_started = True

    def stop_watcher(self) -> None:
        self._stop_event.set()

    def _status_unlocked(self) -> dict[str, Any]:
        browser_info = find_chromium_browser()
        return {
            "browser_found": browser_info is not None,
            "browser_name": browser_info["name"] if browser_info else "",
            "window_open": False,
            "cdp_alive": False,
            "mode": self.mode,
            "token_synced": self.token_synced,
            "last_sync_at": self.last_sync_at,
            "x_url": self.last_x_url,
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return self._status_unlocked()


task_manager = TaskManager()
x_browser_manager = XBrowserManager()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    x_browser_manager.start_background_watcher()
    if os.environ.get("AUTO_OPEN_CHROME") == "1" or os.environ.get("AUTO_SPLIT_WORKSPACE") == "1":
        def _auto_open_chrome() -> None:
            time.sleep(0.6)
            open_in_regular_chrome("http://127.0.0.1:8765")

        threading.Thread(target=_auto_open_chrome, daemon=True).start()
    try:
        yield
    finally:
        x_browser_manager.stop_watcher()


def check_local_port(port: int = 8765, host: str = "127.0.0.1") -> int:
    """Return 0 if port is free, 10 if our console is already running, 20 if occupied by another app."""
    listening = False
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.6)
        if probe.connect_ex((host, port)) == 0:
            listening = True

    if not listening:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as binder:
            try:
                binder.bind((host, port))
                return 0
            except OSError:
                listening = True

    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        req = urllib.request.Request(f"http://{host}:{port}/api/health", method="GET")
        with opener.open(req, timeout=1.5) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            data = json.loads(body)
            if isinstance(data, dict) and (
                data.get("app_id") == "x-gallery-dl-console" or "exe_found" in data
            ):
                return 10
    except Exception:
        pass
    return 20 if listening else 0


app = FastAPI(title="gallery-dl X/Twitter 控制台", version="1.0.0", lifespan=lifespan)


@app.exception_handler(Exception)
async def global_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content={"detail": f"本地服务端内部异常 ({type(exc).__name__}): {exc}"},
    )


@app.get("/")
def serve_index() -> FileResponse:
    if not INDEX_HTML_PATH.exists():
        raise HTTPException(status_code=404, detail="找不到 index.html")
    return FileResponse(
        INDEX_HTML_PATH,
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )


@app.get("/api/health")
def get_health() -> dict[str, Any]:
    exe_path = find_gallery_dl()
    settings = load_settings()
    return {
        "ok": True,
        "app_id": "x-gallery-dl-console",
        "exe_found": exe_path is not None,
        "exe_path": exe_path or "",
        "proxy": settings["proxy"],
        "has_proxy": bool(settings["proxy"]),
        "has_token": bool(settings["auth_token"]),
        "is_windows": sys.platform == "win32",
        "x_browser": x_browser_manager.get_status(),
    }


@app.get("/api/x-browser/status")
def get_x_browser_status() -> dict[str, Any]:
    return x_browser_manager.get_status()


@app.post("/api/x-browser/launch")
def launch_x_browser(payload: XBrowserLaunchPayload) -> dict[str, Any]:
    try:
        return x_browser_manager.launch_workspace(
            mode=payload.mode,
            x_url=payload.x_url,
            console_url=payload.console_url,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"启动分屏窗口失败: {exc}") from exc


@app.post("/api/x-browser/navigate")
def navigate_x_browser(payload: XBrowserNavigatePayload) -> dict[str, Any]:
    try:
        return x_browser_manager.navigate_x(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"跳转 X 页面失败: {exc}") from exc


@app.post("/api/x-browser/sync-token")
def sync_x_browser_token() -> dict[str, Any]:
    res = x_browser_manager.sync_token_once()
    settings = load_settings()
    res["has_token"] = bool(settings["auth_token"])
    return res


@app.post("/api/x-browser/extension-token")
def sync_extension_token(payload: ExtensionTokenPayload) -> dict[str, Any]:
    token = payload.auth_token.strip()
    if not token:
        return {"ok": True, "synced": False, "detail": "未收到有效 auth_token"}
    current = load_settings()
    if token != current.get("auth_token", ""):
        save_settings(token, current.get("proxy", ""))
    with x_browser_manager._lock:
        x_browser_manager.token_synced = True
        x_browser_manager.last_sync_at = time.strftime("%H:%M:%S")
    return {
        "ok": True,
        "synced": True,
        "has_token": True,
        "last_sync_at": x_browser_manager.last_sync_at,
    }


@app.get("/api/settings")
def get_settings() -> dict[str, str]:
    return load_settings()


@app.post("/api/settings")
def update_settings(payload: SettingsPayload) -> dict[str, Any]:
    saved = save_settings(payload.auth_token, payload.proxy)
    return {
        "ok": True,
        "has_token": bool(saved["auth_token"]),
        "has_proxy": bool(saved["proxy"]),
        "proxy": saved["proxy"],
    }


@app.get("/api/system-proxy")
def get_system_proxy() -> dict[str, Any]:
    return read_windows_system_proxy()


@app.post("/api/open-folder")
def open_folder(payload: OpenFolderPayload) -> dict[str, Any]:
    target = resolve_output_dir(payload.path)
    target.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(str(target))
        return {"ok": True, "path": str(target)}
    return {"ok": True, "path": str(target), "message": "已确保目录存在（非 Windows 环境不自动弹窗）"}


@app.post("/api/run")
def run_task(payload: RunTaskPayload) -> dict[str, Any]:
    exe_path = find_gallery_dl()
    if not exe_path:
        raise HTTPException(
            status_code=400,
            detail="未检测到 gallery-dl.exe，请将其放到软件同级目录或系统 PATH 中。",
        )

    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")

    try:
        urls = resolve_target_urls(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    settings = load_settings()
    output_dir = resolve_output_dir(payload.output_dir)
    try:
        output_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"创建或访问保存目录失败 ({output_dir}): {exc}") from exc

    pre_logs: list[str] = []
    extra_filter_clauses: list[str] = []
    try:
        config_data = build_twitter_config(payload, settings)
        RUNTIME_CONFIG_FILE.write_text(
            json.dumps(config_data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        urls_path: Path | None = None
        if payload.batch_mode or len(urls) > 1:
            RUNTIME_URLS_FILE.write_text("\n".join(urls) + "\n", encoding="utf-8")
            urls_path = RUNTIME_URLS_FILE

        if payload.skip_existing_by_name and not payload.no_skip:
            existing_stems = scan_existing_file_stems(output_dir)
            if existing_stems:
                RUNTIME_SKIP_STEMS_FILE.write_text(
                    "\n".join(existing_stems) + "\n",
                    encoding="utf-8",
                )
                cache_key = f"{time.time_ns()}_{len(existing_stems)}"
                extra_filter_clauses.append(
                    build_skip_by_name_filter_clause(
                        RUNTIME_SKIP_STEMS_FILE,
                        payload.filename_template,
                        windows_filenames=payload.windows_filenames,
                        cache_key=cache_key,
                    )
                )
                pre_logs.append(
                    f"已开启按文件名去重（忽略格式）：扫描目录发现 {len(existing_stems)} 个已有文件，同名文件将自动跳过。"
                )

        cmd = build_cli_args(
            exe_path=exe_path,
            payload=payload,
            settings=settings,
            config_path=RUNTIME_CONFIG_FILE,
            urls=urls,
            output_dir=output_dir,
            urls_path=urls_path,
            extra_filter_clauses=extra_filter_clauses,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"生成运行配置失败: {exc}") from exc

    display_cmd = subprocess.list2cmdline(cmd) if sys.platform == "win32" else " ".join(cmd)
    task_type = "simulate" if payload.simulate else "download"
    try:
        task_manager.start_process(
            cmd=cmd,
            task_type=task_type,
            simulate=payload.simulate,
            display_cmd=display_cmd,
            pre_logs=pre_logs,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"启动进程失败: {exc}") from exc

    return {"ok": True, "task_type": task_type, "command": display_cmd}


@app.post("/api/update-core")
def update_core() -> dict[str, Any]:
    exe_path = find_gallery_dl()
    if not exe_path:
        raise HTTPException(
            status_code=400,
            detail="未检测到 gallery-dl.exe，无法执行更新。",
        )
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")

    cmd = [exe_path, "-U"]
    settings = load_settings()
    if settings.get("proxy"):
        cmd.extend(["--proxy", normalize_proxy_url(settings["proxy"])])

    display_cmd = subprocess.list2cmdline(cmd) if sys.platform == "win32" else " ".join(cmd)
    try:
        task_manager.start_process(
            cmd=cmd,
            task_type="update",
            simulate=False,
            display_cmd=display_cmd,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"启动内核更新进程失败: {exc}") from exc
    return {"ok": True, "task_type": "update", "command": display_cmd}


@app.post("/api/stop")
def stop_task() -> dict[str, Any]:
    stopped = task_manager.stop()
    return {"ok": True, "stopped": stopped}


@app.get("/api/status")
def get_status(offset: int = Query(default=0, ge=0)) -> dict[str, Any]:
    return task_manager.get_status(offset=offset)
