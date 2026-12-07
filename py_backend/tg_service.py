import asyncio
import json
import math
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

from . import config
from .boolean_query import (
    eval_boolean_query_ast,
    extract_tg_search_queries,
    matches_tg_tags,
    parse_boolean_query_ast,
    parse_tg_tags,
)
from .db import append_history_entry, load_history_index
from .files_service import scan_existing_stems, scan_folder_media_index
from .tasks import task_manager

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
        config.TG_SESSION_PATH.write_text(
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
        if config.TG_SESSION_PATH.exists():
            try:
                config.TG_SESSION_PATH.unlink()
            except Exception:
                pass

    async def restore_from_disk_if_present(self) -> None:
        if not TELETHON_AVAILABLE or not config.TG_SESSION_PATH.exists():
            return
        try:
            data = json.loads(config.TG_SESSION_PATH.read_text(encoding="utf-8"))
            api_id = int(data.get("api_id") or 0)
            api_hash = str(data.get("api_hash") or "").strip()
            sess = str(data.get("session_string") or "").strip()
            phone = str(data.get("phone_number") or "").strip()
            if api_id <= 0 or not api_hash or not sess:
                return
            config.auto_sync_system_proxy()
            proxy = config.parse_telethon_proxy(config.user_settings.get("proxy", ""))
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

        config.auto_sync_system_proxy()
        proxy = config.parse_telethon_proxy(config.user_settings.get("proxy", ""))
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
            raw_sub = mime.split("/", 1)[1].split(";", 1)[0].strip()
            ext_map = {"quicktime": "mov", "x-matroska": "mkv", "x-msvideo": "avi", "x-flv": "flv"}
            ext = ext_map.get(raw_sub, raw_sub) or "mp4"
            return "video", ext
        if mime.startswith("image/"):
            raw_sub = mime.split("/", 1)[1].split(";", 1)[0].strip()
            ext_map = {"jpeg": "jpg", "x-icon": "ico", "heif": "heic"}
            ext = ext_map.get(raw_sub, raw_sub) or "jpg"
            return "photo", ext
        for attr in getattr(doc, "attributes", []) or []:
            if isinstance(attr, tl_types.DocumentAttributeFilename):
                fn = str(getattr(attr, "file_name", "") or "").lower()
                if fn.endswith((".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".ts", ".flv", ".wmv", ".3gp", ".ogv", ".gifv")):
                    return "video", fn.rsplit(".", 1)[1]
                if fn.endswith((".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".jfif", ".bmp", ".heic")):
                    return "photo", fn.rsplit(".", 1)[1]
    return None, ""


def _extract_orig_filename(msg: Any) -> str:
    doc = getattr(msg, "document", None)
    if doc:
        for attr in getattr(doc, "attributes", []) or []:
            if isinstance(attr, tl_types.DocumentAttributeFilename):
                return str(getattr(attr, "file_name", "") or "").strip()
    return ""


def _get_tg_media_size(msg: Any) -> int:
    doc = getattr(msg, "document", None)
    if doc:
        try:
            return int(getattr(doc, "size", 0) or 0)
        except Exception:
            return 0
    photo = getattr(msg, "photo", None)
    if photo:
        best = 0
        for sz in getattr(photo, "sizes", []) or []:
            val = getattr(sz, "size", None)
            if val is None and getattr(sz, "bytes", None) is not None:
                val = len(getattr(sz, "bytes", b"") or b"")
            try:
                best = max(best, int(val or 0))
            except Exception:
                pass
        return best
    return 0


def build_tg_filename(
    tpl: str,
    msg_id: int,
    num: int,
    ext: str,
    chat_title: str,
    sender: str,
    ts: int,
    orig_filename: str = "",
    media_kind: str = "media",
) -> str:
    dt = datetime.fromtimestamp(ts, tz=timezone.utc) if ts else datetime.now(tz=timezone.utc)
    date_str = dt.strftime("%Y%m%d")
    base = (tpl or "{msg_id}_{num}.{extension}").strip()
    safe_chat = config.sanitize_filename_part(chat_title)
    safe_sender = config.sanitize_filename_part(sender)
    orig_stem = Path(orig_filename).stem if orig_filename else ""
    safe_orig = config.sanitize_filename_part(orig_stem) if orig_stem else f"{'photo' if media_kind == 'photo' else 'media'}_{num}"
    out = (
        base.replace("{msg_id}", str(msg_id))
        .replace("{tweet_id}", str(msg_id))
        .replace("{num}", str(num))
        .replace("{extension}", ext)
        .replace("{chat[title]}", safe_chat)
        .replace("{chat}", safe_chat)
        .replace("{sender}", safe_sender)
        .replace("{author[name]}", safe_sender)
        .replace("{file_name}", safe_orig)
        .replace("{filename}", safe_orig)
    )
    out = re.sub(r"\{date(?::[^}]*)?\}", date_str, out)
    out = config.sanitize_filename_part(out)
    if ext and not re.search(r"\.(?:jpg|jpeg|png|webp|gif|avif|jfif|bmp|heic|mp4|mov|m4v|webm|mkv|avi|ts|flv|wmv|3gp|ogv|gifv)$", out, re.I):
        out = f"{out}.{ext}"
    return out


def build_tg_msg_link(username: str, chat_id_str: str, msg_id: int) -> str:
    if username:
        return f"https://t.me/{username}/{msg_id}"
    clean_id = re.sub(r"^-100|^-", "", chat_id_str)
    return f"https://t.me/c/{clean_id}/{msg_id}" if clean_id else ""


def parse_tg_chat_target(raw: str) -> Tuple[str, Any, str, Optional[int], bool]:
    cleaned = (raw or "").strip()
    if not cleaned:
        raise ValueError("请填写 Telegram 群组/频道链接、@用户名或数字 ID")
    if "/+" in cleaned or "joinchat/" in cleaned:
        return "invite", cleaned, cleaned, None, False
    single_only = bool(re.search(r"[?&]single\b", cleaned, re.I))
    cleaned_no_query = re.split(r"[?#]", cleaned)[0].rstrip("/")
    m_c = re.search(r"t\.me/c/(\d+)(?:/(\d+))?", cleaned_no_query, re.I)
    if m_c:
        num_id = int(f"-100{m_c.group(1)}")
        msg_id = int(m_c.group(2)) if m_c.group(2) else None
        return "numeric", num_id, str(num_id), msg_id, single_only
    m_s = re.search(r"(?:https?://)?(?:t\.me|telegram\.me)/s/([A-Za-z0-9_]{3,})(?:/(\d+))?", cleaned_no_query, re.I)
    if m_s:
        uname = m_s.group(1)
        msg_id = int(m_s.group(2)) if m_s.group(2) else None
        return "username", f"@{uname}", f"@{uname}", msg_id, single_only
    m_u = re.search(r"(?:https?://)?(?:t\.me|telegram\.me)/([A-Za-z0-9_]{3,})(?:/(\d+))?", cleaned_no_query, re.I)
    if m_u:
        uname = m_u.group(1)
        msg_id = int(m_u.group(2)) if m_u.group(2) else None
        return "username", f"@{uname}", f"@{uname}", msg_id, single_only
    if re.match(r"^-?\d+$", cleaned_no_query):
        return "numeric", int(cleaned_no_query), cleaned_no_query, None, False
    uname = cleaned_no_query if cleaned_no_query.startswith("@") else f"@{cleaned_no_query}"
    return "username", uname, uname, None, False


def _parse_date_ts_utc(raw_date: Any, end_of_day: bool = False) -> Optional[int]:
    val = str(raw_date or "").strip()
    if not val or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", val):
        return None
    try:
        dt = datetime.strptime(val, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        ts = int(dt.timestamp())
        return ts + 86399 if end_of_day else ts
    except Exception:
        return None


def _parse_mb_to_bytes(raw_val: Any) -> int:
    if raw_val is None or raw_val == "":
        return 0
    try:
        num = float(raw_val)
        return int(num * 1024 * 1024) if num > 0 else 0
    except Exception:
        return 0


async def start_tg_download_task(payload: Dict[str, Any]) -> Dict[str, Any]:
    if task_manager.is_running():
        raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
    if not TELETHON_AVAILABLE:
        raise HTTPException(status_code=400, detail="未安装 Telethon 库，请运行 pip install -r requirements.txt")

    source_mode = payload.get("source_mode") or "dialog"
    raw_dialog_id = str(payload.get("dialog_id") or "").strip()
    raw_scope = str(payload.get("dialog_scope") or "").strip()
    raw_multi_ids = [str(x).strip() for x in (payload.get("dialog_ids") or []) if str(x).strip()]

    raw_retry_targets = payload.get("retry_targets")
    retry_targets: List[Tuple[str, int]] = []
    if isinstance(raw_retry_targets, list):
        for rt in raw_retry_targets:
            if isinstance(rt, dict):
                rt_cid = str(rt.get("chat_id") or "").strip()
                try:
                    rt_mid = int(rt.get("message_id") or 0)
                except Exception:
                    rt_mid = 0
                if rt_cid and rt_mid > 0:
                    retry_targets.append((rt_cid, rt_mid))

    raw_message_ids = payload.get("message_ids")
    explicit_message_ids: List[int] = []
    if isinstance(raw_message_ids, list):
        for rm in raw_message_ids:
            try:
                mv = int(rm)
                if mv > 0:
                    explicit_message_ids.append(mv)
            except Exception:
                pass

    dialog_scope = (
        "single"
        if source_mode == "link"
        else "multi"
        if (raw_scope == "multi" or (raw_multi_ids and not raw_dialog_id and raw_scope != "all_chats" and raw_scope != "folder"))
        else "all_chats"
        if (raw_scope == "all_chats" or raw_dialog_id == "__ALL__")
        else "folder"
        if (raw_scope == "folder" or raw_dialog_id.startswith("__FOLDER__:"))
        else "single"
    )
    raw_type_filter = payload.get("type_filter") or payload.get("dialog_type_filter")
    type_filter = raw_type_filter if raw_type_filter in ("group", "channel") else "all"

    raw_tags_input = str(
        payload.get("tags_input") if payload.get("tags_input") is not None else (payload.get("tags") or "")
    ).strip()
    tags = parse_tg_tags(raw_tags_input)
    raw_tag_logic = payload.get("tag_logic") or payload.get("tag_mode")
    tag_logic = "or" if raw_tag_logic == "or" else "and"
    tag_ast = parse_boolean_query_ast(raw_tags_input, tag_logic)
    tg_search_queries = extract_tg_search_queries(tag_ast) if tag_ast else []
    media_type = payload.get("media_type") if payload.get("media_type") in ("photos", "videos") else "all"

    limit_raw = payload.get("message_limit") if payload.get("message_limit") is not None else payload.get("limit", 200)
    try:
        limit_num = int(limit_raw)
    except Exception:
        limit_num = 200
    message_limit = 0 if limit_num == 0 else min(max(limit_num, 1), 50000) if limit_num > 0 else 200
    iter_limit = None if message_limit == 0 else message_limit

    since_ts = _parse_date_ts_utc(payload.get("since_date"), end_of_day=False)
    until_ts = _parse_date_ts_utc(payload.get("until_date"), end_of_day=True)
    min_size_bytes = _parse_mb_to_bytes(payload.get("min_size_mb"))
    max_size_bytes = _parse_mb_to_bytes(payload.get("max_size_mb"))

    simulate = bool(payload.get("simulate"))
    raw_folder_mode = payload.get("folder_mode")
    folder_mode = "chat" if raw_folder_mode in ("chat", "author") else "flat"
    caption_mode = payload.get("caption_mode") if payload.get("caption_mode") in ("none", "json") else "txt"
    use_archive = bool(payload.get("use_archive", True))
    skip_by_name = bool(payload.get("skip_existing_by_name", True))
    filename_tpl = str(payload.get("filename_template") or payload.get("tg_filename_template") or "").strip() or "{msg_id}_{num}.{extension}"

    resolved_dir, display_dir = config.resolve_local_output_dir(payload.get("output_dir"))
    config.last_output_dir = resolved_dir

    if tg_mgr.stage != "authorized" or not tg_mgr.client:
        raise HTTPException(status_code=400, detail="尚未登录 Telegram 账号：请先点击上方「Telegram 登录」授权后再执行。")

    target_label = ""
    target_query: Any = ""
    target_dialog_ids: List[str] = []
    link_msg_id: Optional[int] = None
    link_single_only = False

    if retry_targets:
        target_label = f"失败项重试（{len(retry_targets)} 条消息）"
    elif source_mode == "dialog":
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
        elif dialog_scope == "multi":
            dlg_map = {d["id"]: d for d in tg_mgr.dialogs}
            target_dialog_ids = [
                did
                for did in raw_multi_ids
                if did not in dlg_map
                or type_filter == "all"
                or (type_filter == "group" and dlg_map[did]["type"] in ("group", "supergroup"))
                or (type_filter == "channel" and dlg_map[did]["type"] == "channel")
            ]
            if not target_dialog_ids:
                raise HTTPException(status_code=400, detail="请至少勾选一个符合条件的群组或频道")
            target_label = f"多选群组/频道（{len(target_dialog_ids)} 个）"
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
                raise HTTPException(status_code=400, detail="请先选择「全部已加群组」、多选群组或文件夹中的具体群组/频道")
            matched_d = next((d for d in tg_mgr.dialogs if d["id"] == raw_dialog_id), None)
            target_query = int(raw_dialog_id) if re.match(r"^-?\d+$", raw_dialog_id) else raw_dialog_id
            target_label = f"@{matched_d['username']}" if matched_d and matched_d.get("username") else (matched_d["title"] if matched_d else raw_dialog_id)
    else:
        kind, target_val, disp, parsed_msg_id, single_flag = parse_tg_chat_target(str(payload.get("chat_link") or ""))
        if kind == "invite":
            raise HTTPException(status_code=400, detail="私有邀请链接请先在 Telegram 客户端加入该群组，再从「已加群组列表」中选择")
        target_query = target_val
        link_msg_id = parsed_msg_id
        link_single_only = single_flag
        target_label = f"{disp}/{parsed_msg_id}" if parsed_msg_id else disp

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
            task_manager.append_log(f"已加载全局去重记录（{global_hist['total']} 条）{extra_m}，命中将自动跳过。", "info")

        if media_type == "photos":
            tl_filter = tl_types.InputMessagesFilterPhotos()
        elif media_type == "videos":
            tl_filter = tl_types.InputMessagesFilterVideo()
        else:
            tl_filter = tl_types.InputMessagesFilterPhotoVideo()

        limit_desc = "不限数量" if message_limit == 0 else f"最多获取 {message_limit} 条"
        collected: Dict[str, Dict[str, Any]] = {}
        album_captions: Dict[str, str] = {}

        def _msg_in_date_range(m: Any) -> bool:
            if not since_ts and not until_ts:
                return True
            dt_obj = getattr(m, "date", None)
            if not dt_obj:
                return True
            mts = int(dt_obj.timestamp())
            if since_ts and mts < since_ts:
                return False
            if until_ts and mts > until_ts:
                return False
            return True

        async def fetch_exact_messages(entity: Any, chat_id_str: str, chat_title: str, chat_username: str, msg_ids: List[int], include_album: bool = True):
            clean_ids = sorted({int(x) for x in msg_ids if int(x) > 0}, reverse=True)
            anchors: List[Tuple[int, str]] = []
            for i in range(0, len(clean_ids), 100):
                if stop_ev.is_set():
                    break
                batch = await client.get_messages(entity, ids=clean_ids[i : i + 100])
                msg_list = batch if isinstance(batch, list) else ([batch] if batch else [])
                for m in msg_list:
                    if not m:
                        continue
                    mid = int(m.id)
                    ukey = f"{chat_id_str}_{mid}"
                    if ukey not in collected:
                        collected[ukey] = {
                            "msg": m,
                            "chatIdStr": chat_id_str,
                            "chatTitle": chat_title,
                            "chatUsername": chat_username,
                        }
                    gid = getattr(m, "grouped_id", None)
                    if gid is not None:
                        gkey = f"{chat_id_str}_{gid}"
                        mtxt = str(m.message or "").strip()
                        if mtxt and gkey not in album_captions:
                            album_captions[gkey] = mtxt
                        if include_album:
                            anchors.append((mid, gkey))
            if include_album and anchors and not stop_ev.is_set():
                matched_gids = {g for _, g in anchors}
                cand_ids = sorted({mid + d for mid, _ in anchors for d in range(-9, 10) if d != 0 and mid + d > 0 and f"{chat_id_str}_{mid + d}" not in collected})
                for i in range(0, len(cand_ids), 100):
                    if stop_ev.is_set():
                        break
                    try:
                        sibs = await client.get_messages(entity, ids=cand_ids[i : i + 100])
                        sib_list = sibs if isinstance(sibs, list) else ([sibs] if sibs else [])
                        for sib in sib_list:
                            if not sib or getattr(sib, "grouped_id", None) is None:
                                continue
                            sgid_key = f"{chat_id_str}_{sib.grouped_id}"
                            if sgid_key not in matched_gids:
                                continue
                            skey = f"{chat_id_str}_{sib.id}"
                            if skey not in collected:
                                collected[skey] = {
                                    "msg": sib,
                                    "chatIdStr": chat_id_str,
                                    "chatTitle": chat_title,
                                    "chatUsername": chat_username,
                                }
                            stxt = str(sib.message or "").strip()
                            if stxt and sgid_key not in album_captions:
                                album_captions[sgid_key] = stxt
                    except Exception:
                        pass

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
                        mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                        if until_ts and mts and mts > until_ts:
                            continue
                        if since_ts and mts and mts < since_ts:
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
                    mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                    if until_ts and mts and mts > until_ts:
                        continue
                    if since_ts and mts and mts < since_ts:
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

        if retry_targets:
            by_chat_retry: Dict[str, List[int]] = {}
            for rt_cid, rt_mid in retry_targets:
                by_chat_retry.setdefault(rt_cid, []).append(rt_mid)
            task_manager.append_log(f"正在精确拉取 {len(retry_targets)} 条待重试消息...")
            for cid, mids in by_chat_retry.items():
                if stop_ev.is_set():
                    break
                dlg = next((d for d in tg_mgr.dialogs if d["id"] == cid), None)
                try:
                    ent = tg_mgr.entity_map.get(cid) or await client.get_entity(int(cid) if re.match(r"^-?\d+$", cid) else cid)
                    ctitle = str(getattr(ent, "title", None) or (dlg["title"] if dlg else "") or getattr(ent, "username", None) or cid)
                    cuser = str(getattr(ent, "username", None) or (dlg.get("username", "") if dlg else "") or "")
                    await fetch_exact_messages(ent, cid, ctitle, cuser, mids, include_album=False)
                except Exception as exc:
                    task_manager.append_log(f"[警告] 读取重试消息失败 [chat:{cid}]: {exc}", "warn")
        elif source_mode == "dialog" and dialog_scope == "all_chats":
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
                        mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                        if until_ts and mts and mts > until_ts:
                            continue
                        if since_ts and mts and mts < since_ts:
                            break
                        if not m.is_group and not m.is_channel:
                            continue
                        is_broadcast = bool(m.is_channel and not m.is_group)
                        if type_filter == "group" and is_broadcast:
                            continue
                        if type_filter == "channel" and not is_broadcast:
                            continue
                        chat_obj = getattr(m, "chat", None)
                        cid = tg_mgr._extract_peer_id_safe(chat_obj) or str(getattr(m, "chat_id", None) or getattr(chat_obj, "id", "") or "")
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
                for idx_d, did in enumerate(target_dialog_ids):
                    if stop_ev.is_set() or (message_limit > 0 and len(collected) >= message_limit):
                        break
                    rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                    rem = max(1, math.ceil((message_limit - len(collected)) / rem_dialogs)) if message_limit > 0 else None
                    dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                    ent = tg_mgr.entity_map.get(did) or await client.get_entity(int(did) if re.match(r"^-?\d+$", did) else did)
                    await scan_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem)
        elif source_mode == "dialog" and dialog_scope in ("folder", "multi"):
            task_manager.append_log(f"正在检索{target_label}内的 {len(target_dialog_ids)} 个群组/频道（{limit_desc}）...")
            for idx_d, did in enumerate(target_dialog_ids):
                if stop_ev.is_set() or (message_limit > 0 and len(collected) >= message_limit):
                    break
                rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                rem = max(1, math.ceil((message_limit - len(collected)) / rem_dialogs)) if message_limit > 0 else None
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
            cid = tg_mgr._extract_peer_id_safe(ent) or str(getattr(ent, "id", target_query))
            ctitle = str(getattr(ent, "title", None) or getattr(ent, "username", None) or target_label)
            cuser = str(getattr(ent, "username", None) or "")
            if explicit_message_ids:
                task_manager.append_log(f"正在精确拉取 {len(explicit_message_ids)} 条指定消息...")
                await fetch_exact_messages(ent, cid, ctitle, cuser, explicit_message_ids, include_album=False)
            elif source_mode == "link" and link_msg_id is not None:
                task_manager.append_log(f"检测到单条消息链接，正在精准获取消息 #{link_msg_id}{'（仅单条）' if link_single_only else '（含同组相册）'}...")
                await fetch_exact_messages(ent, cid, ctitle, cuser, [link_msg_id], include_album=not link_single_only)
            else:
                if tags:
                    task_manager.append_log(f"正在通过 Telegram「看此聊天」服务端检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}）...")
                else:
                    task_manager.append_log(f"开始拉取群组「{ctitle}」最新媒体消息（{limit_desc}）...")
                await scan_entity(ent, cid, ctitle, cuser, iter_limit)

        sorted_items = sorted(collected.values(), key=lambda it: (int(getattr(it["msg"], "date", None).timestamp() if getattr(it["msg"], "date", None) else 0), int(it["msg"].id)), reverse=True)
        if not stop_ev.is_set() and tags and link_msg_id is None and not retry_targets:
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

            if not retry_targets and link_msg_id is None and not _msg_in_date_range(msg):
                continue

            own_text = str(msg.message or "")
            gid = getattr(msg, "grouped_id", None)
            gkey = f"{cid}_{gid}" if gid is not None else ""
            text = own_text if own_text.strip() else (album_captions.get(gkey, "") if gkey else "")
            if not retry_targets and link_msg_id is None and not (eval_boolean_query_ast(text, tag_ast) if tag_ast else matches_tg_tags(text, tags, tag_logic)):
                continue

            kind, ext = classify_tg_media(msg)
            if not kind:
                continue
            if media_type == "photos" and kind != "photo":
                continue
            if media_type == "videos" and kind != "video":
                continue

            media_bytes_size = _get_tg_media_size(msg)
            if not retry_targets and link_msg_id is None:
                if min_size_bytes > 0 and media_bytes_size < min_size_bytes:
                    continue
                if max_size_bytes > 0 and media_bytes_size > max_size_bytes:
                    continue

            target_save_dir = (resolved_dir / "telegram" / config.sanitize_filename_part(ctitle)) if folder_mode == "chat" else resolved_dir
            if not simulate:
                target_save_dir.mkdir(parents=True, exist_ok=True)

            if target_save_dir not in archive_cache:
                af = target_save_dir / "tg_archive.json"
                archive_cache[target_save_dir] = (af, set())
            _, arch_keys = archive_cache[target_save_dir]

            if target_save_dir not in stems_cache:
                stems_cache[target_save_dir] = scan_existing_stems(target_save_dir) if skip_by_name else set()
            existing_stems = stems_cache[target_save_dir]

            mid = int(msg.id)
            akey = f"{cid}_{mid}"
            murl = build_tg_msg_link(cuser, cid, mid)
            check_global_hist = use_archive

            if check_global_hist and (akey in global_hist["tg_keys"] or akey in arch_keys):
                task_manager.append_log(f"# 消息 #{mid} 命中全局去重记录，跳过 {murl}", "skip", "skipped")
                continue

            sender_label = str(getattr(msg, "sender_id", None) or cuser or ctitle)
            ts = int(msg.date.timestamp()) if getattr(msg, "date", None) else 0
            orig_fn = _extract_orig_filename(msg)
            fname = build_tg_filename(filename_tpl, mid, 1, ext, ctitle, sender_label, ts, orig_filename=orig_fn, media_kind=kind)
            fstem_orig = Path(fname).stem
            fstem = fstem_orig.lower()

            if check_global_hist and fstem in global_hist["tg_stems"]:
                task_manager.append_log(f"# {fname} 命中全局去重记录，跳过 {murl}", "skip", "skipped")
                continue

            if skip_by_name and fstem in existing_stems:
                task_manager.append_log(f"# {fname} 在当前保存目录已存在，跳过 {murl}", "skip", "skipped")
                continue

            disp_out = f"{display_dir}/telegram/{config.sanitize_filename_part(ctitle)}/{fname}" if folder_mode == "chat" else f"{display_dir}/{fname}"
            if simulate:
                klabel = "照片" if kind == "photo" else "视频"
                task_manager.append_log(f"# [命中{klabel}] [{ctitle}] {murl or f'#{mid}'} -> {disp_out}", "simulate", "downloaded")
                continue

            dest = (target_save_dir / fname).resolve()
            try:
                dest.relative_to(resolved_dir)
            except ValueError:
                dest = (target_save_dir / f"{mid}.{ext}").resolve()
            part_dest = dest.with_name(f".{dest.name}.part")
            last_logged_milestone = {"pct": 0}

            def progress_cb(received: int, total: int):
                if stop_ev.is_set():
                    raise RuntimeError("__USER_ABORT__")
                total_sz = int(total or media_bytes_size or 0)
                if total_sz <= 5 * 1024 * 1024:
                    return
                pct = int((received / total_sz) * 100)
                for milestone in (25, 50, 75):
                    if pct >= milestone and last_logged_milestone["pct"] < milestone:
                        last_logged_milestone["pct"] = milestone
                        mb_done = received / (1024 * 1024)
                        mb_tot = total_sz / (1024 * 1024)
                        task_manager.append_log(
                            f"正在流式下载 #{mid} {fname}: {milestone}% ({mb_done:.1f} / {mb_tot:.1f} MB)",
                            "info",
                        )

            try:
                try:
                    await client.download_media(msg, file=str(part_dest), progress_callback=progress_cb)
                except FloodWaitError as fw:
                    wait_sec = int(getattr(fw, "seconds", 0) or 0)
                    if 0 < wait_sec <= 60 and not stop_ev.is_set():
                        task_manager.append_log(f"[限流保护] Telegram 要求等待 {wait_sec} 秒后继续消息 #{mid}...", "warn")
                        await asyncio.sleep(wait_sec + 1)
                        await client.download_media(msg, file=str(part_dest), progress_callback=progress_cb)
                    else:
                        raise

                if stop_ev.is_set():
                    break
                if not part_dest.exists() or part_dest.stat().st_size == 0:
                    task_manager.append_log(f"[警告] 消息 #{mid} 未返回有效媒体数据，跳过", "warn")
                    continue
                part_dest.replace(dest)
                saved_size = dest.stat().st_size
                existing_stems.add(fstem)

                rel_p = dest.relative_to(resolved_dir).as_posix()
                task_manager.add_artifact(
                    {
                        "name": fname,
                        "relPath": rel_p,
                        "size": saved_size,
                        "kind": "image" if kind == "photo" else "video",
                    }
                )

                if caption_mode == "txt":
                    txt_path = target_save_dir / f"{fstem_orig}.txt"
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
                    json_path = target_save_dir / f"{fstem_orig}.json"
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
                    global_hist["tg_stems"].add(fstem)
                    append_history_entry(fname, f"tg:{akey}", murl)

                saved_count += 1
                task_manager.append_log(f"{disp_out}{f' (来源: {murl})' if murl else ''}", "success", "downloaded")
            except RuntimeError as rt_err:
                if str(rt_err) == "__USER_ABORT__":
                    break
                task_manager.append_log(f"[错误] 下载消息 #{mid} 失败{f' ({murl})' if murl else ''} [chat:{cid}]: {rt_err}", "error", "errors")
            except Exception as dl_err:
                task_manager.append_log(f"[错误] 下载消息 #{mid} 失败{f' ({murl})' if murl else ''} [chat:{cid}]: {dl_err}", "error", "errors")
            finally:
                if part_dest.exists():
                    try:
                        part_dest.unlink()
                    except Exception:
                        pass

        if not stop_ev.is_set():
            task_manager.append_log(
                f"任务结束，共处理 {len(sorted_items)} 条媒体消息，成功保存 {saved_count} 个文件到 {resolved_dir}。",
                "info",
            )

    task_manager.start_async(
        "simulate" if simulate else "download",
        "telegram",
        header_cmd,
        tg_runner,
        target_summary=target_label,
        output_dir=str(resolved_dir),
    )
    return {"ok": True, "task_type": "simulate" if simulate else "download", "command": header_cmd}
