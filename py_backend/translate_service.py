import asyncio
import json
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

from fastapi import HTTPException

from .config import APP_DIR, auto_sync_system_proxy, user_settings
from .db import get_custom_lexicon_for_source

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
                camel_parts.append(sanitized[0].upper() + sanitized.slice(1) if hasattr(sanitized, "slice") else sanitized[0].upper() + sanitized[1:])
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

        async def run_one(tl: str):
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
                return {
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

            if tl == term_sl:
                primary_norm = re.sub(r"^#+", "", clean_q).lower()
                built_in_extras = [
                    x for x in built_in_list if re.sub(r"^#+", "", x).lower() != primary_norm
                ]
                kw_tok = format_translated_token(clean_q, has_hash_flag)
                return {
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

            if built_in_list:
                primary_text = built_in_list[0]
                built_in_extras = built_in_list[1:]
                kw_tok = format_translated_token(primary_text, has_hash_flag)
                return {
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

            try:
                res = await asyncio.to_thread(_translate_single_sync, clean_q, term_sl, tl, proxy_url)
                text_out = res["text"]
                kw_tok = format_translated_token(text_out, has_hash_flag)
                return {
                    "lang": tl,
                    "label": TRANSLATE_LANG_META[tl]["label"],
                    "text": text_out,
                    "token": kw_tok,
                    "keyword_token": kw_tok,
                    "alternatives": [],
                    "alternative_tokens": [],
                    "active_alternatives": [],
                    "active_alternative_tokens": [],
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
                    "alternative_tokens": [],
                    "active_alternatives": [],
                    "active_alternative_tokens": [],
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
