import asyncio
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from fastapi import HTTPException

from .config import (
    APP_DIR,
    DEFAULT_AI_MODEL_PARAMS,
    DEFAULT_GROK_SYSTEM_PROMPT,
    auto_sync_system_proxy,
    get_effective_grok_config,
    normalize_ai_model_params,
    normalize_grok_temperature,
    user_settings,
)
from .db import get_custom_lexicon_for_source

TRANSLATE_LANG_META: Dict[str, Dict[str, str]] = {
    "zh": {"label": "中文"},
    "en": {"label": "英文"},
    "ja": {"label": "日文"},
    "ko": {"label": "韩文"},
}
TRANSLATE_LANG_ORDER = ["zh", "en", "ja", "ko"]
TRANSLATE_CACHE_TTL_SEC = 1800.0
TRANSLATE_CACHE_MAX = 1000
GROK_API_TIMEOUT_SEC = 45.0
PROXY_PRECHECK_TIMEOUT_SEC = 1.2
_translate_cache_lock = threading.Lock()
_translate_cache: Dict[Tuple[str, str, str], Tuple[float, Dict[str, Any]]] = {}

_lexicon_lock = threading.Lock()


def clear_translate_cache() -> None:
    with _translate_cache_lock:
        _translate_cache.clear()

_INTERNATIONAL_ABBR_WHITELIST = {
    "ntr", "bdsm", "joi", "pov", "3p", "atm", "cosplay", "sm", "cbt", "fwb", "milf", "jav", "pawg", "jk", "s", "m",
}

GROK_SYSTEM_PROMPT = DEFAULT_GROK_SYSTEM_PROMPT


class GrokApiKeyMissingError(RuntimeError):
    pass


class GrokTimeoutError(RuntimeError):
    pass


class GrokHttpError(RuntimeError):
    pass


def _normalize_compare_collapsed(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "").strip().lstrip("#").strip()).lower()


def _normalize_dedupe_key(text: str) -> str:
    return re.sub(r"\s+", "", str(text or "").strip().lstrip("#")).lower()


DEFAULT_LEXICON_CATEGORIES = [
    "丝袜鞋履",
    "足控原味",
    "制服穿搭",
    "主奴调教",
    "人物角色",
    "特征玩法",
]


def _load_lexicon_categories(entries: List[Dict[str, Any]]) -> List[str]:
    cat_path = APP_DIR / "lexicon_categories.json"
    cats: List[str] = []
    if cat_path.is_file():
        try:
            raw = json.loads(cat_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                cats = [str(x or "").strip() for x in raw if str(x or "").strip()]
        except Exception:
            cats = []
    if not cats:
        cats = list(DEFAULT_LEXICON_CATEGORIES)
    seen = set()
    out: List[str] = []
    for c in cats:
        if c not in seen:
            seen.add(c)
            out.append(c)
    for entry in entries:
        c = str(entry.get("category") or "").strip()
        if c and c not in seen:
            seen.add(c)
            out.append(c)
    return out


def _save_lexicon_categories_unlocked(categories: List[str]) -> List[str]:
    seen = set()
    cleaned: List[str] = []
    for raw in categories:
        c = str(raw or "").strip()
        if c and c not in seen:
            seen.add(c)
            cleaned.append(c)
    cat_path = APP_DIR / "lexicon_categories.json"
    cat_path.write_text(json.dumps(cleaned, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return cleaned


def _get_lexicon_zh_words(entries: List[Dict[str, Any]]) -> List[str]:
    seen = set()
    out: List[str] = []
    for entry in entries:
        for raw in entry.get("zh") or []:
            w = str(raw or "").strip()
            if not w:
                continue
            k = w.lower()
            if k in seen:
                continue
            seen.add(k)
            out.append(w)
    return out


def _load_translation_lexicon() -> Dict[str, Any]:
    exact_by_lang: Dict[str, Dict[str, Any]] = {}
    exact_any: Dict[str, Dict[str, Any]] = {}
    entries: List[Dict[str, Any]] = []
    lex_path = APP_DIR / "translation_lexicon.json"
    if lex_path.is_file():
        try:
            raw = json.loads(lex_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                for e in raw:
                    if not isinstance(e, dict):
                        continue
                    cat = str(e.get("category") or "").strip() or "未分类"
                    raw_clicks = e.get("clicks")
                    clicks = int(raw_clicks) if isinstance(raw_clicks, (int, float)) and not isinstance(raw_clicks, bool) and raw_clicks >= 0 else 0
                    entries.append({
                        "zh": [str(x) for x in (e.get("zh") or [])] if isinstance(e.get("zh"), list) else [],
                        "en": [str(x) for x in (e.get("en") or [])] if isinstance(e.get("en"), list) else [],
                        "ja": [str(x) for x in (e.get("ja") or [])] if isinstance(e.get("ja"), list) else [],
                        "ko": [str(x) for x in (e.get("ko") or [])] if isinstance(e.get("ko"), list) else [],
                        "category": cat,
                        "clicks": clicks,
                    })
        except Exception:
            entries = []
    for entry in entries:
        for lc in TRANSLATE_LANG_ORDER:
            for item in entry.get(lc) or []:
                collapsed = _normalize_compare_collapsed(str(item or ""))
                compact = _normalize_dedupe_key(str(item or ""))
                if collapsed:
                    exact_by_lang.setdefault(f"{lc}:{collapsed}", entry)
                    exact_any.setdefault(collapsed, entry)
                if compact and compact != collapsed:
                    exact_by_lang.setdefault(f"{lc}:{compact}", entry)
                    exact_any.setdefault(compact, entry)
    categories = _load_lexicon_categories(entries)
    return {
        "entries": entries,
        "categories": categories,
        "exact_by_lang": exact_by_lang,
        "exact_any": exact_any,
    }


LEXICON = _load_translation_lexicon()


def reload_translation_lexicon() -> Dict[str, Any]:
    global LEXICON
    LEXICON = _load_translation_lexicon()
    return LEXICON


def _save_translation_lexicon_unlocked(entries: List[Dict[str, Any]]) -> Dict[str, Any]:
    lex_path = APP_DIR / "translation_lexicon.json"
    lex_path.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return reload_translation_lexicon()


def _lookup_lexicon_exact(query: str, source_lang: str) -> Optional[Dict[str, List[str]]]:
    collapsed = _normalize_compare_collapsed(query)
    compact = _normalize_dedupe_key(query)
    if not collapsed and not compact:
        return None
    return (
        LEXICON["exact_by_lang"].get(f"{source_lang}:{collapsed}")
        or LEXICON["exact_any"].get(collapsed)
        or LEXICON["exact_by_lang"].get(f"{source_lang}:{compact}")
        or LEXICON["exact_any"].get(compact)
    )


def detect_text_language(text: str) -> str:
    s = (text or "").strip()
    if re.search(r"[\u3040-\u30ff]", s):
        return "ja"
    if re.search(r"[\uac00-\ud7af\u1100-\u11ff]", s):
        return "ko"
    if re.search(r"[\u4e00-\u9fff]", s):
        return "zh"
    return "en"


def _is_timeout_exception(exc: BaseException) -> bool:
    if isinstance(exc, (GrokTimeoutError, TimeoutError, socket.timeout, subprocess.TimeoutExpired)):
        return True
    if isinstance(exc, urllib.error.URLError) and isinstance(exc.reason, (TimeoutError, socket.timeout)):
        return True
    low = f"{type(exc).__name__}: {exc}".lower()
    return (
        "timed out" in low
        or "timeout" in low
        or "aborted" in low
    )


def _is_proxy_tcp_reachable(proxy_url: str, timeout_sec: float = PROXY_PRECHECK_TIMEOUT_SEC) -> bool:
    if not proxy_url:
        return True
    try:
        parsed = urlparse(proxy_url)
        host = (parsed.hostname or "").strip().strip("[]")
        scheme = (parsed.scheme or "").lower()
        port = parsed.port or (1080 if scheme.startswith("socks") else (443 if scheme == "https" else 80))
    except Exception:
        return False
    if not host or not port:
        return False
    if host.lower() == "localhost":
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=timeout_sec):
                return True
        except Exception:
            pass
    try:
        with socket.create_connection((host, port), timeout=timeout_sec):
            return True
    except Exception:
        return False


def _curl_post_json_sync(
    curl_bin: str,
    url: str,
    headers: Dict[str, str],
    body_bytes: bytes,
    proxy_url: str,
    timeout_sec: float,
    force_ipv4: bool = False,
) -> Tuple[int, str]:
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"

    def _esc_cfg(val: str) -> str:
        return str(val).replace("\\", "\\\\").replace('"', '\\"')

    max_sec = max(10, int(round(timeout_sec)))
    config_lines = [
        f'url = "{_esc_cfg(url)}"',
        'request = "POST"',
        "connect-timeout = 10",
        f"max-time = {max_sec}",
        'write-out = "\\n__HTTP_CODE__:%{http_code}"',
        "silent",
        "show-error",
        f'user-agent = "{ua}"',
    ]
    if proxy_url:
        config_lines.append(f'proxy = "{_esc_cfg(proxy_url)}"')
    else:
        config_lines.append('noproxy = "*"')
    for hk, hv in headers.items():
        config_lines.append(f'header = "{_esc_cfg(f"{hk}: {hv}")}"')
    config_lines.append('header = "Content-Type: application/json"')
    config_lines.append('header = "Accept: application/json"')

    with tempfile.NamedTemporaryFile("wb", suffix=".json", delete=False) as tf:
        tf.write(body_bytes)
        tmp_body_path = tf.name
    try:
        config_lines.append(f'data-binary = "@{_esc_cfg(tmp_body_path)}"')
        cmd = [curl_bin, "-K", "-"]
        if force_ipv4:
            cmd.insert(1, "-4")
        try:
            proc = subprocess.run(
                cmd,
                input=("\n".join(config_lines) + "\n").encode("utf-8"),
                capture_output=True,
                timeout=timeout_sec + 5.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
            )
        except subprocess.TimeoutExpired as exc:
            raise GrokTimeoutError("请求超时（超过45秒未响应），请检查网络或稍后重试") from exc

        raw_out = (proc.stdout or b"").decode("utf-8", errors="replace")
        err_txt = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
        marker = "\n__HTTP_CODE__:"
        has_marker = marker in raw_out
        status_code = 0
        resp_body = raw_out
        if has_marker:
            resp_body, code_str = raw_out.rsplit(marker, 1)
            try:
                status_code = int(code_str.strip() or "0")
            except ValueError:
                status_code = 0

        if proc.returncode == 28:
            raise GrokTimeoutError("请求超时（超过45秒未响应），请检查网络或稍后重试")
        if proc.returncode != 0 and (not has_marker or status_code == 0):
            raise RuntimeError(err_txt or f"请求失败 (curl 退出码 {proc.returncode})")
        if has_marker and status_code == 0:
            raise RuntimeError(err_txt or "未收到有效的 HTTP 响应")
        return (status_code if has_marker else 200), resp_body
    finally:
        try:
            os.unlink(tmp_body_path)
        except Exception:
            pass


def _http_post_json_sync(
    url: str,
    headers: Dict[str, str],
    payload: Dict[str, Any],
    proxy_url: str = "",
    timeout_sec: float = GROK_API_TIMEOUT_SEC,
) -> Tuple[int, str]:
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"

    if proxy_url and proxy_url.lower().startswith("socks"):
        curl_bin = shutil.which("curl.exe") or shutil.which("curl")
        if not curl_bin:
            raise RuntimeError("使用 SOCKS 代理需要系统可用 curl")
        try:
            return _curl_post_json_sync(curl_bin, url, headers, body_bytes, proxy_url, timeout_sec, force_ipv4=False)
        except Exception as socks_exc:
            if not _is_timeout_exception(socks_exc) and proxy_url.lower().startswith("socks5://"):
                socks5h_url = "socks5h://" + proxy_url[len("socks5://"):]
                return _curl_post_json_sync(curl_bin, url, headers, body_bytes, socks5h_url, timeout_sec, force_ipv4=False)
            raise

    req_headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": ua,
        **headers,
    }
    req = urllib.request.Request(url, data=body_bytes, headers=req_headers, method="POST")
    # Explicitly bypass system proxy when proxy_url is empty so direct-first truly stays direct.
    if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    else:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", 200) or 200)
            text = resp.read().decode("utf-8", errors="replace")
            return status, text
    except urllib.error.HTTPError as he:
        err_text = ""
        try:
            err_text = he.read().decode("utf-8", errors="replace")
        except Exception:
            err_text = str(he)
        return int(he.code), err_text
    except Exception as exc:
        err_low = f"{type(exc).__name__}: {exc}".lower()
        is_handshake_or_connect = (
            isinstance(exc, ssl.SSLError)
            or (isinstance(exc, urllib.error.URLError) and isinstance(getattr(exc, "reason", None), ssl.SSLError))
            or "handshake" in err_low
            or "ssl" in err_low
        )
        if is_handshake_or_connect:
            curl_bin = shutil.which("curl.exe") or shutil.which("curl")
            if curl_bin:
                return _curl_post_json_sync(
                    curl_bin,
                    url,
                    headers,
                    body_bytes,
                    proxy_url,
                    timeout_sec,
                    force_ipv4=not bool(proxy_url),
                )
        if _is_timeout_exception(exc):
            raise GrokTimeoutError("请求超时（超过45秒未响应），请检查网络或稍后重试") from exc
        raise


def _extract_api_error_detail(status_code: int, raw_body: str) -> str:
    msg = ""
    try:
        parsed = json.loads(raw_body)
        if isinstance(parsed, dict):
            err_obj = parsed.get("error")
            if isinstance(err_obj, dict) and err_obj.get("message"):
                msg = str(err_obj["message"])
            elif parsed.get("message"):
                msg = str(parsed["message"])
            elif parsed.get("detail"):
                msg = str(parsed["detail"])
    except Exception:
        pass
    raw_compact = re.sub(r"\s+", " ", (raw_body or "").strip())
    raw_snippet = raw_compact[:480] + ("..." if len(raw_compact) > 480 else "")
    msg_compact = re.sub(r"\s+", " ", (msg or "").strip())
    if msg_compact and raw_snippet and raw_snippet != msg_compact:
        body_part = raw_snippet[:320] + ("..." if len(raw_snippet) > 320 else "")
        return f"HTTP {status_code}: {msg_compact} | 响应体: {body_part}"
    chosen = msg_compact or raw_snippet
    return f"HTTP {status_code}: {chosen}" if chosen else f"HTTP {status_code}"


_FALLBACK_DROP_ORDER = (
    "reasoning_effort",
    "seed",
    "frequency_penalty",
    "presence_penalty",
    "top_p",
    "response_format",
    "max_tokens",
    "max_completion_tokens",
    "temperature",
)


def _resolve_effective_effort(
    raw_effort: str,
    allowed: List[str],
    default_effort: Optional[str] = None,
) -> str:
    req = (raw_effort or "auto").strip().lower()
    if req == "auto":
        return default_effort or ("auto" if "auto" in allowed else (allowed[0] if allowed else "auto"))
    if req in allowed:
        return req
    if req == "minimal" and "low" in allowed:
        return "low"
    if req == "xhigh" and "high" in allowed:
        return "high"
    if req == "max":
        if "xhigh" in allowed:
            return "xhigh"
        if "high" in allowed:
            return "high"
    if req == "medium":
        if "high" in allowed:
            return "high"
        if "low" in allowed:
            return "low"
    return default_effort or ("auto" if "auto" in allowed else (allowed[0] if allowed else "auto"))


def _resolve_effective_response_format(raw_fmt: str, allowed: List[str]) -> str:
    req = (raw_fmt or "json_object").strip().lower()
    if req in allowed:
        return req
    if req == "json_object" and "json_schema" in allowed:
        return "json_schema"
    if req == "json_schema" and "json_object" in allowed:
        return "json_object"
    return allowed[0] if allowed else "auto"


def _build_lexicon_json_schema_response_format(target_langs: Optional[List[str]]) -> Dict[str, Any]:
    langs = [str(x).strip() for x in (target_langs or []) if str(x).strip()] or ["zh", "en", "ja", "ko"]
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "lexicon_translations",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {
                    lang: {"type": "array", "items": {"type": "string"}}
                    for lang in langs
                },
                "required": langs,
                "additionalProperties": False,
            },
        },
    }


def _get_model_payload_rules(model: str, raw_effort: str, raw_fmt: str) -> Dict[str, Any]:
    low = str(model or "").strip().lower()

    if low.startswith("claude-") or "anthropic" in low:
        is_46 = low in {"claude-opus-4-6", "claude-sonnet-4-6"}
        is_opus55 = low == "claude-opus-5-5"
        is_sonnet55 = low == "claude-sonnet-5-5"
        is_fable = low.startswith("claude-fable")
        default_eff = "medium" if is_opus55 else "high"
        if is_46:
            r_opts = ["none", "low", "medium", "high", "max"]
        elif is_opus55 or is_sonnet55 or is_fable:
            r_opts = ["low", "medium", "high", "xhigh", "max"]
        else:
            r_opts = ["none", "low", "medium", "high", "xhigh", "max"]
        eff = _resolve_effective_effort(raw_effort, r_opts, default_eff)
        is_46_off = is_46 and eff == "none"
        is_46_think = is_46 and eff in {"low", "medium", "high", "max"}
        rf_opts = ["json_schema", "auto"]
        return {
            "vendor": "anthropic",
            "temp_visible": is_46_off,
            "temp_min": 0.0,
            "temp_max": 1.0,
            "top_p_visible": is_46,
            "top_p_min": 0.95 if is_46_think else 0.0,
            "top_p_max": 1.0,
            "penalties_visible": False,
            "reasoning_effective": eff,
            "reasoning_default": default_eff,
            "max_tokens_max": 128000 if is_fable else 300000,
            "max_tokens_field": "max_tokens",
            "seed_visible": False,
            "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low.startswith("deepseek-v4.1-flash"):
        r_opts = ["none", "low", "high", "max"]
        default_eff = "high"
        eff = _resolve_effective_effort(raw_effort, r_opts, default_eff)
        thinking = eff != "none"
        rf_opts = ["json_object", "auto"]
        return {
            "vendor": "deepseek",
            "temp_visible": not thinking,
            "temp_min": 0.0,
            "temp_max": 2.0,
            "top_p_visible": thinking,
            "top_p_min": 0.95,
            "top_p_max": 1.0,
            "penalties_visible": False,
            "reasoning_effective": eff,
            "reasoning_default": default_eff,
            "max_tokens_max": 393216,
            "max_tokens_field": "max_tokens",
            "seed_visible": False,
            "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low.startswith("gemini-4"):
        is_carbon = low == "gemini-4-carbon"
        r_opts = ["low", "medium", "high"] if is_carbon else ["low", "medium", "high", "xhigh"]
        default_eff = "medium" if is_carbon else "high"
        eff = _resolve_effective_effort(raw_effort, r_opts, default_eff)
        rf_opts = ["json_object", "json_schema", "auto"]
        return {
            "vendor": "google",
            "temp_visible": False,
            "temp_min": 0.0,
            "temp_max": 2.0,
            "top_p_visible": False,
            "top_p_min": 0.0,
            "top_p_max": 1.0,
            "penalties_visible": False,
            "reasoning_effective": eff,
            "reasoning_default": default_eff,
            "max_tokens_max": 65536,
            "max_tokens_field": "max_tokens",
            "seed_visible": True,
            "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
        }

    openai_toggle = low in {"gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-sol", "gpt-6.1-terra"}
    openai_mandatory = low in {"gpt-6-astra", "gpt-6.1-sol", "gpt-6.2-astra", "gpt-6.2-sol"}
    if openai_toggle or openai_mandatory:
        r_opts = (
            ["none", "low", "medium", "high", "xhigh", "max"]
            if openai_toggle
            else ["low", "medium", "high", "xhigh", "max"]
        )
        default_eff = "medium"
        eff = _resolve_effective_effort(raw_effort, r_opts, default_eff)
        sampling = openai_toggle and eff == "none"
        rf_opts = ["json_object", "json_schema", "auto"]
        return {
            "vendor": "openai",
            "temp_visible": sampling,
            "temp_min": 0.0,
            "temp_max": 2.0,
            "top_p_visible": sampling,
            "top_p_min": 0.0,
            "top_p_max": 1.0,
            "penalties_visible": sampling,
            "reasoning_effective": eff,
            "reasoning_default": default_eff,
            "max_tokens_max": 128000,
            "max_tokens_field": "max_completion_tokens",
            "seed_visible": False,
            "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low in {"grok-4.5", "grok-4.6", "grok-4.7"} or low.startswith("grok-4"):
        r_opts = ["low", "medium", "high"] if low == "grok-4.5" else ["low", "medium", "high", "xhigh"]
        default_eff = "high"
        eff = _resolve_effective_effort(raw_effort, r_opts, default_eff)
        rf_opts = ["json_object", "json_schema", "auto"]
        return {
            "vendor": "xai",
            "temp_visible": True,
            "temp_min": 0.0,
            "temp_max": 2.0,
            "top_p_visible": True,
            "top_p_min": 0.0,
            "top_p_max": 1.0,
            "penalties_visible": False,
            "reasoning_effective": eff,
            "reasoning_default": default_eff,
            "max_tokens_max": 128000,
            "max_tokens_field": "max_tokens",
            "seed_visible": True,
            "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
        }

    is_legacy_o = bool(re.match(r"^o(?:1|3|4)(?:$|-)", low))
    r_opts = ["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max"]
    eff = _resolve_effective_effort(raw_effort, r_opts, None)
    rf_opts = ["json_object", "json_schema", "auto"]
    return {
        "vendor": "other",
        "temp_visible": True,
        "temp_min": 0.0,
        "temp_max": 2.0,
        "top_p_visible": True,
        "top_p_min": 0.0,
        "top_p_max": 1.0,
        "penalties_visible": True,
        "reasoning_effective": eff,
        "reasoning_default": None,
        "max_tokens_max": 128000,
        "max_tokens_field": "max_completion_tokens" if is_legacy_o else "max_tokens",
        "seed_visible": True,
        "rf_effective": _resolve_effective_response_format(raw_fmt, rf_opts),
    }


def _build_chat_completions_payload(
    model: str,
    messages: List[Dict[str, str]],
    params: Optional[Dict[str, Any]],
    target_langs: Optional[List[str]] = None,
) -> Dict[str, Any]:
    normalized = normalize_ai_model_params(params, DEFAULT_AI_MODEL_PARAMS, strict=False)
    rules = _get_model_payload_rules(
        model,
        normalized["grok_reasoning_effort"],
        normalized["grok_response_format"],
    )
    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
    }
    if rules["temp_visible"]:
        if not (rules["vendor"] == "anthropic" and rules["top_p_visible"] and normalized["grok_top_p"] is not None):
            t_val = min(rules["temp_max"], max(rules["temp_min"], float(normalized["grok_temperature"])))
            payload["temperature"] = round(t_val, 2)
    if rules["top_p_visible"] and normalized["grok_top_p"] is not None:
        p_val = min(rules["top_p_max"], max(rules["top_p_min"], float(normalized["grok_top_p"])))
        payload["top_p"] = round(p_val, 2)
    if rules["penalties_visible"] and normalized["grok_presence_penalty"] is not None:
        payload["presence_penalty"] = normalized["grok_presence_penalty"]
    if rules["penalties_visible"] and normalized["grok_frequency_penalty"] is not None:
        payload["frequency_penalty"] = normalized["grok_frequency_penalty"]
    is_default_reasoning = (
        normalized["grok_reasoning_effort"] == "auto"
        or (
            rules.get("reasoning_default") is not None
            and rules["reasoning_effective"] == rules.get("reasoning_default")
        )
    )
    if rules["reasoning_effective"] != "auto" and not is_default_reasoning:
        payload["reasoning_effort"] = rules["reasoning_effective"]
    if normalized["grok_max_tokens"] is not None:
        payload[rules["max_tokens_field"]] = min(rules["max_tokens_max"], max(16, int(normalized["grok_max_tokens"])))
    if rules["seed_visible"] and normalized["grok_seed"] is not None:
        payload["seed"] = normalized["grok_seed"]
    if rules["rf_effective"] == "json_schema":
        payload["response_format"] = _build_lexicon_json_schema_response_format(target_langs)
    elif rules["rf_effective"] == "json_object":
        payload["response_format"] = {"type": "json_object"}
    return payload


def _build_next_compatible_payload(
    current_payload: Dict[str, Any],
    status_code: int,
    raw_body: str,
) -> Optional[Tuple[Dict[str, Any], List[str]]]:
    if status_code not in (400, 422):
        return None
    low = (raw_body or "").lower()
    nxt = dict(current_payload)
    dropped: List[str] = []

    def _drop(key: str) -> None:
        if key in nxt:
            nxt.pop(key, None)
            dropped.append(key)

    if "response_format" in nxt and (
        "response_format" in low
        or "json_object" in low
        or "json_schema" in low
        or "structured_outputs" in low
        or ("unsupported" in low and "format" in low)
        or ("not supported" in low and "format" in low)
    ):
        _drop("response_format")

    if "reasoning_effort" in nxt and ("reasoning_effort" in low or "reasoning" in low):
        _drop("reasoning_effort")

    if "seed" in nxt and re.search(r"\bseed\b", low):
        _drop("seed")

    if "frequency_penalty" in nxt and "frequency_penalty" in low:
        _drop("frequency_penalty")

    if "presence_penalty" in nxt and "presence_penalty" in low:
        _drop("presence_penalty")

    if "top_p" in nxt and "temperature" in nxt and "temperature" in low and "top_p" in low:
        _drop("top_p")
    elif "top_p" in nxt and "top_p" in low:
        _drop("top_p")

    if "max_tokens" in nxt and "max_tokens" in low:
        if "max_completion_tokens" in low:
            nxt["max_completion_tokens"] = nxt.pop("max_tokens")
            dropped.append("max_tokens->max_completion_tokens")
        else:
            _drop("max_tokens")
    elif "max_completion_tokens" in nxt and "max_completion_tokens" in low:
        _drop("max_completion_tokens")

    if "temperature" in nxt and "temperature" in low and not ("top_p" in dropped):
        _drop("temperature")

    if dropped:
        return nxt, dropped

    looks_like_param_err = any(
        tok in low
        for tok in (
            "unsupported",
            "unrecognized",
            "unknown",
            "invalid parameter",
            "extra_forbidden",
            "not allowed",
            "not supported",
        )
    )
    if looks_like_param_err:
        for cand in _FALLBACK_DROP_ORDER:
            if cand in nxt:
                nxt.pop(cand, None)
                return nxt, [cand]
    return None


def _clean_grok_json_results(
    raw_content: str,
    source_word: str,
    target_langs: List[str],
) -> Dict[str, List[str]]:
    cleaned_raw = re.sub(r"<think>[\s\S]*?</think>", "", raw_content or "", flags=re.I).strip()
    cleaned_raw = re.sub(r"^```(?:json)?\s*", "", cleaned_raw, flags=re.I)
    cleaned_raw = re.sub(r"\s*```$", "", cleaned_raw).strip()

    match = re.search(r"\{[\s\S]*\}", cleaned_raw)
    if not match:
        raise RuntimeError("模型未返回有效的 JSON 对象")

    try:
        parsed = json.loads(match.group(0))
    except Exception as exc:
        raise RuntimeError(f"模型返回的 JSON 解析失败: {exc}")

    if not isinstance(parsed, dict):
        raise RuntimeError("模型返回结果不是有效的 JSON 对象")

    src_compact = _normalize_dedupe_key(source_word)
    out: Dict[str, List[str]] = {}

    for tl in target_langs:
        raw_val = parsed.get(tl)
        if not isinstance(raw_val, list):
            out[tl] = []
            continue

        seen = set()
        items: List[str] = []
        limit = 1 if tl == "zh" else 4
        for cand in raw_val:
            s = re.sub(r"\s+", " ", str(cand or "").strip().lstrip("#").strip()).strip()
            if not s:
                continue
            cand_compact = _normalize_dedupe_key(s)
            if not cand_compact:
                continue
            if cand_compact == src_compact and cand_compact not in _INTERNATIONAL_ABBR_WHITELIST:
                continue
            dedupe_key = s.lower()
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)
            items.append(s)
            if len(items) >= limit:
                break
        out[tl] = items

    return out


def _translate_batch_with_grok_sync(
    word: str,
    source_lang: str,
    target_langs: List[str],
    proxy_url: str,
    grok_cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, List[str]]:
    cfg = grok_cfg or get_effective_grok_config()
    api_base = str(cfg.get("api_base") or "").strip().rstrip("/")
    api_key = str(cfg.get("api_key") or "").strip()
    model = str(cfg.get("model") or "").strip()
    group_name = str(cfg.get("group_name") or "API 组 1").strip()
    key_name = str(cfg.get("key_name") or "Key 1").strip()
    key_label = f"{group_name} · {key_name}" if group_name else key_name
    unbound_multi = bool(cfg.get("unbound_multi_key", False))
    use_proxy = bool(cfg.get("use_proxy", False))

    if not model:
        raise GrokApiKeyMissingError("尚未选择翻译模型名称，请先打开 X 页面「Token 与代理」将模型绑定到 Key 后再试。")
    if unbound_multi:
        raise GrokApiKeyMissingError(f"模型「{model}」尚未绑定到任何 Key 窗口，请先打开 X 页面「Token 与代理」将模型绑定到对应 Key 后再试。")
    if not api_base:
        raise GrokApiKeyMissingError(f"「{key_label}」尚未配置 API 地址，请先打开 X 页面「Token 与代理」填写 Base URL 后再试。")
    if not api_key:
        raise GrokApiKeyMissingError(f"「{key_label}」尚未配置 API Key，请先打开 X 页面「Token 与代理」填写 API Key 后再试。")

    endpoint = f"{api_base}/chat/completions"
    system_prompt = str(cfg.get("system_prompt") or "").strip() or DEFAULT_GROK_SYSTEM_PROMPT
    if source_lang in target_langs:
        user_prompt = (
            f"源词: {word} | 源语言: {source_lang} | 目标语言: {', '.join(target_langs)}"
            f"（其中 zh 仅保留 1 个最常用中文词；其余各语言包括同语种 {source_lang} 请各输出 1~4 个高频 X 同义标签，不要照抄原词）"
        )
    else:
        user_prompt = f"源词: {word} | 源语言: {source_lang} | 目标语言: {', '.join(target_langs)}"
    model_params = normalize_ai_model_params(
        cfg.get("model_params") if isinstance(cfg.get("model_params"), dict) else {"grok_temperature": cfg.get("temperature")},
        DEFAULT_AI_MODEL_PARAMS,
        strict=False,
    )
    base_payload = _build_chat_completions_payload(
        model=model,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        params=model_params,
        target_langs=target_langs,
    )
    headers = {"Authorization": f"Bearer {api_key}"}

    proxy_candidates = build_proxy_route_candidates(proxy_url, prefer_proxy=use_proxy, include_socks5h=True)

    timeout_occurred = False
    primary_err: Optional[Exception] = None
    attempt_logs: List[str] = []

    for pxy in proxy_candidates:
        route_label = f"代理 {pxy}" if pxy else "直连"
        if pxy and not _is_proxy_tcp_reachable(pxy, timeout_sec=PROXY_PRECHECK_TIMEOUT_SEC):
            skip_msg = f"代理不可达（端口未开启或连接超时）: {pxy}"
            print(f"[Grok API] 跳过{route_label}: {skip_msg}", file=sys.stderr)
            attempt_logs.append(f"{route_label}: {skip_msg}")
            if primary_err is None:
                primary_err = RuntimeError(skip_msg)
            continue

        try:
            active_payload = dict(base_payload)
            status_code, resp_text = _http_post_json_sync(
                endpoint, headers, active_payload, pxy, timeout_sec=GROK_API_TIMEOUT_SEC
            )
            for _ in range(3):
                compat = _build_next_compatible_payload(active_payload, status_code, resp_text)
                if compat is None:
                    break
                active_payload, dropped_keys = compat
                print(
                    f"[Grok API] HTTP {status_code} 兼容降级重试（调整参数: {', '.join(dropped_keys)}）({route_label}) endpoint={endpoint} model={model}",
                    file=sys.stderr,
                )
                status_code, resp_text = _http_post_json_sync(
                    endpoint, headers, active_payload, pxy, timeout_sec=GROK_API_TIMEOUT_SEC
                )
        except Exception as exc:
            if _is_timeout_exception(exc):
                timeout_occurred = True
                t_msg = "请求超时（超过45秒未响应），请检查网络或稍后重试"
                print(
                    f"[Grok API] 请求超时 ({route_label}, >{int(GROK_API_TIMEOUT_SEC)}s) endpoint={endpoint} model={model}: {exc}",
                    file=sys.stderr,
                )
                raise GrokTimeoutError(t_msg) from exc
            print(
                f"[Grok API] 网络连接异常 ({route_label}) endpoint={endpoint} model={model}: {exc}",
                file=sys.stderr,
            )
            attempt_logs.append(f"{route_label}: {exc}")
            if primary_err is None:
                primary_err = exc
            continue

        if status_code < 200 or status_code >= 300:
            detail = _extract_api_error_detail(status_code, resp_text)
            print(
                f"[Grok API] 中转站返回 HTTP {status_code} ({route_label}) endpoint={endpoint} model={model}\nResponse Body: {resp_text}",
                file=sys.stderr,
            )
            raise GrokHttpError(detail)

        try:
            data = json.loads(resp_text)
        except Exception as parse_exc:
            raw_head = re.sub(r"\s+", " ", (resp_text or "").strip())[:400]
            print(
                f"[Grok API] 响应非有效 JSON ({route_label}) endpoint={endpoint} status={status_code} body={resp_text}",
                file=sys.stderr,
            )
            raise GrokHttpError(f"API 返回非 JSON 内容 ({parse_exc}): {raw_head}")

        choices = data.get("choices") if isinstance(data, dict) else None
        if not isinstance(choices, list) or not choices:
            print(
                f"[Grok API] 响应缺少 choices 内容 ({route_label}) endpoint={endpoint} body={resp_text}",
                file=sys.stderr,
            )
            raise GrokHttpError("API 响应中缺少 choices 内容")
        msg_obj = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = str((msg_obj or {}).get("content") or "").strip()
        if not content:
            print(
                f"[Grok API] 响应 choices[0].message.content 为空 ({route_label}) endpoint={endpoint} body={resp_text}",
                file=sys.stderr,
            )
            raise GrokHttpError("API 响应内容为空")

        return _clean_grok_json_results(content, word, target_langs)

    if timeout_occurred:
        raise GrokTimeoutError("请求超时（超过45秒未响应），请检查网络或稍后重试")
    if len(attempt_logs) > 1:
        raise RuntimeError(f"Grok API 请求失败（{'；'.join(attempt_logs)}）")
    raise RuntimeError(f"Grok API 请求失败: {primary_err or '网络连接异常'}")


def format_translated_token(translated: str, has_hash: bool) -> str:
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


async def translate_terms(body: Dict[str, Any]) -> Dict[str, Any]:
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
        kw_tok = format_translated_token(clean_query, has_hash)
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
    proxy_url = str(user_settings.get("proxy") or "").strip()
    grok_cfg = get_effective_grok_config()

    primary_source_lang = parsed_terms[0]["source_lang"]
    distinct_source_langs = {t["source_lang"] for t in parsed_terms}
    raw_targets = body.get("targets")
    if isinstance(raw_targets, list) and raw_targets:
        targets = []
        for t in raw_targets:
            code = str(t).strip().lower()
            if code in TRANSLATE_LANG_META and code not in targets:
                targets.append(code)
    elif len(distinct_source_langs) > 1:
        targets = list(TRANSLATE_LANG_ORDER)
    else:
        targets = [lang for lang in TRANSLATE_LANG_ORDER if lang != primary_source_lang]

    if not targets:
        targets = [lang for lang in TRANSLATE_LANG_ORDER if lang != primary_source_lang]

    def _dedupe_terms(items: List[str]) -> List[str]:
        seen: set = set()
        out: List[str] = []
        for raw in items or []:
            cleaned = str(raw or "").strip().strip('"').strip()
            if not cleaned:
                continue
            norm = re.sub(r"^#+", "", cleaned).lower()
            if not norm or norm in seen:
                continue
            seen.add(norm)
            out.append(cleaned)
        return out

    async def translate_term_item(term_info: Dict[str, Any]) -> Dict[str, Any]:
        clean_q = term_info["clean_query"]
        term_sl = term_info["source_lang"]
        has_hash_flag = bool(term_info.get("has_hash"))
        custom_map = get_custom_lexicon_for_source(clean_q)
        built_in_entry = _lookup_lexicon_exact(clean_q, term_sl)

        resolved_by_lang: Dict[str, Dict[str, Any]] = {}
        missing_langs: List[str] = []

        for tl in targets:
            custom_list = _dedupe_terms(custom_map.get(tl) or [])
            built_in_list = _dedupe_terms(list(built_in_entry.get(tl) or []) if built_in_entry else [])

            if custom_list:
                primary_text = custom_list[0]
                custom_alts = custom_list[1:]
                primary_norm = re.sub(r"^#+", "", primary_text).lower()
                custom_alt_norms = {re.sub(r"^#+", "", x).lower() for x in custom_alts}
                built_in_extras = [
                    x
                    for x in built_in_list
                    if re.sub(r"^#+", "", x).lower() not in ({primary_norm} | custom_alt_norms)
                ]
                all_alts = _dedupe_terms([*custom_alts, *built_in_extras])
                kw_tok = format_translated_token(primary_text, has_hash_flag)
                resolved_by_lang[tl] = {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": primary_text,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": all_alts,
                    "alternative_tokens": [
                        tok for tok in (format_translated_token(a, has_hash_flag) for a in all_alts) if tok
                    ],
                    "active_alternatives": custom_alts,
                    "active_alternative_tokens": [
                        tok for tok in (format_translated_token(a, has_hash_flag) for a in custom_alts) if tok
                    ],
                    "provider": "custom",
                    "ok": True,
                }
                continue

            if tl == term_sl:
                primary_norm = re.sub(r"^#+", "", clean_q).lower()
                built_in_extras = [
                    x for x in built_in_list if re.sub(r"^#+", "", x).lower() != primary_norm
                ]
                kw_tok = format_translated_token(clean_q, has_hash_flag)
                resolved_by_lang[tl] = {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": clean_q,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": built_in_extras,
                    "alternative_tokens": [
                        tok for tok in (format_translated_token(a, has_hash_flag) for a in built_in_extras) if tok
                    ],
                    "active_alternatives": [],
                    "active_alternative_tokens": [],
                    "provider": "source",
                    "ok": True,
                }
                continue

            if built_in_list:
                primary_text = built_in_list[0]
                built_in_extras = built_in_list[1:]
                kw_tok = format_translated_token(primary_text, has_hash_flag)
                resolved_by_lang[tl] = {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": primary_text,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": built_in_extras,
                    "alternative_tokens": [
                        tok for tok in (format_translated_token(a, has_hash_flag) for a in built_in_extras) if tok
                    ],
                    "active_alternatives": [],
                    "active_alternative_tokens": [],
                    "provider": "lexicon",
                    "ok": True,
                }
                continue

            cache_key = (clean_q.strip().lower(), term_sl, tl)
            cached_val: Optional[Dict[str, Any]] = None
            now = time.time()
            with _translate_cache_lock:
                entry_c = _translate_cache.get(cache_key)
                if entry_c and entry_c[0] > now:
                    cached_val = dict(entry_c[1])
                elif entry_c:
                    _translate_cache.pop(cache_key, None)

            if cached_val and cached_val.get("text"):
                primary_text = str(cached_val["text"])
                alts = list(cached_val.get("alternatives") or [])
                kw_tok = format_translated_token(primary_text, has_hash_flag)
                resolved_by_lang[tl] = {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": primary_text,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": alts,
                    "alternative_tokens": [
                        tok for tok in (format_translated_token(a, has_hash_flag) for a in alts) if tok
                    ],
                    "active_alternatives": [],
                    "active_alternative_tokens": [],
                    "provider": cached_val.get("provider", "grok"),
                    "ok": True,
                }
            else:
                missing_langs.append(tl)

        if missing_langs:
            try:
                grok_res = await asyncio.to_thread(
                    _translate_batch_with_grok_sync,
                    clean_q,
                    term_sl,
                    missing_langs,
                    proxy_url,
                    grok_cfg,
                )
                for tl in missing_langs:
                    terms_list = grok_res.get(tl) or []
                    if terms_list:
                        primary_text = terms_list[0]
                        alts = terms_list[1:]
                        cache_key = (clean_q.strip().lower(), term_sl, tl)
                        with _translate_cache_lock:
                            if len(_translate_cache) >= TRANSLATE_CACHE_MAX:
                                oldest_key = next(iter(_translate_cache), None)
                                if oldest_key is not None:
                                    _translate_cache.pop(oldest_key, None)
                            _translate_cache[cache_key] = (
                                time.time() + TRANSLATE_CACHE_TTL_SEC,
                                {"text": primary_text, "alternatives": alts, "provider": "grok"},
                            )
                        kw_tok = format_translated_token(primary_text, has_hash_flag)
                        resolved_by_lang[tl] = {
                            "lang": tl,
                            "label": TRANSLATE_LANG_META[tl]["label"],
                            "text": primary_text,
                            "token": kw_tok,
                            "keyword_token": kw_tok,
                            "alternatives": alts,
                            "alternative_tokens": [
                                tok for tok in (format_translated_token(a, has_hash_flag) for a in alts) if tok
                            ],
                            "active_alternatives": [],
                            "active_alternative_tokens": [],
                            "provider": "grok",
                            "ok": True,
                        }
                    else:
                        resolved_by_lang[tl] = {
                            "lang": tl,
                            "label": TRANSLATE_LANG_META[tl]["label"],
                            "text": "",
                            "token": "",
                            "keyword_token": "",
                            "alternatives": [],
                            "alternative_tokens": [],
                            "active_alternatives": [],
                            "active_alternative_tokens": [],
                            "error": f"未能译出{TRANSLATE_LANG_META[tl]['label']}",
                            "ok": False,
                        }
            except Exception as exc:
                err_msg = str(exc)
                for tl in missing_langs:
                    resolved_by_lang[tl] = {
                        "lang": tl,
                        "label": TRANSLATE_LANG_META[tl]["label"],
                        "text": "",
                        "token": "",
                        "keyword_token": "",
                        "alternatives": [],
                        "alternative_tokens": [],
                        "active_alternatives": [],
                        "active_alternative_tokens": [],
                        "error": err_msg,
                        "ok": False,
                    }

        term_results = [resolved_by_lang[tl] for tl in targets]
        return {
            **term_info,
            "translations": term_results,
        }

    term_outputs = await asyncio.gather(*(translate_term_item(t) for t in parsed_terms))
    all_translations = [tr for t in term_outputs for tr in t["translations"]]
    non_source = [r for r in all_translations if r.get("provider") != "source"]
    if non_source and not any(r.get("ok") for r in non_source):
        first_err = next((r.get("error") for r in non_source if r.get("error")), "翻译服务暂时不可用，请检查设置与网络")
        raise HTTPException(status_code=502, detail=first_err)
    if not any(r.get("ok") for r in all_translations):
        first_err = next((r.get("error") for r in all_translations if r.get("error")), "翻译服务暂时不可用，请检查设置与网络")
        raise HTTPException(status_code=502, detail=first_err)

    warnings: List[str] = []
    seen_warn = set()
    for r in non_source:
        err_txt = str(r.get("error") or "").strip()
        if not r.get("ok") and err_txt and err_txt not in seen_warn:
            seen_warn.add(err_txt)
            warnings.append(err_txt)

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
        "warnings": warnings,
    }


def list_builtin_lexicon() -> Dict[str, Any]:
    with _lexicon_lock:
        current = reload_translation_lexicon()
        zh_words = _get_lexicon_zh_words(current["entries"])
        return {
            "ok": True,
            "entries": current["entries"],
            "zhWords": zh_words,
            "categories": current["categories"],
            "totalEntries": len(current["entries"]),
            "totalZhWords": len(zh_words),
        }


def _normalize_lexicon_term_list(raw_list: Any) -> List[str]:
    if not isinstance(raw_list, list):
        return []
    seen = set()
    out: List[str] = []
    for raw in raw_list:
        cleaned = str(raw or "").strip().lstrip("#").strip()
        if not cleaned:
            continue
        k = cleaned.lower()
        if k in seen:
            continue
        seen.add(k)
        out.append(cleaned)
    return out


async def add_builtin_lexicon_word(
    raw_word: str,
    raw_source_lang: str = "auto",
    raw_category: str = "",
) -> Dict[str, Any]:
    clean_word = str(raw_word or "").strip().lstrip("#").strip()
    if not clean_word:
        raise HTTPException(status_code=400, detail="请输入要添加的词汇")

    req_lang = str(raw_source_lang or "auto").strip().lower()
    explicit_source = req_lang in ("zh", "en", "ja", "ko")
    src_lang = req_lang if explicit_source else detect_text_language(clean_word)
    req_category = str(raw_category or "").strip()

    auto_sync_system_proxy()
    proxy_url = str(user_settings.get("proxy") or "").strip()

    with _lexicon_lock:
        current = reload_translation_lexicon()
        norm_key = _normalize_dedupe_key(clean_word)
        for idx, entry in enumerate(current["entries"]):
            if any(
                _normalize_dedupe_key(str(w or "")) == norm_key
                for lc in TRANSLATE_LANG_ORDER
                for w in (entry.get(lc) or [])
            ):
                zh_words = _get_lexicon_zh_words(current["entries"])
                zh_list = entry.get("zh") or []
                return {
                    "ok": True,
                    "existed": True,
                    "word": clean_word,
                    "sourceLang": src_lang,
                    "displayZh": zh_list[0] if zh_list else clean_word,
                    "entryIndex": idx,
                    "entry": entry,
                    "warnings": [],
                    "entries": current["entries"],
                    "zhWords": zh_words,
                    "categories": current["categories"],
                }

    grok_cfg = get_effective_grok_config()
    key_label = (
        f"{grok_cfg.get('group_name')} · {grok_cfg.get('key_name')}"
        if grok_cfg.get("group_name")
        else (grok_cfg.get("key_name") or "Key 1")
    )
    if not grok_cfg.get("model"):
        raise HTTPException(
            status_code=400,
            detail="尚未选择翻译模型名称，请先打开 X 页面「Token 与代理」为 Key 绑定模型后再新增词条（已有词库检索不受影响）。",
        )
    if grok_cfg.get("unbound_multi_key"):
        raise HTTPException(
            status_code=400,
            detail=f"当前模型「{grok_cfg['model']}」尚未绑定到任何 Key 窗口，请先打开 X 页面「Token 与代理」将其绑定到对应 Key 后再新增词条。",
        )
    if not grok_cfg.get("api_base"):
        raise HTTPException(
            status_code=400,
            detail=f"「{key_label}」尚未配置 API 地址（Base URL），请先打开 X 页面「Token 与代理」填写后再新增词条。",
        )
    if not grok_cfg.get("api_key"):
        raise HTTPException(
            status_code=400,
            detail=f"「{key_label}」尚未配置 API Key，请先打开 X 页面「Token 与代理」填写后再新增词条（已有词库检索不受影响）。",
        )

    new_entry: Dict[str, Any] = {
        "zh": [],
        "en": [],
        "ja": [],
        "ko": [],
        "category": req_category or "未分类",
        "clicks": 0,
    }
    new_entry[src_lang] = [clean_word]
    query_langs = [lc for lc in TRANSLATE_LANG_ORDER if lc != "zh"] if src_lang == "zh" else list(TRANSLATE_LANG_ORDER)
    warnings: List[str] = []

    try:
        translated_map = await asyncio.to_thread(
            _translate_batch_with_grok_sync,
            clean_word,
            src_lang,
            query_langs,
            proxy_url,
            grok_cfg,
        )
        for tl in query_langs:
            vals = translated_map.get(tl) or []
            if tl == src_lang:
                merged_src = [clean_word]
                seen_src = {clean_word.lower()}
                for item in vals:
                    low = item.lower()
                    if low in seen_src:
                        continue
                    seen_src.add(low)
                    merged_src.append(item)
                    if len(merged_src) >= 4:
                        break
                new_entry[tl] = merged_src
            elif vals:
                new_entry[tl] = vals
            else:
                warnings.append(f"{TRANSLATE_LANG_META[tl]['label']}: 未返回有效译词")
    except Exception as exc:
        warnings.append(f"Grok 自动翻译失败: {exc}")

    if not new_entry["zh"]:
        new_entry["zh"] = [clean_word]
        warnings.append("中文未自动译出，已暂用原词展示，可点击「修改词条」调整中文写法")

    with _lexicon_lock:
        current = reload_translation_lexicon()
        target_cat = req_category or (current["categories"][0] if current["categories"] else "未分类")
        new_entry["category"] = target_cat
        if target_cat not in current["categories"]:
            _save_lexicon_categories_unlocked(list(current["categories"]) + [target_cat])
        next_entries = list(current["entries"]) + [new_entry]
        updated = _save_translation_lexicon_unlocked(next_entries)
        with _translate_cache_lock:
            _translate_cache.clear()
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "existed": False,
            "word": clean_word,
            "sourceLang": src_lang,
            "displayZh": new_entry["zh"][0] if new_entry["zh"] else clean_word,
            "entryIndex": len(next_entries) - 1,
            "entry": new_entry,
            "warnings": warnings,
            "entries": updated["entries"],
            "zhWords": zh_words,
            "categories": updated["categories"],
        }


def update_builtin_lexicon_entry(body: Dict[str, Any]) -> Dict[str, Any]:
    zh_list = _normalize_lexicon_term_list(body.get("zh"))
    en_list = _normalize_lexicon_term_list(body.get("en"))
    ja_list = _normalize_lexicon_term_list(body.get("ja"))
    ko_list = _normalize_lexicon_term_list(body.get("ko"))
    if not zh_list:
        raise HTTPException(status_code=400, detail="中文写法至少需要保留一个词汇，以便在词库中展示")

    original_word = str(body.get("originalWord") or "").strip().lstrip("#").strip().lower()
    raw_idx = body.get("index")
    idx_num = raw_idx if isinstance(raw_idx, int) and not isinstance(raw_idx, bool) else -1
    req_category = str(body.get("category") or "").strip()

    with _lexicon_lock:
        current = reload_translation_lexicon()
        entries = list(current["entries"])
        target_idx = -1

        if 0 <= idx_num < len(entries):
            if not original_word:
                target_idx = idx_num
            else:
                cand_zh = entries[idx_num].get("zh") or []
                if any(str(w or "").strip().lstrip("#").strip().lower() == original_word for w in cand_zh):
                    target_idx = idx_num

        if target_idx < 0 and original_word:
            for i, entry in enumerate(entries):
                if any(str(w or "").strip().lstrip("#").strip().lower() == original_word for w in (entry.get("zh") or [])):
                    target_idx = i
                    break

        if target_idx < 0:
            raise HTTPException(status_code=404, detail="未找到要修改的词条，请刷新后重试")

        prev_entry = entries[target_idx]
        next_cat = req_category or str(prev_entry.get("category") or "").strip() or "未分类"
        if next_cat not in current["categories"]:
            _save_lexicon_categories_unlocked(list(current["categories"]) + [next_cat])
        next_entry: Dict[str, Any] = {
            "zh": zh_list,
            "en": en_list,
            "ja": ja_list,
            "ko": ko_list,
            "category": next_cat,
            "clicks": int(prev_entry.get("clicks") or 0),
        }
        entries[target_idx] = next_entry
        updated = _save_translation_lexicon_unlocked(entries)
        with _translate_cache_lock:
            _translate_cache.clear()
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "word": next_entry["zh"][0],
            "displayZh": next_entry["zh"][0],
            "entryIndex": target_idx,
            "entry": next_entry,
            "entries": updated["entries"],
            "zhWords": zh_words,
            "categories": updated["categories"],
        }


def delete_builtin_lexicon_word(raw_word: str) -> Dict[str, Any]:
    clean_word = str(raw_word or "").strip().lstrip("#").strip()
    if not clean_word:
        raise HTTPException(status_code=400, detail="请指定要删除的词汇")

    target_lower = clean_word.lower()
    with _lexicon_lock:
        current = reload_translation_lexicon()
        removed = 0
        next_entries: List[Dict[str, Any]] = []
        for entry in current["entries"]:
            orig_zh = list(entry.get("zh") or [])
            filtered_zh: List[str] = []
            for w in orig_zh:
                if str(w or "").strip().lstrip("#").strip().lower() == target_lower:
                    removed += 1
                else:
                    filtered_zh.append(w)
            if orig_zh and not filtered_zh:
                continue
            next_entries.append({
                "zh": filtered_zh,
                "en": list(entry.get("en") or []),
                "ja": list(entry.get("ja") or []),
                "ko": list(entry.get("ko") or []),
                "category": str(entry.get("category") or "").strip() or "未分类",
                "clicks": int(entry.get("clicks") or 0),
            })
        if removed > 0:
            _save_translation_lexicon_unlocked(next_entries)
            with _translate_cache_lock:
                _translate_cache.clear()
        zh_words = _get_lexicon_zh_words(LEXICON["entries"])
        return {
            "ok": True,
            "removed": removed,
            "word": clean_word,
            "entries": LEXICON["entries"],
            "zhWords": zh_words,
            "categories": LEXICON["categories"],
        }


def record_builtin_lexicon_click(raw_word: str) -> Dict[str, Any]:
    clean_word = str(raw_word or "").strip().lstrip("#").strip()
    if not clean_word:
        raise HTTPException(status_code=400, detail="请指定词汇")
    target_lower = clean_word.lower()
    with _lexicon_lock:
        current = reload_translation_lexicon()
        updated_clicks = 0
        changed = False
        next_entries: List[Dict[str, Any]] = []
        for entry in current["entries"]:
            if any(str(w or "").strip().lstrip("#").strip().lower() == target_lower for w in (entry.get("zh") or [])):
                changed = True
                updated_clicks = int(entry.get("clicks") or 0) + 1
                next_entries.append({**entry, "clicks": updated_clicks})
            else:
                next_entries.append(entry)
        if changed:
            _save_translation_lexicon_unlocked(next_entries)
        zh_words = _get_lexicon_zh_words(LEXICON["entries"])
        return {
            "ok": True,
            "word": clean_word,
            "clicks": updated_clicks,
            "entries": LEXICON["entries"],
            "zhWords": zh_words,
            "categories": LEXICON["categories"],
        }


def move_builtin_lexicon_word(raw_word: str, raw_category: str) -> Dict[str, Any]:
    clean_word = str(raw_word or "").strip().lstrip("#").strip()
    clean_cat = str(raw_category or "").strip()
    if not clean_word or not clean_cat:
        raise HTTPException(status_code=400, detail="请指定词汇和目标大类")
    target_lower = clean_word.lower()
    with _lexicon_lock:
        current = reload_translation_lexicon()
        found = False
        next_entries: List[Dict[str, Any]] = []
        for entry in current["entries"]:
            if any(str(w or "").strip().lstrip("#").strip().lower() == target_lower for w in (entry.get("zh") or [])):
                found = True
                next_entries.append({**entry, "category": clean_cat})
            else:
                next_entries.append(entry)
        if not found:
            raise HTTPException(status_code=404, detail="未找到要移动的词条")
        if clean_cat not in current["categories"]:
            _save_lexicon_categories_unlocked(list(current["categories"]) + [clean_cat])
        updated = _save_translation_lexicon_unlocked(next_entries)
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "word": clean_word,
            "category": clean_cat,
            "entries": updated["entries"],
            "zhWords": zh_words,
            "categories": updated["categories"],
        }


def reorder_builtin_lexicon_words(
    raw_source_word: str,
    raw_target_word: str,
    raw_target_category: str = "",
) -> Dict[str, Any]:
    src_word = str(raw_source_word or "").strip().lstrip("#").strip()
    dst_word = str(raw_target_word or "").strip().lstrip("#").strip()
    req_cat = str(raw_target_category or "").strip()
    if not src_word or not dst_word:
        raise HTTPException(status_code=400, detail="请指定要排序的源标签和目标标签")
    src_lower = src_word.lower()
    dst_lower = dst_word.lower()

    def _matches(entry: Dict[str, Any], target: str) -> bool:
        return any(str(w or "").strip().lstrip("#").strip().lower() == target for w in (entry.get("zh") or []))

    with _lexicon_lock:
        current = reload_translation_lexicon()
        entries = [dict(e) for e in current["entries"]]
        from_idx = next((i for i, e in enumerate(entries) if _matches(e, src_lower)), -1)
        to_idx = next((i for i, e in enumerate(entries) if _matches(e, dst_lower)), -1)
        if from_idx < 0 or to_idx < 0:
            raise HTTPException(status_code=404, detail="未找到要排序的词条，请刷新后重试")
        moved = entries.pop(from_idx)
        resolved_cat = req_cat or str(current["entries"][to_idx].get("category") or "").strip() or str(moved.get("category") or "")
        if resolved_cat:
            moved["category"] = resolved_cat
            if resolved_cat not in current["categories"]:
                _save_lexicon_categories_unlocked(list(current["categories"]) + [resolved_cat])
        entries.insert(to_idx, moved)
        updated = _save_translation_lexicon_unlocked(entries)
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "word": src_word,
            "category": moved.get("category") or "",
            "entries": updated["entries"],
            "zhWords": zh_words,
            "categories": updated["categories"],
        }


def add_builtin_lexicon_category(raw_name: str) -> Dict[str, Any]:
    name = str(raw_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="请输入大类名称")
    if name == "全部" or name.lower() == "all":
        raise HTTPException(status_code=400, detail="该名称为系统保留名称，请换一个名称")
    with _lexicon_lock:
        current = reload_translation_lexicon()
        if any(c.lower() == name.lower() for c in current["categories"]):
            raise HTTPException(status_code=400, detail=f"大类「{name}」已存在")
        next_cats = _save_lexicon_categories_unlocked(list(current["categories"]) + [name])
        updated = reload_translation_lexicon()
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "name": name,
            "categories": next_cats,
            "entries": updated["entries"],
            "zhWords": zh_words,
        }


def delete_builtin_lexicon_category(raw_name: str) -> Dict[str, Any]:
    name = str(raw_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="请指定要删除的大类")
    with _lexicon_lock:
        current = reload_translation_lexicon()
        if name not in current["categories"]:
            raise HTTPException(status_code=404, detail=f"未找到大类「{name}」")
        remaining = [c for c in current["categories"] if c != name]
        if not remaining:
            raise HTTPException(status_code=400, detail="至少需要保留一个大类")
        affected = sum(1 for e in current["entries"] if e.get("category") == name)
        fallback_cat = "未分类" if name != "未分类" else remaining[0]
        next_cats = list(remaining)
        if affected > 0 and fallback_cat not in next_cats:
            next_cats.append(fallback_cat)
        _save_lexicon_categories_unlocked(next_cats)
        if affected > 0:
            next_entries = [
                {**e, "category": fallback_cat} if e.get("category") == name else e
                for e in current["entries"]
            ]
            updated = _save_translation_lexicon_unlocked(next_entries)
        else:
            updated = reload_translation_lexicon()
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "deleted": name,
            "fallbackCategory": fallback_cat,
            "categories": updated["categories"],
            "entries": updated["entries"],
            "zhWords": zh_words,
        }


def reorder_builtin_lexicon_categories(raw_categories: Any) -> Dict[str, Any]:
    if not isinstance(raw_categories, list):
        raise HTTPException(status_code=400, detail="请提供有效的大类排序列表")
    with _lexicon_lock:
        current = reload_translation_lexicon()
        existing_set = set(current["categories"])
        seen = set()
        next_order: List[str] = []
        for raw in raw_categories:
            name = str(raw or "").strip()
            if not name or name == "全部" or name.lower() == "all":
                continue
            if name not in existing_set or name in seen:
                continue
            seen.add(name)
            next_order.append(name)
        for existing in current["categories"]:
            if existing not in seen:
                seen.add(existing)
                next_order.append(existing)
        if not next_order:
            raise HTTPException(status_code=400, detail="大类列表不能为空")
        _save_lexicon_categories_unlocked(next_order)
        updated = reload_translation_lexicon()
        zh_words = _get_lexicon_zh_words(updated["entries"])
        return {
            "ok": True,
            "categories": updated["categories"],
            "entries": updated["entries"],
            "zhWords": zh_words,
        }


def export_builtin_lexicon_bundle() -> Dict[str, Any]:
    with _lexicon_lock:
        current = reload_translation_lexicon()
        return {
            "categories": list(current["categories"]),
            "entries": list(current["entries"]),
        }


def import_builtin_lexicon_bundle(raw_entries: Any, raw_categories: Any, mode: str = "merge") -> Dict[str, Any]:
    clean_cats: List[str] = []
    seen_cats: set = set()
    if isinstance(raw_categories, list):
        for raw_c in raw_categories:
            cname = str(raw_c or "").strip()
            if not cname or cname == "全部" or cname.lower() == "all":
                continue
            if cname.lower() in seen_cats:
                continue
            seen_cats.add(cname.lower())
            clean_cats.append(cname)

    normalized_entries: List[Dict[str, Any]] = []
    if isinstance(raw_entries, list):
        for raw_e in raw_entries:
            if not isinstance(raw_e, dict):
                continue
            zh = _normalize_lexicon_term_list(raw_e.get("zh"))
            if not zh:
                continue
            en = _normalize_lexicon_term_list(raw_e.get("en"))
            ja = _normalize_lexicon_term_list(raw_e.get("ja"))
            ko = _normalize_lexicon_term_list(raw_e.get("ko"))
            cat = str(raw_e.get("category") or "").strip() or (clean_cats[0] if clean_cats else "未分类")
            if cat not in clean_cats and cat.lower() not in seen_cats:
                seen_cats.add(cat.lower())
                clean_cats.append(cat)
            try:
                clicks = max(0, int(raw_e.get("clicks") or 0))
            except Exception:
                clicks = 0
            normalized_entries.append({
                "zh": zh,
                "en": en,
                "ja": ja,
                "ko": ko,
                "category": cat,
                "clicks": clicks,
            })

    with _lexicon_lock:
        current = reload_translation_lexicon()
        if mode == "overwrite":
            final_cats = clean_cats or ["未分类"]
            final_entries = normalized_entries
        else:
            final_cats = list(current["categories"])
            existing_cat_lowers = {c.lower() for c in final_cats}
            for c in clean_cats:
                if c.lower() not in existing_cat_lowers:
                    existing_cat_lowers.add(c.lower())
                    final_cats.append(c)
            if not final_cats:
                final_cats = ["未分类"]

            final_entries = [dict(e) for e in current["entries"]]
            key_to_idx: Dict[str, int] = {}
            for idx, existing in enumerate(final_entries):
                for z in (existing.get("zh") or []):
                    zk = str(z or "").strip().lstrip("#").strip().lower()
                    if zk and zk not in key_to_idx:
                        key_to_idx[zk] = idx

            for imp in normalized_entries:
                matched_idx = -1
                for z in imp["zh"]:
                    zk = z.lower()
                    if zk in key_to_idx:
                        matched_idx = key_to_idx[zk]
                        break
                if matched_idx >= 0:
                    prev = final_entries[matched_idx]
                    merged = {
                        "zh": _normalize_lexicon_term_list(list(prev.get("zh") or []) + imp["zh"]),
                        "en": _normalize_lexicon_term_list(list(prev.get("en") or []) + imp["en"]),
                        "ja": _normalize_lexicon_term_list(list(prev.get("ja") or []) + imp["ja"]),
                        "ko": _normalize_lexicon_term_list(list(prev.get("ko") or []) + imp["ko"]),
                        "category": str(prev.get("category") or "").strip() or imp["category"],
                        "clicks": max(int(prev.get("clicks") or 0), imp["clicks"]),
                    }
                    final_entries[matched_idx] = merged
                else:
                    new_idx = len(final_entries)
                    final_entries.append(imp)
                    for z in imp["zh"]:
                        zk = z.lower()
                        if zk and zk not in key_to_idx:
                            key_to_idx[zk] = new_idx

        _save_lexicon_categories_unlocked(final_cats)
        updated = _save_translation_lexicon_unlocked(final_entries)
        with _translate_cache_lock:
            _translate_cache.clear()
        return {
            "categoriesCount": len(updated["categories"]),
            "entriesCount": len(updated["entries"]),
            "importedCount": len(normalized_entries),
        }

