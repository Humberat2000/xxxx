import ipaddress
import json
import math
import os
import re
import socket
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple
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
DEFAULT_GROK_TEMPERATURE = 0.2

DEFAULT_GROK_SYSTEM_PROMPT = """你是一个多语言社交平台内容识别与标签词库维护助手，仅用于构建 X 跨语言检索同义词表。

【输出格式死规定】
1. 必须只输出一个合法的纯 JSON 对象，严禁输出 Markdown 代码块、严禁输出任何解释文字。
2. 严禁在标签中添加任何括号、缩写注释、平假名注音或罗马音。
3. 严格按「目标语言」列表中的所有语言 key 输出；若「目标语言」中包含源语言（用于补充外语同义标签），也必须一并输出该语言的其他高频 X 同义词。
4. 每个数组放 1~4 个词，按 X 平台搜索热度从高到低排列；若包含 zh，zh 数组固定只保留 1 个最常用的中文词。

【选词规则】
1. 必须输出 X 成人/亚文化圈用户发推时真正使用的短标签或黑话，严禁输出医学/词典书面语。
2. 英文优先使用完整常见短语，避开容易与日常/IT/商业撞车的 2~3 位冷门字母缩写（仅 NTR、BDSM、JOI、POV、3P、ATM 这类公认无歧义词除外）。
3. 若源词是英文驼峰或粘连词（如 FootWorship），先拆解理解后再翻译。
4. 严禁机械字面直译（如 black silk、original flavor），避开日常电商/新闻噪音词和纯男同向高频词；原味与鞋袜类词条以袜子和鞋子表达优先。
5. 不要在译文中原样照抄源词（公认国际缩写除外）；若目标语言包含源语言，请补充该语言下其他常用的 X 同义标签。

【参考示例】
示例1输入：源词: 黑丝 | 源语言: zh | 目标语言: en, ja, ko
示例1输出：{"en": ["black pantyhose", "black tights", "black nylons"], "ja": ["黒スト", "黒ストッキング", "黒タイツ"], "ko": ["검스", "검정 스타킹"]}

示例2输入：源词: FootWorship | 源语言: en | 目标语言: zh, ja, ko
示例2输出：{"zh": ["舔脚"], "ja": ["足舐め"], "ko": ["발핥기", "발 핥기"]}

示例3输入：源词: 圣水 | 源语言: zh | 目标语言: en, ja, ko
示例3输出：{"en": ["golden shower", "watersports", "pee fetish", "piss fetish"], "ja": ["聖水", "聖水プレイ", "飲尿", "おしっこ"], "ko": ["성수", "성수플", "골든샤워", "음뇨"]}

示例4输入：源词: 호구 | 源语言: ko | 目标语言: zh, en, ja, ko
示例4输出：{"zh": ["财奴"], "en": ["paypig", "cash slave", "findom", "wallet slave"], "ja": ["貢ぎマゾ", "財布奴隷", "ATM奴隷", "貢ぎ奴隷"], "ko": ["금융노예", "페이피그", "ATM노예"]}"""

def normalize_grok_system_prompt(raw_prompt: Any) -> str:
    val = str(raw_prompt or "").replace("\r\n", "\n").strip()
    if not val or val == DEFAULT_GROK_SYSTEM_PROMPT.strip():
        return ""
    if len(val) > 12000:
        raise ValueError("翻译系统提示词长度不能超过 12000 字符")
    return val


DEFAULT_AI_MODEL_PARAMS: Dict[str, Any] = {
    "grok_temperature": DEFAULT_GROK_TEMPERATURE,
    "grok_top_p": None,
    "grok_presence_penalty": None,
    "grok_frequency_penalty": None,
    "grok_reasoning_effort": "auto",
    "grok_max_tokens": None,
    "grok_seed": None,
    "grok_response_format": "json_object",
}

LEGACY_ARCHIVE_PRESET_ID = "preset-legacy-archive"
LEGACY_ARCHIVE_PRESET_NAME = "历史默认预设"
PROMPT_MAJOR_CHANGE_THRESHOLD = 0.45

DEFAULT_AI_FILTER_PRESET_ID = "preset-default"
DEFAULT_AI_FILTER_PROMPT = ""
DEFAULT_AI_FILTER_PROMPT_PRESETS = [
    {
        "id": DEFAULT_AI_FILTER_PRESET_ID,
        "name": "默认预设",
        "prompt": "",
        "folderName": "默认预设",
        "skipPassedPresetIds": [DEFAULT_AI_FILTER_PRESET_ID],
        "skipRejectedPresetIds": [DEFAULT_AI_FILTER_PRESET_ID],
    }
]
DEFAULT_AI_FILTER_BATCH_SIZE = 5
DEFAULT_AI_FILTER_PREFETCH_SIZE = 100
DEFAULT_AI_FILTER_MAX_IMAGES = 100
DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE = "AI精选 · {preset}"
DEFAULT_AI_FILTER_SETTINGS: Dict[str, Any] = {
    "ai_filter_enabled": False,
    "ai_filter_batch_size": DEFAULT_AI_FILTER_BATCH_SIZE,
    "ai_filter_prefetch_size": DEFAULT_AI_FILTER_PREFETCH_SIZE,
    "ai_filter_prompt": DEFAULT_AI_FILTER_PROMPT,
    "ai_filter_prompt_presets": [
        {
            **item,
            "skipPassedPresetIds": list(item["skipPassedPresetIds"]),
            "skipRejectedPresetIds": list(item["skipRejectedPresetIds"]),
        }
        for item in DEFAULT_AI_FILTER_PROMPT_PRESETS
    ],
    "ai_filter_active_preset_id": DEFAULT_AI_FILTER_PRESET_ID,
    "ai_filter_error_policy": "skip",
    "ai_filter_skip_rejected": True,
    "ai_filter_skip_passed": True,
    "ai_filter_skip_rejected_preset_ids": [DEFAULT_AI_FILTER_PRESET_ID],
    "ai_filter_skip_passed_preset_ids": [DEFAULT_AI_FILTER_PRESET_ID],
    "ai_filter_max_images": DEFAULT_AI_FILTER_MAX_IMAGES,
    "ai_filter_tg_push_enabled": False,
    "ai_filter_tg_target_mode": "auto_preset",
    "ai_filter_tg_target_chat_id": "",
    "ai_filter_tg_target_title": "",
    "ai_filter_tg_group_template": DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
    "ai_filter_tg_album_batch": True,
    "ai_filter_tg_include_source": True,
    "ai_filter_tg_delete_local": False,
}

MAX_GLOBAL_TOKENS = 393216
_REASONING_EFFORT_SET = {"auto", "none", "minimal", "low", "medium", "high", "xhigh", "max"}
_REMOVED_MEDIA_MODEL_RE = re.compile(
    r"^(?:gpt-image(?:$|-)|dall-e(?:$|-)|grok-imagine(?:$|-)|sora(?:$|-)|veo(?:$|-)|imagen(?:$|-))",
    re.I,
)


def is_removed_media_model(model_name: str) -> bool:
    low = str(model_name or "").strip().lower()
    if not low:
        return False
    return bool(_REMOVED_MEDIA_MODEL_RE.match(low))


def normalize_grok_temperature(raw_temp: Any, strict: bool = False) -> float:
    if raw_temp is None or isinstance(raw_temp, bool) or (isinstance(raw_temp, str) and not raw_temp.strip()):
        if strict:
            raise ValueError("temperature 参数无效")
        return DEFAULT_GROK_TEMPERATURE
    try:
        num = float(raw_temp)
    except Exception:
        if strict:
            raise ValueError("temperature 必须是 0.0 ~ 2.0 之间的数字")
        return DEFAULT_GROK_TEMPERATURE
    if not math.isfinite(num):
        if strict:
            raise ValueError("temperature 必须是有效数字")
        return DEFAULT_GROK_TEMPERATURE
    clamped = max(0.0, min(2.0, num))
    return round(clamped, 2)


def normalize_grok_top_p(raw_val: Any, strict: bool = False) -> Optional[float]:
    if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
        return None
    if isinstance(raw_val, bool):
        if strict:
            raise ValueError("top_p 参数无效")
        return None
    try:
        num = float(raw_val)
    except Exception:
        if strict:
            raise ValueError("top_p 必须是 0.0 ~ 1.0 之间的数字")
        return None
    if not math.isfinite(num):
        if strict:
            raise ValueError("top_p 必须是 0.0 ~ 1.0 之间的数字")
        return None
    return round(max(0.0, min(1.0, num)), 2)


def normalize_grok_penalty(raw_val: Any, strict: bool = False, field_name: str = "penalty") -> Optional[float]:
    if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
        return None
    if isinstance(raw_val, bool):
        if strict:
            raise ValueError(f"{field_name} 参数无效")
        return None
    try:
        num = float(raw_val)
    except Exception:
        if strict:
            raise ValueError(f"{field_name} 必须是 -2.0 ~ 2.0 之间的数字")
        return None
    if not math.isfinite(num):
        if strict:
            raise ValueError(f"{field_name} 必须是 -2.0 ~ 2.0 之间的数字")
        return None
    return round(max(-2.0, min(2.0, num)), 2)


def normalize_grok_reasoning_effort(raw_val: Any, strict: bool = False) -> str:
    if raw_val is None:
        return "auto"
    s = str(raw_val).strip().lower()
    if not s:
        return "auto"
    if s in _REASONING_EFFORT_SET:
        return s
    if strict:
        raise ValueError("reasoning_effort 必须是 auto、none、minimal、low、medium、high、xhigh 或 max")
    return "auto"


def normalize_grok_max_tokens(raw_val: Any, strict: bool = False, max_cap: int = MAX_GLOBAL_TOKENS) -> Optional[int]:
    if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
        return None
    if isinstance(raw_val, bool):
        if strict:
            raise ValueError("max_tokens 参数无效")
        return None
    try:
        num = float(raw_val)
    except Exception:
        if strict:
            raise ValueError("max_tokens 必须是大于 0 的整数")
        return None
    if not math.isfinite(num) or num <= 0:
        if strict:
            raise ValueError("max_tokens 必须是大于 0 的整数")
        return None
    return min(max_cap, max(16, int(round(num))))


def normalize_grok_seed(raw_val: Any, strict: bool = False) -> Optional[int]:
    if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
        return None
    if isinstance(raw_val, bool):
        if strict:
            raise ValueError("seed 参数无效")
        return None
    try:
        num = float(raw_val)
    except Exception:
        if strict:
            raise ValueError("seed 必须是非负整数")
        return None
    if not math.isfinite(num) or num < 0:
        if strict:
            raise ValueError("seed 必须是非负整数")
        return None
    return min(2147483647, max(0, int(math.floor(num))))


def normalize_grok_response_format(raw_val: Any, strict: bool = False) -> str:
    if raw_val is None:
        return "json_object"
    s = str(raw_val).strip().lower()
    if not s or s in {"json_object", "json"}:
        return "json_object"
    if s in {"json_schema", "schema"}:
        return "json_schema"
    if s in {"auto", "text", "none", "off"}:
        return "auto"
    if strict:
        raise ValueError("response_format 必须是 json_object、json_schema 或 auto")
    return "json_object"


def normalize_ai_model_params(
    raw: Optional[Dict[str, Any]],
    fallback: Optional[Dict[str, Any]] = None,
    strict: bool = False,
) -> Dict[str, Any]:
    fb = fallback if isinstance(fallback, dict) else DEFAULT_AI_MODEL_PARAMS
    src = raw if isinstance(raw, dict) else {}
    return {
        "grok_temperature": (
            normalize_grok_temperature(src.get("grok_temperature"), strict=strict)
            if "grok_temperature" in src
            else normalize_grok_temperature(fb.get("grok_temperature"))
        ),
        "grok_top_p": (
            normalize_grok_top_p(src.get("grok_top_p"), strict=strict)
            if "grok_top_p" in src
            else normalize_grok_top_p(fb.get("grok_top_p"))
        ),
        "grok_presence_penalty": (
            normalize_grok_penalty(src.get("grok_presence_penalty"), strict=strict, field_name="presence_penalty")
            if "grok_presence_penalty" in src
            else normalize_grok_penalty(fb.get("grok_presence_penalty"), field_name="presence_penalty")
        ),
        "grok_frequency_penalty": (
            normalize_grok_penalty(src.get("grok_frequency_penalty"), strict=strict, field_name="frequency_penalty")
            if "grok_frequency_penalty" in src
            else normalize_grok_penalty(fb.get("grok_frequency_penalty"), field_name="frequency_penalty")
        ),
        "grok_reasoning_effort": (
            normalize_grok_reasoning_effort(src.get("grok_reasoning_effort"), strict=strict)
            if "grok_reasoning_effort" in src
            else normalize_grok_reasoning_effort(fb.get("grok_reasoning_effort"))
        ),
        "grok_max_tokens": (
            normalize_grok_max_tokens(src.get("grok_max_tokens"), strict=strict)
            if "grok_max_tokens" in src
            else normalize_grok_max_tokens(fb.get("grok_max_tokens"))
        ),
        "grok_seed": (
            normalize_grok_seed(src.get("grok_seed"), strict=strict)
            if "grok_seed" in src
            else normalize_grok_seed(fb.get("grok_seed"))
        ),
        "grok_response_format": (
            normalize_grok_response_format(src.get("grok_response_format"), strict=strict)
            if "grok_response_format" in src
            else normalize_grok_response_format(fb.get("grok_response_format"))
        ),
    }


def normalize_ai_filter_batch_size(raw_val: Any) -> int:
    try:
        num = int(float(raw_val))
    except Exception:
        return DEFAULT_AI_FILTER_BATCH_SIZE
    return max(1, min(100, num)) if num > 0 else DEFAULT_AI_FILTER_BATCH_SIZE


def normalize_ai_filter_prefetch_size(raw_val: Any) -> int:
    try:
        num = int(float(raw_val))
    except Exception:
        return DEFAULT_AI_FILTER_PREFETCH_SIZE
    return max(1, min(500, num)) if num > 0 else DEFAULT_AI_FILTER_PREFETCH_SIZE


def normalize_ai_filter_max_images(raw_val: Any) -> int:
    try:
        num = int(float(raw_val))
    except Exception:
        return DEFAULT_AI_FILTER_MAX_IMAGES
    return max(1, min(100000, num)) if num > 0 else DEFAULT_AI_FILTER_MAX_IMAGES


_WINDOWS_RESERVED_FOLDER_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
}


def sanitize_preset_folder_name(
    raw_name: str,
    existing_folder_names: Optional[Iterable[str]] = None,
    fallback: str = "ai_preset",
) -> str:
    def _clean_once(val: str) -> str:
        s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(val or ""))
        s = re.sub(r"\.{2,}", "_", s)
        s = re.sub(r"\s+", " ", s).strip()
        return s.strip(". _")

    base = _clean_once(raw_name) or _clean_once(fallback) or "ai_preset"
    if base.upper() in _WINDOWS_RESERVED_FOLDER_NAMES:
        base = f"_{base}"
    base = base[:48].rstrip(". ") or "ai_preset"

    used = {str(x or "").strip().lower() for x in (existing_folder_names or []) if str(x or "").strip()}
    if base.lower() not in used:
        return base
    for idx in range(2, 1000):
        suffix = f"_{idx}"
        cand = f"{base[: max(1, 48 - len(suffix))]}{suffix}"
        if cand.lower() not in used:
            return cand
    return f"{base[:40]}_extra"


def normalize_preset_id_list(raw_val: Any, fallback: Optional[List[str]] = None) -> List[str]:
    src = raw_val if isinstance(raw_val, list) else (fallback if isinstance(fallback, list) else [])
    out: List[str] = []
    seen = set()
    for item in src:
        clean = re.sub(r"[^a-zA-Z0-9_-]", "", str(item or "").strip())[:64]
        if not clean or clean in seen:
            continue
        seen.add(clean)
        out.append(clean)
        if len(out) >= 64:
            break
    return out


def normalize_ai_filter_prompt_presets(
    raw_val: Any,
    fallback: Optional[Any] = None,
) -> list:
    fb_list = fallback if isinstance(fallback, list) else DEFAULT_AI_FILTER_PROMPT_PRESETS
    source_list = raw_val if isinstance(raw_val, list) else fb_list

    out = []
    seen_ids = set()
    used_folders = set()
    for item in source_list:
        if not isinstance(item, dict):
            continue
        raw_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(item.get("id") or "").strip())[:64]
        raw_name = str(item.get("name") or "").strip()[:40]
        raw_prompt_item = str(item.get("prompt") or "").replace("\r\n", "\n").strip()[:4000]
        is_untouched_legacy_foot = (raw_id == "preset-default-foot" and raw_name == "默认 · 足部/鞋袜特写")
        prompt = "" if is_untouched_legacy_foot else raw_prompt_item
        allow_blank_prompt = is_untouched_legacy_foot or (raw_id == DEFAULT_AI_FILTER_PRESET_ID)
        if not prompt and not allow_blank_prompt:
            continue
        pname = "默认预设" if is_untouched_legacy_foot else (raw_name or f"预设 {len(out) + 1}")
        pid = DEFAULT_AI_FILTER_PRESET_ID if is_untouched_legacy_foot else (raw_id or f"preset-{len(out) + 1}")
        while pid in seen_ids:
            pid = f"{pid}-{len(out) + 1}"
        seen_ids.add(pid)

        raw_folder = "默认预设" if is_untouched_legacy_foot else str(item.get("folderName") or item.get("folder_name") or "").strip()
        folder_name = sanitize_preset_folder_name(raw_folder or pname, used_folders, pid)
        used_folders.add(folder_name.lower())

        raw_skip_passed = item.get("skipPassedPresetIds") if "skipPassedPresetIds" in item else item.get("skip_passed_preset_ids")
        raw_skip_rejected = item.get("skipRejectedPresetIds") if "skipRejectedPresetIds" in item else item.get("skip_rejected_preset_ids")
        def _remap_legacy(ids: list) -> list:
            if not is_untouched_legacy_foot:
                return ids
            seen_r = []
            for x in ids:
                nx = pid if x == "preset-default-foot" else x
                if nx not in seen_r:
                    seen_r.append(nx)
            return seen_r
        skip_passed_ids = _remap_legacy(normalize_preset_id_list(raw_skip_passed)) if isinstance(raw_skip_passed, list) else [pid]
        skip_rejected_ids = _remap_legacy(normalize_preset_id_list(raw_skip_rejected)) if isinstance(raw_skip_rejected, list) else [pid]

        out.append({
            "id": pid,
            "name": pname,
            "prompt": prompt,
            "folderName": folder_name,
            "skipPassedPresetIds": skip_passed_ids,
            "skipRejectedPresetIds": skip_rejected_ids,
        })
        if len(out) >= 50:
            break
    return out


def normalize_ai_tg_target_chat_id(raw_val: Any) -> str:
    clean = str(raw_val or "").strip()
    if not clean:
        return ""
    if clean.lower() == "me":
        return "me"
    return clean if re.match(r"^-?\d{1,32}$", clean) else ""


def normalize_ai_tg_group_template(raw_val: Any) -> str:
    clean = re.sub(r"[\r\n\t\x00-\x1f]", " ", str(raw_val or ""))
    clean = re.sub(r"\s+", " ", clean).strip()[:120]
    return clean or DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE


def render_ai_tg_group_title(
    template: Any,
    preset_name: Any = "",
    fallback_tag: Any = "",
) -> str:
    clean_preset = re.sub(r"[\r\n\x00-\x1f]", " ", str(preset_name or "")).strip() or "默认预设"
    clean_tag = re.sub(r"[\r\n\x00-\x1f]", " ", str(fallback_tag or "")).strip() or clean_preset
    tpl = normalize_ai_tg_group_template(template)
    rendered = re.sub(r"\{(?:preset|预设名)\}", clean_preset, tpl, flags=re.I)
    rendered = re.sub(r"\{(?:tag|标签)\}", clean_tag, rendered, flags=re.I)
    rendered = re.sub(r"\s+", " ", rendered).strip()
    if not rendered:
        rendered = f"AI精选 · {clean_preset}"
    return (rendered[:128].strip() or f"AI精选 · {clean_preset}"[:128])


def normalize_ai_filter_settings(
    raw: Optional[Dict[str, Any]],
    fallback: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    fb = fallback if isinstance(fallback, dict) else DEFAULT_AI_FILTER_SETTINGS
    src = raw if isinstance(raw, dict) else {}
    raw_policy = str(
        src.get("ai_filter_error_policy")
        if "ai_filter_error_policy" in src
        else fb.get("ai_filter_error_policy", "skip")
    ).strip().lower()
    raw_prompt = (
        str(src.get("ai_filter_prompt") or "").replace("\r\n", "\n").strip()
        if "ai_filter_prompt" in src
        else str(fb.get("ai_filter_prompt") or DEFAULT_AI_FILTER_PROMPT).strip()
    )
    prompt_val = (raw_prompt or DEFAULT_AI_FILTER_PROMPT)[:4000]
    fb_presets = (
        fb.get("ai_filter_prompt_presets")
        if isinstance(fb.get("ai_filter_prompt_presets"), list)
        else DEFAULT_AI_FILTER_PROMPT_PRESETS
    )
    presets = (
        normalize_ai_filter_prompt_presets(src.get("ai_filter_prompt_presets"), fb_presets)
        if ("ai_filter_prompt_presets" in src and isinstance(src.get("ai_filter_prompt_presets"), list))
        else normalize_ai_filter_prompt_presets(fb_presets, DEFAULT_AI_FILTER_PROMPT_PRESETS)
    )

    raw_active_id_raw = re.sub(
        r"[^a-zA-Z0-9_-]",
        "",
        str(src.get("ai_filter_active_preset_id") if "ai_filter_active_preset_id" in src else fb.get("ai_filter_active_preset_id") or "").strip(),
    )[:64]
    migrated_legacy_foot = (
        raw_active_id_raw == "preset-default-foot"
        and not any(p["id"] == "preset-default-foot" for p in presets)
        and any(p["id"] == DEFAULT_AI_FILTER_PRESET_ID for p in presets)
    )
    raw_active_id = DEFAULT_AI_FILTER_PRESET_ID if migrated_legacy_foot else raw_active_id_raw
    active_preset = next((p for p in presets if p["id"] == raw_active_id), None)
    if active_preset is None and presets:
        active_preset = (
            next((p for p in presets if p["prompt"] == prompt_val), None)
            or next((p for p in presets if p["id"] == str(fb.get("ai_filter_active_preset_id") or "")), None)
            or presets[0]
        )
    active_preset_id = str(active_preset["id"]) if active_preset else ""
    if (
        active_preset
        and active_preset["id"] == DEFAULT_AI_FILTER_PRESET_ID
        and not active_preset["prompt"]
        and prompt_val.startswith("二次元插画/同人图，画面必须突出展示脚部或鞋袜特写")
    ):
        prompt_val = ""

    skip_rejected = bool(src.get("ai_filter_skip_rejected")) if "ai_filter_skip_rejected" in src else bool(fb.get("ai_filter_skip_rejected", True))
    skip_passed = bool(src.get("ai_filter_skip_passed")) if "ai_filter_skip_passed" in src else bool(fb.get("ai_filter_skip_passed", True))

    default_rej_ids = (
        active_preset["skipRejectedPresetIds"]
        if active_preset
        else (fb.get("ai_filter_skip_rejected_preset_ids") if isinstance(fb.get("ai_filter_skip_rejected_preset_ids"), list) else ([active_preset_id] if active_preset_id else []))
    )
    default_pass_ids = (
        active_preset["skipPassedPresetIds"]
        if active_preset
        else (fb.get("ai_filter_skip_passed_preset_ids") if isinstance(fb.get("ai_filter_skip_passed_preset_ids"), list) else ([active_preset_id] if active_preset_id else []))
    )

    def _remap_active_legacy(ids: list) -> list:
        if not migrated_legacy_foot:
            return ids
        out_r = []
        for x in ids:
            nx = DEFAULT_AI_FILTER_PRESET_ID if x == "preset-default-foot" else x
            if nx not in out_r:
                out_r.append(nx)
        return out_r

    skip_rejected_ids = (
        _remap_active_legacy(normalize_preset_id_list(src.get("ai_filter_skip_rejected_preset_ids")))
        if ("ai_filter_skip_rejected_preset_ids" in src and isinstance(src.get("ai_filter_skip_rejected_preset_ids"), list))
        else normalize_preset_id_list(default_rej_ids)
    )
    if skip_rejected and not skip_rejected_ids and active_preset_id and "ai_filter_skip_rejected_preset_ids" not in src:
        skip_rejected_ids = [active_preset_id]

    skip_passed_ids = (
        _remap_active_legacy(normalize_preset_id_list(src.get("ai_filter_skip_passed_preset_ids")))
        if ("ai_filter_skip_passed_preset_ids" in src and isinstance(src.get("ai_filter_skip_passed_preset_ids"), list))
        else normalize_preset_id_list(default_pass_ids)
    )
    if skip_passed and not skip_passed_ids and active_preset_id and "ai_filter_skip_passed_preset_ids" not in src:
        skip_passed_ids = [active_preset_id]

    raw_tg_mode = str(
        src.get("ai_filter_tg_target_mode")
        if "ai_filter_tg_target_mode" in src
        else fb.get("ai_filter_tg_target_mode", "auto_preset")
    ).strip().lower()
    tg_target_mode = "existing" if raw_tg_mode == "existing" else "auto_preset"
    tg_target_chat_id = (
        normalize_ai_tg_target_chat_id(src.get("ai_filter_tg_target_chat_id"))
        if "ai_filter_tg_target_chat_id" in src
        else normalize_ai_tg_target_chat_id(fb.get("ai_filter_tg_target_chat_id"))
    )
    tg_target_title = re.sub(
        r"[\r\n\x00-\x1f]",
        " ",
        str(
            src.get("ai_filter_tg_target_title")
            if "ai_filter_tg_target_title" in src
            else fb.get("ai_filter_tg_target_title") or ""
        ),
    ).strip()[:128]
    tg_group_template = (
        normalize_ai_tg_group_template(src.get("ai_filter_tg_group_template"))
        if "ai_filter_tg_group_template" in src
        else normalize_ai_tg_group_template(fb.get("ai_filter_tg_group_template"))
    )

    return {
        "ai_filter_enabled": bool(src.get("ai_filter_enabled")) if "ai_filter_enabled" in src else bool(fb.get("ai_filter_enabled", False)),
        "ai_filter_batch_size": (
            normalize_ai_filter_batch_size(src.get("ai_filter_batch_size"))
            if "ai_filter_batch_size" in src
            else normalize_ai_filter_batch_size(fb.get("ai_filter_batch_size"))
        ),
        "ai_filter_prefetch_size": (
            normalize_ai_filter_prefetch_size(src.get("ai_filter_prefetch_size"))
            if "ai_filter_prefetch_size" in src
            else normalize_ai_filter_prefetch_size(fb.get("ai_filter_prefetch_size"))
        ),
        "ai_filter_prompt": prompt_val,
        "ai_filter_prompt_presets": presets,
        "ai_filter_active_preset_id": active_preset_id,
        "ai_filter_error_policy": "download" if raw_policy == "download" else "skip",
        "ai_filter_skip_rejected": skip_rejected,
        "ai_filter_skip_passed": skip_passed,
        "ai_filter_skip_rejected_preset_ids": skip_rejected_ids,
        "ai_filter_skip_passed_preset_ids": skip_passed_ids,
        "ai_filter_max_images": (
            normalize_ai_filter_max_images(src.get("ai_filter_max_images"))
            if "ai_filter_max_images" in src
            else normalize_ai_filter_max_images(fb.get("ai_filter_max_images"))
        ),
        "ai_filter_tg_push_enabled": (
            bool(src.get("ai_filter_tg_push_enabled"))
            if "ai_filter_tg_push_enabled" in src
            else bool(fb.get("ai_filter_tg_push_enabled", False))
        ),
        "ai_filter_tg_target_mode": tg_target_mode,
        "ai_filter_tg_target_chat_id": tg_target_chat_id,
        "ai_filter_tg_target_title": tg_target_title,
        "ai_filter_tg_group_template": tg_group_template,
        "ai_filter_tg_album_batch": (
            bool(src.get("ai_filter_tg_album_batch"))
            if "ai_filter_tg_album_batch" in src
            else bool(fb.get("ai_filter_tg_album_batch", True))
        ),
        "ai_filter_tg_include_source": (
            bool(src.get("ai_filter_tg_include_source"))
            if "ai_filter_tg_include_source" in src
            else bool(fb.get("ai_filter_tg_include_source", True))
        ),
        "ai_filter_tg_delete_local": (
            bool(src.get("ai_filter_tg_delete_local"))
            if "ai_filter_tg_delete_local" in src
            else bool(fb.get("ai_filter_tg_delete_local", False))
        ),
    }

DEFAULT_AI_MODELS = [
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-sonnet-4-6",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-1017",
    "gemini-4-carbon",
    "gemini-4-hydrogen",
    "gemini-4-neon",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
    "grok-4.5",
    "grok-4.6",
    "grok-4.7",
]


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
    ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".jfif", ".bmp", ".heic",
    ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".ts", ".flv", ".wmv",
    ".3gp", ".ogv", ".gifv", ".m3u8", ".mpd",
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


_FAKE_IP_V4_NET = ipaddress.ip_network("198.18.0.0/15")
_FAKE_IP_V6_NET = ipaddress.ip_network("fc00::/18")
_CGNAT_V4_NET = ipaddress.ip_network("100.64.0.0/10")


def _is_blocked_api_ip(ip_obj: Any, allow_fake_ip: bool = False) -> bool:
    if (
        ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
    ):
        return True
    if not IS_CLOUD_SANDBOX:
        if ip_obj.is_loopback or ip_obj.is_private:
            return False
        if isinstance(ip_obj, ipaddress.IPv4Address) and (ip_obj in _CGNAT_V4_NET or ip_obj in _FAKE_IP_V4_NET):
            return False
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj in _FAKE_IP_V6_NET:
            return False
        return bool(ip_obj.is_reserved)
    if allow_fake_ip:
        if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _FAKE_IP_V4_NET:
            return False
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_reserved
    )


def _is_disallowed_api_host(hostname: str) -> bool:
    host = (hostname or "").strip().lower().rstrip(".")
    if not host:
        return True
    if host in {"metadata.google.internal", "metadata", "169.254.169.254"}:
        return True
    if IS_CLOUD_SANDBOX and (host == "localhost" or host.endswith(".localhost") or host.endswith(".local")):
        return True
    try:
        ip_obj = ipaddress.ip_address(host.strip("[]"))
        return _is_blocked_api_ip(ip_obj, allow_fake_ip=not IS_CLOUD_SANDBOX)
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr.split("%", 1)[0])
            if _is_blocked_api_ip(ip_obj, allow_fake_ip=True):
                return True
    except Exception:
        # Allow domain resolution failures here (e.g. offline/proxy-only environments) as long as hostname itself isn't a blocked metadata IP/host.
        pass
    return False


def normalize_grok_api_base(raw_base: str) -> str:
    val = (raw_base or "").strip()
    if not val:
        return ""
    if val.startswith("-"):
        raise ValueError("API 地址格式无效")
    if "://" not in val:
        val = f"https://{val}"
    parsed = urlparse(val)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError("API 地址仅支持 http:// 或 https:// 协议，示例：https://api.example.com/v1")
    if parsed.username or parsed.password:
        raise ValueError("API 地址中请勿包含用户名或密码")
    if _is_disallowed_api_host(parsed.hostname):
        raise ValueError("API 地址不支持内网、本机回环或元数据地址")
    cleaned = re.sub(r"/chat/completions$", "", val.rstrip("/"), flags=re.I)
    return cleaned


def normalize_grok_model(raw_model: str) -> str:
    val = str(raw_model or "").strip()
    if not val:
        return ""
    if any(ch.isspace() for ch in val) or len(val) > 120:
        raise ValueError("模型名称格式无效")
    return val


def normalize_ai_models(raw_models: Any, fallback_to_default: bool = True) -> list:
    if not isinstance(raw_models, list):
        return list(DEFAULT_AI_MODELS) if fallback_to_default else []
    seen = set()
    out = []
    for item in raw_models:
        try:
            cleaned = normalize_grok_model(str(item or ""))
        except ValueError:
            continue
        if not cleaned or is_removed_media_model(cleaned):
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(cleaned)
    return out


def flatten_ai_api_groups(groups: list) -> list:
    flattened = []
    if not isinstance(groups, list):
        return flattened
    for g in groups:
        if not isinstance(g, dict):
            continue
        g_base = str(g.get("api_base") or "").strip()
        for k in (g.get("keys") or []):
            if not isinstance(k, dict):
                continue
            flattened.append({
                "id": str(k.get("id") or f"key-{len(flattened) + 1}"),
                "name": str(k.get("name") or f"Key {len(flattened) + 1}"),
                "api_base": g_base,
                "api_key": str(k.get("api_key") or "").strip(),
                "bound_models": list(k.get("bound_models") or []),
            })
    return flattened


def normalize_ai_api_groups(
    raw_groups: Any,
    existing_groups: Optional[list] = None,
    existing_keys: Optional[list] = None,
    legacy_keys_list: Any = None,
    legacy_base: str = "",
    legacy_key: str = "",
    legacy_model: str = "",
    strict: bool = False,
) -> list:
    existing_key_secrets: Dict[str, str] = {}
    if isinstance(existing_keys, list):
        for ek in existing_keys:
            if isinstance(ek, dict):
                eid = str(ek.get("id") or "").strip()
                if eid:
                    existing_key_secrets[eid] = str(ek.get("api_key") or "").strip()
    if isinstance(existing_groups, list):
        for eg in existing_groups:
            if not isinstance(eg, dict):
                continue
            for ek in (eg.get("keys") or []):
                if isinstance(ek, dict):
                    eid = str(ek.get("id") or "").strip()
                    if eid and str(ek.get("api_key") or "").strip():
                        existing_key_secrets[eid] = str(ek.get("api_key") or "").strip()

    seen_group_ids = set()
    seen_key_ids = set()
    # Strict 1-to-N invariant: each model can belong to at most ONE key across all groups.
    seen_bound_models = set()

    def _normalize_single_key(raw_k: dict, fallback_idx: int) -> dict:
        raw_kid = re.sub(r"[^a-zA-Z0-9_-]", "", str(raw_k.get("id") or "").strip())[:64]
        key_id = raw_kid or f"key-{fallback_idx}"
        while key_id in seen_key_ids:
            key_id = f"{key_id}-{fallback_idx}"
        seen_key_ids.add(key_id)

        k_name = str(raw_k.get("name") or "").strip()[:40] or f"Key {fallback_idx}"
        if bool(raw_k.get("clear_api_key")):
            api_key = ""
        elif str(raw_k.get("api_key") or "").strip():
            api_key = str(raw_k.get("api_key") or "").strip()
        else:
            api_key = existing_key_secrets.get(key_id, "")

        bound_models = []
        raw_bound = raw_k.get("bound_models")
        if isinstance(raw_bound, list):
            for bm in raw_bound:
                try:
                    m_clean = normalize_grok_model(str(bm or ""))
                except ValueError:
                    continue
                if not m_clean or is_removed_media_model(m_clean):
                    continue
                m_low = m_clean.lower()
                if m_low in seen_bound_models:
                    continue
                seen_bound_models.add(m_low)
                bound_models.append(m_clean)

        return {
            "id": key_id,
            "name": k_name,
            "api_key": api_key,
            "bound_models": bound_models,
        }

    normalized_groups = []
    if isinstance(raw_groups, list) and raw_groups:
        for g_idx, raw_g in enumerate(raw_groups):
            if not isinstance(raw_g, dict):
                continue
            raw_gid = re.sub(r"[^a-zA-Z0-9_-]", "", str(raw_g.get("id") or "").strip())[:64]
            group_id = raw_gid or f"group-{g_idx + 1}"
            while group_id in seen_group_ids:
                group_id = f"{group_id}-{g_idx + 1}"
            seen_group_ids.add(group_id)

            g_name = str(raw_g.get("name") or "").strip()[:40] or f"API 组 {len(normalized_groups) + 1}"
            raw_base = str(raw_g.get("api_base") or "").strip()
            if strict:
                api_base = normalize_grok_api_base(raw_base)
            else:
                try:
                    api_base = normalize_grok_api_base(raw_base)
                except Exception:
                    api_base = ""

            raw_keys = raw_g.get("keys") if isinstance(raw_g.get("keys"), list) else []
            group_keys = []
            for k_idx, raw_k in enumerate(raw_keys):
                if isinstance(raw_k, dict):
                    group_keys.append(_normalize_single_key(raw_k, k_idx + 1))

            if not group_keys:
                group_keys.append(_normalize_single_key({}, 1))

            normalized_groups.append({
                "id": group_id,
                "name": g_name,
                "api_base": api_base,
                "keys": group_keys,
            })

    if not normalized_groups and isinstance(legacy_keys_list, list) and legacy_keys_list:
        base_to_idx: Dict[str, int] = {}
        for k_idx, raw_k in enumerate(legacy_keys_list):
            if not isinstance(raw_k, dict):
                continue
            raw_base = str(raw_k.get("api_base") or "").strip()
            if strict:
                api_base = normalize_grok_api_base(raw_base)
            else:
                try:
                    api_base = normalize_grok_api_base(raw_base)
                except Exception:
                    api_base = ""
            b_key = api_base.lower()
            if b_key not in base_to_idx:
                g_num = len(normalized_groups) + 1
                gid = f"group-{g_num}"
                while gid in seen_group_ids:
                    gid = f"{gid}-{g_num}"
                seen_group_ids.add(gid)
                base_to_idx[b_key] = len(normalized_groups)
                normalized_groups.append({
                    "id": gid,
                    "name": f"API 组 {g_num}",
                    "api_base": api_base,
                    "keys": [],
                })
            target_group = normalized_groups[base_to_idx[b_key]]
            target_group["keys"].append(_normalize_single_key(raw_k, len(target_group["keys"]) + 1))

    if not normalized_groups:
        safe_base = ""
        if legacy_base:
            try:
                safe_base = normalize_grok_api_base(legacy_base)
            except Exception:
                safe_base = ""
        safe_model = ""
        if legacy_model:
            try:
                safe_model = normalize_grok_model(legacy_model)
            except Exception:
                safe_model = ""
        normalized_groups.append({
            "id": "group-1",
            "name": "API 组 1",
            "api_base": safe_base,
            "keys": [
                {
                    "id": "key-1",
                    "name": "Key 1",
                    "api_key": str(legacy_key or "").strip(),
                    "bound_models": [safe_model] if safe_model else [],
                }
            ],
        })

    return normalized_groups


def _get_runtime_groups() -> list:
    groups = user_settings.get("ai_api_groups")
    if isinstance(groups, list) and groups:
        return groups
    return normalize_ai_api_groups(
        None,
        legacy_keys_list=user_settings.get("ai_api_keys"),
        legacy_base=str(user_settings.get("grok_api_base") or ""),
        legacy_key=str(user_settings.get("grok_api_key") or ""),
        legacy_model=str(user_settings.get("grok_model") or ""),
    )


def get_sanitized_ai_api_groups() -> list:
    groups = _get_runtime_groups()
    env_key = str(os.environ.get("GROK_API_KEY") or "").strip()
    total_keys = sum(len(g.get("keys") or []) for g in groups)
    only_one = total_keys == 1
    out = []
    for g_idx, grp in enumerate(groups):
        sanitized_keys = []
        for k_idx, item in enumerate(grp.get("keys") or []):
            saved = str(item.get("api_key") or "").strip()
            effective = saved or (env_key if only_one else "")
            sanitized_keys.append({
                "id": str(item.get("id") or f"key-{k_idx + 1}"),
                "name": str(item.get("name") or f"Key {k_idx + 1}"),
                "has_api_key": bool(effective),
                "api_key_masked": mask_secret_key(saved or effective),
                "bound_models": list(item.get("bound_models") or []),
            })
        out.append({
            "id": str(grp.get("id") or f"group-{g_idx + 1}"),
            "name": str(grp.get("name") or f"API 组 {g_idx + 1}"),
            "api_base": str(grp.get("api_base") or ""),
            "keys": sanitized_keys,
        })
    return out


def get_sanitized_ai_api_keys() -> list:
    out = []
    for grp in get_sanitized_ai_api_groups():
        g_base = grp.get("api_base") or ""
        for k in (grp.get("keys") or []):
            out.append({
                **k,
                "api_base": g_base,
            })
    return out


def _pick_primary_pair(groups: list, model_name: str = "") -> Tuple[str, str]:
    m_low = model_name.strip().lower()
    if m_low:
        for grp in groups:
            for k in (grp.get("keys") or []):
                if any(str(m or "").strip().lower() == m_low for m in (k.get("bound_models") or [])):
                    return str(grp.get("api_base") or ""), str(k.get("api_key") or "")
    for grp in groups:
        for k in (grp.get("keys") or []):
            return str(grp.get("api_base") or ""), str(k.get("api_key") or "")
    return "", ""


def load_user_settings() -> Dict[str, Any]:
    default_groups = normalize_ai_api_groups(None)
    defaults: Dict[str, Any] = {
        "auth_token": "",
        "proxy": "",
        "proxy_mode": "auto",
        "grok_api_base": "",
        "grok_api_key": "",
        "grok_model": "",
        "ai_vision_model": "",
        "ai_vision_reasoning_effort": "auto",
        "ai_vision_model_params": dict(DEFAULT_AI_MODEL_PARAMS),
        "grok_use_proxy": False,
        **DEFAULT_AI_MODEL_PARAMS,
        **DEFAULT_AI_FILTER_SETTINGS,
        "grok_system_prompt": "",
        "ai_models": list(DEFAULT_AI_MODELS),
        "ai_api_groups": default_groups,
        "ai_api_keys": flatten_ai_api_groups(default_groups),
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
                    api_base = ""
                try:
                    model_name = normalize_grok_model(str(data.get("grok_model") or ""))
                except Exception:
                    model_name = ""
                try:
                    vision_model = normalize_grok_model(str(data.get("ai_vision_model") or ""))
                except Exception:
                    vision_model = ""
                vision_effort = normalize_grok_reasoning_effort(data.get("ai_vision_reasoning_effort"))
                try:
                    system_prompt = normalize_grok_system_prompt(data.get("grok_system_prompt") or "")
                except Exception:
                    system_prompt = ""
                legacy_key = str(data.get("grok_api_key") or "").strip()

                ai_models = (
                    normalize_ai_models(data["ai_models"], fallback_to_default=False)
                    if "ai_models" in data and isinstance(data["ai_models"], list)
                    else list(DEFAULT_AI_MODELS)
                )
                ai_api_groups = normalize_ai_api_groups(
                    data.get("ai_api_groups"),
                    legacy_keys_list=data.get("ai_api_keys"),
                    legacy_base=api_base,
                    legacy_key=legacy_key,
                    legacy_model=model_name,
                )
                ai_api_keys = flatten_ai_api_groups(ai_api_groups)
                p_base, p_key = _pick_primary_pair(ai_api_groups, model_name)
                model_params = normalize_ai_model_params(data, DEFAULT_AI_MODEL_PARAMS, strict=False)
                vision_fallback = {**DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": vision_effort}
                raw_vision_params = data.get("ai_vision_model_params")
                vision_model_params = normalize_ai_model_params(
                    raw_vision_params if isinstance(raw_vision_params, dict) else {},
                    vision_fallback,
                    strict=False,
                )
                vision_effort = vision_model_params["grok_reasoning_effort"]
                ai_filter_params = normalize_ai_filter_settings(data, DEFAULT_AI_FILTER_SETTINGS)
                return {
                    "auth_token": str(data.get("auth_token") or "").strip(),
                    "proxy": str(data.get("proxy") or "").strip(),
                    "proxy_mode": proxy_mode,
                    "grok_api_base": p_base or api_base,
                    "grok_api_key": p_key or legacy_key,
                    "grok_model": model_name,
                    "ai_vision_model": vision_model,
                    "ai_vision_reasoning_effort": vision_effort,
                    "ai_vision_model_params": vision_model_params,
                    "grok_use_proxy": bool(data.get("grok_use_proxy", False)),
                    **model_params,
                    **ai_filter_params,
                    "grok_system_prompt": system_prompt,
                    "ai_models": ai_models,
                    "ai_api_groups": ai_api_groups,
                    "ai_api_keys": ai_api_keys,
                }
        except Exception:
            pass
    return defaults


def save_user_settings(settings: Dict[str, Any]) -> None:
    try:
        api_base = normalize_grok_api_base(str(settings.get("grok_api_base") or ""))
    except Exception:
        api_base = ""
    try:
        model_name = normalize_grok_model(str(settings.get("grok_model") or ""))
    except Exception:
        model_name = ""
    try:
        vision_model = normalize_grok_model(str(settings.get("ai_vision_model") or ""))
    except Exception:
        vision_model = ""
    vision_effort = normalize_grok_reasoning_effort(settings.get("ai_vision_reasoning_effort"))
    try:
        system_prompt = normalize_grok_system_prompt(settings.get("grok_system_prompt") or "")
    except Exception:
        system_prompt = ""
    ai_models = (
        normalize_ai_models(settings.get("ai_models"), fallback_to_default=False)
        if "ai_models" in settings and isinstance(settings.get("ai_models"), list)
        else list(DEFAULT_AI_MODELS)
    )
    has_structured = isinstance(settings.get("ai_api_groups"), list) or isinstance(settings.get("ai_api_keys"), list)
    ai_api_groups = normalize_ai_api_groups(
        settings.get("ai_api_groups"),
        legacy_keys_list=settings.get("ai_api_keys"),
        legacy_base=api_base,
        legacy_key=str(settings.get("grok_api_key") or "").strip(),
        legacy_model=model_name,
    )
    ai_api_keys = flatten_ai_api_groups(ai_api_groups)
    p_base, p_key = _pick_primary_pair(ai_api_groups, model_name)
    synced_base = p_base if has_structured else (api_base or p_base)
    synced_key = p_key if has_structured else (str(settings.get("grok_api_key") or "").strip() or p_key)
    model_params = normalize_ai_model_params(settings, DEFAULT_AI_MODEL_PARAMS, strict=False)
    vision_fallback = {**DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": vision_effort}
    raw_vision_params = settings.get("ai_vision_model_params")
    vision_model_params = normalize_ai_model_params(
        raw_vision_params if isinstance(raw_vision_params, dict) else {},
        vision_fallback,
        strict=False,
    )
    if "ai_vision_reasoning_effort" in settings and (
        not isinstance(raw_vision_params, dict) or "grok_reasoning_effort" not in raw_vision_params
    ):
        vision_model_params["grok_reasoning_effort"] = vision_effort
    vision_effort = vision_model_params["grok_reasoning_effort"]
    ai_filter_params = normalize_ai_filter_settings(settings, DEFAULT_AI_FILTER_SETTINGS)
    payload = {
        "auth_token": str(settings.get("auth_token") or "").strip(),
        "proxy": str(settings.get("proxy") or "").strip(),
        "proxy_mode": "manual" if str(settings.get("proxy_mode") or "").strip().lower() == "manual" else "auto",
        "grok_api_base": synced_base,
        "grok_api_key": synced_key,
        "grok_model": model_name,
        "ai_vision_model": vision_model,
        "ai_vision_reasoning_effort": vision_effort,
        "ai_vision_model_params": vision_model_params,
        "grok_use_proxy": bool(settings.get("grok_use_proxy", False)),
        **model_params,
        **ai_filter_params,
        "grok_system_prompt": system_prompt,
        "ai_models": ai_models,
        "ai_api_groups": ai_api_groups,
        "ai_api_keys": ai_api_keys,
    }
    SETTINGS_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def get_effective_grok_config(target_model: str = "") -> Dict[str, Any]:
    model = str(target_model or user_settings.get("grok_model") or "").strip()
    use_proxy = bool(user_settings.get("grok_use_proxy", False))
    env_key = str(os.environ.get("GROK_API_KEY") or "").strip()

    groups = _get_runtime_groups()
    total_keys = sum(len(g.get("keys") or []) for g in groups)

    matched_group = None
    matched_key = None
    model_low = model.lower()
    if model_low:
        for grp in groups:
            for slot in (grp.get("keys") or []):
                bound = [str(m or "").strip().lower() for m in (slot.get("bound_models") or [])]
                if model_low in bound:
                    matched_group = grp
                    matched_key = slot
                    break
            if matched_key is not None:
                break

    unbound_multi_key = False
    if matched_key is None:
        if total_keys == 1 and groups and (groups[0].get("keys") or []):
            matched_group = groups[0]
            matched_key = groups[0]["keys"][0]
        elif model_low:
            unbound_multi_key = True

    chosen_group = matched_group or {}
    chosen_key = matched_key or {}
    raw_base = str(chosen_group.get("api_base") or "").strip()
    if not raw_base and total_keys == 1 and not unbound_multi_key:
        raw_base = str(user_settings.get("grok_api_base") or "").strip()
    try:
        api_base = normalize_grok_api_base(raw_base)
    except Exception:
        api_base = ""

    saved_key = str(chosen_key.get("api_key") or "").strip()
    if not saved_key and total_keys == 1 and not unbound_multi_key:
        saved_key = str(user_settings.get("grok_api_key") or "").strip() or env_key

    any_key_configured = any(
        str(k.get("api_key") or "").strip()
        for grp in groups
        for k in (grp.get("keys") or [])
    ) or bool(str(user_settings.get("grok_api_key") or "").strip() or env_key)

    model_params = normalize_ai_model_params(user_settings, DEFAULT_AI_MODEL_PARAMS, strict=False)
    vision_effort = normalize_grok_reasoning_effort(user_settings.get("ai_vision_reasoning_effort"))
    raw_vp = user_settings.get("ai_vision_model_params")
    vision_model_params = normalize_ai_model_params(
        raw_vp if isinstance(raw_vp, dict) else {},
        {**DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": vision_effort},
        strict=False,
    )
    return {
        "api_base": api_base,
        "api_key": saved_key,
        "model": model,
        "use_proxy": use_proxy,
        "temperature": model_params["grok_temperature"],
        "model_params": model_params,
        "vision_reasoning_effort": vision_model_params["grok_reasoning_effort"],
        "vision_model_params": vision_model_params,
        "system_prompt": str(user_settings.get("grok_system_prompt") or "").strip() or DEFAULT_GROK_SYSTEM_PROMPT,
        "group_id": str(chosen_group.get("id") or ""),
        "group_name": str(chosen_group.get("name") or "API 组 1"),
        "key_id": str(chosen_key.get("id") or ""),
        "key_name": str(chosen_key.get("name") or "Key 1"),
        "unbound_multi_key": unbound_multi_key,
        "total_keys": total_keys,
        "any_key_configured": any_key_configured,
    }


def get_ai_model_catalog_status() -> List[Dict[str, Any]]:
    groups = _get_runtime_groups()

    bound_lookup: Dict[str, Tuple[Dict[str, Any], Dict[str, Any]]] = {}
    ordered_models: List[str] = []
    seen_low = set()

    for grp in groups:
        for slot in (grp.get("keys") or []):
            for raw_m in (slot.get("bound_models") or []):
                m = str(raw_m or "").strip()
                if not m or is_removed_media_model(m):
                    continue
                low = m.lower()
                if low not in bound_lookup:
                    bound_lookup[low] = (grp, slot)
                if low not in seen_low:
                    seen_low.add(low)
                    ordered_models.append(m)

    bound_available: List[Dict[str, Any]] = []
    bound_unavailable: List[Dict[str, Any]] = []

    for m in ordered_models:
        pair = bound_lookup.get(m.lower())
        if pair is None:
            continue
        grp, slot = pair
        g_base = str(grp.get("api_base") or "").strip()
        k_val = str(slot.get("api_key") or "").strip()
        g_name = str(grp.get("name") or "API 组").strip()
        k_name = str(slot.get("name") or "Key").strip()
        if g_base and k_val:
            bound_available.append({
                "model": m,
                "available": True,
                "bound": True,
                "group_name": g_name,
                "key_name": k_name,
            })
        else:
            reason = "未填 Base URL" if not g_base else "未填 Key"
            bound_unavailable.append({
                "model": m,
                "available": False,
                "bound": True,
                "group_name": g_name,
                "key_name": k_name,
                "reason": reason,
            })

    return bound_available + bound_unavailable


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


def resolve_effective_effort(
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


def resolve_effective_response_format(raw_fmt: str, allowed: List[str]) -> str:
    req = (raw_fmt or "json_object").strip().lower()
    if req in allowed:
        return req
    if req == "json_object" and "json_schema" in allowed:
        return "json_schema"
    if req == "json_schema" and "json_object" in allowed:
        return "json_object"
    return allowed[0] if allowed else "auto"


def get_model_payload_rules(model: str, raw_effort: str, raw_fmt: str = "json_object") -> Dict[str, Any]:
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
        eff = resolve_effective_effort(raw_effort, r_opts, default_eff)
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
            "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low.startswith("deepseek-v4.1-flash"):
        r_opts = ["none", "low", "high", "max"]
        default_eff = "high"
        eff = resolve_effective_effort(raw_effort, r_opts, default_eff)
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
            "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low.startswith("gemini-4"):
        is_carbon = low == "gemini-4-carbon"
        r_opts = ["low", "medium", "high"] if is_carbon else ["low", "medium", "high", "xhigh"]
        default_eff = "medium" if is_carbon else "high"
        eff = resolve_effective_effort(raw_effort, r_opts, default_eff)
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
            "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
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
        eff = resolve_effective_effort(raw_effort, r_opts, default_eff)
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
            "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
        }

    if low in {"grok-4.5", "grok-4.6", "grok-4.7"} or low.startswith("grok-4"):
        r_opts = ["low", "medium", "high"] if low == "grok-4.5" else ["low", "medium", "high", "xhigh"]
        default_eff = "high"
        eff = resolve_effective_effort(raw_effort, r_opts, default_eff)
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
            "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
        }

    is_legacy_o = bool(re.match(r"^o(?:1|3|4)(?:$|-)", low))
    r_opts = ["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max"]
    eff = resolve_effective_effort(raw_effort, r_opts, None)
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
        "rf_effective": resolve_effective_response_format(raw_fmt, rf_opts),
    }


def build_next_compatible_payload(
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


user_settings: Dict[str, Any] = load_user_settings()
last_output_dir: Path = (get_runtime_root() / "downloads").resolve() if IS_CLOUD_SANDBOX else (APP_DIR / "downloads").resolve()

proxy_sync_state: Dict[str, Any] = {
    "auto_synced": False,
    "last_sync_at": "",
    "detail": "",
    "socks_proxy": "",
}


def normalize_proxy_url(raw_proxy: str) -> str:
    val = (raw_proxy or "").strip()
    if not val:
        return ""
    if val.startswith("-"):
        raise ValueError("代理地址格式无效")
    normalized = val if "://" in val else f"http://{val}"
    parsed = urlparse(normalized)
    if parsed.scheme.lower() not in {"http", "https", "socks5", "socks5h", "socks4", "socks4a"} or not parsed.hostname:
        raise ValueError("代理仅支持 http / https / socks4 / socks4a / socks5 / socks5h 协议，示例：http://127.0.0.1:7890")
    return normalized


def parse_telethon_proxy(proxy_url: str):
    if not proxy_url or pysocks is None:
        return None
    try:
        parsed = urlparse(normalize_proxy_url(proxy_url))
        scheme = parsed.scheme.lower()
        ptype = pysocks.HTTP
        if scheme in ("socks5", "socks5h"):
            ptype = pysocks.SOCKS5
        elif scheme in ("socks4", "socks4a"):
            ptype = pysocks.SOCKS4
        host = parsed.hostname
        port = parsed.port or (1080 if "socks" in scheme else 8080)
        if not host:
            return None
        rdns = True
        if parsed.username:
            return (ptype, host, port, rdns, parsed.username, parsed.password or "")
        if scheme in ("socks5", "socks5h", "socks4", "socks4a"):
            return (ptype, host, port, rdns)
        return (ptype, host, port)
    except Exception:
        return None


def _parse_windows_proxy_endpoints(raw_server: str) -> Tuple[str, str]:
    raw = (raw_server or "").strip()
    if not raw:
        return "", ""
    if "=" in raw:
        parts: Dict[str, str] = {}
        for item in raw.split(";"):
            if "=" in item:
                k, v = item.split("=", 1)
                key = k.strip().lower()
                val = v.strip()
                if key and val:
                    parts[key] = val

        primary_proxy = ""
        socks_proxy = ""
        for pref in ("https", "http"):
            if pref in parts:
                try:
                    cand = parts[pref]
                    primary_proxy = normalize_proxy_url(cand if "://" in cand else f"{pref}://{cand}")
                    break
                except Exception:
                    pass
        for pref in ("socks5h", "socks5", "socks", "socks4a", "socks4"):
            if pref in parts:
                try:
                    cand = parts[pref]
                    scheme = "socks4a" if pref == "socks4a" else ("socks4" if pref == "socks4" else ("socks5h" if pref == "socks5h" else "socks5"))
                    socks_proxy = normalize_proxy_url(cand if "://" in cand else f"{scheme}://{cand}")
                    break
                except Exception:
                    pass
        if not primary_proxy and socks_proxy:
            primary_proxy = socks_proxy
        if not primary_proxy and parts:
            chosen_key, chosen_val = next(iter(parts.items()))
            if "://" not in chosen_val and chosen_key.startswith("socks"):
                scheme = "socks4" if chosen_key.startswith("socks4") else "socks5"
                chosen_val = f"{scheme}://{chosen_val}"
            primary_proxy = normalize_proxy_url(chosen_val)
        return primary_proxy, socks_proxy
    norm = normalize_proxy_url(raw)
    low = norm.lower()
    return norm, (norm if low.startswith("socks") else "")


def _parse_windows_proxy_server(raw_server: str) -> str:
    primary, _ = _parse_windows_proxy_endpoints(raw_server)
    return primary


_PAIRED_PORT_OFFSETS: Dict[Tuple[str, int], Tuple[str, int]] = {
    ("http", 10809): ("socks5", 10808),
    ("socks5", 10808): ("http", 10809),
    ("http", 7890): ("socks5", 7891),
    ("socks5", 7891): ("http", 7890),
    ("http", 2081): ("socks5", 2080),
    ("socks5", 2080): ("http", 2081),
    ("http", 7897): ("socks5", 7897),
    ("socks5", 7897): ("http", 7897),
}


def get_paired_proxy_candidates(proxy_url: str, include_socks5h: bool = True) -> List[str]:
    clean = ""
    try:
        clean = normalize_proxy_url(proxy_url) if proxy_url else ""
    except Exception:
        return []
    if not clean:
        return []

    out: List[str] = []

    def _add(u: str) -> None:
        val = (u or "").strip()
        if val and val not in out:
            out.append(val)

    _add(clean)
    try:
        parsed = urlparse(clean)
        scheme = parsed.scheme.lower()
        host = (parsed.hostname or "").strip()
        port = parsed.port or (1080 if "socks" in scheme else (443 if scheme == "https" else 80))
        auth_prefix = ""
        if parsed.username:
            auth_prefix = parsed.username
            if parsed.password:
                auth_prefix += f":{parsed.password}"
            auth_prefix += "@"
        host_fmt = f"[{host}]" if ":" in host and not host.startswith("[") else host

        if include_socks5h and scheme == "socks5":
            _add(f"socks5h://{auth_prefix}{host_fmt}:{port}")

        paired_win_socks = str(proxy_sync_state.get("socks_proxy") or "").strip()
        if paired_win_socks:
            _add(paired_win_socks)
            if include_socks5h and paired_win_socks.lower().startswith("socks5://"):
                _add("socks5h://" + paired_win_socks[len("socks5://"):])

        if not IS_CLOUD_SANDBOX and host.lower().strip("[]") in ("127.0.0.1", "localhost", "::1"):
            base_scheme = "socks5" if scheme.startswith("socks5") else ("http" if scheme in ("http", "https") else scheme)
            mapped = _PAIRED_PORT_OFFSETS.get((base_scheme, int(port)))
            if mapped:
                m_scheme, m_port = mapped
                _add(f"{m_scheme}://{auth_prefix}{host_fmt}:{m_port}")
                if include_socks5h and m_scheme == "socks5":
                    _add(f"socks5h://{auth_prefix}{host_fmt}:{m_port}")
            if scheme in ("http", "https"):
                _add(f"socks5://{auth_prefix}{host_fmt}:{port}")
                if include_socks5h:
                    _add(f"socks5h://{auth_prefix}{host_fmt}:{port}")
            elif scheme.startswith("socks"):
                _add(f"http://{auth_prefix}{host_fmt}:{port}")
    except Exception:
        pass
    return out


def build_proxy_route_candidates(
    proxy_url: str,
    prefer_proxy: bool = True,
    include_socks5h: bool = True,
) -> List[str]:
    paired = get_paired_proxy_candidates(proxy_url, include_socks5h=include_socks5h) if proxy_url else []
    if not paired:
        return [""]
    if prefer_proxy:
        return [*paired, ""]
    return ["", *paired]


_LOCAL_PROXY_PROBE_CANDIDATES = (
    ("127.0.0.1", 7897, "http://127.0.0.1:7897"),
    ("127.0.0.1", 7890, "http://127.0.0.1:7890"),
    ("127.0.0.1", 7891, "socks5://127.0.0.1:7891"),
    ("127.0.0.1", 10809, "http://127.0.0.1:10809"),
    ("127.0.0.1", 10808, "socks5://127.0.0.1:10808"),
    ("127.0.0.1", 2081, "http://127.0.0.1:2081"),
    ("127.0.0.1", 2080, "socks5://127.0.0.1:2080"),
)
_LOCAL_PROXY_PROBE_CACHE: Dict[str, Any] = {"ts": 0.0, "proxy": ""}


def _is_local_port_listening(host: str, port: int, timeout_sec: float = 0.2) -> bool:
    clean_host = (host or "").strip().strip("[]")
    if clean_host.lower() == "localhost":
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=timeout_sec):
                return True
        except Exception:
            pass
    try:
        with socket.create_connection((clean_host, port), timeout=timeout_sec):
            return True
    except Exception:
        return False


def _probe_active_local_proxy(preferred_proxy: str = "", force: bool = False) -> str:
    if preferred_proxy:
        try:
            parsed = urlparse(normalize_proxy_url(preferred_proxy))
            host = (parsed.hostname or "").strip().lower().strip("[]")
            port = parsed.port or (1080 if "socks" in parsed.scheme.lower() else 8080)
            if host in ("127.0.0.1", "localhost", "::1") and _is_local_port_listening(parsed.hostname or "127.0.0.1", port, 0.2):
                return normalize_proxy_url(preferred_proxy)
        except Exception:
            pass

    import time as _time
    from concurrent.futures import ThreadPoolExecutor

    now = _time.time()
    if not force and now - float(_LOCAL_PROXY_PROBE_CACHE.get("ts") or 0.0) < 8.0:
        return str(_LOCAL_PROXY_PROBE_CACHE.get("proxy") or "")

    found = ""
    try:
        with ThreadPoolExecutor(max_workers=len(_LOCAL_PROXY_PROBE_CANDIDATES)) as pool:
            futures = [
                (url, pool.submit(_is_local_port_listening, host, port, 0.2))
                for host, port, url in _LOCAL_PROXY_PROBE_CANDIDATES
            ]
            for url, fut in futures:
                try:
                    if fut.result(timeout=0.35):
                        found = url
                        break
                except Exception:
                    pass
    except Exception:
        pass

    _LOCAL_PROXY_PROBE_CACHE["ts"] = _time.time()
    _LOCAL_PROXY_PROBE_CACHE["proxy"] = found
    return found


def read_windows_system_proxy(force_local_probe: bool = False) -> Dict[str, Any]:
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
                norm, socks_ep = _parse_windows_proxy_endpoints(str(server_val))
                if norm:
                    return {
                        "enabled": True,
                        "proxy": norm,
                        "socks_proxy": socks_ep,
                        "detail": f"已读取 Windows 系统代理: {norm}" + (f" (SOCKS: {socks_ep})" if socks_ep and socks_ep != norm else ""),
                    }
            if force_local_probe:
                local_proxy = _probe_active_local_proxy(str(user_settings.get("proxy") or ""), force=True)
                if local_proxy:
                    return {
                        "enabled": True,
                        "proxy": local_proxy,
                        "socks_proxy": local_proxy if local_proxy.lower().startswith("socks") else "",
                        "detail": f"Windows 系统代理未开启，已探测到本机运行中的代理端口: {local_proxy}",
                    }
            return {"enabled": False, "proxy": "", "socks_proxy": "", "detail": "Windows 系统代理当前未开启"}
        except Exception as exc:
            return {"enabled": False, "proxy": "", "socks_proxy": "", "detail": f"读取系统代理失败: {exc}"}

    for env_key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        env_val = os.environ.get(env_key, "").strip()
        if env_val:
            try:
                norm = normalize_proxy_url(env_val)
                return {
                    "enabled": True,
                    "proxy": norm,
                    "socks_proxy": norm if norm.lower().startswith("socks") else "",
                    "detail": f"已读取环境变量代理: {norm}",
                }
            except Exception:
                pass
    return {"enabled": False, "proxy": "", "socks_proxy": "", "detail": "未检测到开启的系统代理，请手动填写（如 http://127.0.0.1:7890）"}


def auto_sync_system_proxy(force_enable_auto: bool = False) -> Dict[str, Any]:
    if force_enable_auto:
        user_settings["proxy_mode"] = "auto"

    if user_settings.get("proxy_mode", "auto") == "manual":
        proxy_sync_state["auto_synced"] = False
        proxy_sync_state["socks_proxy"] = ""
        proxy_sync_state["detail"] = "当前使用手动设置的代理地址"
        return {
            "enabled": False,
            "synced": False,
            "proxy": user_settings.get("proxy", ""),
            "detail": proxy_sync_state["detail"],
        }

    # Never probe leftover localhost ports automatically when ProxyEnable == 0 so TUN mode recovers Direct cleanly.
    detected = read_windows_system_proxy(force_local_probe=False)
    if detected.get("enabled") and detected.get("proxy"):
        new_proxy = str(detected["proxy"]).strip()
        new_socks = str(detected.get("socks_proxy") or "").strip()
        changed = (user_settings.get("proxy", "") != new_proxy) or (user_settings.get("proxy_mode") != "auto")
        user_settings["proxy"] = new_proxy
        user_settings["proxy_mode"] = "auto"
        if changed or force_enable_auto:
            save_user_settings(user_settings)
        proxy_sync_state["auto_synced"] = True
        proxy_sync_state["socks_proxy"] = new_socks
        if changed or not proxy_sync_state["last_sync_at"]:
            proxy_sync_state["last_sync_at"] = now_hms()
        proxy_sync_state["detail"] = str(detected.get("detail") or f"已自动读取系统代理: {new_proxy}")
        return {
            "enabled": True,
            "synced": True,
            "proxy": new_proxy,
            "detail": proxy_sync_state["detail"],
        }

    changed = False
    if sys.platform == "win32" and not detected.get("enabled") and user_settings.get("proxy"):
        user_settings["proxy"] = ""
        changed = True
    if force_enable_auto or changed:
        save_user_settings(user_settings)
    proxy_sync_state["auto_synced"] = False
    proxy_sync_state["socks_proxy"] = ""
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


def export_user_settings_bundle(include_secrets: bool = False) -> Dict[str, Any]:
    groups = _get_runtime_groups()
    exported_groups = []
    for grp in groups:
        exported_keys = []
        for k in (grp.get("keys") or []):
            exported_keys.append({
                "id": str(k.get("id") or ""),
                "name": str(k.get("name") or ""),
                "api_key": str(k.get("api_key") or "").strip() if include_secrets else "",
                "bound_models": list(k.get("bound_models") or []),
            })
        exported_groups.append({
            "id": str(grp.get("id") or ""),
            "name": str(grp.get("name") or ""),
            "api_base": str(grp.get("api_base") or ""),
            "keys": exported_keys,
        })
    model_params = normalize_ai_model_params(user_settings, DEFAULT_AI_MODEL_PARAMS, strict=False)
    vision_effort = normalize_grok_reasoning_effort(user_settings.get("ai_vision_reasoning_effort"))
    raw_vp = user_settings.get("ai_vision_model_params")
    vision_model_params = normalize_ai_model_params(
        raw_vp if isinstance(raw_vp, dict) else {},
        {**DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": vision_effort},
        strict=False,
    )
    ai_filter_params = normalize_ai_filter_settings(user_settings, DEFAULT_AI_FILTER_SETTINGS)
    return {
        "auth_token": str(user_settings.get("auth_token") or "").strip() if include_secrets else "",
        "proxy": str(user_settings.get("proxy") or "").strip(),
        "proxy_mode": "manual" if str(user_settings.get("proxy_mode") or "").lower() == "manual" else "auto",
        "grok_api_base": str(user_settings.get("grok_api_base") or "").strip(),
        "grok_api_key": str(user_settings.get("grok_api_key") or "").strip() if include_secrets else "",
        "grok_model": str(user_settings.get("grok_model") or "").strip(),
        "ai_vision_model": str(user_settings.get("ai_vision_model") or "").strip(),
        "ai_vision_reasoning_effort": vision_model_params["grok_reasoning_effort"],
        "ai_vision_model_params": vision_model_params,
        "grok_use_proxy": bool(user_settings.get("grok_use_proxy", False)),
        **model_params,
        **ai_filter_params,
        "grok_system_prompt": str(user_settings.get("grok_system_prompt") or "").strip(),
        "ai_models": list(user_settings.get("ai_models") if isinstance(user_settings.get("ai_models"), list) else DEFAULT_AI_MODELS),
        "ai_api_groups": exported_groups,
    }


def import_user_settings_bundle(raw_settings: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(raw_settings, dict):
        raise ValueError("设置数据格式无效")

    if "proxy" in raw_settings:
        proxy = normalize_proxy_url(str(raw_settings.get("proxy") or ""))
    else:
        proxy = str(user_settings.get("proxy") or "")

    raw_mode = str(raw_settings.get("proxy_mode") if "proxy_mode" in raw_settings else user_settings.get("proxy_mode", "auto")).strip().lower()
    proxy_mode = "manual" if raw_mode == "manual" else "auto"

    imported_auth = str(raw_settings.get("auth_token") or "").strip()
    auth_token = imported_auth if imported_auth else str(user_settings.get("auth_token") or "").strip()

    grok_api_base = normalize_grok_api_base(
        str(raw_settings.get("grok_api_base") if "grok_api_base" in raw_settings else user_settings.get("grok_api_base", ""))
    )
    grok_model = normalize_grok_model(
        str(raw_settings.get("grok_model") if "grok_model" in raw_settings else user_settings.get("grok_model", ""))
    )
    ai_vision_model = normalize_grok_model(
        str(raw_settings.get("ai_vision_model") if "ai_vision_model" in raw_settings else user_settings.get("ai_vision_model", ""))
    )
    ai_vision_reasoning_effort = normalize_grok_reasoning_effort(
        raw_settings.get("ai_vision_reasoning_effort")
        if "ai_vision_reasoning_effort" in raw_settings
        else user_settings.get("ai_vision_reasoning_effort")
    )
    grok_use_proxy = (
        bool(raw_settings.get("grok_use_proxy"))
        if "grok_use_proxy" in raw_settings
        else bool(user_settings.get("grok_use_proxy", False))
    )
    current_model_params = normalize_ai_model_params(user_settings, DEFAULT_AI_MODEL_PARAMS, strict=False)
    next_model_params = normalize_ai_model_params(raw_settings, current_model_params, strict=False)
    curr_vp_raw = user_settings.get("ai_vision_model_params")
    current_vision_params = normalize_ai_model_params(
        curr_vp_raw if isinstance(curr_vp_raw, dict) else {},
        {**DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": normalize_grok_reasoning_effort(user_settings.get("ai_vision_reasoning_effort"))},
        strict=False,
    )
    imp_vp_raw = raw_settings.get("ai_vision_model_params")
    next_vision_params = normalize_ai_model_params(
        imp_vp_raw if isinstance(imp_vp_raw, dict) else {},
        {**current_vision_params, "grok_reasoning_effort": ai_vision_reasoning_effort},
        strict=False,
    )
    if "ai_vision_model_params" in raw_settings and isinstance(imp_vp_raw, dict) and "grok_reasoning_effort" in imp_vp_raw:
        ai_vision_reasoning_effort = next_vision_params["grok_reasoning_effort"]
    else:
        next_vision_params["grok_reasoning_effort"] = ai_vision_reasoning_effort
    current_ai_filter = normalize_ai_filter_settings(user_settings, DEFAULT_AI_FILTER_SETTINGS)
    next_ai_filter = normalize_ai_filter_settings(raw_settings, current_ai_filter)
    grok_system_prompt = (
        normalize_grok_system_prompt(raw_settings.get("grok_system_prompt"))
        if "grok_system_prompt" in raw_settings
        else str(user_settings.get("grok_system_prompt") or "").strip()
    )
    if "ai_models" in raw_settings and isinstance(raw_settings.get("ai_models"), list):
        ai_models = normalize_ai_models(raw_settings.get("ai_models"), fallback_to_default=False)
    else:
        existing_models = user_settings.get("ai_models")
        ai_models = list(existing_models) if isinstance(existing_models, list) else list(DEFAULT_AI_MODELS)

    existing_groups = user_settings.get("ai_api_groups")
    existing_keys = user_settings.get("ai_api_keys")
    imported_legacy_key = str(raw_settings.get("grok_api_key") or "").strip() or str(user_settings.get("grok_api_key") or "").strip()

    if isinstance(raw_settings.get("ai_api_groups"), list) and raw_settings.get("ai_api_groups"):
        ai_api_groups = normalize_ai_api_groups(
            raw_settings.get("ai_api_groups"),
            existing_groups=existing_groups if isinstance(existing_groups, list) else None,
            existing_keys=existing_keys if isinstance(existing_keys, list) else None,
            legacy_base=grok_api_base,
            legacy_key=imported_legacy_key,
            legacy_model=grok_model,
            strict=True,
        )
    elif isinstance(raw_settings.get("ai_api_keys"), list) and raw_settings.get("ai_api_keys"):
        ai_api_groups = normalize_ai_api_groups(
            None,
            existing_groups=existing_groups if isinstance(existing_groups, list) else None,
            existing_keys=existing_keys if isinstance(existing_keys, list) else None,
            legacy_keys_list=raw_settings.get("ai_api_keys"),
            legacy_base=grok_api_base,
            legacy_key=imported_legacy_key,
            legacy_model=grok_model,
            strict=True,
        )
    else:
        ai_api_groups = normalize_ai_api_groups(
            existing_groups if isinstance(existing_groups, list) else None,
            existing_groups=existing_groups if isinstance(existing_groups, list) else None,
            existing_keys=existing_keys if isinstance(existing_keys, list) else None,
            legacy_base=grok_api_base,
            legacy_key=imported_legacy_key,
            legacy_model=grok_model,
        )

    ai_api_keys = flatten_ai_api_groups(ai_api_groups)
    p_base, p_key = _pick_primary_pair(ai_api_groups, grok_model)
    user_settings["auth_token"] = auth_token
    user_settings["proxy"] = proxy
    user_settings["proxy_mode"] = proxy_mode
    user_settings["grok_api_base"] = p_base or grok_api_base
    user_settings["grok_api_key"] = p_key or imported_legacy_key
    user_settings["grok_model"] = grok_model
    user_settings["ai_vision_model"] = ai_vision_model
    user_settings["ai_vision_reasoning_effort"] = ai_vision_reasoning_effort
    user_settings["ai_vision_model_params"] = next_vision_params
    user_settings["grok_use_proxy"] = grok_use_proxy
    user_settings.update(next_model_params)
    user_settings.update(next_ai_filter)
    user_settings["grok_system_prompt"] = grok_system_prompt
    user_settings["ai_models"] = ai_models
    user_settings["ai_api_groups"] = ai_api_groups
    user_settings["ai_api_keys"] = ai_api_keys
    save_user_settings(user_settings)
    if proxy_mode == "auto":
        auto_sync_system_proxy()
    return {
        "proxy_updated": "proxy" in raw_settings,
        "models_count": len(ai_models),
        "groups_count": len(ai_api_groups),
    }

