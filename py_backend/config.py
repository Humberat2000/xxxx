import ipaddress
import json
import os
import re
import socket
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlparse

try:
    import socks as pysocks  # type: ignore
except Exception:
    pysocks = None

APP_DIR = Path(__file__).resolve().parent.parent
DIST_DIR = APP_DIR / "dist"
INDEX_HTML_PATH = APP_DIR / "index.html"

IS_CLOUD_SANDBOX = (
    sys.platform != "win32" and (Path("/.aistudio").exists() or bool(os.environ.get("K_SERVICE")))
)
SANDBOX_ROOT = Path("/tmp/gdl-downloads")

DEFAULT_GROK_API_BASE = "https://fuelapi.top/v1"
DEFAULT_GROK_MODEL = "grok-4.5"


def get_runtime_root() -> Path:
    if IS_CLOUD_SANDBOX:
        SANDBOX_ROOT.mkdir(parents=True, exist_ok=True)
        return SANDBOX_ROOT
    return APP_DIR


DB_PATH = get_runtime_root() / "console_data.sqlite3"
SETTINGS_PATH = APP_DIR / "user_settings.json"
TG_SESSION_PATH = APP_DIR / "tg_session.json"
HISTORY_TXT_PATH = get_runtime_root() / "downloaded_history.txt"
HISTORY_HEADER = "# 全局下载去重台账 | 格式: 文件名 | 平台:ID | 来源链接 | 时间"

MEDIA_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp", ".gif",
    ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".ts", ".flv", ".wmv",
}
DEFAULT_SIZES = ["orig", "4096x4096", "large", "medium"]
PORT = int(os.environ.get("PORT", "8765"))


def now_hms() -> str:
    return datetime.now().strftime("%H:%M:%S")


def now_timestamp() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def mask_secret_key(raw_key: str) -> str:
    val = str(raw_key or "").strip()
    if not val:
        return ""
    if len(val) <= 8:
        return "•" * len(val)
    return f"{val[:4]}{'•' * min(12, max(4, len(val) - 8))}{val[-4:]}"


def _is_disallowed_api_host(hostname: str) -> bool:
    host = (hostname or "").strip().lower().rstrip(".")
    if not host:
        return True
    if host in {"localhost", "metadata.google.internal", "metadata"} or host.endswith(".localhost") or host.endswith(".local"):
        return True
    try:
        ip_obj = ipaddress.ip_address(host)
        return (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        )
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr.split("%", 1)[0])
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
                or ip_obj.is_unspecified
            ):
                return True
    except Exception:
        # Allow domain resolution failures here (e.g. offline/proxy-only environments) as long as hostname itself isn't a blocked IP/local host.
        pass
    return False


def normalize_grok_api_base(raw_base: str) -> str:
    val = (raw_base or "").strip()
    if not val:
        return DEFAULT_GROK_API_BASE
    if val.startswith("-"):
        raise ValueError("API 地址格式无效")
    if "://" not in val:
        val = f"https://{val}"
    parsed = urlparse(val)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError("API 地址仅支持 http:// 或 https:// 协议，示例：https://fuelapi.top/v1")
    if parsed.username or parsed.password:
        raise ValueError("API 地址中请勿包含用户名或密码")
    if _is_disallowed_api_host(parsed.hostname):
        raise ValueError("API 地址不支持内网、本机回环或元数据地址")
    cleaned = re.sub(r"/chat/completions$", "", val.rstrip("/"), flags=re.I)
    return cleaned or DEFAULT_GROK_API_BASE


def normalize_grok_model(raw_model: str) -> str:
    val = str(raw_model or "").strip()
    if not val:
        return DEFAULT_GROK_MODEL
    if any(ch.isspace() for ch in val) or len(val) > 120:
        raise ValueError("模型名称格式无效")
    return val


def load_user_settings() -> Dict[str, Any]:
    defaults: Dict[str, Any] = {
        "auth_token": "",
        "proxy": "",
        "proxy_mode": "auto",
        "grok_api_base": DEFAULT_GROK_API_BASE,
        "grok_api_key": "",
        "grok_model": DEFAULT_GROK_MODEL,
        "grok_use_proxy": False,
    }
    if SETTINGS_PATH.exists():
        try:
            data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                raw_mode = str(data.get("proxy_mode") or "").strip().lower()
                proxy_mode = "manual" if raw_mode == "manual" else "auto"
                try:
                    api_base = normalize_grok_api_base(str(data.get("grok_api_base") or ""))
                except Exception:
                    api_base = DEFAULT_GROK_API_BASE
                try:
                    model_name = normalize_grok_model(str(data.get("grok_model") or ""))
                except Exception:
                    model_name = DEFAULT_GROK_MODEL
                return {
                    "auth_token": str(data.get("auth_token") or "").strip(),
                    "proxy": str(data.get("proxy") or "").strip(),
                    "proxy_mode": proxy_mode,
                    "grok_api_base": api_base,
                    "grok_api_key": str(data.get("grok_api_key") or "").strip(),
                    "grok_model": model_name,
                    "grok_use_proxy": bool(data.get("grok_use_proxy", False)),
                }
        except Exception:
            pass
    return defaults


def save_user_settings(settings: Dict[str, Any]) -> None:
    try:
        api_base = normalize_grok_api_base(str(settings.get("grok_api_base") or ""))
    except Exception:
        api_base = DEFAULT_GROK_API_BASE
    try:
        model_name = normalize_grok_model(str(settings.get("grok_model") or ""))
    except Exception:
        model_name = DEFAULT_GROK_MODEL
    payload = {
        "auth_token": str(settings.get("auth_token") or "").strip(),
        "proxy": str(settings.get("proxy") or "").strip(),
        "proxy_mode": "manual" if str(settings.get("proxy_mode") or "").strip().lower() == "manual" else "auto",
        "grok_api_base": api_base,
        "grok_api_key": str(settings.get("grok_api_key") or "").strip(),
        "grok_model": model_name,
        "grok_use_proxy": bool(settings.get("grok_use_proxy", False)),
    }
    SETTINGS_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def get_effective_grok_config() -> Dict[str, Any]:
    raw_base = str(user_settings.get("grok_api_base") or "").strip()
    try:
        api_base = normalize_grok_api_base(raw_base)
    except Exception:
        api_base = DEFAULT_GROK_API_BASE
    saved_key = str(user_settings.get("grok_api_key") or "").strip()
    env_key = str(os.environ.get("GROK_API_KEY") or "").strip()
    api_key = saved_key or env_key
    model = str(user_settings.get("grok_model") or "").strip() or DEFAULT_GROK_MODEL
    use_proxy = bool(user_settings.get("grok_use_proxy", False))
    return {
        "api_base": api_base,
        "api_key": api_key,
        "model": model,
        "use_proxy": use_proxy,
    }


user_settings: Dict[str, Any] = load_user_settings()
last_output_dir: Path = (get_runtime_root() / "downloads").resolve() if IS_CLOUD_SANDBOX else (APP_DIR / "downloads").resolve()

proxy_sync_state: Dict[str, Any] = {
    "auto_synced": False,
    "last_sync_at": "",
    "detail": "",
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
    if IS_CLOUD_SANDBOX:
        rel = re.sub(r"^[./\\]+", "", cleaned).replace("\\", "/")
        rel = rel[len("downloads/"):] if rel.startswith("downloads/") else ("" if rel == "downloads" else rel)
        rel = re.sub(r"[^a-zA-Z0-9._/-]", "_", rel).strip("/")
        base = SANDBOX_ROOT.resolve()
        resolved = (base / rel).resolve() if rel else base
        try:
            resolved.relative_to(base)
        except ValueError:
            resolved = base
        return resolved, cleaned
    p = Path(cleaned)
    resolved = p.resolve() if p.is_absolute() else (APP_DIR / p).resolve()
    return resolved, cleaned


def sanitize_filename_part(raw: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw or "unknown")
    cleaned = re.sub(r"\.{2,}", "_", cleaned).strip()
    return cleaned or "unknown"


def safe_simple_token(val: Optional[str], pattern: str) -> str:
    cleaned = (val or "").strip()
    if not cleaned or cleaned.startswith("-") or not re.match(pattern, cleaned):
        return ""
    return cleaned
