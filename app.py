import asyncio
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlparse
import urllib.request

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
import uvicorn

try:
    from telethon import TelegramClient, utils as tg_utils
    from telethon.errors import FloodWaitError, SessionPasswordNeededError
    from telethon.sessions import StringSession
    from telethon.tl import types as tl_types
    from telethon.tl.functions.messages import GetDialogFiltersRequest
    TELETHON_AVAILABLE = True
except Exception:
    FloodWaitError = Exception  # type: ignore
    TELETHON_AVAILABLE = False

try:
    import socks as pysocks  # type: ignore
except Exception:
    pysocks = None

APP_DIR = Path(__file__).resolve().parent
INDEX_HTML_PATH = APP_DIR / "index.html"
SETTINGS_PATH = APP_DIR / "user_settings.json"
TG_SESSION_PATH = APP_DIR / "tg_session.json"
HISTORY_TXT_PATH = APP_DIR / "downloaded_history.txt"
HISTORY_HEADER = "# 全局下载去重台账 | 格式: 文件名 | 平台:ID | 来源链接 | 时间"
MEDIA_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp", ".gif",
    ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".ts", ".flv", ".wmv",
}
DEFAULT_SIZES = ["orig", "4096x4096", "large", "medium"]
PORT = int(os.environ.get("PORT", "8765"))
_history_lock = threading.Lock()

app = FastAPI(title="X & Telegram 媒体下载控制台")


def now_hms() -> str:
    return datetime.now().strftime("%H:%M:%S")


def load_user_settings() -> Dict[str, str]:
    if SETTINGS_PATH.exists():
        try:
            data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                raw_mode = str(data.get("proxy_mode") or "").strip().lower()
                proxy_mode = "manual" if raw_mode == "manual" else "auto"
                return {
                    "auth_token": str(data.get("auth_token") or "").strip(),
                    "proxy": str(data.get("proxy") or "").strip(),
                    "proxy_mode": proxy_mode,
                }
        except Exception:
            pass
    return {"auth_token": "", "proxy": "", "proxy_mode": "auto"}


def save_user_settings(settings: Dict[str, str]) -> None:
    payload = {
        "auth_token": str(settings.get("auth_token") or "").strip(),
        "proxy": str(settings.get("proxy") or "").strip(),
        "proxy_mode": "manual" if str(settings.get("proxy_mode") or "").strip().lower() == "manual" else "auto",
    }
    SETTINGS_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _strip_ext_lower(filename: str) -> str:
    return Path(filename.strip()).stem.lower()


def _extract_x_pair_or_id(filename: str, platform_id: str) -> Tuple[Optional[str], Optional[str]]:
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


def load_history_index() -> Dict[str, Any]:
    entries: List[Dict[str, Any]] = []
    stems: set = set()
    x_pair_keys: set = set()
    x_tweet_ids: set = set()
    tg_keys: set = set()
    urls: set = set()

    with _history_lock:
        if not HISTORY_TXT_PATH.exists():
            return {
                "total": 0,
                "path": str(HISTORY_TXT_PATH),
                "entries": entries,
                "stems": stems,
                "x_pair_keys": x_pair_keys,
                "x_tweet_ids": x_tweet_ids,
                "tg_keys": tg_keys,
                "urls": urls,
            }
        try:
            raw_text = HISTORY_TXT_PATH.read_text(encoding="utf-8")
        except Exception:
            raw_text = ""

    for idx, raw_line in enumerate(raw_text.splitlines()):
        trimmed = raw_line.strip()
        if not trimmed or trimmed.startswith("#"):
            continue
        parts = [p.strip() for p in (trimmed.split(" | ") if " | " in trimmed else trimmed.split("\t"))]
        fname = parts[0] if len(parts) > 0 else ""
        pid = parts[1] if len(parts) > 1 else ""
        url = parts[2] if len(parts) > 2 else ""
        ts = parts[3] if len(parts) > 3 else ""
        if not fname and not pid and not url:
            continue
        entries.append({
            "lineIndex": idx,
            "filename": fname,
            "platformId": pid,
            "url": url,
            "timestamp": ts,
            "raw": trimmed,
        })
        if fname:
            stem = _strip_ext_lower(fname)
            if stem:
                stems.add(stem)
        if url:
            urls.add(url)
        if pid.startswith("tg:"):
            tg_key = pid[3:].strip()
            if tg_key:
                tg_keys.add(tg_key)
        else:
            pair, tid = _extract_x_pair_or_id(fname, pid)
            if pair:
                x_pair_keys.add(pair)
            elif tid:
                x_tweet_ids.add(tid)

    return {
        "total": len(entries),
        "path": str(HISTORY_TXT_PATH),
        "entries": entries,
        "stems": stems,
        "x_pair_keys": x_pair_keys,
        "x_tweet_ids": x_tweet_ids,
        "tg_keys": tg_keys,
        "urls": urls,
    }


def scan_folder_media_index(folder: Path) -> Dict[str, Any]:
    stems: set = set()
    x_pair_keys: set = set()
    x_tweet_ids: set = set()
    count = 0
    if not folder.exists():
        return {"count": 0, "stems": stems, "x_pair_keys": x_pair_keys, "x_tweet_ids": x_tweet_ids}
    try:
        for p in folder.rglob("*"):
            if not p.is_file() or p.suffix.lower() not in MEDIA_EXTENSIONS:
                continue
            count += 1
            stem = p.stem.lower()
            if stem:
                stems.add(stem)
            pair, tid = _extract_x_pair_or_id(p.name, "")
            if pair:
                x_pair_keys.add(pair)
            elif tid:
                x_tweet_ids.add(tid)
    except Exception:
        pass
    return {"count": count, "stems": stems, "x_pair_keys": x_pair_keys, "x_tweet_ids": x_tweet_ids}


def append_history_entry(filename: str, platform_id: str, url: str = "", timestamp: str = "") -> bool:
    fname = re.sub(r"[\r\n|]+", "_", (filename or "")).strip()
    pid = re.sub(r"[\r\n|]+", "_", (platform_id or "")).strip()
    clean_url = re.sub(r"[\r\n|]+", " ", (url or "")).strip()
    ts = (timestamp or datetime.now().strftime("%Y-%m-%d %H:%M:%S")).strip()
    if not fname and not pid:
        return False

    stem = _strip_ext_lower(fname) if fname else ""
    with _history_lock:
        existing_stems: set = set()
        existing_tg: set = set()
        if HISTORY_TXT_PATH.exists():
            try:
                for raw_line in HISTORY_TXT_PATH.read_text(encoding="utf-8").splitlines():
                    tr = raw_line.strip()
                    if not tr or tr.startswith("#"):
                        continue
                    parts = [p.strip() for p in (tr.split(" | ") if " | " in tr else tr.split("\t"))]
                    if parts and parts[0]:
                        existing_stems.add(_strip_ext_lower(parts[0]))
                    if len(parts) > 1 and parts[1].startswith("tg:"):
                        existing_tg.add(parts[1][3:].strip())
            except Exception:
                pass
        if pid.startswith("tg:") and pid[3:] in existing_tg:
            return False
        if stem and stem in existing_stems:
            return False
        needs_header = (not HISTORY_TXT_PATH.exists()) or HISTORY_TXT_PATH.stat().st_size == 0
        line = f"{fname} | {pid} | {clean_url} | {ts}\n"
        with HISTORY_TXT_PATH.open("a", encoding="utf-8") as fp:
            if needs_header:
                fp.write(f"{HISTORY_HEADER}\n")
            fp.write(line)
    return True


def record_x_download_line(line: str) -> bool:
    stripped = (line or "").strip()
    if not stripped or stripped.startswith("#") or stripped.startswith("["):
        return False
    clean_path = re.sub(r"\s+\(来源:\s*https?://[^)]+\)\s*$", "", stripped, flags=re.I).strip()
    ext = Path(clean_path).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        return False
    fname = Path(clean_path).name
    m_pair = re.search(r"(\d{15,20})_(\d{1,3})(?=[._\s-]|$)", fname)
    m_tid = m_pair or re.search(r"(\d{15,20})", fname)
    m_url = re.search(r"https?://(?:x|twitter)\.com/[^\s)]+", stripped, flags=re.I)
    if m_pair:
        pid = f"x:{m_pair.group(1)}_{m_pair.group(2)}"
    elif m_tid:
        pid = f"x:{m_tid.group(1)}"
    else:
        pid = f"x:{_strip_ext_lower(fname)}"
    url = m_url.group(0) if m_url else (f"https://x.com/i/web/status/{m_tid.group(1)}" if m_tid else "")
    return append_history_entry(fname, pid, url)


def delete_history_entry(line_index: Optional[int] = None, raw: Optional[str] = None, clear_all: bool = False) -> Dict[str, int]:
    with _history_lock:
        if clear_all:
            HISTORY_TXT_PATH.write_text(f"{HISTORY_HEADER}\n", encoding="utf-8")
            return {"removed": 1, "total": 0}
        if not HISTORY_TXT_PATH.exists():
            return {"removed": 0, "total": 0}
        lines = HISTORY_TXT_PATH.read_text(encoding="utf-8").splitlines()
        removed = 0
        next_lines: List[str] = []
        for idx, line in enumerate(lines):
            tr = line.strip()
            if not tr:
                continue
            if tr.startswith("#"):
                next_lines.append(tr)
                continue
            if removed == 0 and ((line_index is not None and idx == line_index) or (raw and tr == raw.strip())):
                removed += 1
                continue
            next_lines.append(tr)
        HISTORY_TXT_PATH.write_text("\n".join(next_lines) + "\n", encoding="utf-8")
    return {"removed": removed, "total": load_history_index()["total"]}


user_settings: Dict[str, str] = load_user_settings()
last_output_dir: Path = (APP_DIR / "downloads").resolve()

proxy_sync_state: Dict[str, Any] = {
    "auto_synced": False,
    "last_sync_at": "",
    "detail": "",
}

x_browser_state: Dict[str, Any] = {
    "mode": "split_windows",
    "token_synced": False,
    "last_sync_at": "",
    "last_x_url": "https://x.com",
}


def normalize_proxy_url(raw_proxy: str) -> str:
    val = (raw_proxy or "").strip()
    if not val:
        return ""
    if val.startswith("-"):
        raise ValueError("代理地址格式无效")
    normalized = val if "://" in val else f"http://{val}"
    parsed = urlparse(normalized)
    if parsed.scheme.lower() not in {"http", "https", "socks5", "socks4"} or not parsed.hostname:
        raise ValueError("代理仅支持 http / https / socks4 / socks5 协议，示例：http://127.0.0.1:7890")
    return normalized


def parse_telethon_proxy(proxy_url: str):
    if not proxy_url or pysocks is None:
        return None
    try:
        parsed = urlparse(normalize_proxy_url(proxy_url))
        scheme = parsed.scheme.lower()
        ptype = pysocks.HTTP
        if scheme == "socks5":
            ptype = pysocks.SOCKS5
        elif scheme == "socks4":
            ptype = pysocks.SOCKS4
        host = parsed.hostname
        port = parsed.port or (1080 if "socks" in scheme else 8080)
        if not host:
            return None
        if parsed.username:
            return (ptype, host, port, True, parsed.username, parsed.password or "")
        return (ptype, host, port)
    except Exception:
        return None


def validate_x_url(raw_url: str) -> str:
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return "https://x.com"
    if cleaned.startswith("-"):
        raise ValueError("链接格式无效")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("仅支持 http:// 或 https:// 链接")
    return cleaned


def resolve_local_output_dir(raw_dir: Optional[str]) -> Tuple[Path, str]:
    cleaned = (raw_dir or "./downloads").strip() or "./downloads"
    if "\x00" in cleaned:
        raise ValueError("保存目录路径包含非法字符")
    p = Path(cleaned)
    resolved = p.resolve() if p.is_absolute() else (APP_DIR / p).resolve()
    return resolved, cleaned


def find_gallery_dl_binary() -> Optional[str]:
    exe_dir = Path(sys.executable).resolve().parent
    candidates = [
        APP_DIR / "gallery-dl.exe",
        APP_DIR / "gallery-dl",
        exe_dir / "gallery-dl.exe",
        exe_dir / "gallery-dl",
        exe_dir / "Scripts" / "gallery-dl.exe",
        exe_dir / "Scripts" / "gallery-dl",
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
    which_exe = shutil.which("gallery-dl.exe") or shutil.which("gallery-dl")
    return which_exe


def find_desktop_browser() -> Tuple[Optional[str], str]:
    if sys.platform != "win32":
        for cmd, label in [("google-chrome", "Chrome"), ("chromium", "Chromium"), ("microsoft-edge", "Edge")]:
            found = shutil.which(cmd)
            if found:
                return found, label
        return None, ""
    program_files = [
        os.environ.get("ProgramFiles", r"C:\Program Files"),
        os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
        os.environ.get("LocalAppData", ""),
    ]
    checks = [
        ("Google Chrome", [r"Google\Chrome\Application\chrome.exe"]),
        ("Microsoft Edge", [r"Microsoft\Edge\Application\msedge.exe"]),
    ]
    for label, rels in checks:
        for base in program_files:
            if not base:
                continue
            for rel in rels:
                cand = Path(base) / rel
                if cand.is_file():
                    return str(cand), label
    return None, ""


def _parse_windows_proxy_server(raw_server: str) -> str:
    raw = (raw_server or "").strip()
    if not raw:
        return ""
    if "=" in raw:
        parts: Dict[str, str] = {}
        for item in raw.split(";"):
            if "=" in item:
                k, v = item.split("=", 1)
                key = k.strip().lower()
                val = v.strip()
                if key and val:
                    parts[key] = val
        chosen_key = ""
        chosen_val = ""
        for pref in ("https", "http", "socks", "socks5", "socks4"):
            if pref in parts:
                chosen_key = pref
                chosen_val = parts[pref]
                break
        if not chosen_val and parts:
            chosen_key, chosen_val = next(iter(parts.items()))
        if chosen_val:
            if "://" not in chosen_val and chosen_key.startswith("socks"):
                scheme = "socks4" if chosen_key == "socks4" else "socks5"
                chosen_val = f"{scheme}://{chosen_val}"
            return normalize_proxy_url(chosen_val)
    return normalize_proxy_url(raw)


def read_windows_system_proxy() -> Dict[str, Any]:
    if sys.platform == "win32":
        try:
            import winreg  # type: ignore

            key_path = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings"
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path) as key:
                enabled_val, _ = winreg.QueryValueEx(key, "ProxyEnable")
                server_val = ""
                try:
                    server_val, _ = winreg.QueryValueEx(key, "ProxyServer")
                except FileNotFoundError:
                    server_val = ""
            if int(enabled_val) == 1 and str(server_val).strip():
                norm = _parse_windows_proxy_server(str(server_val))
                if norm:
                    return {"enabled": True, "proxy": norm, "detail": f"已读取 Windows 系统代理: {norm}"}
            return {"enabled": False, "proxy": "", "detail": "Windows 系统代理当前未开启"}
        except Exception as exc:
            return {"enabled": False, "proxy": "", "detail": f"读取系统代理失败: {exc}"}

    for env_key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        env_val = os.environ.get(env_key, "").strip()
        if env_val:
            try:
                norm = normalize_proxy_url(env_val)
                return {"enabled": True, "proxy": norm, "detail": f"已读取环境变量代理: {norm}"}
            except Exception:
                pass
    return {"enabled": False, "proxy": "", "detail": "未检测到开启的系统代理，请手动填写（如 http://127.0.0.1:7890）"}


def auto_sync_system_proxy(force_enable_auto: bool = False) -> Dict[str, Any]:
    if force_enable_auto:
        user_settings["proxy_mode"] = "auto"

    if user_settings.get("proxy_mode", "auto") == "manual":
        proxy_sync_state["auto_synced"] = False
        proxy_sync_state["detail"] = "当前使用手动设置的代理地址"
        return {
            "enabled": False,
            "synced": False,
            "proxy": user_settings.get("proxy", ""),
            "detail": proxy_sync_state["detail"],
        }

    detected = read_windows_system_proxy()
    if detected.get("enabled") and detected.get("proxy"):
        new_proxy = str(detected["proxy"]).strip()
        changed = (user_settings.get("proxy", "") != new_proxy) or (user_settings.get("proxy_mode") != "auto")
        user_settings["proxy"] = new_proxy
        user_settings["proxy_mode"] = "auto"
        if changed or force_enable_auto:
            save_user_settings(user_settings)
        proxy_sync_state["auto_synced"] = True
        if changed or not proxy_sync_state["last_sync_at"]:
            proxy_sync_state["last_sync_at"] = now_hms()
        proxy_sync_state["detail"] = str(detected.get("detail") or f"已自动读取系统代理: {new_proxy}")
        return {
            "enabled": True,
            "synced": True,
            "proxy": new_proxy,
            "detail": proxy_sync_state["detail"],
        }

    if force_enable_auto:
        save_user_settings(user_settings)
    proxy_sync_state["auto_synced"] = False
    proxy_sync_state["detail"] = str(detected.get("detail") or "系统代理当前未开启")
    return {
        "enabled": False,
        "synced": False,
        "proxy": user_settings.get("proxy", ""),
        "detail": proxy_sync_state["detail"],
    }


auto_sync_system_proxy()


def sanitize_filename_part(raw: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw or "unknown")
    cleaned = re.sub(r"\.{2,}", "_", cleaned).strip()
    return cleaned or "unknown"


def safe_simple_token(val: Optional[str], pattern: str) -> str:
    cleaned = (val or "").strip()
    if not cleaned or cleaned.startswith("-") or not re.match(pattern, cleaned):
        return ""
    return cleaned


def classify_log_line(line: str, simulate: bool) -> Tuple[str, str]:
    stripped = line.strip()
    if not stripped:
        return "info", "none"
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
        return "error", "errors"
    if "[warning]" in lower or "ratelimit" in lower or "rate limit" in lower or ("waiting" in lower and "minute" in lower):
        return "warn", "none"
    if stripped.startswith("# "):
        if simulate:
            delta = "downloaded" if ("http" in lower or "." in stripped) else "none"
            return "simulate", delta
        return "skip", "skipped"
    if re.match(r"^[^\[\]#\s].+\.[a-zA-Z0-9]{2,5}$", stripped):
        return "success", "downloaded"
    return "info", "none"


class LocalTaskManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.status: str = "idle"
        self.task_type: str = "idle"
        self.platform: str = "x"
        self.logs: List[Dict[str, str]] = []
        self.stats: Dict[str, int] = {"downloaded": 0, "skipped": 0, "errors": 0}
        self.exit_code: Optional[int] = None
        self.artifacts: List[Dict[str, Any]] = []
        self.proc: Optional[subprocess.Popen] = None
        self.async_task: Optional[asyncio.Task] = None
        self.stop_event: Optional[threading.Event] = None

    def is_running(self) -> bool:
        with self._lock:
            return self.status == "running"

    def append_log(self, text: str, level: str = "info", stat_delta: str = "none") -> None:
        with self._lock:
            self.logs.append({"ts": now_hms(), "level": level, "text": text})
            if len(self.logs) > 5000:
                self.logs = self.logs[-4000:]
            if stat_delta in self.stats:
                self.stats[stat_delta] += 1

    def add_artifact(self, item: Dict[str, Any]) -> None:
        with self._lock:
            if not any(a["relPath"] == item["relPath"] for a in self.artifacts):
                self.artifacts.append(item)
                if len(self.artifacts) > 500:
                    self.artifacts = self.artifacts[-500:]

    def reset(self, task_type: str, platform: str) -> None:
        with self._lock:
            self.status = "running"
            self.task_type = task_type
            self.platform = platform
            self.logs = []
            self.stats = {"downloaded": 0, "skipped": 0, "errors": 0}
            self.exit_code = None
            self.artifacts = []
            self.proc = None
            self.async_task = None
            self.stop_event = threading.Event()

    def _kill_process_tree(self, proc: Optional[subprocess.Popen]) -> None:
        if not proc:
            return
        pid = getattr(proc, "pid", None)
        if sys.platform == "win32" and pid:
            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    timeout=5,
                )
            except Exception:
                pass
        elif pid:
            try:
                os.killpg(os.getpgid(pid), signal.SIGKILL)
            except Exception:
                pass
        try:
            proc.kill()
        except Exception:
            pass
        try:
            if proc.stdout:
                proc.stdout.close()
        except Exception:
            pass

    def start_subprocess(
        self,
        cmd: List[str],
        task_type: str,
        simulate: bool,
        display_cmd: str,
        tmp_dir: Optional[Path] = None,
        pre_logs: Optional[List[str]] = None,
        on_downloaded_line=None,
    ) -> None:
        if self.is_running():
            raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
        self.reset(task_type, "x")
        self.append_log(f"执行命令: {display_cmd}", "cmd")
        for pmsg in pre_logs or []:
            if pmsg:
                self.append_log(pmsg, "info")

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"

        popen_kwargs: Dict[str, Any] = {}
        if sys.platform == "win32":
            popen_kwargs["creationflags"] = (
                getattr(subprocess, "CREATE_NO_WINDOW", 0)
                | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            )
        else:
            popen_kwargs["start_new_session"] = True

        def worker():
            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(APP_DIR),
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    **popen_kwargs,
                )
                stopped_early = False
                with self._lock:
                    if self.status == "stopped":
                        stopped_early = True
                    else:
                        self.proc = proc
                if stopped_early:
                    self._kill_process_tree(proc)
                    return
                if proc.stdout:
                    for raw_line in proc.stdout:
                        with self._lock:
                            if self.status == "stopped":
                                break
                        line = raw_line.rstrip("\r\n")
                        if not line:
                            continue
                        lvl, delta = classify_log_line(line, simulate)
                        self.append_log(line, lvl, delta)
                        if not simulate and lvl == "success" and delta == "downloaded" and on_downloaded_line:
                            try:
                                on_downloaded_line(line)
                            except Exception:
                                pass
                code = proc.wait()
                with self._lock:
                    was_stopped = self.status == "stopped"
                    self.proc = None
                    self.exit_code = code
                    if not was_stopped:
                        self.status = "completed" if code == 0 else "error"
                if was_stopped:
                    self.append_log("任务已由用户手动停止（已强制结束后台下载进程树）。", "warn")
                elif code == 0:
                    self.append_log("任务执行完毕 (退出码 0)。", "success")
                else:
                    self.append_log(f"任务结束，退出码: {code}", "error", "errors")
            except Exception as exc:
                with self._lock:
                    was_stopped = self.status == "stopped"
                    self.proc = None
                    if not was_stopped:
                        self.exit_code = 1
                        self.status = "error"
                if not was_stopped:
                    self.append_log(f"进程启动异常: {exc}", "error", "errors")
            finally:
                if tmp_dir and tmp_dir.exists():
                    shutil.rmtree(tmp_dir, ignore_errors=True)

        t = threading.Thread(target=worker, daemon=True)
        t.start()

    def start_async(self, task_type: str, platform: str, header_cmd: str, coro_factory) -> None:
        if self.is_running():
            raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
        self.reset(task_type, platform)
        self.append_log(header_cmd, "cmd")
        stop_ev = self.stop_event

        async def runner():
            try:
                await coro_factory(stop_ev)
                with self._lock:
                    if (stop_ev and stop_ev.is_set()) or self.status == "stopped":
                        self.status = "stopped"
                        self.exit_code = 130
                    else:
                        self.status = "completed"
                        self.exit_code = 0
                        self.logs.append({"ts": now_hms(), "level": "success", "text": "任务执行完毕 (退出码 0)。"})
            except asyncio.CancelledError:
                with self._lock:
                    self.status = "stopped"
                    self.exit_code = 130
            except Exception as exc:
                with self._lock:
                    if (stop_ev and stop_ev.is_set()) or self.status == "stopped":
                        self.status = "stopped"
                        self.exit_code = 130
                    else:
                        self.status = "error"
                        self.exit_code = 1
                        self.logs.append({"ts": now_hms(), "level": "error", "text": f"[错误] {exc}"})
                        self.stats["errors"] += 1

        self.async_task = asyncio.create_task(runner())

    def stop(self) -> bool:
        with self._lock:
            if self.status != "running":
                return False
            self.status = "stopped"
            self.exit_code = 130
            if self.stop_event:
                self.stop_event.set()
            proc = self.proc
            atask = self.async_task
            self.proc = None
        if proc:
            self._kill_process_tree(proc)
        if atask and not atask.done():
            atask.cancel()
        if not proc:
            self.append_log("任务已由用户手动停止。", "warn")
        return True

    def get_status(self, offset: int = 0) -> Dict[str, Any]:
        with self._lock:
            safe_offset = max(0, min(offset, len(self.logs)))
            return {
                "status": self.status,
                "task_type": self.task_type,
                "platform": self.platform,
                "stats": dict(self.stats),
                "logs": self.logs[safe_offset:],
                "next_offset": len(self.logs),
                "exit_code": self.exit_code,
                "artifacts": list(self.artifacts),
            }


task_manager = LocalTaskManager()


# ---------------- X / gallery-dl Helpers ----------------
def build_search_url(payload: Dict[str, Any]) -> str:
    parts: List[str] = []
    kw = str(payload.get("keyword") or "").strip()
    if kw:
        kw = re.sub(r'([^\s("])#', r"\1 #", kw)
        parts.append(kw)
    author = str(payload.get("author") or "").strip().lstrip("@")
    if author:
        parts.append(f"from:{author}")
    langs = [str(x).strip() for x in (payload.get("langs") or []) if str(x).strip()]
    if len(langs) == 1:
        parts.append(langs[0])
    elif len(langs) > 1:
        parts.append(f"({' OR '.join(langs)})")
    elif str(payload.get("lang") or "").strip():
        parts.append(str(payload["lang"]).strip())
    media_filter = str(payload.get("media_filter") or "").strip()
    if media_filter:
        parts.append(media_filter)
    if media_filter == "filter:images" and payload.get("exclude_videos"):
        parts.append("-filter:videos")
    since_date = str(payload.get("since_date") or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", since_date) and not re.search(r"\bsince:", kw, re.I):
        parts.append(f"since:{since_date}")
    until_date = str(payload.get("until_date") or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", until_date) and not re.search(r"\buntil:", kw, re.I):
        parts.append(f"until:{until_date}")
    try:
        min_faves = int(payload.get("min_faves") or 0)
    except Exception:
        min_faves = 0
    if min_faves > 0 and not re.search(r"\bmin_faves:", kw, re.I):
        parts.append(f"min_faves:{min_faves}")
    if payload.get("exclude_replies", True):
        parts.append("-filter:replies")
    if payload.get("exclude_retweets", True):
        parts.append("-filter:nativeretweets")
    query = " ".join(parts).strip()
    if not query:
        raise ValueError("请至少填写一个搜索关键词、标签或作者用户名")
    raw_tab = str(payload.get("search_tab") or "live").strip().lower()
    search_tab = raw_tab if raw_tab in {"top", "live", "media", "list"} else "live"
    return f"https://x.com/search?q={quote(query)}&f={search_tab}"


def resolve_target_urls(payload: Dict[str, Any]) -> List[str]:
    if (payload.get("mode") or "search") == "search":
        return [build_search_url(payload)]
    raw_urls = [str(u).strip() for u in (payload.get("urls") or []) if str(u).strip()]
    if not raw_urls:
        raise ValueError("请至少粘贴一条 X / Twitter 链接")
    return [validate_x_url(u) for u in raw_urls]


def parse_tri_state(val: Any):
    if val == "true" or val is True:
        return True
    if val == "false" or val is False or not val:
        return False
    return str(val)


IMAGE_EXTENSIONS_FILTER = "('jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'jfif', 'bmp', 'heic')"
VIDEO_EXTENSIONS_FILTER = "('mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv', 'm3u8', 'mpd', 'gifv', '3gp', 'ogv')"


def resolve_effective_media_mode(payload: Dict[str, Any]) -> Tuple[bool, bool]:
    is_links = payload.get("mode") == "links"
    tab_media = str(payload.get("links_media_filter" if is_links else "media_filter") or "").strip()
    adv_media = str(payload.get("media_type_filter") or "all").strip()
    videos_checked = bool(payload.get("videos", True))

    if tab_media == "filter:images":
        return True, False
    if tab_media == "filter:videos":
        if adv_media == "images":
            return True, False
        return False, True

    if adv_media == "images" or (not videos_checked and adv_media != "videos"):
        return True, False
    if adv_media == "videos":
        return False, True
    return False, False


def build_gallery_dl_filter_expr(payload: Dict[str, Any], dedup: Optional[Dict[str, set]] = None) -> str:
    clauses: List[str] = []
    images_only, videos_only = resolve_effective_media_mode(payload)
    if images_only:
        clauses.append(f"((extension or '').lower() in {IMAGE_EXTENSIONS_FILTER})")
    elif videos_only:
        clauses.append(f"((extension or '').lower() in {VIDEO_EXTENSIONS_FILTER})")

    if payload.get("mode") == "links":
        lkw = str(payload.get("links_keyword") or "").strip()
        if lkw:
            lkw_ast = parse_boolean_query_ast(lkw, "or" if re.search(r"\bOR\b", lkw, re.I) else "and")
            lkw_expr = compile_gallery_dl_content_expr(lkw_ast)
            if lkw_expr:
                clauses.append(lkw_expr)
        llangs = [str(x).replace("lang:", "").strip().lower() for x in (payload.get("links_langs") or []) if str(x).strip()]
        if llangs:
            lang_tuple = ", ".join(repr(x) for x in llangs)
            clauses.append(f"((lang or '').lower() in ({lang_tuple},))" if len(llangs) == 1 else f"((lang or '').lower() in ({lang_tuple}))")

    if dedup and not payload.get("no_skip"):
        pair_keys = sorted(dedup.get("x_pair_keys") or set())
        tweet_ids = sorted(dedup.get("x_tweet_ids") or set())
        if pair_keys:
            pair_lit = ", ".join(repr(k) for k in pair_keys)
            clauses.append(f"((str(tweet_id) + '_' + str(num)) not in {{{pair_lit}}})")
        if tweet_ids:
            id_lit = ", ".join(repr(k) for k in tweet_ids)
            clauses.append(f"(str(tweet_id) not in {{{id_lit}}})")

    custom = re.sub(r"[\r\n\x00]+", " ", str(payload.get("custom_filter") or "")).strip()
    if custom:
        clauses.append(f"({custom})")

    return " and ".join(clauses)


def build_twitter_config(payload: Dict[str, Any], settings: Dict[str, str], dedup: Optional[Dict[str, set]] = None) -> Dict[str, Any]:
    raw_sizes = [s.strip() for s in str(payload.get("size_preset") or ",".join(DEFAULT_SIZES)).split(",") if s.strip()]
    sizes = raw_sizes or list(DEFAULT_SIZES)
    is_links = payload.get("mode") == "links"
    images_only, videos_only = resolve_effective_media_mode(payload)

    if is_links:
        retweets_val = False if payload.get("links_exclude_retweets") else (
            parse_tri_state(payload.get("retweets")) if payload.get("retweets") in ("true", "original") else True
        )
        replies_val = False if payload.get("links_exclude_replies") else (
            parse_tri_state(payload.get("replies")) if payload.get("replies") in ("true", "self") else True
        )
    else:
        retweets_val = parse_tri_state(payload.get("retweets"))
        replies_val = parse_tri_state(payload.get("replies"))

    twitter_cfg: Dict[str, Any] = {
        "retweets": retweets_val,
        "replies": replies_val,
        "quoted": bool(payload.get("quoted")),
        "conversations": bool(payload.get("conversations")),
        "pinned": bool(payload.get("pinned")),
        "ads": not bool(payload.get("filter_ads", True)),
        "videos": False if images_only else (True if videos_only else bool(payload.get("videos", True))),
        "size": sizes,
        "ratelimit": str(payload.get("ratelimit_strategy") or "wait"),
        "filename": str(payload.get("filename_template") or "").strip() or "{tweet_id}_{num}.{extension}",
    }

    combined_filter = build_gallery_dl_filter_expr(payload, dedup)
    if combined_filter:
        twitter_cfg["filter"] = combined_filter

    include_val = str(payload.get("include") or "")
    if include_val and include_val != "default":
        twitter_cfg["include"] = include_val
    if settings.get("auth_token", "").strip():
        twitter_cfg["cookies"] = {"auth_token": settings["auth_token"].strip()}

    postprocessors: List[Dict[str, Any]] = []
    if (payload.get("caption_mode") or "txt") == "txt":
        postprocessors.append(
            {
                "name": "metadata",
                "event": "post",
                "mode": "custom",
                "filename": "{tweet_id}.txt",
                "content-format": "作者: @{author[name]}\n时间: {date}\n链接: https://x.com/{author[name]}/status/{tweet_id}\n\n{content}",
            }
        )
    if payload.get("sync_mtime", True):
        postprocessors.append({"name": "mtime", "event": "post"})
    if postprocessors:
        twitter_cfg["postprocessors"] = postprocessors

    return {"extractor": {"twitter": twitter_cfg}}


def build_cli_args(exe_path: str, payload: Dict[str, Any], settings: Dict[str, str], urls: List[str], out_dir: str) -> List[str]:
    args: List[str] = [exe_path, "-c", "runtime_config.json"]
    if (payload.get("folder_mode") or "flat") == "flat":
        args.extend(["-D", out_dir])
    else:
        args.extend(["-d", out_dir])
    if settings.get("proxy", "").strip():
        args.extend(["--proxy", normalize_proxy_url(settings["proxy"])])
    abort_after = int(payload.get("abort_after") or 0)
    if 0 < abort_after <= 100000:
        args.extend(["-A", str(abort_after)])
    if payload.get("no_skip"):
        args.append("--no-skip")
    if payload.get("windows_filenames", True):
        args.append("--windows-filenames")

    for flag, key, pat in [
        ("--filesize-min", "filesize_min", r"^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$"),
        ("--filesize-max", "filesize_max", r"^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$"),
        ("--range", "range_limit", r"^[0-9]+(?:-[0-9]+)?$"),
        ("--sleep-request", "sleep_request", r"^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$"),
        ("--sleep", "sleep", r"^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$"),
        ("-r", "rate_limit", r"^[0-9]+(?:\.[0-9]+)?[kKmMgG]?$"),
    ]:
        val = safe_simple_token(payload.get(key), pat)
        if val:
            args.extend([flag, val])

    if payload.get("caption_mode") == "json":
        args.append("--write-metadata")
    if payload.get("simulate"):
        args.append("-s")
    if payload.get("batch_mode") or len(urls) > 1:
        args.extend(["-i", "runtime_urls.txt"])
    else:
        args.extend(urls)
    return args


# ---------------- Telegram MTProto State & Logic ----------------
class TgManager:
    def __init__(self) -> None:
        self.stage: str = "idle"
        self.api_id: Optional[int] = None
        self.api_hash: str = ""
        self.phone_number: str = ""
        self.phone_code_hash: str = ""
        self.session_string: str = ""
        self.client: Optional["TelegramClient"] = None
        self.user: Optional[Dict[str, str]] = None
        self.dialogs: List[Dict[str, Any]] = []
        self.folders: List[Dict[str, Any]] = []
        self.entity_map: Dict[str, Any] = {}
        self.last_error: str = ""

    def save_session(self) -> None:
        if not self.session_string or not self.api_id or not self.api_hash:
            return
        TG_SESSION_PATH.write_text(
            json.dumps(
                {
                    "api_id": self.api_id,
                    "api_hash": self.api_hash,
                    "phone_number": self.phone_number,
                    "session_string": self.session_string,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    def clear_session_file(self) -> None:
        if TG_SESSION_PATH.exists():
            try:
                TG_SESSION_PATH.unlink()
            except Exception:
                pass

    async def restore_from_disk_if_present(self) -> None:
        if not TELETHON_AVAILABLE or not TG_SESSION_PATH.exists():
            return
        try:
            data = json.loads(TG_SESSION_PATH.read_text(encoding="utf-8"))
            api_id = int(data.get("api_id") or 0)
            api_hash = str(data.get("api_hash") or "").strip()
            sess = str(data.get("session_string") or "").strip()
            phone = str(data.get("phone_number") or "").strip()
            if api_id <= 0 or not api_hash or not sess:
                return
            auto_sync_system_proxy()
            proxy = parse_telethon_proxy(user_settings.get("proxy", ""))
            client = TelegramClient(StringSession(sess), api_id, api_hash, proxy=proxy)
            await client.connect()
            if await client.is_user_authorized():
                self.client = client
                self.api_id = api_id
                self.api_hash = api_hash
                self.phone_number = phone
                self.session_string = sess
                await self.finalize_session(client, save_to_disk=False)
            else:
                await client.disconnect()
        except Exception:
            pass

    def mask_phone(self, phone: str) -> str:
        t = (phone or "").strip()
        return t if len(t) <= 4 else f"{t[:3]}****{t[-4:]}"

    def get_status(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "stage": self.stage,
            "isAuthorized": self.stage == "authorized" and self.client is not None,
            "apiIdConfigured": bool(self.api_id),
            "phoneMasked": self.mask_phone(self.phone_number),
            "user": self.user,
            "dialogsCount": len(self.dialogs),
            "lastError": self.last_error,
        }

    async def finalize_session(self, client: "TelegramClient", save_to_disk: bool = True) -> Dict[str, Any]:
        me = await client.get_me()
        self.user = {
            "id": str(getattr(me, "id", "")),
            "username": str(getattr(me, "username", "") or ""),
            "firstName": str(getattr(me, "first_name", "") or getattr(me, "username", "") or "Telegram 用户"),
        }
        self.session_string = client.session.save() or ""
        self.stage = "authorized"
        self.last_error = ""
        if save_to_disk:
            self.save_session()
        await self.refresh_dialogs()
        return {"user": self.user, "dialogs": self.dialogs, "folders": self.folders}

    async def send_code(self, api_id_raw: Any, api_hash: str, phone: str) -> Dict[str, Any]:
        if not TELETHON_AVAILABLE:
            raise ValueError("未安装 Telethon 库，请运行 pip install -r requirements.txt")
        api_id_str = str(api_id_raw or "").strip()
        if not api_id_str.isdigit():
            raise ValueError("API ID 必须是正整数（可在 my.telegram.org 申请）")
        api_id = int(api_id_str)
        api_hash_clean = (api_hash or "").strip()
        phone_clean = re.sub(r"[\s-]+", "", (phone or "").strip())
        if api_id <= 0:
            raise ValueError("API ID 必须是正整数")
        if len(api_hash_clean) < 16:
            raise ValueError("请填写有效的 API Hash")
        if not re.match(r"^\+?[0-9]{6,20}$", phone_clean):
            raise ValueError("请填写带国际区号的手机号，例如 +8613800138000")

        if self.client:
            try:
                await self.client.disconnect()
            except Exception:
                pass
            self.client = None

        auto_sync_system_proxy()
        proxy = parse_telethon_proxy(user_settings.get("proxy", ""))
        client = TelegramClient(StringSession(""), api_id, api_hash_clean, proxy=proxy)
        try:
            await client.connect()
            sent = await client.send_code_request(phone_clean)
            self.client = client
            self.api_id = api_id
            self.api_hash = api_hash_clean
            self.phone_number = phone_clean
            self.phone_code_hash = sent.phone_code_hash
            self.stage = "awaiting_code"
            self.last_error = ""
            return {
                "ok": True,
                "stage": self.stage,
                "phoneMasked": self.mask_phone(phone_clean),
            }
        except Exception as exc:
            try:
                await client.disconnect()
            except Exception:
                pass
            self.last_error = str(exc)
            raise ValueError(f"发送验证码失败: {exc}")

    async def verify_code(self, code: str) -> Dict[str, Any]:
        clean_code = (code or "").strip()
        if not clean_code:
            raise ValueError("请输入收到的登录验证码")
        if not self.client or not self.phone_code_hash or not self.phone_number:
            raise ValueError("验证码会话已失效，请重新发送验证码")
        try:
            await self.client.sign_in(phone=self.phone_number, code=clean_code, phone_code_hash=self.phone_code_hash)
            res = await self.finalize_session(self.client)
            return {"ok": True, "stage": self.stage, "needsPassword": False, **res}
        except SessionPasswordNeededError:
            self.stage = "awaiting_password"
            self.last_error = ""
            return {"ok": True, "stage": self.stage, "needsPassword": True}
        except Exception as exc:
            self.last_error = str(exc)
            raise ValueError(f"验证码校验失败: {exc}")

    async def verify_password(self, password: str) -> Dict[str, Any]:
        if not password:
            raise ValueError("请输入两步验证密码")
        if not self.client:
            raise ValueError("登录会话不存在，请重新登录")
        try:
            await self.client.sign_in(password=password)
            res = await self.finalize_session(self.client)
            return {"ok": True, "stage": self.stage, **res}
        except Exception as exc:
            self.last_error = str(exc)
            raise ValueError(f"两步验证失败: {exc}")

    async def logout(self) -> None:
        if self.client:
            try:
                await self.client.disconnect()
            except Exception:
                pass
        self.stage = "idle"
        self.api_id = None
        self.api_hash = ""
        self.phone_number = ""
        self.phone_code_hash = ""
        self.session_string = ""
        self.client = None
        self.user = None
        self.dialogs = []
        self.folders = []
        self.entity_map.clear()
        self.last_error = ""
        self.clear_session_file()

    def _extract_peer_id_safe(self, peer: Any) -> str:
        try:
            return str(tg_utils.get_peer_id(peer))
        except Exception:
            return ""

    def _extract_filter_title(self, raw_title: Any) -> str:
        if isinstance(raw_title, str):
            return raw_title.strip() or "未命名文件夹"
        txt = getattr(raw_title, "text", None)
        if txt:
            return str(txt).strip() or "未命名文件夹"
        return "未命名文件夹"

    async def refresh_dialogs(self) -> List[Dict[str, Any]]:
        if not self.client or self.stage != "authorized":
            raise ValueError("请先完成 Telegram 手机号登录")
        if not self.client.is_connected():
            await self.client.connect()

        raw_dialogs = await self.client.get_dialogs(limit=500)
        items: List[Dict[str, Any]] = []
        meta_map: Dict[str, Dict[str, Any]] = {}
        self.entity_map.clear()

        now_ts = int(time.time())
        for d in raw_dialogs:
            if not d.is_group and not d.is_channel:
                continue
            id_str = str(d.id)
            ent = d.entity
            self.entity_map[id_str] = ent
            is_megagroup = bool(getattr(ent, "megagroup", False))
            if d.is_channel:
                dtype = "supergroup" if is_megagroup else "channel"
            else:
                dtype = "group"
            is_group_type = dtype in ("group", "supergroup")
            is_channel_type = dtype == "channel"
            notify = getattr(getattr(d, "dialog", None), "notify_settings", None)
            mute_until = int(getattr(notify, "mute_until", 0) or 0)

            items.append(
                {
                    "id": id_str,
                    "title": str(d.title or d.name or "未命名群组"),
                    "username": str(getattr(ent, "username", "") or ""),
                    "type": dtype,
                    "unreadCount": int(d.unread_count or 0),
                }
            )
            meta_map[id_str] = {
                "isGroup": is_group_type,
                "isChannel": is_channel_type,
                "archived": bool(getattr(d, "archived", False)),
                "unreadCount": int(d.unread_count or 0),
                "muted": mute_until > now_ts,
            }

        self.dialogs = items

        folders: List[Dict[str, Any]] = []
        try:
            res = await self.client(GetDialogFiltersRequest())
            raw_filters = res if isinstance(res, list) else getattr(res, "filters", [])
            for f in raw_filters:
                if isinstance(f, tl_types.DialogFilterDefault):
                    continue
                if isinstance(f, (tl_types.DialogFilter, tl_types.DialogFilterChatlist)):
                    pinned_ids = [x for x in (self._extract_peer_id_safe(p) for p in (f.pinned_peers or [])) if x]
                    include_ids = [x for x in (self._extract_peer_id_safe(p) for p in (f.include_peers or [])) if x]
                    exclude_set = set(
                        x
                        for x in (
                            self._extract_peer_id_safe(p)
                            for p in (getattr(f, "exclude_peers", None) or [])
                        )
                        if x
                    )
                    explicit_set = set(pinned_ids + include_ids)
                    ordered: List[str] = []
                    added = set()

                    def push_valid(pid: str):
                        if pid and pid not in added and pid in meta_map:
                            added.add(pid)
                            ordered.append(pid)

                    for pid in pinned_ids:
                        push_valid(pid)
                    for pid in include_ids:
                        push_valid(pid)

                    if isinstance(f, tl_types.DialogFilter):
                        for it in items:
                            pid = it["id"]
                            if pid in added or pid in exclude_set:
                                continue
                            meta = meta_map[pid]
                            if pid in explicit_set:
                                push_valid(pid)
                                continue
                            type_match = (bool(f.groups) and meta["isGroup"]) or (bool(f.broadcasts) and meta["isChannel"])
                            if not type_match:
                                continue
                            if f.exclude_archived and meta["archived"]:
                                continue
                            if f.exclude_read and meta["unreadCount"] == 0:
                                continue
                            if f.exclude_muted and meta["muted"]:
                                continue
                            push_valid(pid)

                    if ordered:
                        folders.append(
                            {
                                "id": str(f.id),
                                "title": self._extract_filter_title(f.title),
                                "emoticon": str(getattr(f, "emoticon", "") or ""),
                                "dialogIds": ordered,
                            }
                        )
        except Exception:
            pass

        self.folders = folders
        return items


tg_mgr = TgManager()


def tokenize_boolean_query(raw_input: Optional[str]) -> List[Tuple[str, str]]:
    s = (raw_input or "").strip()
    if not s:
        return []
    tokens: List[Tuple[str, str]] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch.isspace() or ch in (",", "，"):
            i += 1
            continue
        if ch == "(":
            tokens.append(("LPAREN", "("))
            i += 1
            continue
        if ch == ")":
            tokens.append(("RPAREN", ")"))
            i += 1
            continue
        if ch == '"':
            j = i + 1
            while j < n and s[j] != '"':
                j += 1
            val = s[i + 1 : j].strip()
            if val:
                tokens.append(("TERM", val))
            i = j + 1 if j < n else n
            continue
        j = i
        while (
            j < n
            and (not s[j].isspace())
            and s[j] not in (",", "，", "(", ")", '"')
            and not (j > i and s[j] == "#")
        ):
            j += 1
        word = s[i:j].strip()
        if word:
            up = word.upper()
            if up == "OR":
                tokens.append(("OR", "OR"))
            elif up == "AND":
                tokens.append(("AND", "AND"))
            else:
                tokens.append(("TERM", word))
        i = j
    return tokens


def parse_boolean_query_ast(raw_input: Optional[str], default_logic: str = "and") -> Optional[Dict[str, Any]]:
    tokens = tokenize_boolean_query(raw_input)
    if not tokens:
        return None
    has_explicit_or = any(k == "OR" for k, _ in tokens)
    lparen_count = sum(1 for k, _ in tokens if k == "LPAREN")
    implicit_op = "or" if (default_logic == "or" and not has_explicit_or and lparen_count <= 1) else "and"
    pos = 0
    n = len(tokens)

    def make_group(kind: str, items: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        flat: List[Dict[str, Any]] = []
        for it in items:
            if not it:
                continue
            if it["type"] == kind:
                flat.extend(it["children"])
            else:
                flat.append(it)
        if not flat:
            return None
        if len(flat) == 1:
            return flat[0]
        return {"type": kind, "children": flat}

    def parse_expr() -> Optional[Dict[str, Any]]:
        return parse_or()

    def parse_or() -> Optional[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        first = parse_and()
        if first:
            items.append(first)
        while pos < n and tokens[pos][0] == "OR":
            pos_inc()
            nxt = parse_and()
            if nxt:
                items.append(nxt)
        return make_group("or", items)

    def pos_inc():
        nonlocal pos
        pos += 1

    def parse_and() -> Optional[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        explicit_and = False
        first = parse_primary()
        if first:
            items.append(first)
        while pos < n:
            tok_kind = tokens[pos][0]
            if tok_kind in ("OR", "RPAREN"):
                break
            if tok_kind == "AND":
                explicit_and = True
                pos_inc()
                nxt = parse_primary()
                if nxt:
                    items.append(nxt)
                continue
            nxt = parse_primary()
            if nxt:
                items.append(nxt)
            else:
                break
        group_kind = "and" if explicit_and else implicit_op
        return make_group(group_kind, items)

    def parse_primary() -> Optional[Dict[str, Any]]:
        nonlocal pos
        if pos >= n:
            return None
        kind, val = tokens[pos]
        if kind == "LPAREN":
            pos += 1
            inner = parse_expr()
            if pos < n and tokens[pos][0] == "RPAREN":
                pos += 1
            return inner
        if kind == "TERM":
            pos += 1
            return {"type": "term", "value": val}
        if kind == "RPAREN":
            return None
        pos += 1
        return None

    top_parts: List[Dict[str, Any]] = []
    while pos < n:
        if tokens[pos][0] == "RPAREN":
            pos += 1
            continue
        sub = parse_expr()
        if sub:
            top_parts.append(sub)
        else:
            pos += 1
    return make_group(implicit_op, top_parts)


def compile_gallery_dl_content_expr(node: Optional[Dict[str, Any]]) -> str:
    if not node:
        return ""
    ntype = node.get("type")
    if ntype == "term":
        val = str(node.get("value") or "").lower()
        return f"({repr(val)} in (content or '').lower())" if val else ""
    children = [compile_gallery_dl_content_expr(c) for c in (node.get("children") or [])]
    children = [c for c in children if c]
    if not children:
        return ""
    if len(children) == 1:
        return children[0]
    joiner = " or " if ntype == "or" else " and "
    return f"({joiner.join(children)})"


def extract_tg_search_queries(node: Optional[Dict[str, Any]], max_queries: int = 8) -> List[str]:
    if not node:
        return []

    def expand(cur: Dict[str, Any]) -> List[List[str]]:
        ctype = cur.get("type")
        if ctype == "term":
            v = str(cur.get("value") or "").strip()
            return [[v]] if v else []
        children = cur.get("children") or []
        if ctype == "or":
            out: List[List[str]] = []
            for ch in children:
                out.extend(expand(ch))
            return out
        # and node: combine child query groups within max_queries budget
        child_groups = [expand(ch) for ch in children]
        child_groups = [cg for cg in child_groups if cg]
        if not child_groups:
            return []
        acc: List[List[str]] = [[]]
        overflowed = False
        for cg in child_groups:
            if len(acc) * len(cg) <= max_queries:
                acc = [a + b for a in acc for b in cg]
            else:
                overflowed = True
                break
        if overflowed:
            best = min(child_groups, key=len)
            if len(best) <= max_queries:
                return best
            return best[:max_queries]
        return acc

    raw_groups = expand(node)
    queries: List[str] = []
    seen = set()
    for grp in raw_groups:
        parts = []
        for t in grp:
            clean_t = t.strip()
            if clean_t and clean_t not in parts:
                parts.append(clean_t)
        q = " ".join(parts).strip()
        if q and q.lower() not in seen:
            seen.add(q.lower())
            queries.append(q)
    return queries


def eval_boolean_query_ast(text: str, node: Optional[Dict[str, Any]]) -> bool:
    if not node:
        return True
    norm = (text or "").lower()
    if not norm:
        return False

    def walk(cur: Dict[str, Any]) -> bool:
        ctype = cur.get("type")
        if ctype == "term":
            v = str(cur.get("value") or "").lower()
            return (v in norm) if v else True
        children = cur.get("children") or []
        if not children:
            return True
        if ctype == "or":
            return any(walk(c) for c in children)
        return all(walk(c) for c in children)

    return walk(node)


def split_query_terms_preserve_quotes(raw_input: Optional[str]) -> List[str]:
    tokens = tokenize_boolean_query(raw_input)
    return [val for kind, val in tokens if kind == "TERM" and val]


def parse_tg_tags(raw_input: Optional[str]) -> List[str]:
    return split_query_terms_preserve_quotes(raw_input)


def matches_tg_tags(text: str, tags: List[str], logic: str) -> bool:
    if not tags:
        return True
    norm = (text or "").lower()
    if not norm:
        return False
    if logic == "or":
        return any(t.lower() in norm for t in tags)
    return all(t.lower() in norm for t in tags)


def classify_tg_media(msg: Any) -> Tuple[Optional[str], str]:
    if not getattr(msg, "media", None):
        return None, ""
    if getattr(msg, "photo", None):
        return "photo", "jpg"
    doc = getattr(msg, "document", None)
    if doc:
        for attr in getattr(doc, "attributes", []) or []:
            if isinstance(attr, (tl_types.DocumentAttributeVideo, tl_types.DocumentAttributeAnimated)):
                return "video", "mp4"
        mime = str(getattr(doc, "mime_type", "") or "").lower()
        if mime.startswith("video/"):
            ext = mime.split("/", 1)[1] or "mp4"
            return "video", ext
        if mime.startswith("image/"):
            ext = mime.split("/", 1)[1].replace("jpeg", "jpg") or "jpg"
            return "photo", ext
        for attr in getattr(doc, "attributes", []) or []:
            if isinstance(attr, tl_types.DocumentAttributeFilename):
                fn = str(getattr(attr, "file_name", "") or "").lower()
                if fn.endswith((".mp4", ".mov", ".m4v", ".webm", ".mkv")):
                    return "video", fn.rsplit(".", 1)[1]
                if fn.endswith((".jpg", ".jpeg", ".png", ".webp")):
                    return "photo", fn.rsplit(".", 1)[1]
    return None, ""


def build_tg_filename(tpl: str, msg_id: int, num: int, ext: str, chat_title: str, sender: str, ts: int) -> str:
    dt = datetime.fromtimestamp(ts, tz=timezone.utc) if ts else datetime.now(tz=timezone.utc)
    date_str = dt.strftime("%Y%m%d")
    base = (tpl or "{msg_id}_{num}.{extension}").strip()
    safe_chat = sanitize_filename_part(chat_title)
    safe_sender = sanitize_filename_part(sender)
    out = (
        base.replace("{msg_id}", str(msg_id))
        .replace("{tweet_id}", str(msg_id))
        .replace("{num}", str(num))
        .replace("{extension}", ext)
        .replace("{chat[title]}", safe_chat)
        .replace("{chat}", safe_chat)
        .replace("{sender}", safe_sender)
        .replace("{author[name]}", safe_sender)
    )
    out = re.sub(r"\{date:[^}]+\}", date_str, out)
    out = sanitize_filename_part(out)
    if "." not in out and ext:
        out = f"{out}.{ext}"
    return out


def build_tg_msg_link(username: str, chat_id_str: str, msg_id: int) -> str:
    if username:
        return f"https://t.me/{username}/{msg_id}"
    clean_id = re.sub(r"^-100|^-", "", chat_id_str)
    return f"https://t.me/c/{clean_id}/{msg_id}" if clean_id else ""


def parse_tg_chat_target(raw: str) -> Tuple[str, Any, str]:
    cleaned = (raw or "").strip()
    if not cleaned:
        raise ValueError("请填写 Telegram 群组/频道链接、@用户名或数字 ID")
    if "/+" in cleaned or "joinchat/" in cleaned:
        return "invite", cleaned, cleaned
    m_c = re.search(r"t\.me/c/(\d+)(?:/\d+)?", cleaned, re.I)
    if m_c:
        num_id = int(f"-100{m_c.group(1)}")
        return "numeric", num_id, str(num_id)
    m_u = re.search(r"(?:https?://)?(?:t\.me|telegram\.me)/([A-Za-z0-9_]{3,})(?:/\d+)?", cleaned, re.I)
    if m_u:
        uname = m_u.group(1)
        return "username", f"@{uname}", f"@{uname}"
    if re.match(r"^-?\d+$", cleaned):
        return "numeric", int(cleaned), cleaned
    uname = cleaned if cleaned.startswith("@") else f"@{cleaned}"
    return "username", uname, uname


def scan_existing_stems(folder: Path) -> set:
    stems = set()
    if not folder.exists():
        return stems
    try:
        for entry in folder.iterdir():
            if entry.is_file() and entry.suffix.lower() in MEDIA_EXTENSIONS:
                stems.add(entry.stem.lower())
    except Exception:
        pass
    return stems


@app.on_event("startup")
async def on_startup() -> None:
    auto_sync_system_proxy()
    await tg_mgr.restore_from_disk_if_present()


# ---------------- Routes ----------------
@app.get("/", response_class=HTMLResponse)
async def serve_index():
    if not INDEX_HTML_PATH.exists():
        raise HTTPException(status_code=404, detail="index.html not found")
    return FileResponse(
        INDEX_HTML_PATH,
        media_type="text/html; charset=utf-8",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


@app.get("/api/health")
async def api_health():
    auto_sync_system_proxy()
    bin_path = find_gallery_dl_binary()
    browser_path, browser_name = find_desktop_browser()
    hist = load_history_index()
    return {
        "ok": True,
        "app_id": "x-gallery-dl-console",
        "exe_found": bool(bin_path),
        "exe_path": bin_path or "",
        "proxy": user_settings.get("proxy", ""),
        "has_proxy": bool(user_settings.get("proxy", "")),
        "proxy_mode": user_settings.get("proxy_mode", "auto"),
        "proxy_auto_synced": bool(proxy_sync_state.get("auto_synced")),
        "proxy_last_sync_at": proxy_sync_state.get("last_sync_at", ""),
        "has_token": bool(user_settings.get("auth_token", "")),
        "is_windows": sys.platform == "win32",
        "history_count": hist["total"],
        "history_path": hist["path"],
        "x_browser": {
            "browser_found": bool(browser_path),
            "browser_name": browser_name or "Chrome / Edge",
            "window_open": False,
            "cdp_alive": False,
            "mode": x_browser_state["mode"],
            "token_synced": x_browser_state["token_synced"],
            "last_sync_at": x_browser_state["last_sync_at"],
            "x_url": x_browser_state["last_x_url"],
        },
        "telegram": tg_mgr.get_status(),
    }


@app.get("/api/x-browser/status")
async def api_xbrowser_status():
    browser_path, browser_name = find_desktop_browser()
    return {
        "browser_found": bool(browser_path),
        "browser_name": browser_name or "Chrome / Edge",
        "window_open": False,
        "cdp_alive": False,
        "mode": x_browser_state["mode"],
        "token_synced": x_browser_state["token_synced"],
        "last_sync_at": x_browser_state["last_sync_at"],
        "x_url": x_browser_state["last_x_url"],
    }


@app.post("/api/x-browser/launch")
async def api_xbrowser_launch(req: Request):
    body = await req.json()
    mode = "dual_tabs" if body.get("mode") == "dual_tabs" else "split_windows"
    safe_url = validate_x_url(str(body.get("x_url") or "https://x.com"))
    x_browser_state["mode"] = mode
    x_browser_state["last_x_url"] = safe_url

    browser_path, _ = find_desktop_browser()
    if browser_path:
        try:
            subprocess.Popen([browser_path, safe_url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return {
                "ok": True,
                "fallback": False,
                "mode": mode,
                "x_url": safe_url,
                "message": "已在桌面浏览器中打开 X 页面（配合拆分视图插件可左右并排联动）。",
            }
        except Exception:
            pass
    return {
        "ok": True,
        "fallback": True,
        "mode": mode,
        "x_url": safe_url,
        "message": "请点击「在右侧 X 打开」或安装 Chrome 拆分视图插件。",
    }


@app.post("/api/x-browser/navigate")
async def api_xbrowser_navigate(req: Request):
    body = await req.json()
    safe_url = validate_x_url(str(body.get("url") or "https://x.com"))
    x_browser_state["last_x_url"] = safe_url
    return {"ok": True, "fallback": True, "url": safe_url}


@app.post("/api/x-browser/sync-token")
async def api_xbrowser_sync_token():
    has_token = bool(user_settings.get("auth_token", ""))
    return {
        "ok": True,
        "synced": has_token,
        "has_token": has_token,
        "detail": "已同步本地保存的 auth_token" if has_token else "未检测到 auth_token，请安装扩展或在「Token 与代理设置」手动填写。",
    }


@app.post("/api/x-browser/mode")
async def api_xbrowser_mode(req: Request):
    body = await req.json()
    mode = "dual_tabs" if body.get("mode") == "dual_tabs" else "split_windows"
    x_browser_state["mode"] = mode
    return {"ok": True, "mode": mode}


@app.post("/api/x-browser/extension-token")
async def api_xbrowser_extension_token(req: Request):
    body = await req.json()
    token = str(body.get("auth_token") or "").strip()
    if not token:
        return {"ok": True, "synced": False, "detail": "未收到有效 auth_token"}
    user_settings["auth_token"] = token
    save_user_settings(user_settings)
    x_browser_state["token_synced"] = True
    x_browser_state["last_sync_at"] = now_hms()
    return {"ok": True, "synced": True, "has_token": True, "last_sync_at": x_browser_state["last_sync_at"]}


def _probe_http_endpoint_sync(url: str, proxy_url: str = "", timeout_sec: float = 5.5) -> Dict[str, Any]:
    started = time.time()
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    if proxy_url and proxy_url.lower().startswith("socks"):
        curl_bin = shutil.which("curl.exe") or shutil.which("curl")
        if not curl_bin:
            return {"reachable": False, "status": 0, "latency_ms": 0, "error": "缺少 curl 以测试 SOCKS 代理"}
        try:
            proc = subprocess.run(
                [curl_bin, "-sS", "-o", "NUL" if sys.platform == "win32" else "/dev/null", "-w", "%{http_code}", "-I", "-m", str(int(timeout_sec)), "--proxy", proxy_url, "-A", ua, url],
                capture_output=True,
                text=True,
                timeout=timeout_sec + 2,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
            )
            code = int((proc.stdout or "0").strip() or "0")
            ms = int((time.time() - started) * 1000)
            return {"reachable": 200 <= code < 500, "status": code, "latency_ms": ms, "error": proc.stderr.strip() if code == 0 else ""}
        except Exception as exc:
            return {"reachable": False, "status": 0, "latency_ms": int((time.time() - started) * 1000), "error": str(exc)}

    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": ua})
    try:
        if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
            resp = opener.open(req, timeout=timeout_sec)
        else:
            resp = urllib.request.urlopen(req, timeout=timeout_sec)
        with resp:
            code = int(getattr(resp, "status", 200) or 200)
        return {"reachable": 200 <= code < 500, "status": code, "latency_ms": int((time.time() - started) * 1000), "error": ""}
    except urllib.error.HTTPError as he:
        return {"reachable": 200 <= he.code < 500, "status": he.code, "latency_ms": int((time.time() - started) * 1000), "error": ""}
    except Exception as exc:
        return {"reachable": False, "status": 0, "latency_ms": int((time.time() - started) * 1000), "error": str(exc)}


@app.post("/api/test-proxy")
async def api_test_proxy(req: Request):
    body = await req.json()
    try:
        raw_proxy = body.get("proxy") if "proxy" in body else user_settings.get("proxy", "")
        proxy_url = normalize_proxy_url(str(raw_proxy or ""))
        token_val = str(body.get("auth_token") if "auth_token" in body else user_settings.get("auth_token", "")).strip()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    x_probe, tr_probe = await asyncio.gather(
        asyncio.to_thread(_probe_http_endpoint_sync, "https://x.com", proxy_url, 5.5),
        asyncio.to_thread(_probe_http_endpoint_sync, "https://translate.googleapis.com/generate_204", proxy_url, 5.5),
    )

    if not token_val:
        token_status = "未填写 auth_token"
    elif re.fullmatch(r"[a-fA-F0-9]{32,64}", token_val):
        token_status = "auth_token 格式正常"
    elif len(token_val) >= 20:
        token_status = "auth_token 已填写"
    else:
        token_status = "auth_token 长度偏短，请确认复制完整"

    ok = bool(x_probe["reachable"] or tr_probe["reachable"])
    parts = [
        f"X 连通正常 ({x_probe['latency_ms']}ms)" if x_probe["reachable"] else f"X 连接失败 ({x_probe['error'] or '超时'})",
        f"翻译服务正常 ({tr_probe['latency_ms']}ms)" if tr_probe["reachable"] else f"翻译服务不可达 ({tr_probe['error'] or '超时'})",
        token_status,
    ]
    return {
        "ok": ok,
        "proxy": proxy_url,
        "x_reachable": x_probe["reachable"],
        "translate_reachable": tr_probe["reachable"],
        "latency_ms": x_probe["latency_ms"] if x_probe["reachable"] else tr_probe["latency_ms"],
        "token_status": token_status,
        "detail": " · ".join(parts),
    }


@app.get("/api/settings")
async def api_get_settings():
    auto_sync_system_proxy()
    return {
        **user_settings,
        "proxy_auto_synced": bool(proxy_sync_state.get("auto_synced")),
        "proxy_last_sync_at": proxy_sync_state.get("last_sync_at", ""),
    }


@app.post("/api/settings")
async def api_save_settings(req: Request):
    body = await req.json()
    try:
        auth_token = str(body.get("auth_token") or "").strip()
        proxy = normalize_proxy_url(str(body.get("proxy") or ""))
        req_mode = str(body.get("proxy_mode") or "").strip().lower()
        if req_mode in ("auto", "manual"):
            proxy_mode = req_mode
        else:
            sys_res = read_windows_system_proxy()
            proxy_mode = "auto" if (proxy and sys_res.get("enabled") and sys_res.get("proxy") == proxy) else "manual"

        user_settings["auth_token"] = auth_token
        user_settings["proxy"] = proxy
        user_settings["proxy_mode"] = proxy_mode
        save_user_settings(user_settings)
        if proxy_mode == "auto":
            auto_sync_system_proxy()
        else:
            proxy_sync_state["auto_synced"] = False
        return {
            "ok": True,
            "has_token": bool(user_settings.get("auth_token")),
            "has_proxy": bool(user_settings.get("proxy")),
            "proxy": user_settings.get("proxy", ""),
            "proxy_mode": user_settings.get("proxy_mode", "auto"),
            "proxy_auto_synced": bool(proxy_sync_state.get("auto_synced")),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/system-proxy")
async def api_system_proxy(apply: bool = Query(False)):
    if apply:
        res = auto_sync_system_proxy(force_enable_auto=True)
        return {
            "enabled": res["enabled"],
            "proxy": res["proxy"] if res["enabled"] else "",
            "detail": res["detail"],
            "applied": bool(res["synced"]),
        }
    return read_windows_system_proxy()


TRANSLATE_LANG_META: Dict[str, Dict[str, str]] = {
    "zh": {"label": "中文", "google": "zh-CN", "mymemory": "zh-CN"},
    "en": {"label": "英文", "google": "en", "mymemory": "en"},
    "ja": {"label": "日文", "google": "ja", "mymemory": "ja"},
    "ko": {"label": "韩文", "google": "ko", "mymemory": "ko"},
}
TRANSLATE_LANG_ORDER = ["zh", "en", "ja", "ko"]
TRANSLATE_CACHE_TTL_SEC = 1800.0
TRANSLATE_CACHE_MAX = 1000
_translate_cache_lock = threading.Lock()
_translate_cache: Dict[Tuple[str, str, str], Tuple[float, Dict[str, Any]]] = {}


def _load_translation_lexicon() -> Dict[str, Any]:
    exact_by_lang: Dict[str, Dict[str, List[str]]] = {}
    exact_any: Dict[str, Dict[str, List[str]]] = {}
    entries: List[Dict[str, List[str]]] = []
    lex_path = APP_DIR / "translation_lexicon.json"
    if lex_path.is_file():
        try:
            raw = json.loads(lex_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                entries = [e for e in raw if isinstance(e, dict)]
        except Exception:
            entries = []
    for entry in entries:
        for lc in TRANSLATE_LANG_ORDER:
            for item in entry.get(lc) or []:
                k = str(item or "").strip().lower()
                if not k:
                    continue
                exact_by_lang.setdefault(f"{lc}:{k}", entry)
                exact_any.setdefault(k, entry)
    return {
        "entries": entries,
        "exact_by_lang": exact_by_lang,
        "exact_any": exact_any,
    }


LEXICON = _load_translation_lexicon()

_MT_LITERAL_FIXES: Dict[str, List[Tuple[re.Pattern, str]]] = {
    "en": [
        (re.compile(r"\bblack silk\b", re.I), "black pantyhose"),
        (re.compile(r"\bwhite silk\b", re.I), "white stockings"),
        (re.compile(r"\b(?:meat|flesh)\s*silk\b", re.I), "nude pantyhose"),
        (re.compile(r"\bgray silk\b|\bgrey silk\b", re.I), "grey pantyhose"),
        (re.compile(r"\boriginal flavor\b|\boriginal taste\b", re.I), "worn"),
        (re.compile(r"\bsweat feet\b", re.I), "sweaty feet"),
        (re.compile(r"\bsmell socks\b", re.I), "sock sniffing"),
        (re.compile(r"\bsmell shoes\b", re.I), "shoe sniffing"),
        (re.compile(r"\bsmell feet\b", re.I), "foot sniffing"),
        (re.compile(r"\bfemale\s*s\b", re.I), "femdom"),
        (re.compile(r"\bmale\s*m\b", re.I), "male sub"),
        (re.compile(r"\bfoot control\b|\blove feet\b", re.I), "foot fetish"),
    ],
    "ja": [
        (re.compile(r"黒シルク"), "黒スト"),
        (re.compile(r"白シルク"), "白タイツ"),
        (re.compile(r"肉シルク"), "肌スト"),
        (re.compile(r"オリジナル味|元の味|元の風味"), "使用済み"),
        (re.compile(r"女性S"), "女王様"),
        (re.compile(r"男性M"), "M男"),
        (re.compile(r"足のコントロール|足を愛する"), "足フェチ"),
    ],
    "ko": [
        (re.compile(r"검은\s*실크|블랙\s*실크"), "검스"),
        (re.compile(r"흰\s*실크|화이트\s*실크"), "흰스"),
        (re.compile(r"살\s*실크"), "살스"),
        (re.compile(r"원래\s*맛|오리지널\s*맛"), "신던거"),
        (re.compile(r"여성\s*S"), "여왕님"),
        (re.compile(r"남성\s*M"), "마조남"),
    ],
    "zh": [],
}


def _post_process_mt_text(text: str, target_lang: str) -> str:
    out = (text or "").strip()
    if not out:
        return ""
    for pat, repl in _MT_LITERAL_FIXES.get(target_lang, []):
        out = pat.sub(repl, out)
    return re.sub(r"\s+", " ", out).strip()


def _lookup_lexicon_exact(query: str, source_lang: str) -> Optional[Dict[str, List[str]]]:
    k = query.strip().lstrip("#").strip().lower()
    if not k:
        return None
    return LEXICON["exact_by_lang"].get(f"{source_lang}:{k}") or LEXICON["exact_any"].get(k)


def detect_text_language(text: str) -> str:
    s = (text or "").strip()
    if re.search(r"[\u3040-\u30ff]", s):
        return "ja"
    if re.search(r"[\uac00-\ud7af\u1100-\u11ff]", s):
        return "ko"
    if re.search(r"[\u4e00-\u9fff]", s):
        return "zh"
    return "en"


def _http_get_json_sync(url: str, proxy_url: str = "", timeout_sec: float = 6.0) -> Any:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json, text/plain, */*",
    }
    if proxy_url and proxy_url.lower().startswith("socks"):
        curl_bin = shutil.which("curl.exe") or shutil.which("curl")
        if curl_bin:
            proc = subprocess.run(
                [curl_bin, "-sS", "-m", str(int(timeout_sec)), "--proxy", proxy_url, "-A", headers["User-Agent"], url],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_sec + 2,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return json.loads(proc.stdout)
            raise RuntimeError(proc.stderr.strip() or "SOCKS 代理请求失败")

    req = urllib.request.Request(url, headers=headers)
    if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
        with opener.open(req, timeout=timeout_sec) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _translate_single_sync(query: str, source_lang: str, target_lang: str, proxy_url: str) -> Dict[str, Any]:
    exact_hit = _lookup_lexicon_exact(query, source_lang)
    if exact_hit and (exact_hit.get(target_lang) or []):
        tlist = exact_hit[target_lang]
        return {"text": tlist[0], "provider": "lexicon"}

    cache_key = (query.strip().lower(), source_lang, target_lang)
    now = time.time()
    with _translate_cache_lock:
        cached = _translate_cache.get(cache_key)
        if cached and cached[0] > now:
            return dict(cached[1])
        if cached:
            _translate_cache.pop(cache_key, None)

    meta_tl = TRANSLATE_LANG_META[target_lang]
    meta_sl = TRANSLATE_LANG_META.get(source_lang, TRANSLATE_LANG_META["zh"])
    g_url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={meta_tl['google']}&dt=t&q={quote(query)}"

    def store_cache(res: Dict[str, Any]) -> Dict[str, Any]:
        with _translate_cache_lock:
            if len(_translate_cache) >= TRANSLATE_CACHE_MAX:
                oldest_key = next(iter(_translate_cache), None)
                if oldest_key is not None:
                    _translate_cache.pop(oldest_key, None)
            _translate_cache[cache_key] = (
                time.time() + TRANSLATE_CACHE_TTL_SEC,
                dict(res),
            )
        return res

    proxy_candidates = [proxy_url, ""] if proxy_url else [""]
    for pxy in proxy_candidates:
        try:
            data = _http_get_json_sync(g_url, pxy, timeout_sec=5.5)
            if isinstance(data, list) and data and isinstance(data[0], list):
                raw_translated = "".join(str(seg[0]) for seg in data[0] if isinstance(seg, list) and seg and seg[0]).strip()
                translated = _post_process_mt_text(raw_translated, target_lang)
                if translated:
                    return store_cache({"text": translated, "provider": "google"})
        except Exception:
            continue

    mm_sl = meta_sl["mymemory"]
    mm_tl = meta_tl["mymemory"]
    if mm_sl != mm_tl:
        mm_url = f"https://api.mymemory.translated.net/get?q={quote(query)}&langpair={quote(mm_sl + '|' + mm_tl)}"
        for pxy in (["", proxy_url] if proxy_url else [""]):
            try:
                data = _http_get_json_sync(mm_url, pxy, timeout_sec=6.0)
                if isinstance(data, dict):
                    resp_data = data.get("responseData") or {}
                    translated = _post_process_mt_text(str(resp_data.get("translatedText") or "").strip(), target_lang)
                    if translated and "MYMEMORY WARNING" not in translated.upper():
                        return store_cache({"text": translated, "provider": "mymemory"})
            except Exception:
                continue

    raise RuntimeError(f"无法翻译至{meta_tl['label']}，请检查网络连接或代理设置")


def _format_translated_token(translated: str, has_hash: bool) -> str:
    cleaned = re.sub(r"\s+", " ", (translated or "").strip()).strip('"').strip()
    if not cleaned:
        return ""
    if has_hash:
        body = cleaned.lstrip("#").strip()
        body = re.sub(r"['’`]", "", body)
        body = re.sub(r"[-–—.,!?;:/\\()\[\]{}\"“”「」『』【】（）+&~·@#]+", " ", body)
        parts = [p for p in re.split(r"\s+", body) if p]
        multi = len(parts) > 1
        camel_parts: List[str] = []
        for p in parts:
            sanitized = re.sub(r"[^\w]", "", p)
            if not sanitized:
                continue
            if multi and sanitized.isascii() and sanitized[0].isalpha():
                camel_parts.append(sanitized[0].upper() + sanitized[1:])
            else:
                camel_parts.append(sanitized)
        camel = "".join(camel_parts)
        return f"#{camel}" if camel else ""
    cleaned_kw = re.sub(r"\s+", " ", cleaned.replace('"', " ")).strip()
    if not cleaned_kw:
        return ""
    if re.search(r"\s+", cleaned_kw):
        return f'"{cleaned_kw}"'
    return cleaned_kw


@app.post("/api/translate")
async def api_translate(req: Request):
    body = await req.json()
    raw_terms_input = body.get("terms")
    raw_terms: List[str] = []

    def _push_split_terms(raw_val: str) -> None:
        s_val = str(raw_val or "").strip()
        if not s_val:
            return
        for part in re.split(r"(?<=.)(?=#)", s_val):
            p_clean = part.strip()
            if p_clean:
                raw_terms.append(p_clean)

    if isinstance(raw_terms_input, list):
        for item in raw_terms_input:
            _push_split_terms(str(item or ""))
        if len(raw_terms) > 5:
            raise HTTPException(status_code=400, detail="单次最多支持同时翻译 5 个词条")
    else:
        _push_split_terms(str(body.get("text") or ""))
        if len(raw_terms) > 5:
            raw_terms = raw_terms[:5]

    if not raw_terms:
        raise HTTPException(status_code=400, detail="请先输入要翻译的关键词")

    req_source = str(body.get("source_lang") or "").strip().lower()
    parsed_terms: List[Dict[str, Any]] = []
    for idx, raw_term in enumerate(raw_terms):
        if len(raw_term) > 120:
            raise HTTPException(status_code=400, detail="单条翻译词条请控制在 120 个字符以内")
        has_hash = raw_term.startswith("#")
        clean_query = raw_term.lstrip("#").strip().strip('"').strip()
        if not clean_query:
            raise HTTPException(status_code=400, detail="请先输入有效的关键词")
        term_sl = req_source if req_source in TRANSLATE_LANG_META else detect_text_language(clean_query)
        kw_tok = _format_translated_token(clean_query, False)
        parsed_terms.append({
            "index": idx,
            "source_text": raw_term,
            "clean_query": clean_query,
            "has_hash": has_hash,
            "source_lang": term_sl,
            "source_label": TRANSLATE_LANG_META[term_sl]["label"],
            "keyword_token": kw_tok,
            "token": kw_tok,
        })

    auto_sync_system_proxy()
    proxy_url = user_settings.get("proxy", "").strip()

    primary_source_lang = parsed_terms[0]["source_lang"]
    raw_targets = body.get("targets")
    if isinstance(raw_targets, list) and raw_targets:
        targets = []
        for t in raw_targets:
            code = str(t).strip().lower()
            if code in TRANSLATE_LANG_META and code not in targets:
                targets.append(code)
    else:
        targets = [lang for lang in TRANSLATE_LANG_ORDER if lang != primary_source_lang]

    if not targets:
        targets = [lang for lang in TRANSLATE_LANG_ORDER if lang != primary_source_lang]

    async def translate_term_item(term_info: Dict[str, Any]) -> Dict[str, Any]:
        clean_q = term_info["clean_query"]
        term_sl = term_info["source_lang"]

        async def run_one(tl: str):
            if tl == term_sl:
                kw_tok = _format_translated_token(clean_q, False)
                return {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": clean_q,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": [],
                    "provider": "source",
                    "ok": True,
                }
            try:
                res = await asyncio.to_thread(_translate_single_sync, clean_q, term_sl, tl, proxy_url)
                text_out = res["text"]
                kw_tok = _format_translated_token(text_out, False)
                return {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": text_out,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": [],
                    "provider": res.get("provider", "google"),
                    "ok": True,
                }
            except Exception as exc:
                return {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": "",
                    "token": "",
                    "keyword_token": "",
                    "alternatives": [],
                    "error": str(exc),
                    "ok": False,
                }

        term_results = await asyncio.gather(*(run_one(tl) for tl in targets))
        return {
            **term_info,
            "translations": term_results,
        }

    term_outputs = await asyncio.gather(*(translate_term_item(t) for t in parsed_terms))
    all_translations = [tr for t in term_outputs for tr in t["translations"]]
    if not any(r.get("ok") for r in all_translations):
        first_err = next((r.get("error") for r in all_translations if r.get("error")), "翻译服务暂时不可用，请检查网络或代理设置")
        raise HTTPException(status_code=502, detail=first_err)

    first_term = term_outputs[0]
    return {
        "ok": True,
        "source_text": first_term["source_text"],
        "clean_query": first_term["clean_query"],
        "has_hash": first_term["has_hash"],
        "source_lang": first_term["source_lang"],
        "source_label": first_term["source_label"],
        "translations": first_term["translations"],
        "terms": term_outputs,
    }


@app.post("/api/open-folder")
async def api_open_folder(req: Request):
    global last_output_dir
    body = await req.json()
    try:
        resolved, display_dir = resolve_local_output_dir(str(body.get("path") or "./downloads"))
        resolved.mkdir(parents=True, exist_ok=True)
        last_output_dir = resolved
        if sys.platform == "win32":
            os.startfile(str(resolved))  # type: ignore[attr-defined]
            return {"ok": True, "path": str(resolved), "message": "已在 Windows 资源管理器中打开保存目录"}
        return {"ok": True, "path": str(resolved), "message": "已确认本地保存目录"}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/run")
async def api_run_x(req: Request):
    global last_output_dir
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    bin_path = find_gallery_dl_binary()
    if not bin_path:
        raise HTTPException(status_code=400, detail="未找到 gallery-dl.exe，请将 gallery-dl.exe 放到本程序同级目录或系统 PATH 中。")

    auto_sync_system_proxy()
    payload = await req.json()
    try:
        urls = resolve_target_urls(payload)
        resolved_dir, _ = resolve_local_output_dir(payload.get("output_dir"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    resolved_dir.mkdir(parents=True, exist_ok=True)
    last_output_dir = resolved_dir

    use_archive = bool(payload.get("use_archive", True))
    skip_by_name = bool(payload.get("skip_existing_by_name", True))
    no_skip = bool(payload.get("no_skip", False))
    hist = load_history_index()
    folder_idx = scan_folder_media_index(resolved_dir) if skip_by_name else {"count": 0, "stems": set(), "x_pair_keys": set(), "x_tweet_ids": set()}
    merged_pairs: set = set()
    merged_ids: set = set()
    if (use_archive or skip_by_name) and not no_skip:
        merged_pairs.update(hist["x_pair_keys"])
        merged_ids.update(hist["x_tweet_ids"])
    if skip_by_name and not no_skip:
        merged_pairs.update(folder_idx["x_pair_keys"])
        merged_ids.update(folder_idx["x_tweet_ids"])

    cfg = build_twitter_config(
        payload,
        user_settings,
        {"x_pair_keys": merged_pairs, "x_tweet_ids": merged_ids},
    )
    tmp_dir = Path(tempfile.mkdtemp(prefix="gdl-run-"))
    cfg_path = tmp_dir / "runtime_config.json"
    cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")

    cmd = build_cli_args(bin_path, payload, user_settings, urls, str(resolved_dir))
    display_cmd = " ".join(cmd)
    if "runtime_config.json" in cmd:
        cmd[cmd.index("runtime_config.json")] = str(cfg_path)
    if "runtime_urls.txt" in cmd:
        urls_path = tmp_dir / "runtime_urls.txt"
        urls_path.write_text("\n".join(urls) + "\n", encoding="utf-8")
        cmd[cmd.index("runtime_urls.txt")] = str(urls_path)

    pre_logs: List[str] = []
    if (use_archive or skip_by_name) and not no_skip:
        extra = f"与保存目录已有媒体（{folder_idx['count']} 个）" if skip_by_name else ""
        pre_logs.append(f"已加载全局去重文本（{hist['total']} 条记录）{extra}，命中将自动跳过。")

    task_type = "simulate" if payload.get("simulate") else "download"
    is_sim = bool(payload.get("simulate"))
    task_manager.start_subprocess(
        cmd,
        task_type,
        is_sim,
        display_cmd,
        tmp_dir,
        pre_logs=pre_logs,
        on_downloaded_line=(record_x_download_line if (not is_sim and use_archive) else None),
    )
    return {"ok": True, "task_type": task_type, "command": display_cmd}


@app.post("/api/update-core")
async def api_update_core():
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    bin_path = find_gallery_dl_binary()
    if not bin_path:
        raise HTTPException(status_code=400, detail="未找到 gallery-dl.exe，请先下载 gallery-dl.exe 放到同级目录。")
    auto_sync_system_proxy()
    cmd = [bin_path, "-U"]
    if user_settings.get("proxy", "").strip():
        cmd.extend(["--proxy", normalize_proxy_url(user_settings["proxy"])])
    task_manager.start_subprocess(cmd, "update", False, " ".join(cmd))
    return {"ok": True, "task_type": "update", "command": " ".join(cmd)}


@app.post("/api/stop")
async def api_stop():
    return {"ok": True, "stopped": task_manager.stop()}


@app.get("/api/status")
async def api_status(offset: int = Query(0, ge=0)):
    return task_manager.get_status(offset)


@app.post("/api/pick-folder")
async def api_pick_folder():
    if sys.platform != "win32":
        return {
            "ok": False,
            "unsupported": True,
            "detail": "非 Windows 环境不支持原生目录选择器，请直接在输入框中填写目录路径。",
        }

    def _run_picker() -> str:
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$dlg.Description = '选择媒体保存目录'; "
            "$dlg.ShowNewFolderButton = $true; "
            "if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }"
        )
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return (proc.stdout or "").strip()

    try:
        picked = await asyncio.to_thread(_run_picker)
        if not picked:
            return {"ok": True, "cancelled": True, "path": ""}
        return {"ok": True, "cancelled": False, "path": picked}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


def _resolve_downloads_browse_root(custom_dir: str) -> Path:
    if custom_dir.strip():
        resolved, _ = resolve_local_output_dir(custom_dir.strip())
        return resolved
    return last_output_dir.resolve()


@app.get("/api/downloads/list")
async def api_downloads_list(dir: str = Query("")):
    try:
        root = _resolve_downloads_browse_root(dir)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not root.exists():
        return {"ok": True, "root": str(root), "files": []}
    items: List[Tuple[float, Dict[str, Any]]] = []
    for p in root.rglob("*"):
        if not p.is_file() or p.name in ("tg_archive.json", "archive.sqlite3"):
            continue
        try:
            st = p.stat()
        except Exception:
            continue
        rel = p.relative_to(root).as_posix()
        ext = p.suffix.lower()
        kind = "other"
        if ext in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
            kind = "image"
        elif ext in (".mp4", ".mov", ".m4v", ".webm"):
            kind = "video"
        elif ext == ".txt":
            kind = "text"
        elif ext == ".json":
            kind = "json"
        items.append((st.st_mtime, {"name": p.name, "relPath": rel, "size": st.st_size, "kind": kind}))
    items.sort(key=lambda pair: pair[0], reverse=True)
    return {"ok": True, "root": str(root), "files": [pair[1] for pair in items[:300]]}


def _resolve_safe_download_target(path: str, custom_dir: str) -> Path:
    if not path or "\x00" in path:
        raise HTTPException(status_code=400, detail="非法文件路径")
    cleaned = path.replace("\\", "/").lstrip("/")
    root = _resolve_downloads_browse_root(custom_dir)
    target = (root / cleaned).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise HTTPException(status_code=400, detail="非法文件路径")
    if not target.is_file() or target.is_symlink():
        raise HTTPException(status_code=404, detail="文件不存在")
    return target


@app.get("/api/downloads/preview")
async def api_downloads_preview(path: str = Query(""), dir: str = Query("")):
    target = _resolve_safe_download_target(path, dir)
    max_bytes = 64 * 1024
    raw = target.read_bytes()
    truncated = len(raw) > max_bytes
    content = raw[:max_bytes].decode("utf-8", errors="replace")
    return {
        "ok": True,
        "name": target.name,
        "size": len(raw),
        "truncated": truncated,
        "content": content,
    }


@app.post("/api/downloads/reveal")
async def api_downloads_reveal(req: Request):
    body = await req.json()
    target = _resolve_safe_download_target(str(body.get("path") or ""), str(body.get("dir") or ""))
    if sys.platform == "win32":
        subprocess.Popen(["explorer.exe", f"/select,{target}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "opened": True, "message": "已在资源管理器中定位该文件"}
    return {"ok": True, "opened": False, "message": "仅支持在 Windows 本地定位文件"}


@app.post("/api/downloads/delete")
async def api_downloads_delete(req: Request):
    body = await req.json()
    rel_path = str(body.get("path") or "")
    custom_dir = str(body.get("dir") or "")
    target = _resolve_safe_download_target(rel_path, custom_dir)
    try:
        target.unlink()
        return {"ok": True, "deleted": rel_path, "message": "已删除文件"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"删除文件失败: {exc}")


@app.get("/api/downloads/file")
async def api_downloads_file(path: str = Query(""), dir: str = Query(""), inline: str = Query("0")):
    target = _resolve_safe_download_target(path, dir)
    safe_inline_exts = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".mp4", ".mov", ".m4v", ".webm", ".txt", ".json"}
    if inline == "1" and target.suffix.lower() in safe_inline_exts:
        return FileResponse(target, headers={"X-Content-Type-Options": "nosniff"})
    return FileResponse(target, filename=target.name, headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/history")
async def api_history_list(q: str = Query("")):
    data = load_history_index()
    entries = data["entries"]
    ql = q.strip().lower()
    if ql:
        entries = [
            e for e in entries
            if ql in e["filename"].lower() or ql in e["platformId"].lower() or ql in e["url"].lower()
        ]
    return {
        "ok": True,
        "total": data["total"],
        "path": data["path"],
        "entries": list(reversed(entries))[:500],
    }


@app.post("/api/history/delete")
async def api_history_delete(req: Request):
    body = await req.json()
    res = delete_history_entry(
        line_index=body.get("lineIndex") if isinstance(body.get("lineIndex"), int) else None,
        raw=body.get("raw") if isinstance(body.get("raw"), str) else None,
        clear_all=bool(body.get("clearAll")),
    )
    return {"ok": True, **res}


@app.post("/api/history/open")
async def api_history_open():
    with _history_lock:
        if not HISTORY_TXT_PATH.exists():
            HISTORY_TXT_PATH.write_text(f"{HISTORY_HEADER}\n", encoding="utf-8")
    if sys.platform == "win32":
        try:
            subprocess.Popen(["notepad.exe", str(HISTORY_TXT_PATH)])
        except Exception:
            os.startfile(str(HISTORY_TXT_PATH))  # type: ignore[attr-defined]
        return {"ok": True, "opened": True, "path": str(HISTORY_TXT_PATH), "message": "已在记事本中打开 downloaded_history.txt"}
    return {"ok": True, "opened": False, "path": str(HISTORY_TXT_PATH), "message": "请点击右侧「管理去重记录」直接查看或删条。"}


# ---------------- Telegram Routes ----------------
@app.get("/api/tg/status")
async def api_tg_status():
    return tg_mgr.get_status()


@app.post("/api/tg/auth/send-code")
async def api_tg_send_code(req: Request):
    body = await req.json()
    try:
        return await tg_mgr.send_code(body.get("api_id"), str(body.get("api_hash") or ""), str(body.get("phone_number") or ""))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/tg/auth/verify-code")
async def api_tg_verify_code(req: Request):
    body = await req.json()
    try:
        return await tg_mgr.verify_code(str(body.get("code") or ""))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/tg/auth/verify-password")
async def api_tg_verify_password(req: Request):
    body = await req.json()
    try:
        return await tg_mgr.verify_password(str(body.get("password") or ""))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/tg/auth/logout")
async def api_tg_logout():
    await tg_mgr.logout()
    return {"ok": True, "status": tg_mgr.get_status()}


@app.get("/api/tg/dialogs")
async def api_tg_dialogs(refresh: str = Query("0")):
    if tg_mgr.stage != "authorized":
        return {"ok": True, "dialogs": [], "folders": [], "authorized": False}
    try:
        if refresh == "1" or not tg_mgr.dialogs:
            await tg_mgr.refresh_dialogs()
        return {"ok": True, "dialogs": tg_mgr.dialogs, "folders": tg_mgr.folders, "authorized": True}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/tg/run")
async def api_tg_run(req: Request):
    global last_output_dir
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    if not TELETHON_AVAILABLE:
        raise HTTPException(status_code=400, detail="未安装 Telethon 库，请运行 pip install -r requirements.txt")

    payload = await req.json()
    source_mode = payload.get("source_mode") or "dialog"
    raw_dialog_id = str(payload.get("dialog_id") or "").strip()
    dialog_scope = (
        "single"
        if source_mode == "link"
        else "all_chats"
        if (payload.get("dialog_scope") == "all_chats" or raw_dialog_id == "__ALL__")
        else "folder"
        if (payload.get("dialog_scope") == "folder" or raw_dialog_id.startswith("__FOLDER__:"))
        else "single"
    )
    type_filter = payload.get("type_filter") if payload.get("type_filter") in ("group", "channel") else "all"
    raw_tags_input = str(payload.get("tags_input") or "").strip()
    tags = parse_tg_tags(raw_tags_input)
    tag_logic = "or" if payload.get("tag_logic") == "or" else "and"
    tag_ast = parse_boolean_query_ast(raw_tags_input, tag_logic)
    tg_search_queries = extract_tg_search_queries(tag_ast) if tag_ast else []
    media_type = payload.get("media_type") if payload.get("media_type") in ("photos", "videos") else "all"

    limit_raw = payload.get("message_limit", 200)
    try:
        limit_num = int(limit_raw)
    except Exception:
        limit_num = 200
    message_limit = 0 if limit_num == 0 else min(max(limit_num, 1), 50000) if limit_num > 0 else 200
    iter_limit = None if message_limit == 0 else message_limit

    simulate = bool(payload.get("simulate"))
    folder_mode = "chat" if payload.get("folder_mode") == "chat" else "flat"
    caption_mode = payload.get("caption_mode") if payload.get("caption_mode") in ("none", "json") else "txt"
    use_archive = bool(payload.get("use_archive", True))
    skip_by_name = bool(payload.get("skip_existing_by_name", True))
    filename_tpl = str(payload.get("filename_template") or "").strip() or "{msg_id}_{num}.{extension}"

    resolved_dir, display_dir = resolve_local_output_dir(payload.get("output_dir"))
    last_output_dir = resolved_dir

    if tg_mgr.stage != "authorized" or not tg_mgr.client:
        raise HTTPException(status_code=400, detail="尚未登录 Telegram 账号：请先点击上方「Telegram 登录」授权后再执行。")

    target_label = ""
    target_query: Any = ""
    target_dialog_ids: List[str] = []

    if source_mode == "dialog":
        if dialog_scope == "all_chats":
            if not tg_mgr.dialogs and not simulate and not tags:
                try:
                    await tg_mgr.refresh_dialogs()
                except Exception:
                    pass
            target_label = "全部已加群组与频道（我的聊天）"
            target_dialog_ids = [
                d["id"]
                for d in tg_mgr.dialogs
                if (type_filter == "all")
                or (type_filter == "group" and d["type"] in ("group", "supergroup"))
                or (type_filter == "channel" and d["type"] == "channel")
            ]
            if not simulate and not tags and not target_dialog_ids:
                raise HTTPException(status_code=400, detail="群组列表尚未加载或暂无符合条件的群组，请先点击「刷新群组列表」后再试")
        elif dialog_scope == "folder":
            folder_id = str(payload.get("folder_id") or raw_dialog_id.replace("__FOLDER__:", "")).strip()
            matched_f = next((f for f in tg_mgr.folders if f["id"] == folder_id), None)
            raw_ids = matched_f["dialogIds"] if matched_f else [str(x).strip() for x in (payload.get("folder_dialog_ids") or []) if str(x).strip()]
            dlg_map = {d["id"]: d for d in tg_mgr.dialogs}
            target_dialog_ids = [
                did
                for did in raw_ids
                if did not in dlg_map
                or type_filter == "all"
                or (type_filter == "group" and dlg_map[did]["type"] in ("group", "supergroup"))
                or (type_filter == "channel" and dlg_map[did]["type"] == "channel")
            ]
            target_label = f"文件夹「{(matched_f['title'] if matched_f else payload.get('folder_title')) or '自定义文件夹'}」"
            if not target_dialog_ids:
                raise HTTPException(status_code=400, detail="该文件夹内暂无符合条件的已加群组或频道")
        else:
            if not raw_dialog_id:
                raise HTTPException(status_code=400, detail="请先选择「全部已加群组」或文件夹中的具体群组/频道")
            matched_d = next((d for d in tg_mgr.dialogs if d["id"] == raw_dialog_id), None)
            target_query = int(raw_dialog_id) if re.match(r"^-?\d+$", raw_dialog_id) else raw_dialog_id
            target_label = f"@{matched_d['username']}" if matched_d and matched_d.get("username") else (matched_d["title"] if matched_d else raw_dialog_id)
    else:
        kind, target_val, disp = parse_tg_chat_target(str(payload.get("chat_link") or ""))
        if kind == "invite":
            raise HTTPException(status_code=400, detail="私有邀请链接请先在 Telegram 客户端加入该群组，再从「已加群组列表」中选择")
        target_query = target_val
        target_label = disp

    header_cmd = f'telegram-dl --target "{target_label}" --media {media_type} --tags "{raw_tags_input or "ALL"}" --limit {"all" if message_limit == 0 else message_limit}{" --simulate" if simulate else ""}'

    async def tg_runner(stop_ev: threading.Event):
        client = tg_mgr.client
        assert client is not None
        if not client.is_connected():
            task_manager.append_log("正在恢复 Telegram 连接...")
            await client.connect()

        global_hist = load_history_index()
        root_folder_media = scan_folder_media_index(resolved_dir) if skip_by_name else {"count": 0}
        if use_archive or skip_by_name:
            extra_m = f"与保存目录已有媒体（{root_folder_media['count']} 个）" if skip_by_name else ""
            task_manager.append_log(f"已加载全局去重文本（{global_hist['total']} 条记录）{extra_m}，命中将自动跳过。", "info")

        if media_type == "photos":
            tl_filter = tl_types.InputMessagesFilterPhotos()
        elif media_type == "videos":
            tl_filter = tl_types.InputMessagesFilterVideo()
        else:
            tl_filter = tl_types.InputMessagesFilterPhotoVideo()

        limit_desc = "不限数量" if message_limit == 0 else f"最多获取 {message_limit} 条"
        collected: Dict[str, Dict[str, Any]] = {}
        album_captions: Dict[str, str] = {}

        async def scan_entity(entity: Any, chat_id_str: str, chat_title: str, chat_username: str, per_limit: Optional[int]):
            local_by_id: Dict[int, Any] = {}
            anchors: List[Tuple[int, str]] = []

            def rec(m: Any):
                mid = int(m.id)
                if mid not in local_by_id:
                    local_by_id[mid] = m
                mtxt = str(m.message or "").strip()
                gid = getattr(m, "grouped_id", None)
                if gid is not None:
                    gid_key = f"{chat_id_str}_{gid}"
                    if mtxt and gid_key not in album_captions:
                        album_captions[gid_key] = mtxt
                    if tags:
                        anchors.append((mid, gid_key))

            if tags:
                queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                for q in queries:
                    if stop_ev.is_set():
                        break
                    q_count = 0
                    async for m in client.iter_messages(entity, limit=per_limit, search=q, filter=tl_filter):
                        if stop_ev.is_set():
                            break
                        rec(m)
                        q_count += 1
                        if per_limit and q_count >= per_limit:
                            break
                if not stop_ev.is_set() and anchors:
                    matched_gids = {g for _, g in anchors}
                    cand_ids = sorted({mid + d for mid, _ in anchors for d in range(-9, 10) if mid + d > 0 and (mid + d) not in local_by_id})
                    for i in range(0, len(cand_ids), 100):
                        if stop_ev.is_set():
                            break
                        try:
                            sibs = await client.get_messages(entity, ids=cand_ids[i : i + 100])
                            for sib in sibs:
                                if not sib or getattr(sib, "grouped_id", None) is None:
                                    continue
                                sgid_key = f"{chat_id_str}_{sib.grouped_id}"
                                if sgid_key not in matched_gids:
                                    continue
                                sid = int(sib.id)
                                if sid not in local_by_id:
                                    local_by_id[sid] = sib
                                    stxt = str(sib.message or "").strip()
                                    if stxt and sgid_key not in album_captions:
                                        album_captions[sgid_key] = stxt
                        except Exception:
                            pass
            else:
                async for m in client.iter_messages(entity, limit=per_limit, filter=tl_filter):
                    if stop_ev.is_set():
                        break
                    rec(m)

            for mid in sorted(local_by_id.keys(), reverse=True):
                ukey = f"{chat_id_str}_{mid}"
                if ukey not in collected:
                    collected[ukey] = {
                        "msg": local_by_id[mid],
                        "chatIdStr": chat_id_str,
                        "chatTitle": chat_title,
                        "chatUsername": chat_username,
                    }

        if source_mode == "dialog" and dialog_scope == "all_chats":
            if tags:
                queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                task_manager.append_log(f"正在通过 Telegram「我的聊天」全局检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}）...")
                global_anchors: List[Tuple[Any, str, int, str, str, str]] = []
                for q in queries:
                    if stop_ev.is_set():
                        break
                    q_count = 0
                    async for m in client.iter_messages(None, limit=iter_limit, search=q, filter=tl_filter):
                        if stop_ev.is_set():
                            break
                        if not m.is_group and not m.is_channel:
                            continue
                        is_broadcast = bool(m.is_channel and not m.is_group)
                        if type_filter == "group" and is_broadcast:
                            continue
                        if type_filter == "channel" and not is_broadcast:
                            continue
                        chat_obj = getattr(m, "chat", None)
                        cid = str(getattr(m, "chat_id", None) or getattr(chat_obj, "id", "") or "")
                        if not cid:
                            continue
                        dlg_meta = next((d for d in tg_mgr.dialogs if d["id"] == cid), None)
                        ctitle = str(getattr(chat_obj, "title", None) or (dlg_meta["title"] if dlg_meta else "") or getattr(chat_obj, "username", None) or cid)
                        cuser = str(getattr(chat_obj, "username", None) or (dlg_meta["username"] if dlg_meta else "") or "")
                        ukey = f"{cid}_{m.id}"
                        if ukey not in collected:
                            collected[ukey] = {"msg": m, "chatIdStr": cid, "chatTitle": ctitle, "chatUsername": cuser}
                        q_count += 1
                        gid = getattr(m, "grouped_id", None)
                        if gid is not None:
                            gkey = f"{cid}_{gid}"
                            mtxt = str(m.message or "").strip()
                            if mtxt and gkey not in album_captions:
                                album_captions[gkey] = mtxt
                            peer_ent = getattr(m, "input_chat", None) or tg_mgr.entity_map.get(cid)
                            if peer_ent:
                                global_anchors.append((peer_ent, cid, int(m.id), gkey, ctitle, cuser))
                        if message_limit > 0 and q_count >= message_limit:
                            break

                if not stop_ev.is_set() and global_anchors:
                    by_chat: Dict[str, List[Tuple[Any, str, int, str, str, str]]] = {}
                    for a in global_anchors:
                        by_chat.setdefault(a[1], []).append(a)
                    for cid, anchs in by_chat.items():
                        if stop_ev.is_set():
                            break
                        mgids = {a[3] for a in anchs}
                        cids = sorted({a[2] + d for a in anchs for d in range(-9, 10) if a[2] + d > 0 and f"{cid}_{a[2] + d}" not in collected})
                        ref_ent, _, _, _, ref_title, ref_user = anchs[0]
                        for i in range(0, len(cids), 100):
                            if stop_ev.is_set():
                                break
                            try:
                                sibs = await client.get_messages(ref_ent, ids=cids[i : i + 100])
                                for sib in sibs:
                                    if not sib or getattr(sib, "grouped_id", None) is None:
                                        continue
                                    sgkey = f"{cid}_{sib.grouped_id}"
                                    if sgkey not in mgids:
                                        continue
                                    skey = f"{cid}_{sib.id}"
                                    if skey not in collected:
                                        collected[skey] = {"msg": sib, "chatIdStr": cid, "chatTitle": ref_title, "chatUsername": ref_user}
                                        stxt = str(sib.message or "").strip()
                                        if stxt and sgkey not in album_captions:
                                            album_captions[sgkey] = stxt
                            except Exception:
                                pass
            else:
                task_manager.append_log(f"未填写标签：开始遍历已加群组与频道（共 {len(target_dialog_ids)} 个对话，{limit_desc}）...")
                for did in target_dialog_ids:
                    if stop_ev.is_set() or (message_limit > 0 and len(collected) >= message_limit):
                        break
                    rem = (message_limit - len(collected)) if message_limit > 0 else None
                    dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                    ent = tg_mgr.entity_map.get(did) or await client.get_entity(int(did) if re.match(r"^-?\d+$", did) else did)
                    await scan_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem)
        elif source_mode == "dialog" and dialog_scope == "folder":
            task_manager.append_log(f"正在检索{target_label}内的 {len(target_dialog_ids)} 个群组/频道（{limit_desc}）...")
            for did in target_dialog_ids:
                if stop_ev.is_set() or (message_limit > 0 and len(collected) >= message_limit):
                    break
                rem = (message_limit - len(collected)) if message_limit > 0 else None
                dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                try:
                    ent = tg_mgr.entity_map.get(did) or await client.get_entity(int(did) if re.match(r"^-?\d+$", did) else did)
                    await scan_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem)
                except Exception as exc:
                    task_manager.append_log(f"[警告] 读取群组「{dlg['title'] if dlg else did}」失败: {exc}", "warn")
        else:
            task_manager.append_log(f"正在定位目标对话: {target_label} ...")
            ent = tg_mgr.entity_map.get(str(target_query)) if source_mode == "dialog" else None
            if ent is None:
                ent = await client.get_entity(target_query)
            cid = str(getattr(ent, "id", target_query))
            ctitle = str(getattr(ent, "title", None) or getattr(ent, "username", None) or target_label)
            cuser = str(getattr(ent, "username", None) or "")
            if tags:
                task_manager.append_log(f"正在通过 Telegram「看此聊天」服务端检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}）...")
            else:
                task_manager.append_log(f"开始拉取群组「{ctitle}」最新媒体消息（{limit_desc}）...")
            await scan_entity(ent, cid, ctitle, cuser, iter_limit)

        sorted_items = sorted(collected.values(), key=lambda it: (int(getattr(it["msg"], "date", None).timestamp() if getattr(it["msg"], "date", None) else 0), int(it["msg"].id)), reverse=True)
        if not stop_ev.is_set() and tags:
            task_manager.append_log(f"服务端直搜完成，共命中 {len(sorted_items)} 条候选媒体消息。", "info")

        archive_cache: Dict[Path, Tuple[Path, set]] = {}
        stems_cache: Dict[Path, set] = {}
        saved_count = 0

        for item in sorted_items:
            if stop_ev.is_set():
                break
            msg = item["msg"]
            cid = item["chatIdStr"]
            ctitle = item["chatTitle"]
            cuser = item["chatUsername"]

            own_text = str(msg.message or "")
            gid = getattr(msg, "grouped_id", None)
            gkey = f"{cid}_{gid}" if gid is not None else ""
            text = own_text if own_text.strip() else (album_captions.get(gkey, "") if gkey else "")
            if not (eval_boolean_query_ast(text, tag_ast) if tag_ast else matches_tg_tags(text, tags, tag_logic)):
                continue

            kind, ext = classify_tg_media(msg)
            if not kind:
                continue
            if media_type == "photos" and kind != "photo":
                continue
            if media_type == "videos" and kind != "video":
                continue

            target_save_dir = (resolved_dir / "telegram" / sanitize_filename_part(ctitle)) if folder_mode == "chat" else resolved_dir
            if not simulate:
                target_save_dir.mkdir(parents=True, exist_ok=True)

            if target_save_dir not in archive_cache:
                af = target_save_dir / "tg_archive.json"
                archive_cache[target_save_dir] = (af, set())
            af_path, arch_keys = archive_cache[target_save_dir]

            if target_save_dir not in stems_cache:
                stems_cache[target_save_dir] = scan_existing_stems(target_save_dir) if skip_by_name else set()
            existing_stems = stems_cache[target_save_dir]

            mid = int(msg.id)
            akey = f"{cid}_{mid}"
            murl = build_tg_msg_link(cuser, cid, mid)
            check_global_hist = use_archive or skip_by_name

            if check_global_hist and (akey in global_hist["tg_keys"] or akey in arch_keys):
                task_manager.append_log(f"# 消息 #{mid} 命中全局去重文本，跳过 {murl}", "skip", "skipped")
                continue

            sender_label = str(getattr(msg, "sender_id", None) or cuser or ctitle)
            ts = int(msg.date.timestamp()) if getattr(msg, "date", None) else 0
            fname = build_tg_filename(filename_tpl, mid, 1, ext, ctitle, sender_label, ts)
            fstem = Path(fname).stem.lower()

            if check_global_hist and fstem in global_hist["stems"]:
                task_manager.append_log(f"# {fname} 命中全局去重文本同名记录，跳过 {murl}", "skip", "skipped")
                continue

            if skip_by_name and fstem in existing_stems:
                task_manager.append_log(f"# {fname} 在当前保存目录已存在，跳过 {murl}", "skip", "skipped")
                continue

            disp_out = f"{display_dir}/telegram/{sanitize_filename_part(ctitle)}/{fname}" if folder_mode == "chat" else f"{display_dir}/{fname}"
            if simulate:
                klabel = "照片" if kind == "photo" else "视频"
                task_manager.append_log(f"# [命中{klabel}] [{ctitle}] {murl or f'#{mid}'} -> {disp_out}", "simulate", "downloaded")
                continue

            try:
                try:
                    data_bytes = await client.download_media(msg, file=bytes)
                except FloodWaitError as fw:
                    wait_sec = int(getattr(fw, "seconds", 0) or 0)
                    if wait_sec > 0 and wait_sec <= 30 and not stop_ev.is_set():
                        task_manager.append_log(f"[限流保护] Telegram 要求等待 {wait_sec} 秒后继续消息 #{mid}...", "warn")
                        await asyncio.sleep(wait_sec + 1)
                        data_bytes = await client.download_media(msg, file=bytes)
                    else:
                        raise
                if stop_ev.is_set():
                    break
                if not data_bytes:
                    task_manager.append_log(f"[警告] 消息 #{mid} 未返回有效媒体数据，跳过", "warn")
                    continue
                dest = (target_save_dir / fname).resolve()
                dest.write_bytes(data_bytes)
                existing_stems.add(fstem)

                rel_p = dest.relative_to(resolved_dir).as_posix()
                task_manager.add_artifact(
                    {
                        "name": fname,
                        "relPath": rel_p,
                        "size": len(data_bytes),
                        "kind": "image" if kind == "photo" else "video",
                    }
                )

                if caption_mode == "txt":
                    txt_path = target_save_dir / f"{fstem}.txt"
                    date_iso = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat() if ts else ""
                    txt_body = f"群组: {ctitle}\n消息ID: {mid}\n时间: {date_iso}\n链接: {murl}\n\n{text}"
                    txt_path.write_text(txt_body, encoding="utf-8")
                    task_manager.add_artifact(
                        {
                            "name": txt_path.name,
                            "relPath": txt_path.relative_to(resolved_dir).as_posix(),
                            "size": len(txt_body.encode("utf-8")),
                            "kind": "text",
                        }
                    )
                elif caption_mode == "json":
                    json_path = target_save_dir / f"{fstem}.json"
                    json_body = json.dumps(
                        {
                            "chat_id": cid,
                            "chat_title": ctitle,
                            "chat_username": cuser,
                            "message_id": mid,
                            "date": ts,
                            "link": murl,
                            "media_kind": kind,
                            "text": text,
                        },
                        ensure_ascii=False,
                        indent=2,
                    )
                    json_path.write_text(json_body, encoding="utf-8")
                    task_manager.add_artifact(
                        {
                            "name": json_path.name,
                            "relPath": json_path.relative_to(resolved_dir).as_posix(),
                            "size": len(json_body.encode("utf-8")),
                            "kind": "json",
                        }
                    )

                if use_archive:
                    arch_keys.add(akey)
                    global_hist["tg_keys"].add(akey)
                    global_hist["stems"].add(fstem)
                    append_history_entry(fname, f"tg:{akey}", murl)

                saved_count += 1
                task_manager.append_log(f"{disp_out}{f' (来源: {murl})' if murl else ''}", "success", "downloaded")
            except Exception as dl_err:
                task_manager.append_log(f"[错误] 下载消息 #{mid} 失败: {dl_err}", "error", "errors")

        if not stop_ev.is_set():
            task_manager.append_log(
                f"任务结束，共处理 {len(sorted_items)} 条媒体消息，成功保存 {saved_count} 个文件到 {resolved_dir}。",
                "info",
            )

    task_manager.start_async("simulate" if simulate else "download", "telegram", header_cmd, tg_runner)
    return {"ok": True, "task_type": "simulate" if simulate else "download", "command": header_cmd}


if __name__ == "__main__":
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=PORT,
        log_level="warning",
        log_config=None if not sys.stderr.isatty() else uvicorn.config.LOGGING_CONFIG,
    )
