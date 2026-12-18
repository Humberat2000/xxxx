import asyncio
import base64
import copy
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from fastapi import HTTPException

from . import config
from .boolean_query import compile_gallery_dl_content_expr, parse_boolean_query_ast
from .db import (
    append_history_entry,
    load_ai_filter_index,
    upsert_ai_filter_record,
)
from .files_service import invalidate_local_thumb_index_cache, scan_folder_media_index, strip_ext_lower
from .tasks import task_manager
from .translate_service import (
    GrokTimeoutError,
    _extract_api_error_detail,
    _http_post_json_sync,
    _is_proxy_tcp_reachable,
    _is_timeout_exception,
)

try:
    from PIL import Image, ImageOps  # type: ignore
except Exception:
    Image = None  # type: ignore
    ImageOps = None  # type: ignore

AI_VISION_TIMEOUT_SEC = 45.0
MAX_THUMB_EDGE = 512
MAX_THUMB_BYTES = 12 * 1024 * 1024
MAX_ORIG_BYTES = 45 * 1024 * 1024
AI_TG_THUMBS_DIR = (config.SANDBOX_ROOT / "ai_tg_thumbs") if config.IS_CLOUD_SANDBOX else (config.APP_DIR / "ai_tg_thumbs")


def tg_thumb_safe_key(chat_id_str: str, msg_id: int) -> str:
    raw = f"tg_{str(chat_id_str or '').strip()}_{int(msg_id)}"
    return re.sub(r"[^a-zA-Z0-9_-]", "_", raw)[:120]


def save_tg_thumb_cache(safe_key: str, raw_bytes: bytes) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]", "_", str(safe_key or "").strip())[:120]
    if not clean or not raw_bytes:
        return ""
    try:
        AI_TG_THUMBS_DIR.mkdir(parents=True, exist_ok=True)
        out_path = (AI_TG_THUMBS_DIR / f"{clean}.jpg").resolve()
        out_path.relative_to(AI_TG_THUMBS_DIR.resolve())
        _write_atomic_bytes(out_path, raw_bytes)
        return f"tg-thumb://{clean}.jpg"
    except Exception:
        return ""


def resolve_tg_thumb_cache_file(raw_url: str) -> Optional[Path]:
    u = str(raw_url or "").strip()
    if not u.startswith("tg-thumb://"):
        return None
    name = u[len("tg-thumb://") :].strip()
    if not re.match(r"^[a-zA-Z0-9_-]+\.jpg$", name):
        return None
    try:
        base = AI_TG_THUMBS_DIR.resolve()
        cand = (base / name).resolve()
        cand.relative_to(base)
        if cand.is_file() and not cand.is_symlink():
            return cand
    except Exception:
        return None
    return None

VIDEO_OR_GIF_EXTS = {
    "mp4",
    "m4v",
    "mov",
    "webm",
    "mkv",
    "avi",
    "ts",
    "flv",
    "wmv",
    "m3u8",
    "mpd",
    "gifv",
    "3gp",
    "ogv",
    "gif",
}

IMAGE_EXTS = {"jpg", "jpeg", "png", "webp", "avif", "jfif", "bmp", "heic"}

ALLOWED_X_MEDIA_HOST_RE = re.compile(r"(?:^|\.)(?:twimg\.com|x\.com|twitter\.com)$", re.I)

AI_VISION_SYSTEM_PROMPT = """你是一个精准的图像内容分类审核助手。请严格依据用户提供的【筛选规则】判断图片是否符合要求。

【输出格式死规定】
1. 必须且只能输出一个合法的纯 JSON 对象：{"match": true, "reason": "不超过15字的简短原因"}（符合时 true，不符合时 false）。
2. 严禁输出 <think>...</think> 思考标签、Markdown 代码块（如 ```json）或任何额外解释文字。
3. "match" 必须是严格布尔值 true 或 false；"reason" 必须用简短中文直指判断依据（不超过15字）。"""


def is_allowed_x_media_url(raw_url: str) -> bool:
    u = str(raw_url or "").strip()
    if not u:
        return False
    try:
        parsed = urlparse(u)
    except Exception:
        return False
    if parsed.scheme.lower() not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    return bool(host and ALLOWED_X_MEDIA_HOST_RE.search(host))


def is_video_or_gif_media(media_url: str, meta: Optional[Dict[str, Any]] = None) -> bool:
    m = meta if isinstance(meta, dict) else {}
    ext = str(m.get("extension") or "").strip().lower().lstrip(".")
    mtype = str(m.get("type") or "").strip().lower()
    if mtype in {"video", "animated_gif"}:
        return True
    if ext in VIDEO_OR_GIF_EXTS:
        return True
    low = str(media_url or "").strip().lower()
    if not low:
        return False
    if any(tok in low for tok in ("video.twimg.com", "/tweet_video/", "/ext_tw_video/", ".mp4", ".m3u8", ".mpd", ".gifv", ".webm", ".mov", ".gif")):
        return True
    try:
        path_low = urlparse(low).path.lower()
        p_ext = path_low.rsplit(".", 1)[-1] if "." in path_low else ""
        if p_ext in VIDEO_OR_GIF_EXTS:
            return True
    except Exception:
        pass
    return False


def to_x_thumb_and_orig(
    media_url: str,
    meta: Optional[Dict[str, Any]] = None,
    size_preset: str = "",
) -> Tuple[str, List[str]]:
    raw = str(media_url or "").strip()
    m = meta if isinstance(meta, dict) else {}
    raw_sizes = [s.strip() for s in str(size_preset or "").split(",") if s.strip()]
    ordered_sizes: List[str] = []
    for s in (raw_sizes + list(config.DEFAULT_SIZES)):
        if s and s not in ordered_sizes:
            ordered_sizes.append(s)

    if not raw or not is_allowed_x_media_url(raw):
        return "", []

    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    path = parsed.path or ""

    if host.endswith("pbs.twimg.com") and "/media/" in path:
        base_path = re.sub(r":(?:orig|large|medium|small|thumb|4096x4096)$", "", path)
        clean_url_base = urlunparse((parsed.scheme, parsed.netloc, base_path, "", "", ""))
        query_dict = dict(parse_qsl(parsed.query, keep_blank_values=False))
        ext_hint = str(m.get("extension") or query_dict.get("format") or "").strip().lower().lstrip(".")
        if ext_hint not in {"jpg", "jpeg", "png", "webp"}:
            if base_path.lower().endswith(".png"):
                ext_hint = "png"
            elif base_path.lower().endswith(".webp"):
                ext_hint = "webp"
            else:
                ext_hint = "jpg"
        orig_fmt = "jpg" if ext_hint == "jpeg" else ext_hint

        if "." in base_path.rsplit("/", 1)[-1] and not query_dict.get("format"):
            # Legacy URL form like .../media/xxx.jpg
            thumb_q = urlencode({"format": "jpg", "name": "small"})
            stem_no_ext = base_path.rsplit(".", 1)[0]
            thumb_url = urlunparse((parsed.scheme, parsed.netloc, stem_no_ext, "", thumb_q, ""))
            orig_candidates = [
                urlunparse((parsed.scheme, parsed.netloc, stem_no_ext, "", urlencode({"format": orig_fmt, "name": sz}), ""))
                for sz in ordered_sizes
            ]
        else:
            thumb_url = f"{clean_url_base}?{urlencode({'format': 'jpg', 'name': 'small'})}"
            orig_candidates = [
                f"{clean_url_base}?{urlencode({'format': orig_fmt, 'name': sz})}"
                for sz in ordered_sizes
            ]
        if raw not in orig_candidates:
            orig_candidates.append(raw)
        return thumb_url, orig_candidates

    # Non-standard X media URL fallback
    q_items = dict(parse_qsl(parsed.query, keep_blank_values=False))
    if "name" in q_items or host.endswith("pbs.twimg.com"):
        thumb_q = dict(q_items)
        thumb_q["name"] = "small"
        thumb_url = urlunparse((parsed.scheme, parsed.netloc, path, "", urlencode(thumb_q), ""))
    else:
        thumb_url = raw
    return thumb_url, [raw]


def _detect_image_mime(data: bytes, content_type: str = "") -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "image/gif"
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if ct in {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"}:
        return "image/jpeg" if ct == "image/jpg" else ct
    return ""


def prepare_thumb_data_uri(raw_bytes: bytes, content_type: str = "", max_edge: int = MAX_THUMB_EDGE) -> Tuple[str, str]:
    mime = _detect_image_mime(raw_bytes, content_type)
    if not mime:
        raise ValueError("拉取的缩略图不是有效图片格式（可能触发了登录墙或 404）")

    if Image is not None:
        try:
            with Image.open(BytesIO(raw_bytes)) as img_raw:
                img = ImageOps.exif_transpose(img_raw) if ImageOps is not None else img_raw
                w, h = img.size
                needs_resize = max(w, h) > max_edge
                needs_compress = mime != "image/jpeg" or len(raw_bytes) > 120 * 1024 or img.mode not in ("RGB", "L")
                if needs_resize or needs_compress:
                    if img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info):
                        rgba = img.convert("RGBA")
                        bg = Image.new("RGB", rgba.size, (255, 255, 255))
                        bg.paste(rgba, mask=rgba.split()[-1])
                        rgb = bg
                    else:
                        rgb = img.convert("RGB")
                    if needs_resize:
                        rgb.thumbnail((max_edge, max_edge))
                    out_buf = BytesIO()
                    rgb.save(out_buf, format="JPEG", quality=85, optimize=True)
                    encoded = base64.b64encode(out_buf.getvalue()).decode("ascii")
                    return f"data:image/jpeg;base64,{encoded}", "image/jpeg"
        except Exception:
            pass

    encoded = base64.b64encode(raw_bytes).decode("ascii")
    return f"data:{mime};base64,{encoded}", mime


def _curl_fetch_binary_sync(
    curl_bin: str,
    url: str,
    req_headers: Dict[str, str],
    proxy_url: str,
    timeout_sec: float,
    max_bytes: int,
    force_ipv4: bool = False,
) -> Tuple[bytes, str]:
    def _esc(val: str) -> str:
        return str(val).replace("\\", "\\\\").replace('"', '\\"')

    ua = req_headers.get("User-Agent") or "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    max_sec = max(10, int(round(timeout_sec)))
    cfg_lines = [
        f'url = "{_esc(url)}"',
        "location",
        "connect-timeout = 10",
        f"max-time = {max_sec}",
        'write-out = "\\n__HTTP_CODE__:%{http_code}"',
        "silent",
        "show-error",
        f'user-agent = "{ua}"',
    ]
    if proxy_url:
        cfg_lines.append(f'proxy = "{_esc(proxy_url)}"')
    else:
        cfg_lines.append('noproxy = "*"')
    for hk, hv in req_headers.items():
        if hk.lower() != "user-agent":
            cfg_lines.append(f'header = "{_esc(f"{hk}: {hv}")}"')

    cmd = [curl_bin, "-K", "-"]
    if force_ipv4:
        cmd.insert(1, "-4")
    proc = subprocess.run(
        cmd,
        input=("\n".join(cfg_lines) + "\n").encode("utf-8"),
        capture_output=True,
        timeout=timeout_sec + 5.0,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
    )
    raw_out = proc.stdout or b""
    err_s = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
    marker = b"\n__HTTP_CODE__:"
    status_code = 0
    body_bytes = raw_out
    has_marker = marker in raw_out
    if has_marker:
        body_bytes, code_bytes = raw_out.rsplit(marker, 1)
        try:
            status_code = int(code_bytes.decode("ascii", errors="ignore").strip() or "0")
        except ValueError:
            status_code = 0

    if proc.returncode != 0 and (not has_marker or status_code == 0):
        raise RuntimeError(err_s or f"curl 拉取图片失败 (code {proc.returncode})")
    if has_marker and status_code == 0:
        raise RuntimeError(err_s or "代理未返回有效 HTTP 响应")
    if status_code >= 400:
        raise RuntimeError(f"HTTP {status_code}")
    if len(body_bytes) > max_bytes:
        raise ValueError("图片体积超出安全上限")
    if not body_bytes:
        raise RuntimeError("拉取到的图片为空")
    return body_bytes, ""


def fetch_binary_sync(
    url: str,
    proxy_url: str = "",
    headers: Optional[Dict[str, str]] = None,
    timeout_sec: float = 25.0,
    max_bytes: int = MAX_ORIG_BYTES,
) -> Tuple[bytes, str]:
    if not is_allowed_x_media_url(url):
        raise ValueError("仅允许拉取 X/Twitter 官方媒体域名图片")

    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    req_headers: Dict[str, str] = {
        "User-Agent": ua,
        "Referer": "https://x.com/",
        **(headers or {}),
    }

    if proxy_url and proxy_url.lower().startswith("socks"):
        curl_bin = shutil.which("curl.exe") or shutil.which("curl")
        if not curl_bin:
            raise RuntimeError("使用 SOCKS 代理拉取图片需要系统可用 curl")
        try:
            return _curl_fetch_binary_sync(curl_bin, url, req_headers, proxy_url, timeout_sec, max_bytes, force_ipv4=False)
        except Exception as socks_exc:
            if (
                proxy_url.lower().startswith("socks5://")
                and not str(socks_exc).startswith("HTTP ")
                and not isinstance(socks_exc, ValueError)
            ):
                socks5h_url = "socks5h://" + proxy_url[len("socks5://"):]
                return _curl_fetch_binary_sync(curl_bin, url, req_headers, socks5h_url, timeout_sec, max_bytes, force_ipv4=False)
            raise

    req = urllib.request.Request(url, method="GET", headers=req_headers)
    if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    else:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", 200) or 200)
            if status >= 400:
                raise RuntimeError(f"HTTP {status}")
            ct = str(resp.headers.get("Content-Type") or "")
            chunks: List[bytes] = []
            total = 0
            while True:
                buf = resp.read(65536)
                if not buf:
                    break
                total += len(buf)
                if total > max_bytes:
                    raise ValueError("图片体积超出安全上限")
                chunks.append(buf)
            data = b"".join(chunks)
            if not data:
                raise RuntimeError("拉取到的图片为空")
            return data, ct
    except urllib.error.HTTPError as he:
        raise RuntimeError(f"HTTP {he.code}") from he
    except Exception as exc:
        if isinstance(exc, ValueError):
            raise
        curl_bin = shutil.which("curl.exe") or shutil.which("curl")
        if curl_bin:
            return _curl_fetch_binary_sync(
                curl_bin,
                url,
                req_headers,
                proxy_url,
                timeout_sec,
                max_bytes,
                force_ipv4=not bool(proxy_url),
            )
        raise


def _strip_think_and_fences(raw_text: str) -> str:
    txt = str(raw_text or "").strip()
    txt = re.sub(r"<think>[\s\S]*?</think>", "", txt, flags=re.I)
    txt = re.sub(r"<think>[\s\S]*$", "", txt, flags=re.I)
    txt = re.sub(r"```(?:json|JSON)?\s*", "", txt)
    txt = txt.replace("```", "").strip()
    return txt


def _extract_first_json_object(cleaned: str) -> Optional[Dict[str, Any]]:
    decoder = json.JSONDecoder()
    for idx, ch in enumerate(cleaned):
        if ch != "{":
            continue
        try:
            obj, _ = decoder.raw_decode(cleaned, idx)
            if isinstance(obj, dict):
                return obj
        except Exception:
            continue
    return None


def parse_ai_vision_response_text(raw_content: str) -> Dict[str, Any]:
    cleaned = _strip_think_and_fences(raw_content)
    parsed = _extract_first_json_object(cleaned)
    if not parsed:
        raise ValueError(f"AI 返回内容不包含有效 JSON: {cleaned[:120]}")

    raw_match = parsed.get("match")
    if isinstance(raw_match, bool):
        matched = raw_match
    elif isinstance(raw_match, str):
        low = raw_match.strip().lower()
        if low in {"true", "yes", "1"}:
            matched = True
        elif low in {"false", "no", "0"}:
            matched = False
        else:
            raise ValueError("AI 返回 JSON 的 match 字段不是布尔值")
    else:
        raise ValueError("AI 返回 JSON 缺少有效的 match 字段")

    raw_reason = str(parsed.get("reason") or "").strip()
    raw_reason = re.sub(r"\s+", " ", raw_reason)
    if len(raw_reason) > 40:
        raw_reason = raw_reason[:39] + "…"
    return {
        "match": matched,
        "reason": raw_reason or ("符合筛选规则" if matched else "未符合筛选规则"),
    }


def _extract_assistant_content(raw_body: str) -> str:
    try:
        outer = json.loads(raw_body)
    except Exception as exc:
        raise RuntimeError(f"AI 接口返回非 JSON 响应: {exc}") from exc
    if not isinstance(outer, dict):
        raise RuntimeError("AI 接口返回结构异常")
    choices = outer.get("choices")
    if not isinstance(choices, list) or not choices:
        err = outer.get("error")
        if isinstance(err, dict) and err.get("message"):
            raise RuntimeError(str(err["message"]))
        raise RuntimeError("AI 接口未返回 choices 结果")
    msg = choices[0].get("message") if isinstance(choices[0], dict) else {}
    if not isinstance(msg, dict):
        raise RuntimeError("AI 返回 message 结构缺失")
    content = msg.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: List[str] = []
        for blk in content:
            if isinstance(blk, dict) and blk.get("type") == "text":
                parts.append(str(blk.get("text") or ""))
            elif isinstance(blk, str):
                parts.append(blk)
        return "\n".join(parts)
    if msg.get("refusal"):
        raise RuntimeError(f"模型拒答: {msg.get('refusal')}")
    return str(content or "")


def _strip_vision_payload_for_400(payload: Dict[str, Any], strip_detail: bool = False) -> Dict[str, Any]:
    msgs = copy.deepcopy(payload.get("messages") or [])
    if strip_detail:
        for m in msgs:
            c = m.get("content")
            if isinstance(c, list):
                for part in c:
                    if isinstance(part, dict) and part.get("type") == "image_url" and isinstance(part.get("image_url"), dict):
                        part["image_url"].pop("detail", None)
    return {
        "model": payload.get("model", ""),
        "messages": msgs,
    }


def _build_vision_json_schema_response_format() -> Dict[str, Any]:
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "vision_filter_verdict",
            "strict": True,
            "schema": {
                "type": "object",
                "properties": {
                    "match": {"type": "boolean"},
                    "reason": {"type": "string"},
                },
                "required": ["match", "reason"],
                "additionalProperties": False,
            },
        },
    }


def analyze_image_with_ai_sync(
    data_uri: str,
    filter_prompt: str,
    meta_context: Optional[Dict[str, Any]] = None,
    vision_model_override: str = "",
    vision_reasoning_override: str = "",
    vision_params_override: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    target_model = (vision_model_override or str(config.user_settings.get("ai_vision_model") or "")).strip()
    cfg = config.get_effective_grok_config(target_model)
    model = str(cfg.get("model") or "").strip()
    api_base = str(cfg.get("api_base") or "").strip()
    api_key = str(cfg.get("api_key") or "").strip()

    if cfg.get("unbound_multi_key"):
        raise RuntimeError(f"识图模型「{model}」尚未在多 Key 设置中绑定专属分组与 API Key")
    if not api_base:
        raise RuntimeError("尚未配置 AI API Base URL")
    if not api_key:
        raise RuntimeError("尚未配置 AI API Key")
    if not model:
        raise RuntimeError("尚未选择识图使用的模型")

    m = meta_context if isinstance(meta_context, dict) else {}
    author_obj = m.get("author") if isinstance(m.get("author"), dict) else {}
    author_name = str(author_obj.get("name") or m.get("author_name") or "").strip()
    tweet_text = re.sub(r"\s+", " ", str(m.get("content") or "")).strip()
    if len(tweet_text) > 260:
        tweet_text = tweet_text[:259] + "…"

    is_tg_ctx = str(m.get("platform") or "").strip().lower() == "telegram"
    ctx_block = (
        f"【Telegram 消息上下文】\n来源对话: {author_name or 'Telegram'}\n文案: {tweet_text or '(无)'}"
        if is_tg_ctx
        else f"【推文辅助上下文】\n作者: @{author_name or 'unknown'}\n文案: {tweet_text or '(无)'}"
    )

    user_prompt = (
        f"【筛选规则】\n{filter_prompt.strip()}\n\n"
        f"{ctx_block}\n\n"
        "请判断附图是否严格符合上述筛选规则，仅输出 JSON。"
    )

    messages: List[Dict[str, Any]] = [
        {"role": "system", "content": AI_VISION_SYSTEM_PROMPT},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": user_prompt},
                {"type": "image_url", "image_url": {"url": data_uri, "detail": "low"}},
            ],
        },
    ]

    raw_base_params = (
        vision_params_override
        if isinstance(vision_params_override, dict)
        else cfg.get("vision_model_params")
    )
    fallback_effort = config.normalize_grok_reasoning_effort(
        vision_reasoning_override or config.user_settings.get("ai_vision_reasoning_effort") or "auto"
    )
    vision_params = config.normalize_ai_model_params(
        raw_base_params if isinstance(raw_base_params, dict) else {},
        {**config.DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": fallback_effort},
        strict=False,
    )
    requested_effort = config.normalize_grok_reasoning_effort(
        vision_reasoning_override or vision_params.get("grok_reasoning_effort") or "auto"
    )
    rules = config.get_model_payload_rules(
        model,
        requested_effort,
        str(vision_params.get("grok_response_format") or "json_object"),
    )

    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
    }
    if rules["temp_visible"]:
        raw_temp = float(vision_params.get("grok_temperature", config.DEFAULT_GROK_TEMPERATURE))
        t_val = min(float(rules["temp_max"]), max(float(rules["temp_min"]), raw_temp))
        if not (
            rules["vendor"] == "anthropic"
            and rules["top_p_visible"]
            and vision_params.get("grok_top_p") is not None
        ):
            payload["temperature"] = round(t_val, 2)

    if rules["top_p_visible"] and vision_params.get("grok_top_p") is not None:
        raw_tp = float(vision_params["grok_top_p"])
        payload["top_p"] = round(min(float(rules["top_p_max"]), max(float(rules["top_p_min"]), raw_tp)), 2)

    if rules["penalties_visible"]:
        if vision_params.get("grok_presence_penalty") is not None:
            payload["presence_penalty"] = float(vision_params["grok_presence_penalty"])
        if vision_params.get("grok_frequency_penalty") is not None:
            payload["frequency_penalty"] = float(vision_params["grok_frequency_penalty"])

    is_default_reasoning = (
        requested_effort == "auto"
        or (
            rules.get("reasoning_default") is not None
            and rules["reasoning_effective"] == rules.get("reasoning_default")
        )
    )
    if rules["reasoning_effective"] != "auto" and not is_default_reasoning:
        payload["reasoning_effort"] = rules["reasoning_effective"]

    if vision_params.get("grok_max_tokens") is not None:
        capped_max = min(int(rules["max_tokens_max"]), max(16, int(vision_params["grok_max_tokens"])))
        payload[str(rules["max_tokens_field"])] = capped_max

    if rules["seed_visible"] and vision_params.get("grok_seed") is not None:
        payload["seed"] = int(vision_params["grok_seed"])

    if rules["rf_effective"] == "json_schema":
        payload["response_format"] = _build_vision_json_schema_response_format()
    elif rules["rf_effective"] == "json_object":
        payload["response_format"] = {"type": "json_object"}

    endpoint = f"{api_base}/chat/completions"
    headers = {"Authorization": f"Bearer {api_key}"}

    x_proxy = str(config.user_settings.get("proxy") or "").strip()
    try:
        x_proxy = config.normalize_proxy_url(x_proxy) if x_proxy else ""
    except Exception:
        x_proxy = ""
    use_proxy = bool(cfg.get("use_proxy", False))
    routes: List[str] = config.build_proxy_route_candidates(x_proxy, prefer_proxy=use_proxy, include_socks5h=True)

    def _call_with_400_fallback(route_proxy: str) -> Tuple[int, str]:
        curr_payload = dict(payload)
        code, body = _http_post_json_sync(endpoint, headers, curr_payload, route_proxy, AI_VISION_TIMEOUT_SEC)
        for _ in range(2):
            if code not in (400, 422):
                break
            compat = config.build_next_compatible_payload(curr_payload, code, body)
            if compat is None:
                break
            curr_payload, _ = compat
            code, body = _http_post_json_sync(endpoint, headers, curr_payload, route_proxy, AI_VISION_TIMEOUT_SEC)
        if code in (400, 422):
            has_extra_opts = any(
                k in curr_payload
                for k in (
                    "temperature",
                    "top_p",
                    "reasoning_effort",
                    "response_format",
                    "seed",
                    "presence_penalty",
                    "frequency_penalty",
                    "max_tokens",
                    "max_completion_tokens",
                )
            )
            if has_extra_opts:
                bare_payload = _strip_vision_payload_for_400(curr_payload, strip_detail=False)
                code, body = _http_post_json_sync(endpoint, headers, bare_payload, route_proxy, AI_VISION_TIMEOUT_SEC)
            if code in (400, 422) and "detail" in (body or "").lower():
                bare_no_detail = _strip_vision_payload_for_400(curr_payload, strip_detail=True)
                code, body = _http_post_json_sync(endpoint, headers, bare_no_detail, route_proxy, AI_VISION_TIMEOUT_SEC)
        return code, body

    last_exc: Optional[BaseException] = None
    for idx, route in enumerate(routes):
        if route and not _is_proxy_tcp_reachable(route):
            if idx + 1 < len(routes):
                continue
            raise RuntimeError(f"AI 请求代理不可达: {route}")
        try:
            status_code, resp_body = _call_with_400_fallback(route)
            if status_code >= 400:
                detail = _extract_api_error_detail(status_code, resp_body)
                raise RuntimeError(detail)
            content_text = _extract_assistant_content(resp_body)
            parsed = parse_ai_vision_response_text(content_text)
            return {
                "match": bool(parsed["match"]),
                "reason": parsed["reason"],
                "model": model,
            }
        except Exception as exc:
            last_exc = exc
            if _is_timeout_exception(exc):
                raise GrokTimeoutError("AI 识图请求超时（超过45秒未响应），已中止重试避免重复计费") from exc
            if idx + 1 < len(routes):
                # Fast network/proxy transport fallback across direct <-> proxy (never retry after read timeout)
                if isinstance(exc, (urllib.error.URLError, OSError, socket.error)):
                    continue
                low_e = str(exc).lower()
                if any(k in low_e for k in ("connection", "ssl", "eof", "proxy", "reset")) and "timeout" not in low_e and "timed out" not in low_e:
                    continue
            raise

    if last_exc:
        raise last_exc
    raise RuntimeError("AI 识图请求失败")


class IncrementalGalleryDlStreamParser:
    def __init__(self) -> None:
        self._decoder = json.JSONDecoder()
        self._buf = ""
        self._entered_root = False
        self._seen_urls: set = set()

    def _walk(self, node: Any, out: List[Tuple[str, Dict[str, Any]]]) -> None:
        if isinstance(node, list):
            if len(node) >= 3 and node[0] == 3 and isinstance(node[1], str) and isinstance(node[2], dict):
                url = node[1].strip()
                if url and url not in self._seen_urls:
                    self._seen_urls.add(url)
                    out.append((url, node[2]))
                return
            for sub in node:
                self._walk(sub, out)

    def feed(self, chunk: str, final: bool = False) -> List[Tuple[str, Dict[str, Any]]]:
        if chunk:
            self._buf += chunk
        out: List[Tuple[str, Dict[str, Any]]] = []
        buf = self._buf
        n = len(buf)
        idx = 0

        while idx < n:
            while idx < n and (buf[idx].isspace() or buf[idx] == ","):
                idx += 1
            if idx >= n:
                break

            ch = buf[idx]
            if ch == "]":
                self._entered_root = False
                idx += 1
                continue

            if ch == "[" and not self._entered_root:
                j = idx + 1
                while j < n and buf[j].isspace():
                    j += 1
                if j >= n:
                    if not final:
                        break
                    self._entered_root = True
                elif buf[j] in "[]":
                    self._entered_root = True
                    idx += 1
                    continue
                else:
                    self._entered_root = True

            if buf[idx] not in "[{":
                nl = buf.find("\n", idx)
                if nl == -1:
                    if final:
                        idx = n
                    break
                idx = nl + 1
                continue

            try:
                obj, end_idx = self._decoder.raw_decode(buf, idx)
                self._walk(obj, out)
                idx = end_idx
            except json.JSONDecodeError:
                if not final:
                    break
                idx += 1

        self._buf = buf[idx:] if idx < n else ""
        return out


def parse_gallery_dl_json_output(raw_stdout: str) -> List[Tuple[str, Dict[str, Any]]]:
    parser = IncrementalGalleryDlStreamParser()
    return parser.feed(raw_stdout or "", final=True)


def _format_meta_date(raw_date: Any, fmt: str = "") -> str:
    s = str(raw_date or "").strip()
    if not s:
        return ""
    dt: Optional[datetime] = None
    for candidate in (s, s.replace("Z", "+00:00")):
        try:
            dt = datetime.fromisoformat(candidate)
            break
        except Exception:
            pass
    if dt is None:
        for p in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                dt = datetime.strptime(s[:19], p)
                break
            except Exception:
                pass
    if dt is None:
        return re.sub(r"[:\s/]+", "-", s)[:19]
    if fmt:
        try:
            return dt.strftime(fmt)
        except Exception:
            pass
    return dt.strftime("%Y-%m-%d_%H-%M-%S")


def render_x_filename(
    template: str,
    meta: Dict[str, Any],
    ext: str,
    fallback_tid: str,
    fallback_num: str,
    windows_filenames: bool = True,
) -> str:
    tmpl = str(template or "").strip() or "{tweet_id}_{num}.{extension}"
    author_obj = meta.get("author") if isinstance(meta.get("author"), dict) else {}
    author_name = str(author_obj.get("name") or meta.get("author_name") or "unknown").strip()
    author_nick = str(author_obj.get("nick") or author_name).strip()
    tid = str(meta.get("tweet_id") or fallback_tid or "").strip() or "tweet"
    num = str(meta.get("num") if meta.get("num") not in (None, "") else (fallback_num or "1")).strip()
    clean_ext = str(ext or meta.get("extension") or "jpg").strip().lower().lstrip(".") or "jpg"
    if clean_ext == "jpeg":
        clean_ext = "jpg"
    raw_content = str(meta.get("content") or "").strip()
    raw_content = re.sub(r"[\r\n\t]+", " ", raw_content)[:48]

    def _sub_token(m_obj: re.Match) -> str:
        expr = str(m_obj.group(1) or "").strip()
        fmt = ""
        if ":" in expr:
            expr, fmt = expr.split(":", 1)
        expr_l = expr.strip()
        if expr_l == "tweet_id":
            return tid
        if expr_l == "num":
            return num
        if expr_l in {"extension", "ext"}:
            return clean_ext
        if expr_l in {"author[name]", "author"}:
            return config.sanitize_filename_part(author_name)
        if expr_l == "author[nick]":
            return config.sanitize_filename_part(author_nick)
        if expr_l == "date":
            return config.sanitize_filename_part(_format_meta_date(meta.get("date"), fmt))
        if expr_l == "content":
            return config.sanitize_filename_part(raw_content or tid)
        if expr_l in meta:
            return config.sanitize_filename_part(str(meta.get(expr_l) or ""))
        return ""

    rendered = re.sub(r"\{([^{}]+)\}", _sub_token, tmpl)
    rendered = rendered.strip().strip("/\\")
    if not rendered:
        rendered = f"{tid}_{num}.{clean_ext}"
    if "." not in Path(rendered).name:
        rendered = f"{rendered}.{clean_ext}"
    if windows_filenames:
        rendered = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", rendered)
        rendered = rendered.rstrip(" .")
    else:
        rendered = re.sub(r'[/\\\x00]', "_", rendered)
    if not rendered:
        rendered = f"{tid}_{num}.{clean_ext}"
    return rendered


def _resolve_target_file_path(
    resolved_dir: Path,
    folder_mode: str,
    author_name: str,
    filename: str,
    include_twitter_subdir: bool = True,
) -> Path:
    base_root = resolved_dir.resolve()
    safe_name = Path(filename).name
    if str(folder_mode or "flat").strip().lower() != "flat":
        safe_author = config.sanitize_filename_part(author_name or "unknown")
        if include_twitter_subdir:
            candidate = (base_root / "twitter" / safe_author / safe_name).resolve()
        else:
            candidate = (base_root / safe_author / safe_name).resolve()
    else:
        candidate = (base_root / safe_name).resolve()
    candidate.relative_to(base_root)
    return candidate


def _resolve_ai_preset_context(
    payload: Dict[str, Any],
    resolved_dir: Path,
) -> Dict[str, Any]:
    ai_cfg = config.normalize_ai_filter_settings(payload, config.user_settings)
    presets = ai_cfg.get("ai_filter_prompt_presets") or []
    req_preset_id = re.sub(
        r"[^a-zA-Z0-9_-]",
        "",
        str(payload.get("ai_filter_active_preset_id") or ai_cfg.get("ai_filter_active_preset_id") or "").strip(),
    )[:64]
    matched_preset = next((p for p in presets if str(p.get("id") or "") == req_preset_id), None)
    if matched_preset is None and presets:
        matched_preset = next(
            (p for p in presets if str(p.get("id") or "") == str(ai_cfg.get("ai_filter_active_preset_id") or "")),
            presets[0],
        )

    preset_id = (
        req_preset_id
        or str((matched_preset or {}).get("id") or "")
        or config.LEGACY_ARCHIVE_PRESET_ID
    )
    preset_name = (
        str(payload.get("ai_filter_active_preset_name") or "").strip()
        or str((matched_preset or {}).get("name") or "").strip()
        or (config.LEGACY_ARCHIVE_PRESET_NAME if preset_id == config.LEGACY_ARCHIVE_PRESET_ID else preset_id)
    )[:60]
    raw_folder = (
        str(payload.get("ai_filter_active_preset_folder") or "").strip()
        or str((matched_preset or {}).get("folderName") or "").strip()
        or preset_name
        or "ai_preset"
    )
    folder_name = config.sanitize_preset_folder_name(raw_folder, None, preset_id)
    base_root = resolved_dir.resolve()
    preset_dir = (base_root / folder_name).resolve()
    try:
        preset_dir.relative_to(base_root)
    except ValueError:
        preset_dir = (base_root / config.sanitize_preset_folder_name(preset_id)).resolve()
    preset_dir.mkdir(parents=True, exist_ok=True)
    return {
        "ai_cfg": ai_cfg,
        "preset_id": preset_id,
        "preset_name": preset_name,
        "folder_name": folder_name,
        "preset_dir": preset_dir,
        "base_root": base_root,
    }


def _write_atomic_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", dir=str(target.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fp:
            fp.write(data)
        tmp_path.replace(target)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        raise


def _apply_meta_mtime(target: Path, meta: Dict[str, Any], sync_mtime: bool) -> None:
    if not sync_mtime:
        return
    raw_date = str(meta.get("date") or "").strip()
    if not raw_date:
        return
    ts: Optional[float] = None
    for cand in (raw_date, raw_date.replace("Z", "+00:00")):
        try:
            ts = datetime.fromisoformat(cand).timestamp()
            break
        except Exception:
            pass
    if ts is None:
        try:
            ts = datetime.strptime(raw_date[:19], "%Y-%m-%d %H:%M:%S").timestamp()
        except Exception:
            ts = None
    if ts is not None and ts > 0:
        try:
            os.utime(target, (ts, ts))
        except Exception:
            pass


def _write_tweet_sidecar(
    resolved_dir: Path,
    folder_mode: str,
    caption_mode: str,
    meta: Dict[str, Any],
    tid: str,
    no_skip: bool,
    include_twitter_subdir: bool = True,
) -> None:
    mode = str(caption_mode or "txt").strip().lower()
    if mode not in {"txt", "json"} or not tid:
        return
    author_obj = meta.get("author") if isinstance(meta.get("author"), dict) else {}
    author_name = str(author_obj.get("name") or meta.get("author_name") or "unknown").strip()
    safe_tid = config.sanitize_filename_part(tid)
    sidecar_name = f"{safe_tid}.txt" if mode == "txt" else f"{safe_tid}.json"
    sidecar_path = _resolve_target_file_path(
        resolved_dir,
        folder_mode,
        author_name,
        sidecar_name,
        include_twitter_subdir=include_twitter_subdir,
    )
    if sidecar_path.exists() and not no_skip:
        return
    if mode == "txt":
        content_body = (
            f"作者: @{author_name}\n"
            f"时间: {meta.get('date') or ''}\n"
            f"链接: https://x.com/{author_name}/status/{tid}\n\n"
            f"{meta.get('content') or ''}"
        )
        _write_atomic_bytes(sidecar_path, content_body.encode("utf-8"))
    else:
        _write_atomic_bytes(sidecar_path, json.dumps(meta, ensure_ascii=False, indent=2).encode("utf-8"))


def _build_gallery_dl_dump_args(
    bin_path: str,
    payload: Dict[str, Any],
    settings: Dict[str, str],
    urls: List[str],
    max_images: int,
    dedup: Optional[Dict[str, set]] = None,
    range_buffer: int = 0,
) -> Tuple[List[str], Dict[str, Any]]:
    is_links = payload.get("mode") == "links"
    if is_links:
        retweets_val = False if payload.get("links_exclude_retweets") else True
        replies_val = False if payload.get("links_exclude_replies") else True
    else:
        rt_raw = payload.get("retweets")
        rp_raw = payload.get("replies")
        retweets_val = True if rt_raw == "true" else ("original" if rt_raw == "original" else False)
        replies_val = True if rp_raw == "true" else ("self" if rp_raw == "self" else False)

    clauses: List[str] = [f"((extension or '').lower() in ('jpg', 'jpeg', 'png', 'webp', 'avif', 'jfif', 'bmp', 'heic'))"]
    if is_links:
        lkw = str(payload.get("links_keyword") or "").strip()
        if lkw:
            use_or = bool(payload.get("links_keyword_or")) if "links_keyword_or" in payload else bool(re.search(r"\bOR\b", lkw, re.I))
            lkw_ast = parse_boolean_query_ast(lkw, "or" if use_or else "and")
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

    twitter_cfg: Dict[str, Any] = {
        "retweets": retweets_val,
        "replies": replies_val,
        "quoted": bool(payload.get("quoted")),
        "conversations": bool(payload.get("conversations")),
        "pinned": bool(payload.get("pinned")),
        "ads": not bool(payload.get("filter_ads", True)),
        "videos": False,
        "size": [s.strip() for s in str(payload.get("size_preset") or ",".join(config.DEFAULT_SIZES)).split(",") if s.strip()] or list(config.DEFAULT_SIZES),
        "ratelimit": str(payload.get("ratelimit_strategy") or "wait"),
        "filter": " and ".join(clauses),
    }
    include_val = str(payload.get("include") or "")
    if include_val and include_val != "default":
        twitter_cfg["include"] = include_val
    if settings.get("auth_token", "").strip():
        twitter_cfg["cookies"] = {"auth_token": settings["auth_token"].strip()}

    args: List[str] = [bin_path, "-j", "-c", "runtime_config.json"]
    if settings.get("proxy", "").strip():
        args.extend(["--proxy", config.normalize_proxy_url(settings["proxy"])])

    abort_after = int(payload.get("abort_after") or payload.get("abort_after_skips") or 0)
    if 0 < abort_after <= 100000:
        args.extend(["-A", str(abort_after)])

    prefetch_size = int(ai_cfg.get("ai_filter_prefetch_size") or config.DEFAULT_AI_FILTER_PREFETCH_SIZE)
    pool_cap = min(5000, max(int(max_images) * 15, prefetch_size * 4, int(max_images) + 160) + max(0, int(range_buffer)))
    args.extend(["--range", f"1-{max(1, pool_cap)}"])

    sleep_req = config.safe_simple_token(payload.get("sleep_request"), r"^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$")
    if sleep_req:
        args.extend(["--sleep-request", sleep_req])

    if payload.get("batch_mode") or len(urls) > 1:
        args.extend(["-i", "runtime_urls.txt"])
    else:
        args.extend(urls)
    return args, {"extractor": {"twitter": twitter_cfg}}


def _download_orig_image_bytes_sync(
    orig_candidates: List[str],
    x_proxy: str,
) -> Tuple[bytes, str, str]:
    last_err: Optional[BaseException] = None
    for url in orig_candidates:
        if not is_allowed_x_media_url(url):
            continue
        try:
            data, ct = fetch_binary_sync(url, proxy_url=x_proxy, timeout_sec=35.0, max_bytes=MAX_ORIG_BYTES)
            mime = _detect_image_mime(data, ct)
            if not mime:
                raise RuntimeError("返回内容不是有效图片")
            ext = "png" if mime == "image/png" else ("webp" if mime == "image/webp" else ("gif" if mime == "image/gif" else "jpg"))
            return data, ext, url
        except Exception as exc:
            last_err = exc
    raise RuntimeError(str(last_err or "高清原图下载失败"))


def start_x_ai_filtered_task(
    payload: Dict[str, Any],
    bin_path: str,
    resolved_dir: Path,
    urls: List[str],
    _legacy_hist: Optional[Dict[str, Any]] = None,
    _legacy_folder_idx: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    preset_ctx = _resolve_ai_preset_context(payload, resolved_dir)
    ai_cfg = preset_ctx["ai_cfg"]
    active_preset_id = str(preset_ctx["preset_id"])
    active_preset_name = str(preset_ctx["preset_name"])
    preset_folder_name = str(preset_ctx["folder_name"])
    preset_dir: Path = preset_ctx["preset_dir"]
    base_root: Path = preset_ctx["base_root"]

    batch_size = int(ai_cfg["ai_filter_batch_size"])
    prefetch_size = int(ai_cfg.get("ai_filter_prefetch_size") or config.DEFAULT_AI_FILTER_PREFETCH_SIZE)
    filter_prompt = str(ai_cfg["ai_filter_prompt"]).strip()
    if not filter_prompt:
        raise HTTPException(status_code=400, detail="请先填写 AI 识图筛选提示词")
    error_policy = str(ai_cfg["ai_filter_error_policy"])
    skip_rejected = bool(ai_cfg["ai_filter_skip_rejected"])
    skip_passed = bool(ai_cfg["ai_filter_skip_passed"])
    skip_rejected_preset_ids = list(ai_cfg.get("ai_filter_skip_rejected_preset_ids") or ([active_preset_id] if active_preset_id else []))
    skip_passed_preset_ids = list(ai_cfg.get("ai_filter_skip_passed_preset_ids") or ([active_preset_id] if active_preset_id else []))
    max_images = int(ai_cfg["ai_filter_max_images"])

    vision_override = str(payload.get("ai_vision_model") or config.user_settings.get("ai_vision_model") or "").strip()
    eff_cfg = config.get_effective_grok_config(vision_override)
    base_vp = eff_cfg.get("vision_model_params")
    req_vp = payload.get("ai_vision_model_params")
    vision_params_override = config.normalize_ai_model_params(
        req_vp if isinstance(req_vp, dict) else {},
        base_vp if isinstance(base_vp, dict) else config.DEFAULT_AI_MODEL_PARAMS,
        strict=False,
    )
    vision_reasoning_override = config.normalize_grok_reasoning_effort(
        payload.get("ai_vision_reasoning_effort") or vision_params_override.get("grok_reasoning_effort") or "auto"
    )
    active_model = str(eff_cfg.get("model") or "").strip()
    vision_rules = config.get_model_payload_rules(
        active_model,
        vision_reasoning_override,
        str(vision_params_override.get("grok_response_format") or "json_object"),
    )
    effective_vision_effort = str(vision_rules.get("reasoning_effective") or vision_reasoning_override or "auto")
    if eff_cfg.get("unbound_multi_key"):
        raise HTTPException(status_code=400, detail=f"AI 识图模型「{active_model}」尚未在设置中绑定 API Key")
    if not str(eff_cfg.get("api_base") or "").strip():
        raise HTTPException(status_code=400, detail="请先在「系统与代理设置 -> 模型与 API 密钥」中配置 API Base URL")
    if not str(eff_cfg.get("api_key") or "").strip():
        raise HTTPException(status_code=400, detail="请先在「系统与代理设置 -> 模型与 API 密钥」中配置 API Key")
    if not active_model:
        raise HTTPException(status_code=400, detail="请先选择主模型或 AI 识图专用模型")

    is_sim = bool(payload.get("simulate"))
    task_type = "simulate" if is_sim else "download"

    raw_tag_hint = str(payload.get("query") or payload.get("tags") or "").strip()
    tg_push_opts: Dict[str, Any] = {
        "enabled": bool(
            payload["ai_filter_tg_push_enabled"]
            if "ai_filter_tg_push_enabled" in payload
            else ai_cfg.get("ai_filter_tg_push_enabled", False)
        ),
        "target_mode": str(payload.get("ai_filter_tg_target_mode") or ai_cfg.get("ai_filter_tg_target_mode") or "auto_preset"),
        "target_chat_id": config.normalize_ai_tg_target_chat_id(
            payload.get("ai_filter_tg_target_chat_id")
            if "ai_filter_tg_target_chat_id" in payload
            else ai_cfg.get("ai_filter_tg_target_chat_id")
        ),
        "target_title": str(payload.get("ai_filter_tg_target_title") or ai_cfg.get("ai_filter_tg_target_title") or "").strip(),
        "group_template": config.normalize_ai_tg_group_template(
            payload.get("ai_filter_tg_group_template") or ai_cfg.get("ai_filter_tg_group_template")
        ),
        "album_batch": bool(
            payload["ai_filter_tg_album_batch"]
            if "ai_filter_tg_album_batch" in payload
            else ai_cfg.get("ai_filter_tg_album_batch", True)
        ),
        "include_source": bool(
            payload["ai_filter_tg_include_source"]
            if "ai_filter_tg_include_source" in payload
            else ai_cfg.get("ai_filter_tg_include_source", True)
        ),
        "delete_local": bool(
            payload["ai_filter_tg_delete_local"]
            if "ai_filter_tg_delete_local" in payload
            else ai_cfg.get("ai_filter_tg_delete_local", False)
        ),
        "tag_hint": raw_tag_hint[:32],
    }

    skip_by_name = bool(payload.get("skip_existing_by_name", True))
    no_skip = bool(payload.get("no_skip", False))

    # AI filtering is strictly isolated from 全局去重记录 (history_records).
    # Folder-level dedup scans ONLY the active preset's own subfolder (preset_dir).
    folder_idx = (
        scan_folder_media_index(preset_dir)
        if (skip_by_name and not no_skip)
        else {"count": 0, "stems": set(), "x_pair_keys": set(), "x_tweet_ids": set()}
    )

    eff_passed_ids = skip_passed_preset_ids if (skip_passed and not no_skip) else []
    eff_rejected_ids = skip_rejected_preset_ids if (skip_rejected and not no_skip) else []
    ai_idx = load_ai_filter_index(
        passed_preset_ids=eff_passed_ids,
        rejected_preset_ids=eff_rejected_ids,
    )

    dedup_for_gdl: Dict[str, set] = {"x_pair_keys": set(), "x_tweet_ids": set()}
    range_buffer = 0
    if not no_skip:
        if skip_by_name:
            dedup_for_gdl["x_pair_keys"].update(folder_idx.get("x_pair_keys") or set())
            dedup_for_gdl["x_tweet_ids"].update(folder_idx.get("x_tweet_ids") or set())
            indexed_folder_cnt = len(folder_idx.get("x_pair_keys") or set()) + len(folder_idx.get("x_tweet_ids") or set())
            unindexed_stems = max(0, len(folder_idx.get("stems") or set()) - indexed_folder_cnt)
            if unindexed_stems > 0:
                range_buffer = min(50, unindexed_stems)
        if skip_passed:
            dedup_for_gdl["x_pair_keys"].update(ai_idx.get("passed_pairs") or set())
            dedup_for_gdl["x_tweet_ids"].update(ai_idx.get("passed_ids") or set())
        if skip_rejected:
            dedup_for_gdl["x_pair_keys"].update(ai_idx.get("rejected_pairs") or set())
            dedup_for_gdl["x_tweet_ids"].update(ai_idx.get("rejected_ids") or set())

    cmd_template, gdl_cfg = _build_gallery_dl_dump_args(
        bin_path,
        payload,
        config.user_settings,
        urls,
        max_images,
        dedup=dedup_for_gdl,
        range_buffer=range_buffer,
    )
    display_cmd = (
        " ".join(cmd_template)
        + f" | AI-Vision(preset={preset_folder_name}, model={active_model}, batch={batch_size}, new_target={max_images})"
    )
    target_summary = urls[0] if len(urls) == 1 else f"{urls[0]} (+{len(urls) - 1})"

    async def _run_pipeline(stop_ev: Optional[threading.Event]) -> None:
        tmp_dir = Path(tempfile.mkdtemp(prefix="gdl-ai-"))
        if os.name != "nt":
            try:
                os.chmod(tmp_dir, 0o700)
            except Exception:
                pass
        try:
            cfg_path = tmp_dir / "runtime_config.json"
            cfg_path.write_text(json.dumps(gdl_cfg, ensure_ascii=False, indent=2), encoding="utf-8")
            if os.name != "nt":
                try:
                    os.chmod(cfg_path, 0o600)
                except Exception:
                    pass
            cmd = list(cmd_template)
            if "runtime_config.json" in cmd:
                cmd[cmd.index("runtime_config.json")] = str(cfg_path)
            if "runtime_urls.txt" in cmd:
                urls_path = tmp_dir / "runtime_urls.txt"
                urls_path.write_text("\n".join(urls) + "\n", encoding="utf-8")
                if os.name != "nt":
                    try:
                        os.chmod(urls_path, 0o600)
                    except Exception:
                        pass
                cmd[cmd.index("runtime_urls.txt")] = str(urls_path)

            state: Dict[str, Any] = {
                "enabled": True,
                "phase": "collecting",
                "model": active_model,
                "preset_id": active_preset_id,
                "preset_name": active_preset_name,
                "preset_folder": preset_folder_name,
                "batch_size": batch_size,
                "prefetch_size": prefetch_size,
                "max_images": max_images,
                "fetch_done": False,
                "batch_index": 0,
                "total_batches": 0,
                "total_candidates": 0,
                "queued_images": 0,
                "processed": 0,
                "matched": 0,
                "skipped": 0,
                "errors": 0,
                "dedup_skipped": 0,
                "videos_filtered": 0,
                "recent_items": [],
            }
            task_manager.set_ai_filter(state)
            task_manager.append_log(
                f"[AI 筛选] {active_preset_name} · {active_model} ({effective_vision_effort}) · 并发 {batch_size} · 预拉 {prefetch_size} · 目标 {max_images}",
                "info",
            )

            folder_mode = str(payload.get("folder_mode") or "flat")
            caption_mode = str(payload.get("caption_mode") or "txt")
            sync_mtime = bool(payload.get("sync_mtime", True))
            win_names = bool(payload.get("windows_filenames", True))
            size_preset = str(payload.get("size_preset") or "")
            fn_template = str(payload.get("filename_template") or "{tweet_id}_{num}.{extension}")

            queue_cap = max(prefetch_size * 2, batch_size * 4, 150)
            cand_queue: asyncio.Queue[Optional[Dict[str, Any]]] = asyncio.Queue(maxsize=queue_cap)
            ready_ev = asyncio.Event()
            target_reached_ev = asyncio.Event()
            producer_done_ev = asyncio.Event()
            loop = asyncio.get_running_loop()

            seen_cand_keys: set = set()
            sim_preview_items: List[Dict[str, Any]] = []
            sim_target_cap = min(max(prefetch_size, 40), max_images * 2)
            active_proc_ref: Dict[str, Any] = {"proc": None}

            async def _put_cand_with_backpressure(cand: Dict[str, Any]) -> bool:
                while not (stop_ev and stop_ev.is_set()) and not target_reached_ev.is_set():
                    try:
                        await asyncio.wait_for(cand_queue.put(cand), timeout=0.25)
                        state["queued_images"] += 1
                        if state["queued_images"] >= prefetch_size and not ready_ev.is_set():
                            ready_ev.set()
                        task_manager.set_ai_filter(state)
                        return True
                    except asyncio.TimeoutError:
                        continue
                return False

            def _handle_raw_media_item(media_url: str, meta: Dict[str, Any]) -> Optional[Dict[str, Any]]:
                if is_video_or_gif_media(media_url, meta):
                    state["videos_filtered"] += 1
                    state["total_candidates"] += 1
                    return None
                if not is_allowed_x_media_url(media_url):
                    return None
                tid = str(meta.get("tweet_id") or "").strip()
                num = str(meta.get("num") if meta.get("num") not in (None, "") else "1").strip()
                pair_key = f"{tid}_{num}" if tid else ""
                if not pair_key:
                    pair_key = hashlib_key(media_url)
                if pair_key in seen_cand_keys:
                    return None
                seen_cand_keys.add(pair_key)
                state["total_candidates"] += 1

                author_obj = meta.get("author") if isinstance(meta.get("author"), dict) else {}
                author_name = str(author_obj.get("name") or meta.get("author_name") or "unknown").strip()
                ext = str(meta.get("extension") or "jpg").strip().lower().lstrip(".") or "jpg"
                target_filename = render_x_filename(fn_template, meta, ext, tid, num, win_names)
                stem_lower = strip_ext_lower(target_filename)
                source_url = f"https://x.com/{author_name}/status/{tid}" if tid else ""

                is_dup = False
                if not no_skip:
                    if skip_by_name and (
                        (pair_key in folder_idx["x_pair_keys"])
                        or (tid and tid in folder_idx["x_tweet_ids"])
                        or (stem_lower and stem_lower in folder_idx["stems"])
                    ):
                        is_dup = True
                    elif skip_passed and ((pair_key in ai_idx["passed_pairs"]) or (tid and tid in ai_idx["passed_ids"])):
                        is_dup = True
                    elif skip_rejected and ((pair_key in ai_idx["rejected_pairs"]) or (tid and tid in ai_idx["rejected_ids"])):
                        is_dup = True

                if is_dup:
                    state["dedup_skipped"] += 1
                    return None

                thumb_url, orig_candidates = to_x_thumb_and_orig(media_url, meta, size_preset)
                if not thumb_url or not orig_candidates:
                    return None

                return {
                    "pair_key": pair_key,
                    "tweet_id": tid,
                    "num": num,
                    "author": author_name,
                    "filename": target_filename,
                    "media_url": media_url,
                    "thumb_url": thumb_url,
                    "orig_candidates": orig_candidates,
                    "orig_url": orig_candidates[0],
                    "source_url": source_url,
                    "meta": meta,
                }

            def _enqueue_from_thread(cand: Dict[str, Any]) -> bool:
                if is_sim:
                    sim_preview_items.append(cand)
                    state["queued_images"] = len(sim_preview_items)
                    task_manager.set_ai_filter(state)
                    if len(sim_preview_items) >= sim_target_cap:
                        ready_ev.set()
                        return False
                    return True
                fut = asyncio.run_coroutine_threadsafe(_put_cand_with_backpressure(cand), loop)
                return bool(fut.result())

            def _stream_gallery_dl_thread() -> Tuple[int, str]:
                env = os.environ.copy()
                env["PYTHONUTF8"] = "1"
                env["PYTHONIOENCODING"] = "utf-8"
                env["PYTHONUNBUFFERED"] = "1"
                if "--proxy" not in cmd:
                    for k in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
                        env.pop(k, None)
                    env["NO_PROXY"] = "*"
                    env["no_proxy"] = "*"

                popen_kwargs: Dict[str, Any] = {}
                if sys.platform == "win32":
                    popen_kwargs["creationflags"] = (
                        getattr(subprocess, "CREATE_NO_WINDOW", 0)
                        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                    )
                else:
                    popen_kwargs["start_new_session"] = True

                proc = subprocess.Popen(
                    cmd,
                    cwd=str(config.APP_DIR),
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    **popen_kwargs,
                )
                active_proc_ref["proc"] = proc
                err_lines: List[str] = []

                def _read_err() -> None:
                    if not proc.stderr:
                        return
                    try:
                        for raw_line in proc.stderr:
                            clean_err = raw_line.strip()
                            if not clean_err:
                                continue
                            err_lines.append(clean_err)
                            low_e = clean_err.lower()
                            if "[error]" in low_e or "unauthorized" in low_e or "could not authenticate" in low_e:
                                loop.call_soon_threadsafe(task_manager.append_log, clean_err, "error", "errors")
                            elif "[warning]" in low_e:
                                loop.call_soon_threadsafe(task_manager.append_log, clean_err, "warn")
                    except Exception:
                        pass

                t_err = threading.Thread(target=_read_err, daemon=True)
                t_err.start()

                stream_parser = IncrementalGalleryDlStreamParser()
                stop_producer = False
                try:
                    if proc.stdout:
                        for line in proc.stdout:
                            if (stop_ev and stop_ev.is_set()) or target_reached_ev.is_set():
                                stop_producer = True
                                break
                            batch_items = stream_parser.feed(line, final=False)
                            for m_url, m_meta in batch_items:
                                if (stop_ev and stop_ev.is_set()) or target_reached_ev.is_set():
                                    stop_producer = True
                                    break
                                cand = _handle_raw_media_item(m_url, m_meta)
                                if cand is not None:
                                    if not _enqueue_from_thread(cand):
                                        stop_producer = True
                                        break
                            if stop_producer:
                                break
                    if not stop_producer and not (stop_ev and stop_ev.is_set()) and not target_reached_ev.is_set():
                        for m_url, m_meta in stream_parser.feed("", final=True):
                            cand = _handle_raw_media_item(m_url, m_meta)
                            if cand is not None:
                                if not _enqueue_from_thread(cand):
                                    break
                finally:
                    if stop_producer or (stop_ev and stop_ev.is_set()) or target_reached_ev.is_set():
                        task_manager._kill_process_tree(proc)
                    else:
                        try:
                            proc.wait(timeout=5)
                        except Exception:
                            task_manager._kill_process_tree(proc)
                    t_err.join(timeout=2.0)
                    active_proc_ref["proc"] = None
                    loop.call_soon_threadsafe(
                        lambda: (
                            state.__setitem__("fetch_done", True),
                            task_manager.set_ai_filter(state),
                            producer_done_ev.set(),
                            ready_ev.set(),
                        )
                    )
                return int(proc.returncode or 0), "\n".join(err_lines)

            producer_task = asyncio.create_task(asyncio.to_thread(_stream_gallery_dl_thread))

            # Wait until prefetch buffer fills OR producer finishes (whichever comes first)
            while not ready_ev.is_set():
                if stop_ev and stop_ev.is_set():
                    target_reached_ev.set()
                    break
                try:
                    await asyncio.wait_for(ready_ev.wait(), timeout=0.5)
                except asyncio.TimeoutError:
                    task_manager.set_ai_filter(state)

            if stop_ev and stop_ev.is_set():
                target_reached_ev.set()
                proc_now = active_proc_ref.get("proc")
                if proc_now:
                    task_manager._kill_process_tree(proc_now)
                await producer_task
                return

            if is_sim:
                await producer_task
                state["phase"] = "done"
                task_manager.set_ai_filter(state)
                if not sim_preview_items:
                    task_manager.append_log("未获取到可处理的新图候选", "warn")
                    return
                for c in sim_preview_items[:30]:
                    task_manager.append_log(
                        f"# [模拟送审] {c['filename']} -> {preset_folder_name}/ | {c['source_url'] or c['thumb_url']}",
                        "simulate",
                        "downloaded",
                    )
                if len(sim_preview_items) > 30:
                    task_manager.append_log(f"... 以及其余 {len(sim_preview_items) - 30} 张待送审缩略图（模拟模式未调用视觉 API）。", "info")
                if tg_push_opts.get("enabled"):
                    try:
                        from .tg_service import describe_ai_tg_target_preview

                        preview_label = describe_ai_tg_target_preview(
                            preset_id=active_preset_id,
                            preset_name=active_preset_name,
                            opts=tg_push_opts,
                        )
                        task_manager.append_log(
                            f"[试跑预览] {preview_label}（将自动上传本地原图；预计同步通过图片）",
                            "simulate",
                        )
                    except Exception:
                        pass
                return

            if producer_done_ev.is_set() and state["queued_images"] == 0:
                rc_val, _ = await producer_task
                if rc_val != 0:
                    task_manager.append_log(f"未获取到可处理的新图条目 (退出码 {rc_val})", "warn")
                else:
                    task_manager.append_log(
                        f"未发现可筛新图（过滤视频 {state['videos_filtered']} / 去重跳过 {state['dedup_skipped']}）",
                        "info",
                    )
                state["phase"] = "done"
                task_manager.set_ai_filter(state)
                return

            x_proxy = str(config.user_settings.get("proxy") or "").strip()
            try:
                x_proxy = config.normalize_proxy_url(x_proxy) if x_proxy else ""
            except Exception:
                x_proxy = ""
            x_token = str(config.user_settings.get("auth_token") or "").strip()
            thumb_headers = {"Cookie": f"auth_token={x_token}"} if x_token else {}

            written_sidecar_tids: set = set()
            recent_items: List[Dict[str, Any]] = []

            def _push_recent(entry: Dict[str, Any]) -> None:
                recent_items.append(entry)
                if len(recent_items) > 80:
                    del recent_items[:-80]
                state["recent_items"] = list(recent_items)

            async def _recognize_one(cand: Dict[str, Any]) -> Dict[str, Any]:
                if stop_ev and stop_ev.is_set():
                    return {"cand": cand, "status": "stopped"}

                def _worker() -> Dict[str, Any]:
                    raw_bytes, ct = fetch_binary_sync(
                        cand["thumb_url"],
                        proxy_url=x_proxy,
                        headers=thumb_headers,
                        timeout_sec=25.0,
                        max_bytes=MAX_THUMB_BYTES,
                    )
                    data_uri, _ = prepare_thumb_data_uri(raw_bytes, ct, MAX_THUMB_EDGE)
                    return analyze_image_with_ai_sync(
                        data_uri,
                        filter_prompt,
                        cand["meta"],
                        vision_model_override=vision_override,
                        vision_reasoning_override=vision_reasoning_override,
                        vision_params_override=vision_params_override,
                    )

                try:
                    ai_res = await asyncio.to_thread(_worker)
                    return {
                        "cand": cand,
                        "status": "ok",
                        "match": bool(ai_res["match"]),
                        "reason": str(ai_res["reason"] or ""),
                        "model": str(ai_res.get("model") or active_model),
                    }
                except Exception as exc:
                    return {
                        "cand": cand,
                        "status": "error",
                        "error": str(exc),
                        "model": active_model,
                    }

            state["phase"] = "filtering"
            task_manager.set_ai_filter(state)
            if producer_done_ev.is_set():
                task_manager.append_log(f"[AI 开筛] 共 {state['queued_images']} 张候选，启动 {batch_size} 路并发...", "info")
            else:
                task_manager.append_log(f"[AI 开筛] 已预拉 {state['queued_images']} 张，启动 {batch_size} 路并发（后台继续拉取中）...", "info")

            downloaded_count = 0
            in_flight_clean = 0
            quota_lock = asyncio.Lock()

            tg_push_enabled = bool(tg_push_opts.get("enabled"))
            tg_album_batch = bool(tg_push_opts.get("album_batch", True))
            pending_tg_deliveries: List[Dict[str, Any]] = []
            tg_target_info: Optional[Dict[str, Any]] = None
            tg_sent_total = 0
            tg_skipped_dup = 0
            tg_failed_total = 0
            tg_deleted_local = 0
            tg_push_aborted = False
            tg_send_lock = asyncio.Lock()

            async def _send_tg_items_locked(items_to_send: List[Dict[str, Any]], suppress_success_log: bool = False) -> Optional[Dict[str, Any]]:
                nonlocal tg_target_info, tg_sent_total, tg_skipped_dup, tg_failed_total, tg_deleted_local, tg_push_aborted
                if not tg_push_enabled or tg_push_aborted or not items_to_send:
                    return None
                async with tg_send_lock:
                    if tg_push_aborted:
                        return None
                    try:
                        from .tg_service import tg_mgr, ensure_ai_tg_target_entity, deliver_ai_items_to_tg

                        if tg_mgr.stage != "authorized" or not tg_mgr.client:
                            tg_push_aborted = True
                            task_manager.append_log(
                                "[TG 同步跳过] 尚未登录 Telegram，已保留本地图片（可在 AI 通过库补推）",
                                "warn",
                            )
                            return None
                        client = await tg_mgr.ensure_connected()
                        if tg_target_info is None:
                            tg_target_info = await ensure_ai_tg_target_entity(
                                client,
                                preset_id=active_preset_id,
                                preset_name=active_preset_name,
                                opts=tg_push_opts,
                                log_cb=lambda m, lvl="info": task_manager.append_log(m, lvl),
                            )
                        summary = await deliver_ai_items_to_tg(
                            client,
                            items=items_to_send,
                            target_info=tg_target_info,
                            opts=tg_push_opts,
                            log_cb=lambda m, lvl="info": task_manager.append_log(m, lvl),
                            stop_ev=stop_ev,
                            suppress_success_log=suppress_success_log,
                        )
                        tg_sent_total += int(summary.get("sent", 0))
                        tg_skipped_dup += int(summary.get("skipped_dup", 0))
                        tg_failed_total += int(summary.get("failed", 0))
                        tg_deleted_local += int(summary.get("deleted_local", 0))
                        return summary
                    except Exception as push_exc:
                        tg_push_aborted = True
                        tg_failed_total += len(items_to_send)
                        task_manager.append_log(
                            f"[TG 同步异常] 已停止本轮推送（本地已保留文件）: {push_exc}",
                            "warn",
                        )
                        return {"failed": len(items_to_send), "error": str(push_exc)}

            async def _flush_tg_deliveries(force_all: bool = False) -> None:
                if not tg_push_enabled or tg_push_aborted or not pending_tg_deliveries:
                    return
                flush_threshold = 10 if tg_album_batch else 1
                if not force_all and len(pending_tg_deliveries) < flush_threshold:
                    return
                to_send = list(pending_tg_deliveries)
                pending_tg_deliveries.clear()
                await _send_tg_items_locked(to_send, suppress_success_log=False)

            dl_queue: asyncio.Queue[Optional[Tuple[Dict[str, Any], bool, str, str]]] = asyncio.Queue(maxsize=max(16, batch_size * 3))

            async def _dl_worker() -> None:
                nonlocal downloaded_count, in_flight_clean
                while True:
                    job = await dl_queue.get()
                    if job is None:
                        dl_queue.task_done()
                        break
                    cand, verdict_clean, reason_text, model_used = job
                    src_suffix = f" | {cand['source_url']}" if cand.get("source_url") else ""
                    released_slot = False
                    try:
                        if (stop_ev and stop_ev.is_set()) or (verdict_clean and downloaded_count >= max_images):
                            if verdict_clean:
                                async with quota_lock:
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                            continue

                        hd_bytes, real_ext, used_orig_url = await asyncio.to_thread(
                            _download_orig_image_bytes_sync,
                            cand["orig_candidates"],
                            x_proxy,
                        )
                        final_name = render_x_filename(
                            fn_template,
                            cand["meta"],
                            real_ext,
                            cand["tweet_id"],
                            cand["num"],
                            win_names,
                        )
                        target_path = _resolve_target_file_path(
                            preset_dir,
                            folder_mode,
                            cand["author"],
                            final_name,
                            include_twitter_subdir=False,
                        )
                        if target_path.exists() and not no_skip and skip_by_name:
                            state["skipped"] += 1
                            if verdict_clean:
                                async with quota_lock:
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                            task_manager.append_log(f"# [已存在跳过] {preset_folder_name}/{target_path.name}{src_suffix}", "skip", "skipped")
                        else:
                            await asyncio.to_thread(_write_atomic_bytes, target_path, hd_bytes)
                            invalidate_local_thumb_index_cache()
                            await asyncio.to_thread(_apply_meta_mtime, target_path, cand["meta"], sync_mtime)
                            if cand["tweet_id"] and cand["tweet_id"] not in written_sidecar_tids:
                                await asyncio.to_thread(
                                    _write_tweet_sidecar,
                                    preset_dir,
                                    folder_mode,
                                    caption_mode,
                                    cand["meta"],
                                    cand["tweet_id"],
                                    no_skip,
                                    include_twitter_subdir=False,
                                )
                                written_sidecar_tids.add(cand["tweet_id"])

                            append_history_entry(final_name, f"x:{cand['pair_key']}", cand["source_url"])

                            rel = target_path.relative_to(base_root).as_posix()
                            task_manager.add_artifact(
                                {
                                    "name": target_path.name,
                                    "relPath": rel,
                                    "kind": "image",
                                    "size": len(hd_bytes),
                                }
                            )

                            if verdict_clean:
                                async with quota_lock:
                                    downloaded_count += 1
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                                    state["matched"] = downloaded_count
                                    if downloaded_count >= max_images:
                                        target_reached_ev.set()

                                upsert_ai_filter_record(
                                    verdict="passed",
                                    x_pair_key=cand["pair_key"],
                                    x_tweet_id=cand["tweet_id"],
                                    author=cand["author"],
                                    filename=final_name,
                                    media_url=cand["media_url"],
                                    thumb_url=cand["thumb_url"],
                                    orig_url=used_orig_url,
                                    source_url=cand["source_url"],
                                    reason=reason_text,
                                    model=model_used,
                                    preset_id=active_preset_id,
                                    preset_name=active_preset_name,
                                    local_path=str(target_path),
                                )
                                _push_recent(
                                    {
                                        "preset_id": active_preset_id,
                                        "preset_name": active_preset_name,
                                        "x_pair_key": cand["pair_key"],
                                        "x_tweet_id": cand["tweet_id"],
                                        "author": cand["author"],
                                        "filename": final_name,
                                        "media_url": cand["media_url"],
                                        "verdict": "match",
                                        "reason": reason_text,
                                        "source_url": cand["source_url"],
                                        "thumb_url": cand["thumb_url"],
                                        "orig_url": used_orig_url,
                                    }
                                )

                                delivery_item = {
                                    "media_key": f"x:{cand['pair_key']}",
                                    "platform": "x",
                                    "preset_id": active_preset_id,
                                    "preset_name": active_preset_name,
                                    "local_path": target_path,
                                    "source_url": cand["source_url"],
                                    "author": cand["author"],
                                }
                                tg_tag = ""
                                if tg_push_enabled and not tg_push_aborted:
                                    if not tg_album_batch:
                                        summary = await _send_tg_items_locked([delivery_item], suppress_success_log=True)
                                        if summary:
                                            t_name = str(summary.get("target_title") or (tg_target_info or {}).get("title") or "")
                                            if summary.get("forwarded", 0) > 0:
                                                tg_tag = f" · TG已转发《{t_name}》" if t_name else " · TG已转发"
                                            elif summary.get("uploaded", 0) > 0:
                                                tg_tag = f" · TG已上传《{t_name}》" if t_name else " · TG已上传"
                                            elif summary.get("sent", 0) > 0:
                                                tg_tag = f" · TG已发《{t_name}》" if t_name else " · TG已发"
                                            elif summary.get("skipped_dup", 0) > 0:
                                                tg_tag = " · TG已发跳过"
                                    else:
                                        async with tg_send_lock:
                                            pending_tg_deliveries.append(delivery_item)
                                            if len(pending_tg_deliveries) >= 10:
                                                to_send = list(pending_tg_deliveries)
                                                pending_tg_deliveries.clear()
                                                await _send_tg_items_locked(to_send, suppress_success_log=False)

                                task_manager.append_log(
                                    f"[AI 命中] {rel} | {reason_text}{tg_tag}{src_suffix}",
                                    "success",
                                    "downloaded",
                                )
                            else:
                                task_manager.append_log(
                                    f"[AI 兜底保存] {rel}{src_suffix}",
                                    "success",
                                    "downloaded",
                                )
                    except Exception as dl_exc:
                        if verdict_clean and not released_slot:
                            async with quota_lock:
                                in_flight_clean = max(0, in_flight_clean - 1)
                                released_slot = True
                        state["errors"] += 1
                        task_manager.append_log(
                            f"[错误] 原图失败 ({cand['filename']}): {dl_exc}",
                            "error",
                            "errors",
                        )
                    finally:
                        task_manager.set_ai_filter(state)
                        dl_queue.task_done()

            async def _ai_worker() -> None:
                nonlocal in_flight_clean
                while not (stop_ev and stop_ev.is_set()) and not target_reached_ev.is_set():
                    async with quota_lock:
                        if downloaded_count >= max_images:
                            target_reached_ev.set()
                            break
                    try:
                        cand = await asyncio.wait_for(cand_queue.get(), timeout=0.25)
                    except asyncio.TimeoutError:
                        if producer_done_ev.is_set() and cand_queue.empty():
                            break
                        continue

                    if cand is None:
                        cand_queue.task_done()
                        break

                    try:
                        if (stop_ev and stop_ev.is_set()) or target_reached_ev.is_set():
                            break
                        item_res = await _recognize_one(cand)
                        st = item_res["status"]
                        if st == "stopped" or (stop_ev and stop_ev.is_set()):
                            break

                        is_error = st == "error"
                        model_used = str(item_res.get("model") or active_model)
                        src_suffix = f" | {cand['source_url']}" if cand.get("source_url") else ""

                        if not is_error:
                            state["processed"] += 1
                            matched = bool(item_res.get("match"))
                            reason_text = str(item_res.get("reason") or "")
                            if matched:
                                can_enqueue = False
                                while not (stop_ev and stop_ev.is_set()):
                                    async with quota_lock:
                                        if downloaded_count >= max_images:
                                            target_reached_ev.set()
                                            break
                                        if downloaded_count + in_flight_clean < max_images:
                                            in_flight_clean += 1
                                            can_enqueue = True
                                            break
                                    await asyncio.sleep(0.1)
                                if can_enqueue:
                                    await dl_queue.put((cand, True, reason_text, model_used))
                            else:
                                state["skipped"] += 1
                                upsert_ai_filter_record(
                                    verdict="rejected",
                                    x_pair_key=cand["pair_key"],
                                    x_tweet_id=cand["tweet_id"],
                                    author=cand["author"],
                                    filename=cand["filename"],
                                    media_url=cand["media_url"],
                                    thumb_url=cand["thumb_url"],
                                    orig_url=cand["orig_url"],
                                    source_url=cand["source_url"],
                                    reason=reason_text,
                                    model=model_used,
                                    preset_id=active_preset_id,
                                    preset_name=active_preset_name,
                                )
                                _push_recent(
                                    {
                                        "preset_id": active_preset_id,
                                        "preset_name": active_preset_name,
                                        "x_pair_key": cand["pair_key"],
                                        "x_tweet_id": cand["tweet_id"],
                                        "author": cand["author"],
                                        "filename": cand["filename"],
                                        "media_url": cand["media_url"],
                                        "verdict": "skip",
                                        "reason": reason_text,
                                        "source_url": cand["source_url"],
                                        "thumb_url": cand["thumb_url"],
                                        "orig_url": cand["orig_url"],
                                    }
                                )
                                task_manager.append_log(
                                    f"# [AI 跳过] {cand['filename']} | {reason_text}{src_suffix}",
                                    "skip",
                                    "skipped",
                                )
                        else:
                            state["processed"] += 1
                            state["errors"] += 1
                            err_msg = str(item_res.get("error") or "未知错误")
                            reason_text = f"识别异常: {err_msg[:36]}"
                            if error_policy == "download":
                                task_manager.append_log(
                                    f"[AI 兜底保存] {cand['filename']} ({err_msg}){src_suffix}",
                                    "warn",
                                    "errors",
                                )
                                await dl_queue.put((cand, False, reason_text, model_used))
                            else:
                                _push_recent(
                                    {
                                        "preset_id": active_preset_id,
                                        "preset_name": active_preset_name,
                                        "x_pair_key": cand["pair_key"],
                                        "x_tweet_id": cand["tweet_id"],
                                        "author": cand["author"],
                                        "filename": cand["filename"],
                                        "media_url": cand["media_url"],
                                        "verdict": "error_skip",
                                        "reason": reason_text,
                                        "source_url": cand["source_url"],
                                        "thumb_url": cand["thumb_url"],
                                        "orig_url": cand["orig_url"],
                                    }
                                )
                                task_manager.append_log(
                                    f"[错误] [AI 异常跳过] {cand['filename']} | {err_msg}{src_suffix}",
                                    "error",
                                    "errors",
                                )
                        task_manager.set_ai_filter(state)
                    finally:
                        cand_queue.task_done()

            dl_worker_count = min(4, max(2, batch_size))
            dl_tasks = [asyncio.create_task(_dl_worker()) for _ in range(dl_worker_count)]
            ai_tasks = [asyncio.create_task(_ai_worker()) for _ in range(max(1, batch_size))]

            await asyncio.gather(*ai_tasks)
            if stop_ev and stop_ev.is_set():
                target_reached_ev.set()
            else:
                # Signal producer if target reached so subprocess stops cleanly
                if downloaded_count >= max_images:
                    target_reached_ev.set()
            proc_now = active_proc_ref.get("proc")
            if proc_now and ((stop_ev and stop_ev.is_set()) or target_reached_ev.is_set()):
                task_manager._kill_process_tree(proc_now)

            for _ in range(dl_worker_count):
                await dl_queue.put(None)
            await asyncio.gather(*dl_tasks)
            await producer_task

            if tg_push_enabled and pending_tg_deliveries and not (stop_ev and stop_ev.is_set()):
                await _flush_tg_deliveries(force_all=True)

            state["phase"] = "done"
            task_manager.set_ai_filter(state)
            tg_note = ""
            if tg_push_enabled and (tg_sent_total or tg_skipped_dup or tg_failed_total):
                tg_note = (
                    f" · TG 同步 {tg_sent_total}（已发跳过 {tg_skipped_dup} / 失败 {tg_failed_total}"
                    + (f" / 删本地 {tg_deleted_local}" if tg_deleted_local else "")
                    + "）"
                )
            task_manager.append_log(
                f"[AI 完成] 保存 {downloaded_count}/{max_images} · 跳过 {state['skipped']} · 异常 {state['errors']}{tg_note}",
                "info",
            )
        finally:
            if tmp_dir.exists():
                shutil.rmtree(tmp_dir, ignore_errors=True)

    task_manager.start_async(
        task_type=task_type,
        platform="x",
        header_cmd=display_cmd,
        coro_factory=_run_pipeline,
        target_summary=target_summary,
        output_dir=str(resolved_dir),
    )
    return {"ok": True, "task_type": task_type, "command": display_cmd}


def hashlib_key(raw: str) -> str:
    import hashlib

    return hashlib.sha1((raw or "").encode("utf-8")).hexdigest()[:24]


async def rescue_rejected_items(body: Dict[str, Any]) -> Dict[str, Any]:
    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise HTTPException(status_code=400, detail="请至少选择一条需要补下载的记录")

    raw_dir = str(body.get("output_dir") or "./downloads")
    folder_mode = str(body.get("folder_mode") or "flat")
    win_names = bool(body.get("windows_filenames", True))
    resolved_dir, _ = config.resolve_local_output_dir(raw_dir)
    base_root = resolved_dir.resolve()
    base_root.mkdir(parents=True, exist_ok=True)
    config.last_output_dir = base_root

    ai_cfg = config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS)
    preset_lookup = {str(p.get("id") or ""): p for p in (ai_cfg.get("ai_filter_prompt_presets") or [])}

    config.auto_sync_system_proxy()
    x_proxy = str(config.user_settings.get("proxy") or "").strip()
    try:
        x_proxy = config.normalize_proxy_url(x_proxy) if x_proxy else ""
    except Exception:
        x_proxy = ""

    saved: List[Dict[str, Any]] = []
    failed: List[Dict[str, str]] = []
    rescued_delivery_items: List[Dict[str, Any]] = []

    for item in raw_items[:100]:
        if not isinstance(item, dict):
            continue
        raw_pair_key = str(item.get("x_pair_key") or "").strip()
        orig_url = str(item.get("orig_url") or item.get("media_url") or "").strip()
        tg_match = re.match(r"^tg://(-?\d+)/(\d+)$", orig_url)
        if not tg_match and raw_pair_key.startswith("tg:"):
            tg_match = re.match(r"^tg:(-?\d+)_(\d+)$", raw_pair_key)

        is_tg_item = tg_match is not None
        if not is_tg_item and (not orig_url or not is_allowed_x_media_url(orig_url)):
            failed.append({"x_pair_key": raw_pair_key, "error": "缺少有效的高清原图地址"})
            continue

        item_preset_id = re.sub(
            r"[^a-zA-Z0-9_-]",
            "",
            str(item.get("preset_id") or body.get("preset_id") or "").strip(),
        )[:64] or config.LEGACY_ARCHIVE_PRESET_ID
        matched_preset = preset_lookup.get(item_preset_id)
        item_preset_name = (
            str(item.get("preset_name") or "").strip()
            or str((matched_preset or {}).get("name") or "").strip()
            or (config.LEGACY_ARCHIVE_PRESET_NAME if item_preset_id == config.LEGACY_ARCHIVE_PRESET_ID else item_preset_id)
        )[:60]
        raw_preset_folder = (
            str(item.get("preset_folder") or body.get("preset_folder") or "").strip()
            or str((matched_preset or {}).get("folderName") or "").strip()
            or item_preset_name
        )
        safe_preset_folder = config.sanitize_preset_folder_name(raw_preset_folder, None, item_preset_id)
        preset_dir = (base_root / safe_preset_folder).resolve()
        try:
            preset_dir.relative_to(base_root)
        except ValueError:
            preset_dir = base_root
        preset_dir.mkdir(parents=True, exist_ok=True)

        if is_tg_item and tg_match is not None:
            tg_cid_str, tg_mid_str = tg_match.group(1), tg_match.group(2)
            tg_mid_int = int(tg_mid_str)
            try:
                from .tg_service import tg_mgr

                if tg_mgr.stage != "authorized" or not tg_mgr.client:
                    raise RuntimeError("请先登录 Telegram 后再补下载 TG 图片")
                client = await tg_mgr.ensure_connected()
                ent = await tg_mgr.resolve_peer_entity(tg_cid_str, client=client)
                msg = await client.get_messages(ent, ids=tg_mid_int)
                if not msg:
                    raise RuntimeError(f"未找到 Telegram 消息 #{tg_mid_int}")
                raw_bytes = await client.download_media(msg, file=bytes)
                if not isinstance(raw_bytes, (bytes, bytearray)) or len(raw_bytes) == 0:
                    raise RuntimeError("Telegram 未返回有效图片数据")
                hd_bytes = bytes(raw_bytes)
                mime = _detect_image_mime(hd_bytes, "") or "image/jpeg"
                real_ext = (
                    "png"
                    if mime == "image/png"
                    else ("webp" if mime == "image/webp" else ("gif" if mime == "image/gif" else "jpg"))
                )
                pair_key = raw_pair_key or f"tg:{tg_cid_str}_{tg_mid_int}"
                author = str(item.get("author") or "Telegram").strip() or "Telegram"
                raw_fname = str(item.get("filename") or "").strip() or f"{tg_mid_int}_1.{real_ext}"
                if win_names:
                    raw_fname = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw_fname)
                if "." not in Path(raw_fname).name:
                    raw_fname = f"{raw_fname}.{real_ext}"

                eff_folder_mode = "author" if folder_mode in ("chat", "author") else "flat"
                target_path = _resolve_target_file_path(
                    preset_dir,
                    eff_folder_mode,
                    author,
                    raw_fname,
                    include_twitter_subdir=False,
                )
                await asyncio.to_thread(_write_atomic_bytes, target_path, hd_bytes)
                invalidate_local_thumb_index_cache()

                source_url = str(item.get("source_url") or "").strip()
                used_orig = f"tg://{tg_cid_str}/{tg_mid_int}"
                append_history_entry(target_path.name, pair_key, source_url)
                upsert_ai_filter_record(
                    verdict="passed",
                    x_pair_key=pair_key,
                    x_tweet_id="",
                    author=author,
                    filename=target_path.name,
                    media_url=str(item.get("media_url") or source_url or used_orig),
                    thumb_url=str(item.get("thumb_url") or ""),
                    orig_url=used_orig,
                    source_url=source_url,
                    reason="人工复核补下载",
                    model="manual_rescue",
                    preset_id=item_preset_id,
                    preset_name=item_preset_name,
                    local_path=str(target_path),
                )
                rel = target_path.relative_to(base_root).as_posix()
                saved.append({
                    "preset_id": item_preset_id,
                    "x_pair_key": pair_key,
                    "filename": target_path.name,
                    "relPath": rel,
                    "size": len(hd_bytes),
                })
                rescued_delivery_items.append(
                    {
                        "media_key": pair_key,
                        "platform": "telegram",
                        "preset_id": item_preset_id,
                        "preset_name": item_preset_name,
                        "local_path": target_path,
                        "source_url": source_url,
                        "author": author,
                        "source_chat_id": tg_cid_str,
                        "tg_msg_id": tg_mid_int,
                        "tg_msg": msg,
                        "allow_delete_local": True,
                    }
                )
            except Exception as exc:
                failed.append({"x_pair_key": raw_pair_key or f"tg:{tg_cid_str}_{tg_mid_int}", "error": str(exc)})
            continue

        _, orig_candidates = to_x_thumb_and_orig(orig_url)
        if orig_url not in orig_candidates:
            orig_candidates.insert(0, orig_url)
        try:
            hd_bytes, real_ext, used_orig = await asyncio.to_thread(_download_orig_image_bytes_sync, orig_candidates, x_proxy)
            tid = str(item.get("x_tweet_id") or "").strip()
            pair_key = str(raw_pair_key or tid or hashlib_key(used_orig)).strip()
            author = str(item.get("author") or "unknown").strip()
            raw_fname = str(item.get("filename") or "").strip()
            if not raw_fname:
                raw_fname = f"{pair_key}.{real_ext}"
            elif win_names:
                raw_fname = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw_fname)
            if "." not in Path(raw_fname).name:
                raw_fname = f"{raw_fname}.{real_ext}"

            target_path = _resolve_target_file_path(
                preset_dir,
                folder_mode,
                author,
                raw_fname,
                include_twitter_subdir=False,
            )
            await asyncio.to_thread(_write_atomic_bytes, target_path, hd_bytes)
            invalidate_local_thumb_index_cache()
            source_url = str(item.get("source_url") or (f"https://x.com/{author}/status/{tid}" if tid else "")).strip()

            append_history_entry(target_path.name, f"x:{pair_key}", source_url)
            upsert_ai_filter_record(
                verdict="passed",
                x_pair_key=pair_key,
                x_tweet_id=tid,
                author=author,
                filename=target_path.name,
                media_url=str(item.get("media_url") or used_orig),
                thumb_url=str(item.get("thumb_url") or ""),
                orig_url=used_orig,
                source_url=source_url,
                reason="人工复核补下载",
                model="manual_rescue",
                preset_id=item_preset_id,
                preset_name=item_preset_name,
                local_path=str(target_path),
            )
            rel = target_path.relative_to(base_root).as_posix()
            saved.append({
                "preset_id": item_preset_id,
                "x_pair_key": pair_key,
                "filename": target_path.name,
                "relPath": rel,
                "size": len(hd_bytes),
            })
            media_k = pair_key if pair_key.startswith("x:") else f"x:{pair_key}"
            rescued_delivery_items.append(
                {
                    "media_key": media_k,
                    "platform": "x",
                    "preset_id": item_preset_id,
                    "preset_name": item_preset_name,
                    "local_path": target_path,
                    "source_url": source_url,
                    "author": author,
                    "allow_delete_local": True,
                }
            )
        except Exception as exc:
            failed.append({"x_pair_key": raw_pair_key, "error": str(exc)})

    tg_push_summary: Optional[Dict[str, Any]] = None
    if bool(ai_cfg.get("ai_filter_tg_push_enabled")) and rescued_delivery_items:
        from .tg_service import deliver_ai_items_to_tg, ensure_ai_tg_target_entity, tg_mgr

        tg_push_summary = {
            "enabled": True,
            "skippedOffline": False,
            "sentCount": 0,
            "skippedDupCount": 0,
            "failedCount": 0,
            "deletedLocalCount": 0,
            "targets": [],
        }
        if tg_mgr.stage != "authorized" or not tg_mgr.client:
            try:
                await tg_mgr.try_auto_restore_if_idle()
            except Exception:
                pass
        if tg_mgr.stage != "authorized" or not tg_mgr.client:
            tg_push_summary["skippedOffline"] = True
        else:
            try:
                client = await tg_mgr.ensure_connected()
                target_mode = str(ai_cfg.get("ai_filter_tg_target_mode") or "auto_preset")
                eff_opts = {
                    "target_mode": target_mode,
                    "target_chat_id": str(ai_cfg.get("ai_filter_tg_target_chat_id") or ""),
                    "target_title": str(ai_cfg.get("ai_filter_tg_target_title") or ""),
                    "group_template": str(ai_cfg.get("ai_filter_tg_group_template") or config.DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE),
                    "album_batch": bool(ai_cfg.get("ai_filter_tg_album_batch", True)),
                    "include_source": bool(ai_cfg.get("ai_filter_tg_include_source", True)),
                    "delete_local": bool(ai_cfg.get("ai_filter_tg_delete_local", False)),
                }
                buckets: Dict[str, Dict[str, Any]] = {}
                for it in rescued_delivery_items:
                    b_key = "__existing__" if target_mode == "existing" else str(it["preset_id"])
                    bucket = buckets.setdefault(
                        b_key,
                        {"preset_id": it["preset_id"], "preset_name": it["preset_name"], "items": []},
                    )
                    bucket["items"].append(it)
                for bucket in buckets.values():
                    try:
                        t_info = await ensure_ai_tg_target_entity(
                            client,
                            preset_id=str(bucket["preset_id"]),
                            preset_name=str(bucket["preset_name"]),
                            opts=eff_opts,
                        )
                        res = await deliver_ai_items_to_tg(
                            client,
                            items=bucket["items"],
                            target_info=t_info,
                            opts=eff_opts,
                        )
                        tg_push_summary["sentCount"] += int(res.get("sent", 0))
                        tg_push_summary["skippedDupCount"] += int(res.get("skipped_dup", 0))
                        tg_push_summary["failedCount"] += int(res.get("failed", 0))
                        tg_push_summary["deletedLocalCount"] += int(res.get("deleted_local", 0))
                        tg_push_summary["targets"].append(
                            {"chat_id": t_info["chat_id"], "title": t_info["title"], **res}
                        )
                    except Exception as b_exc:
                        tg_push_summary["failedCount"] += len(bucket["items"])
                        tg_push_summary["error"] = str(b_exc)
            except Exception as conn_exc:
                tg_push_summary["skippedOffline"] = True
                tg_push_summary["error"] = str(conn_exc)

    from .db import get_ai_filter_counts

    return {
        "ok": True,
        "saved": saved,
        "failed": failed,
        "savedCount": len(saved),
        "tgPush": tg_push_summary,
        "counts": get_ai_filter_counts(),
    }
