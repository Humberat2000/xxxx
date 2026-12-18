import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

from fastapi import HTTPException

from . import config
from .boolean_query import compile_gallery_dl_content_expr, parse_boolean_query_ast
from .db import load_history_index
from .files_service import record_x_download_line, scan_folder_media_index
from .tasks import task_manager

IMAGE_EXTENSIONS_FILTER = "('jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'jfif', 'bmp', 'heic')"
VIDEO_EXTENSIONS_FILTER = "('mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv', 'm3u8', 'mpd', 'gifv', '3gp', 'ogv')"

x_browser_state: Dict[str, Any] = {
    "mode": "dual_tabs",
    "token_synced": False,
    "last_sync_at": "",
    "last_x_url": "https://x.com",
}


def find_gallery_dl_binary() -> Optional[str]:
    exe_dir = Path(sys.executable).resolve().parent
    candidates = [
        config.APP_DIR / "gallery-dl.exe",
        config.APP_DIR / "gallery-dl",
        exe_dir / "gallery-dl.exe",
        exe_dir / "gallery-dl",
        exe_dir / "Scripts" / "gallery-dl.exe",
        exe_dir / "Scripts" / "gallery-dl",
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
    return shutil.which("gallery-dl.exe") or shutil.which("gallery-dl")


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
    exclude_replies = payload.get("exclude_replies") if "exclude_replies" in payload else (str(payload.get("replies") or "false") == "false")
    exclude_retweets = payload.get("exclude_retweets") if "exclude_retweets" in payload else (str(payload.get("retweets") or "false") == "false")
    if exclude_replies:
        parts.append("-filter:replies")
    if exclude_retweets:
        parts.append("-filter:nativeretweets")
    query = " ".join(parts).strip()
    if not query:
        raise ValueError("请至少填写一个搜索关键词、标签或作者用户名")
    raw_tab = str(payload.get("search_tab") or "top").strip().lower()
    search_tab = raw_tab if raw_tab in {"top", "live", "media", "list"} else "top"
    return f"https://x.com/search?q={quote(query)}&f={search_tab}"


def resolve_target_urls(payload: Dict[str, Any]) -> List[str]:
    if (payload.get("mode") or "search") == "search":
        return [build_search_url(payload)]
    raw_urls = [str(u).strip() for u in (payload.get("urls") or []) if str(u).strip()]
    if not raw_urls:
        raise ValueError("请至少粘贴一条 X 链接")
    return [config.validate_x_url(u) for u in raw_urls]


def parse_tri_state(val: Any):
    if val == "true" or val is True:
        return True
    if val == "false" or val is False or not val:
        return False
    return str(val)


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

    return " and ".join(clauses)


def build_twitter_config(payload: Dict[str, Any], settings: Dict[str, str], dedup: Optional[Dict[str, set]] = None) -> Dict[str, Any]:
    raw_sizes = [s.strip() for s in str(payload.get("size_preset") or ",".join(config.DEFAULT_SIZES)).split(",") if s.strip()]
    sizes = raw_sizes or list(config.DEFAULT_SIZES)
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
        args.extend(["--proxy", config.normalize_proxy_url(settings["proxy"])])
    abort_after = int(payload.get("abort_after") or payload.get("abort_after_skips") or 0)
    if 0 < abort_after <= 100000:
        args.extend(["-A", str(abort_after)])
    if payload.get("no_skip"):
        args.append("--no-skip")
    if payload.get("windows_filenames", True):
        args.append("--windows-filenames")

    normalized_payload = dict(payload)
    if not normalized_payload.get("range_limit") and normalized_payload.get("range"):
        normalized_payload["range_limit"] = normalized_payload.get("range")

    for flag, key, pat in [
        ("--filesize-min", "filesize_min", r"^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$"),
        ("--filesize-max", "filesize_max", r"^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$"),
        ("--range", "range_limit", r"^[0-9]+(?:-[0-9]+)?$"),
        ("--sleep-request", "sleep_request", r"^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$"),
        ("--sleep", "sleep", r"^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$"),
        ("-r", "rate_limit", r"^[0-9]+(?:\.[0-9]+)?[kKmMgG]?$"),
    ]:
        val = config.safe_simple_token(normalized_payload.get(key), pat)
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


def _curl_probe_http(url: str, proxy_url: str, timeout_sec: float, force_ipv4: bool = False) -> Dict[str, Any]:
    started = time.time()
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    curl_bin = shutil.which("curl.exe") or shutil.which("curl")
    if not curl_bin:
        return {"reachable": False, "status": 0, "latency_ms": 0, "error": "缺少 curl"}
    cmd = [curl_bin]
    if force_ipv4:
        cmd.append("-4")
    cmd.extend([
        "-sS",
        "-o",
        "NUL" if sys.platform == "win32" else "/dev/null",
        "-w",
        "%{http_code}",
        "-I",
        "--connect-timeout",
        str(max(3, min(8, int(timeout_sec)))),
        "-m",
        str(max(5, int(round(timeout_sec)))),
    ])
    if proxy_url:
        cmd.extend(["--proxy", proxy_url])
    else:
        cmd.extend(["--noproxy", "*"])
    cmd.extend(["-A", ua, url])
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout_sec + 2,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
        )
        code = int((proc.stdout or "0").strip() or "0")
        ms = int((time.time() - started) * 1000)
        return {
            "reachable": 200 <= code < 500,
            "status": code,
            "latency_ms": ms,
            "error": proc.stderr.strip() if code == 0 else "",
        }
    except Exception as exc:
        return {"reachable": False, "status": 0, "latency_ms": int((time.time() - started) * 1000), "error": str(exc)}


def probe_http_endpoint_sync(url: str, proxy_url: str = "", timeout_sec: float = 8.5) -> Dict[str, Any]:
    started = time.time()
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    if proxy_url and proxy_url.lower().startswith("socks"):
        res = _curl_probe_http(url, proxy_url, timeout_sec, force_ipv4=False)
        if (not res.get("reachable")) and int(res.get("status") or 0) == 0 and proxy_url.lower().startswith("socks5://"):
            res_h = _curl_probe_http(url, "socks5h://" + proxy_url[len("socks5://"):], timeout_sec, force_ipv4=False)
            if res_h.get("reachable") or int(res_h.get("status") or 0) > 0:
                return res_h
        return res

    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": ua})
    try:
        if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
        else:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        resp = opener.open(req, timeout=timeout_sec)
        with resp:
            code = int(getattr(resp, "status", 200) or 200)
        return {"reachable": 200 <= code < 500, "status": code, "latency_ms": int((time.time() - started) * 1000), "error": ""}
    except urllib.error.HTTPError as he:
        return {"reachable": 200 <= he.code < 500, "status": he.code, "latency_ms": int((time.time() - started) * 1000), "error": ""}
    except Exception as exc:
        curl_res = _curl_probe_http(url, proxy_url, timeout_sec, force_ipv4=not bool(proxy_url))
        if curl_res.get("reachable") or (curl_res.get("status") or 0) > 0:
            return curl_res
        err_msg = curl_res.get("error") or str(exc)
        return {"reachable": False, "status": 0, "latency_ms": int((time.time() - started) * 1000), "error": err_msg}


X_PUBLIC_WEB_BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA"


def _curl_get_with_headers_sync(
    url: str,
    headers: Dict[str, str],
    proxy_url: str,
    timeout_sec: float,
    force_ipv4: bool = False,
) -> Tuple[int, str, str]:
    curl_bin = shutil.which("curl.exe") or shutil.which("curl")
    if not curl_bin:
        raise RuntimeError("缺少 curl")
    cmd = [curl_bin]
    if force_ipv4:
        cmd.append("-4")
    cmd.extend(["-sS", "-i", "--connect-timeout", str(max(3, min(8, int(timeout_sec)))), "-m", str(max(5, int(round(timeout_sec))))])
    if proxy_url:
        cmd.extend(["--proxy", proxy_url])
    else:
        cmd.extend(["--noproxy", "*"])
    for k, v in headers.items():
        cmd.extend(["-H", f"{k}: {v}"])
    cmd.append(url)
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout_sec + 2,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
    )
    raw = proc.stdout or ""
    if not raw and proc.stderr:
        raise RuntimeError(proc.stderr.strip())
    sep = "\r\n\r\n" if "\r\n\r\n" in raw else "\n\n"
    head_blk, body = raw.split(sep, 1) if sep in raw else (raw, "")
    while head_blk.startswith("HTTP/") and " 200 Connection established" in head_blk and sep in body:
        head_blk, body = body.split(sep, 1)
    m_status = re.search(r"HTTP/\S+\s+(\d{3})", head_blk)
    code = int(m_status.group(1)) if m_status else 0
    return code, head_blk, body


def _http_get_with_headers_sync(url: str, headers: Dict[str, str], proxy_url: str = "", timeout_sec: float = 9.5) -> Tuple[int, str, str]:
    if proxy_url and proxy_url.lower().startswith("socks"):
        try:
            code, hdrs, body = _curl_get_with_headers_sync(url, headers, proxy_url, timeout_sec, force_ipv4=False)
            if code > 0 or not proxy_url.lower().startswith("socks5://"):
                return code, hdrs, body
        except Exception:
            if not proxy_url.lower().startswith("socks5://"):
                raise
        return _curl_get_with_headers_sync(url, headers, "socks5h://" + proxy_url[len("socks5://"):], timeout_sec, force_ipv4=False)

    req = urllib.request.Request(url, method="GET", headers=headers)
    if proxy_url and proxy_url.lower().startswith(("http://", "https://")):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    else:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        resp = opener.open(req, timeout=timeout_sec)
        with resp:
            code = int(getattr(resp, "status", 200) or 200)
            hdrs = "\n".join(f"{k}: {v}" for k, v in resp.headers.items())
            body = resp.read().decode("utf-8", errors="replace")
            return code, hdrs, body
    except urllib.error.HTTPError as he:
        hdrs = "\n".join(f"{k}: {v}" for k, v in (he.headers.items() if he.headers else []))
        try:
            body = he.read().decode("utf-8", errors="replace")
        except Exception:
            body = ""
        return int(he.code), hdrs, body
    except Exception:
        return _curl_get_with_headers_sync(url, headers, proxy_url, timeout_sec, force_ipv4=not bool(proxy_url))


def verify_x_auth_token_sync(auth_token: str, proxy_url: str = "", timeout_sec: float = 9.5) -> Dict[str, Any]:
    token_clean = (auth_token or "").strip()
    if not token_clean:
        return {"valid": None, "screen_name": "", "status": "未填写 auth_token"}
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    verify_url = "https://x.com/i/api/1.1/account/settings.json"
    base_headers = {
        "User-Agent": ua,
        "Authorization": f"Bearer {X_PUBLIC_WEB_BEARER}",
        "x-twitter-auth-type": "OAuth2Session",
        "x-twitter-active-user": "yes",
        "Cookie": f"auth_token={token_clean}",
    }
    try:
        code, hdrs, body = _http_get_with_headers_sync(verify_url, base_headers, proxy_url, timeout_sec)
        ct0_matches = re.findall(r"(?:^|\n)set-cookie:\s*[^;\n]*\bct0=([^;\s]+)", hdrs, flags=re.I)
        ct0 = ct0_matches[-1].strip() if ct0_matches else ""
        if ct0 and code != 200:
            retry_headers = {
                **base_headers,
                "x-csrf-token": ct0,
                "Cookie": f"auth_token={token_clean}; ct0={ct0}",
            }
            code, hdrs, body = _http_get_with_headers_sync(verify_url, retry_headers, proxy_url, timeout_sec)

        parsed_json: Dict[str, Any] = {}
        try:
            obj = json.loads(body or "{}")
            if isinstance(obj, dict):
                parsed_json = obj
        except Exception:
            pass

        if code == 200 and parsed_json.get("screen_name"):
            sname = str(parsed_json["screen_name"]).strip()
            return {"valid": True, "screen_name": sname, "status": f"auth_token 有效 (@{sname})"}

        err_codes = {
            int(e.get("code"))
            for e in (parsed_json.get("errors") or [])
            if isinstance(e, dict) and str(e.get("code") or "").isdigit()
        }
        if code == 401 or 32 in err_codes:
            return {"valid": False, "screen_name": "", "status": "auth_token 已过期或无效，请重新从浏览器复制"}
        if code == 403 or 326 in err_codes or 64 in err_codes:
            return {"valid": False, "screen_name": "", "status": "账号受限或需安全验证 (HTTP 403)"}
        if code == 0:
            return {"valid": None, "screen_name": "", "status": "未能连接 X 验证 auth_token"}
        return {"valid": None, "screen_name": "", "status": f"auth_token 格式正常 (校验返回 HTTP {code})"}
    except Exception:
        return {"valid": None, "screen_name": "", "status": "未能连接 X 验证 auth_token（请检查网络/代理）"}


async def test_proxy_connectivity(body: Dict[str, Any]) -> Dict[str, Any]:
    try:
        raw_proxy = body.get("proxy") if "proxy" in body else config.user_settings.get("proxy", "")
        proxy_url = config.normalize_proxy_url(str(raw_proxy or ""))
        token_val = str(body.get("auth_token") if "auth_token" in body else config.user_settings.get("auth_token", "")).strip()
        grok_cfg = config.get_effective_grok_config()
        fallback_base = grok_cfg.get("api_base", "")
        if not fallback_base:
            for grp in config.get_sanitized_ai_api_groups():
                if grp.get("api_base"):
                    fallback_base = grp["api_base"]
                    break
        raw_grok_base = body["grok_api_base"] if "grok_api_base" in body else fallback_base
        grok_base = config.normalize_grok_api_base(str(raw_grok_base or "").strip())
        grok_use_proxy = bool(body.get("grok_use_proxy")) if "grok_use_proxy" in body else bool(grok_cfg.get("use_proxy", False))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    api_probe_proxy = proxy_url if grok_use_proxy else ""
    coros: List[Any] = [asyncio.to_thread(probe_http_endpoint_sync, "https://x.com", proxy_url, 8.5)]
    if grok_base:
        coros.append(asyncio.to_thread(probe_http_endpoint_sync, f"{grok_base}/models", api_probe_proxy, 8.5))
    if token_val:
        coros.append(asyncio.to_thread(verify_x_auth_token_sync, token_val, proxy_url, 9.5))

    results = await asyncio.gather(*coros)
    x_probe = results[0]
    idx = 1
    if grok_base:
        api_probe = results[idx]
        idx += 1
    else:
        api_probe = {"reachable": False, "status": 0, "latency_ms": 0, "error": "未配置 API 地址"}

    if token_val:
        token_res = results[idx]
        token_valid: Optional[bool] = token_res.get("valid")
        token_screen_name = str(token_res.get("screen_name") or "")
        token_status = str(token_res.get("status") or "auth_token 已填写")
    else:
        token_valid = None
        token_screen_name = ""
        token_status = "未填写 auth_token"

    api_via_proxy_ok = False
    if grok_base and not api_probe["reachable"] and not api_probe_proxy and proxy_url:
        proxy_api_probe = await asyncio.to_thread(probe_http_endpoint_sync, f"{grok_base}/models", proxy_url, 8.5)
        api_via_proxy_ok = bool(proxy_api_probe.get("reachable"))

    ok = bool(x_probe["reachable"] and (not grok_base or api_probe["reachable"]))
    api_mode_label = "代理" if api_probe_proxy else "直连"
    api_summary = (
        "未配置翻译 API 地址"
        if not grok_base
        else (
            f"翻译 API ({api_mode_label}) 可达 ({api_probe['latency_ms']}ms)"
            if api_probe["reachable"]
            else (
                f"翻译 API (直连) 不可达，但通过代理 {proxy_url} 可达（建议勾选「AI 请求走代理」）"
                if api_via_proxy_ok
                else f"翻译 API ({api_mode_label}) 不可达 ({api_probe['error'] or '超时'})"
            )
        )
    )
    parts = [
        f"X 连通正常 ({x_probe['latency_ms']}ms)" if x_probe["reachable"] else f"X 连接失败 ({x_probe['error'] or '超时'})",
        api_summary,
        token_status,
    ]
    return {
        "ok": ok,
        "proxy": proxy_url,
        "x_reachable": x_probe["reachable"],
        "translate_reachable": api_probe["reachable"],
        "latency_ms": x_probe["latency_ms"] if x_probe["reachable"] else api_probe["latency_ms"],
        "token_status": token_status,
        "token_valid": token_valid,
        "token_screen_name": token_screen_name,
        "detail": " · ".join(parts),
    }


def start_x_download_task(payload: Dict[str, Any]) -> Dict[str, Any]:
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    bin_path = find_gallery_dl_binary()
    if not bin_path:
        raise HTTPException(status_code=400, detail="未找到 gallery-dl.exe，请将 gallery-dl.exe 放到本程序同级目录或系统 PATH 中。")

    config.auto_sync_system_proxy()
    try:
        urls = resolve_target_urls(payload)
        resolved_dir, _ = config.resolve_local_output_dir(payload.get("output_dir"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    resolved_dir.mkdir(parents=True, exist_ok=True)
    config.last_output_dir = resolved_dir

    if bool(payload.get("ai_filter_enabled")):
        from .ai_vision_service import start_x_ai_filtered_task

        return start_x_ai_filtered_task(payload, bin_path, resolved_dir, urls)

    use_archive = bool(payload.get("use_archive", True))
    skip_by_name = bool(payload.get("skip_existing_by_name", True))
    no_skip = bool(payload.get("no_skip", False))
    hist = load_history_index() if (use_archive and not no_skip) else {"total": 0, "x_pair_keys": set(), "x_tweet_ids": set()}
    folder_idx = scan_folder_media_index(resolved_dir) if (skip_by_name and not no_skip) else {"count": 0, "stems": set(), "x_pair_keys": set(), "x_tweet_ids": set()}

    merged_pairs: set = set()
    merged_ids: set = set()
    if use_archive and not no_skip:
        merged_pairs.update(hist["x_pair_keys"])
        merged_ids.update(hist["x_tweet_ids"])
    if skip_by_name and not no_skip:
        merged_pairs.update(folder_idx["x_pair_keys"])
        merged_ids.update(folder_idx["x_tweet_ids"])

    cfg = build_twitter_config(
        payload,
        config.user_settings,
        {"x_pair_keys": merged_pairs, "x_tweet_ids": merged_ids},
    )
    tmp_dir = Path(tempfile.mkdtemp(prefix="gdl-run-"))
    if os.name != "nt":
        try:
            os.chmod(tmp_dir, 0o700)
        except Exception:
            pass
    cfg_path = tmp_dir / "runtime_config.json"
    cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    if os.name != "nt":
        try:
            os.chmod(cfg_path, 0o600)
        except Exception:
            pass

    cmd = build_cli_args(bin_path, payload, config.user_settings, urls, str(resolved_dir))
    display_cmd = " ".join(cmd)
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

    pre_logs: List[str] = []
    if not no_skip and (use_archive or skip_by_name):
        parts_dedup: List[str] = []
        if use_archive:
            parts_dedup.append(f"历史 {hist['total']}")
        if skip_by_name:
            parts_dedup.append(f"目录 {folder_idx['count']}")
        pre_logs.append(f"去重: {' / '.join(parts_dedup)}")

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
        target_summary=urls[0] if len(urls) == 1 else f"{urls[0]} (+{len(urls) - 1})",
        output_dir=str(resolved_dir),
    )
    return {"ok": True, "task_type": task_type, "command": display_cmd}


def start_core_update_task() -> Dict[str, Any]:
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    bin_path = find_gallery_dl_binary()
    if not bin_path:
        raise HTTPException(status_code=400, detail="未找到 gallery-dl.exe，请先下载 gallery-dl.exe 放到同级目录。")
    config.auto_sync_system_proxy()
    cmd = [bin_path, "-U"]
    if config.user_settings.get("proxy", "").strip():
        cmd.extend(["--proxy", config.normalize_proxy_url(config.user_settings["proxy"])])
    task_manager.start_subprocess(cmd, "update", False, " ".join(cmd), target_summary="gallery-dl -U")
    return {"ok": True, "task_type": "update", "command": " ".join(cmd)}
