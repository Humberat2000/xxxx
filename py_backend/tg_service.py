import asyncio
import base64
from collections import deque
import json
import math
import re
import shutil
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from fastapi import HTTPException

from . import config
from .boolean_query import (
    eval_boolean_query_ast,
    extract_tg_search_queries,
    matches_tg_tags,
    parse_boolean_query_ast,
    parse_tg_tags,
)
from .db import (
    append_history_entry,
    delete_ai_tg_preset_group,
    get_ai_filter_records_by_ids,
    get_ai_tg_preset_group,
    get_ai_tg_preset_group_by_chat_id,
    get_tg_peer_cache,
    load_ai_filter_index,
    load_ai_tg_sent_keys,
    load_history_index,
    mark_ai_filter_local_pruned,
    record_ai_tg_sent_items,
    upsert_ai_filter_record,
    upsert_ai_tg_preset_group,
    upsert_tg_peer_cache,
    upsert_tg_peers_bulk,
)
from .files_service import (
    invalidate_local_thumb_index_cache,
    scan_existing_stems,
    scan_folder_media_index,
)
from .tasks import task_manager

try:
    from telethon import TelegramClient, utils as tg_utils
    from telethon.errors import (
        ChannelInvalidError,
        ChannelPrivateError,
        ChatForwardsRestrictedError,
        ChatIdInvalidError,
        FileReferenceExpiredError,
        FloodWaitError,
        MsgIdInvalidError,
        PeerIdInvalidError,
        SessionPasswordNeededError,
    )
    from telethon.sessions import StringSession
    from telethon.tl import functions as tl_functions, types as tl_types
    from telethon.tl.functions.messages import GetDialogFiltersRequest
    TELETHON_AVAILABLE = True
except Exception:
    ChannelInvalidError = Exception  # type: ignore
    ChannelPrivateError = Exception  # type: ignore
    ChatForwardsRestrictedError = Exception  # type: ignore
    ChatIdInvalidError = Exception  # type: ignore
    FileReferenceExpiredError = Exception  # type: ignore
    FloodWaitError = Exception  # type: ignore
    MsgIdInvalidError = Exception  # type: ignore
    PeerIdInvalidError = Exception  # type: ignore
    tl_functions = None  # type: ignore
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
        self._last_proxy_sig: str = ""
        self._last_dialogs_refresh_ts: float = 0.0
        self._last_auto_restore_ts: float = 0.0
        self._auto_restore_lock: Optional[asyncio.Lock] = None

    def read_saved_session_meta(self) -> Optional[Dict[str, Any]]:
        if not config.TG_SESSION_PATH.exists():
            return None
        try:
            data = json.loads(config.TG_SESSION_PATH.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return None
            api_id = int(data.get("api_id") or 0)
            api_hash = str(data.get("api_hash") or "").strip()
            sess = str(data.get("session_string") or "").strip()
            phone = str(data.get("phone_number") or "").strip()
            if api_id <= 0 or not api_hash or not sess:
                return None
            return {
                "api_id": api_id,
                "api_hash": api_hash,
                "phone_number": phone,
                "session_string": sess,
            }
        except Exception:
            return None

    def has_saved_session(self) -> bool:
        if self.session_string and self.api_id and self.api_hash:
            return True
        return self.read_saved_session_meta() is not None

    def _saved_api_id(self) -> Optional[int]:
        if self.api_id and self.api_id > 0:
            return int(self.api_id)
        meta = self.read_saved_session_meta()
        return int(meta["api_id"]) if meta else None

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

    def _is_loopback_host(self, host: str) -> bool:
        h = (host or "").strip().lower().strip("[]")
        return h in ("127.0.0.1", "localhost", "::1", "0.0.0.0")

    def current_user_id(self) -> str:
        return str((self.user or {}).get("id") or "").strip()

    def _current_proxy_sig(self) -> str:
        config.auto_sync_system_proxy()
        return f"{config.user_settings.get('proxy', '')}|{config.proxy_sync_state.get('socks_proxy', '')}"

    def _build_proxy_candidates(self) -> List[Tuple[str, Any]]:
        from .translate_service import _is_proxy_tcp_reachable

        config.auto_sync_system_proxy()
        raw_proxy = str(config.user_settings.get("proxy", "") or "").strip()
        candidates: List[Tuple[str, Any]] = []
        if raw_proxy:
            parsed = urlparse(config.normalize_proxy_url(raw_proxy))
            host = (parsed.hostname or "").lower()
            if config.IS_CLOUD_SANDBOX and self._is_loopback_host(host):
                candidates.append(("直连", None))
                return candidates
            if config.pysocks is None:
                raise ValueError(
                    "当前 Python 环境缺少 PySocks 依赖（无法使用代理），请重新双击 启动.bat 或运行: pip install PySocks"
                )
            paired_urls = config.get_paired_proxy_candidates(raw_proxy, include_socks5h=False)
            # For local proxy tools (especially split-port v2rayN http=10809;socks=10808 or Clash mixed),
            # prioritize SOCKS5 endpoints before HTTP CONNECT for Telethon MTProto reliability.
            socks_urls = [u for u in paired_urls if u.lower().startswith("socks")]
            other_urls = [u for u in paired_urls if not u.lower().startswith("socks")]
            ordered_urls = socks_urls + other_urls
            seen_tuples = set()
            for cand_url in ordered_urls:
                try:
                    proxy_tuple = config.parse_telethon_proxy(cand_url)
                except Exception:
                    proxy_tuple = None
                if proxy_tuple is None or proxy_tuple in seen_tuples:
                    continue
                seen_tuples.add(proxy_tuple)
                candidates.append((cand_url, proxy_tuple))

            reachable_candidates: List[Tuple[str, Any]] = []
            for label, proxy_tuple in candidates:
                if proxy_tuple is None or _is_proxy_tcp_reachable(label, timeout_sec=1.6):
                    reachable_candidates.append((label, proxy_tuple))
            if not reachable_candidates:
                port_display = parsed.port or (1080 if "socks" in parsed.scheme.lower() else 8080)
                raise ValueError(
                    f"无法连接本地代理 {parsed.hostname}:{port_display}（端口未开启或连接被拒绝，请先启动代理软件并核对端口）"
                )
            return reachable_candidates
        candidates.append(("直连", None))
        return candidates

    async def _connect_client_with_fallback(
        self,
        session_value: str,
        api_id: int,
        api_hash: str,
    ) -> Tuple["TelegramClient", str]:
        candidates = self._build_proxy_candidates()
        sig = self._current_proxy_sig()
        last_exc: Optional[Exception] = None
        for label, proxy_tuple in candidates:
            client = TelegramClient(
                StringSession(session_value),
                api_id,
                api_hash,
                proxy=proxy_tuple,
                timeout=15,
                connection_retries=4,
                retry_delay=1,
                request_retries=3,
                use_ipv6=False,
                flood_sleep_threshold=0,
            )
            try:
                await client.connect()
                self._last_proxy_sig = sig
                return client, label
            except Exception as exc:
                last_exc = exc
                try:
                    await client.disconnect()
                except Exception:
                    pass
        assert last_exc is not None
        raise last_exc

    async def ensure_connected(self, force_reconnect: bool = False) -> "TelegramClient":
        if not self.client or self.stage != "authorized":
            raise ValueError("请先完成 Telegram 手机号登录")
        sig = self._current_proxy_sig()
        proxy_changed = bool(self._last_proxy_sig and sig != self._last_proxy_sig)
        if not force_reconnect and not proxy_changed and self.client.is_connected():
            return self.client
        if not force_reconnect and not proxy_changed:
            try:
                await self.client.connect()
                if self.client.is_connected():
                    self._last_proxy_sig = sig
                    return self.client
            except Exception:
                pass
        if not (self.session_string and self.api_id and self.api_hash):
            if not self.client.is_connected():
                await self.client.connect()
            return self.client
        try:
            await self.client.disconnect()
        except Exception:
            pass
        new_client, _ = await self._connect_client_with_fallback(
            self.session_string,
            self.api_id,
            self.api_hash,
        )
        self.client = new_client
        return new_client

    async def restore_from_disk_if_present(self) -> bool:
        if not TELETHON_AVAILABLE or not config.TG_SESSION_PATH.exists():
            return False
        meta = self.read_saved_session_meta()
        if not meta:
            return False
        client = None
        try:
            client, _ = await self._connect_client_with_fallback(
                meta["session_string"],
                meta["api_id"],
                meta["api_hash"],
            )
            if await client.is_user_authorized():
                self.client = client
                self.api_id = meta["api_id"]
                self.api_hash = meta["api_hash"]
                self.phone_number = meta["phone_number"]
                self.session_string = meta["session_string"]
                await self.finalize_session(client, save_to_disk=True, ignore_dialog_err=True)
                return True
            await client.disconnect()
            return False
        except Exception:
            if client is not None and client is not self.client:
                try:
                    await client.disconnect()
                except Exception:
                    pass
            return False

    async def try_auto_restore_if_idle(self, force: bool = False) -> bool:
        if not TELETHON_AVAILABLE or self.stage != "idle" or self.client is not None:
            return False
        now = time.time()
        if not force and (now - self._last_auto_restore_ts) < 15.0:
            return False
        if not self.read_saved_session_meta():
            return False
        if self._auto_restore_lock is None:
            self._auto_restore_lock = asyncio.Lock()
        async with self._auto_restore_lock:
            if self.stage != "idle" or self.client is not None:
                return self.stage == "authorized"
            now_inner = time.time()
            if not force and (now_inner - self._last_auto_restore_ts) < 15.0:
                return False
            self._last_auto_restore_ts = now_inner
            return await self.restore_from_disk_if_present()

    def mask_phone(self, phone: str) -> str:
        t = (phone or "").strip()
        return t if len(t) <= 4 else f"{t[:3]}****{t[-4:]}"

    def get_status(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "stage": self.stage,
            "isAuthorized": self.stage == "authorized" and self.client is not None,
            "apiIdConfigured": bool(self.api_id),
            "hasSavedSession": self.has_saved_session(),
            "apiIdSaved": self._saved_api_id(),
            "phoneMasked": self.mask_phone(self.phone_number),
            "user": self.user,
            "dialogsCount": len(self.dialogs),
            "lastError": self.last_error,
        }

    async def finalize_session(
        self,
        client: "TelegramClient",
        save_to_disk: bool = True,
        ignore_dialog_err: bool = False,
    ) -> Dict[str, Any]:
        me = await client.get_me()
        self.user = {
            "id": str(getattr(me, "id", "")),
            "username": str(getattr(me, "username", "") or ""),
            "firstName": str(getattr(me, "first_name", "") or getattr(me, "username", "") or "Telegram 用户"),
        }
        self.session_string = client.session.save() or ""
        self.stage = "authorized"
        self.last_error = ""
        self._last_proxy_sig = self._current_proxy_sig()
        if save_to_disk:
            self.save_session()
        if ignore_dialog_err:
            try:
                await self.refresh_dialogs()
            except Exception:
                pass
        else:
            await self.refresh_dialogs()
        return {"user": self.user, "dialogs": self.dialogs, "folders": self.folders}

    async def login_with_session(
        self,
        session_string: str,
        api_id_raw: Any = None,
        api_hash_raw: str = "",
    ) -> Dict[str, Any]:
        if not TELETHON_AVAILABLE:
            raise ValueError("未安装 Telethon 库，请运行 pip install -r requirements.txt")
        sess_clean = re.sub(r"\s+", "", str(session_string or ""))
        if not sess_clean or len(sess_clean) < 40 or not re.fullmatch(r"[A-Za-z0-9+/_=-]{40,4096}", sess_clean):
            raise ValueError("StringSession 格式无效（请粘贴完整的 Telegram StringSession 字符串）")

        saved_meta = self.read_saved_session_meta()
        api_id_str = str(api_id_raw if api_id_raw is not None else "").strip()
        if api_id_str:
            if not api_id_str.isdigit() or int(api_id_str) <= 0:
                raise ValueError("API ID 必须是正整数（可在 my.telegram.org 申请）")
            api_id = int(api_id_str)
        elif self.api_id and self.api_id > 0:
            api_id = int(self.api_id)
        elif saved_meta:
            api_id = int(saved_meta["api_id"])
        else:
            raise ValueError("请填写 API ID（可在 my.telegram.org 申请）")

        api_hash = str(api_hash_raw or "").strip() or (self.api_hash or "") or (saved_meta["api_hash"] if saved_meta else "")
        if len(api_hash) < 16:
            raise ValueError("请填写有效的 API Hash")

        if self.client:
            try:
                await self.client.disconnect()
            except Exception:
                pass
            self.client = None

        client = None
        try:
            client, _ = await self._connect_client_with_fallback(sess_clean, api_id, api_hash)
            if not await client.is_user_authorized():
                await client.disconnect()
                raise ValueError("该 StringSession 未授权或已失效，请更换后重试")
            self.client = client
            self.api_id = api_id
            self.api_hash = api_hash
            self.phone_number = self.phone_number or (saved_meta["phone_number"] if saved_meta else "")
            self.phone_code_hash = ""
            res = await self.finalize_session(client, save_to_disk=True, ignore_dialog_err=True)
            return {"ok": True, "stage": self.stage, **res}
        except ValueError as ve:
            self.last_error = str(ve)
            raise
        except Exception as exc:
            if client is not None and client is not self.client:
                try:
                    await client.disconnect()
                except Exception:
                    pass
            msg = str(exc)
            self.last_error = msg
            raise ValueError(f"StringSession 登录失败: {msg}") from exc

    def export_session_bundle(self, include_secrets: bool = False) -> Optional[Dict[str, Any]]:
        meta = self.read_saved_session_meta()
        is_auth = self.stage == "authorized" and bool(self.session_string) and bool(self.api_id) and bool(self.api_hash)
        if not is_auth and not meta:
            return None
        api_id = int(self.api_id) if (is_auth and self.api_id) else int(meta["api_id"])  # type: ignore[index]
        api_hash = (self.api_hash if is_auth else meta["api_hash"])  # type: ignore[index]
        sess = (self.session_string if is_auth else meta["session_string"])  # type: ignore[index]
        phone = (self.phone_number or (meta["phone_number"] if meta else ""))
        out: Dict[str, Any] = {
            "hasSavedSession": True,
            "api_id": api_id,
            "phone_masked": self.mask_phone(phone),
            "user_id": self.current_user_id(),
            "username": str((self.user or {}).get("username") or ""),
        }
        if include_secrets:
            out["api_hash"] = api_hash
            out["phone_number"] = phone
            out["session_string"] = sess
        return out

    async def import_session_bundle(self, bundle: Any, try_connect: bool = True) -> Dict[str, Any]:
        if not isinstance(bundle, dict):
            return {"imported": False, "connected": False, "reason": "empty"}
        sess_clean = re.sub(r"\s+", "", str(bundle.get("session_string") or bundle.get("sessionString") or ""))
        raw_api_id = bundle.get("api_id") if bundle.get("api_id") is not None else bundle.get("apiId")
        raw_api_hash = str(bundle.get("api_hash") or bundle.get("apiHash") or "").strip()
        phone = str(bundle.get("phone_number") or bundle.get("phoneNumber") or "").strip()
        if not sess_clean or len(sess_clean) < 40 or not re.fullmatch(r"[A-Za-z0-9+/_=-]{40,4096}", sess_clean):
            return {"imported": False, "connected": False, "reason": "no_session_string"}
        try:
            api_id = int(str(raw_api_id or "0").strip())
        except Exception:
            api_id = 0
        if api_id <= 0 or len(raw_api_hash) < 16:
            return {"imported": False, "connected": False, "reason": "missing_api_credentials"}

        config.TG_SESSION_PATH.write_text(
            json.dumps(
                {
                    "api_id": api_id,
                    "api_hash": raw_api_hash,
                    "phone_number": phone,
                    "session_string": sess_clean,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        if not try_connect:
            return {"imported": True, "connected": False}
        try:
            if phone:
                self.phone_number = phone
            await self.login_with_session(sess_clean, api_id_raw=api_id, api_hash_raw=raw_api_hash)
            return {"imported": True, "connected": True}
        except Exception as exc:
            return {"imported": True, "connected": False, "error": str(exc)}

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

        candidates = self._build_proxy_candidates()
        last_exc: Optional[Exception] = None
        last_proxy_label = candidates[0][0] if candidates else "直连"

        for label, proxy_tuple in candidates:
            last_proxy_label = label
            client = TelegramClient(
                StringSession(""),
                api_id,
                api_hash_clean,
                proxy=proxy_tuple,
                timeout=8,
                connection_retries=2,
                retry_delay=0.5,
                request_retries=2,
                use_ipv6=False,
            )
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
                last_exc = exc
                try:
                    await client.disconnect()
                except Exception:
                    pass
                err_low = str(exc).lower()
                is_conn_err = any(k in err_low for k in ("connection", "timeout", "timed out", "proxy", "socket", "reset", "refused", "unreachable"))
                if not is_conn_err:
                    break

        err_msg = str(last_exc or "未知连接错误")
        self.last_error = err_msg
        if any(k in err_msg.lower() for k in ("connection", "timeout", "timed out", "proxy", "socket", "reset")):
            if last_proxy_label.lower().startswith("socks"):
                raise ValueError(
                    f"发送验证码失败: {err_msg}（当前代理 {last_proxy_label} 端口可达但连接 Telegram 数据中心失败；若使用 Clash/v2ray 请检查规则是否放行 Telegram，或开启全局/TUN 模式后重试）"
                )
            if last_proxy_label != "直连":
                raise ValueError(
                    f"发送验证码失败: {err_msg}（当前通道: {last_proxy_label}；若代理不稳定，建议在代理软件开启混合 SOCKS5 端口或更换可用节点）"
                )
            raise ValueError(
                f"发送验证码失败: {err_msg}（当前为直连通道，中国大陆网络直连 Telegram 通常不可达，请检查代理设置）"
            )
        raise ValueError(f"发送验证码失败: {err_msg}")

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
        self._last_proxy_sig = ""
        self.clear_session_file()

    def _extract_peer_id_safe(self, peer: Any) -> str:
        try:
            return str(tg_utils.get_peer_id(peer))
        except Exception:
            return ""

    def is_min_entity(self, ent: Any) -> bool:
        return bool(ent is not None and getattr(ent, "min", False))

    def _persist_resolved_entity(self, ent: Any, cid_hint: str = "", peer_type_hint: str = "") -> str:
        if ent is None or self.is_min_entity(ent):
            return cid_hint
        if isinstance(ent, (tl_types.ChannelForbidden, tl_types.ChatForbidden)):
            return cid_hint
        cid = self._extract_peer_id_safe(ent) or cid_hint
        if not cid:
            return ""
        self.entity_map[cid] = ent
        acc_hash = str(getattr(ent, "access_hash", "") or "")
        is_megagroup = bool(getattr(ent, "megagroup", False))
        if peer_type_hint:
            ptype = peer_type_hint
        elif cid.startswith("-100"):
            ptype = "supergroup" if is_megagroup else "channel"
        else:
            ptype = "group"
        try:
            upsert_tg_peer_cache(
                chat_id=cid,
                access_hash=acc_hash,
                peer_type=ptype,
                username=str(getattr(ent, "username", "") or ""),
                title=str(getattr(ent, "title", "") or getattr(ent, "first_name", "") or ""),
                tg_user_id=self.current_user_id(),
            )
        except Exception:
            pass
        return cid

    async def resolve_peer_entity(
        self,
        target: Any,
        client: Optional["TelegramClient"] = None,
        force_refresh: bool = False,
    ) -> Any:
        cli = client or self.client
        if cli is None:
            raise RuntimeError("Telegram 客户端未就绪")
        if not cli.is_connected():
            cli = await self.ensure_connected()

        if isinstance(target, (tl_types.Channel, tl_types.Chat, tl_types.User)) and not self.is_min_entity(target):
            self._persist_resolved_entity(target)
            return target

        raw_str = str(target or "").strip()
        is_numeric = bool(re.match(r"^-?\d+$", raw_str))
        cid_str = raw_str if is_numeric else ""
        uid = self.current_user_id()

        if cid_str and not force_refresh:
            cached_mem = self.entity_map.get(cid_str)
            if cached_mem is not None and not self.is_min_entity(cached_mem):
                return cached_mem

        if cid_str:
            cache_row = get_tg_peer_cache(cid_str, uid)
            acc_hash_raw = str((cache_row or {}).get("access_hash") or "").strip()
            if not acc_hash_raw:
                preset_row = get_ai_tg_preset_group_by_chat_id(cid_str, uid)
                if preset_row:
                    acc_hash_raw = str(preset_row.get("access_hash") or "").strip()
            if cid_str.startswith("-100") and acc_hash_raw and re.match(r"^-?\d+$", acc_hash_raw):
                try:
                    chan_id = int(cid_str[4:])
                    inp_peer = tl_types.InputPeerChannel(chan_id, int(acc_hash_raw))
                    if tl_functions is not None:
                        chk = await asyncio.wait_for(cli(tl_functions.channels.GetChannelsRequest([inp_peer])), timeout=25.0)
                        if getattr(chk, "chats", None):
                            ent = chk.chats[0]
                            if ent is not None and not self.is_min_entity(ent):
                                self._persist_resolved_entity(ent, cid_str)
                                return ent
                    ent = await asyncio.wait_for(cli.get_entity(inp_peer), timeout=25.0)
                    if ent is not None and not self.is_min_entity(ent):
                        self._persist_resolved_entity(ent, cid_str)
                        return ent
                except Exception:
                    pass
            elif cid_str.startswith("-") and not cid_str.startswith("-100") and tl_functions is not None:
                try:
                    chat_num = abs(int(cid_str))
                    chk = await asyncio.wait_for(cli(tl_functions.messages.GetChatsRequest([chat_num])), timeout=25.0)
                    if getattr(chk, "chats", None):
                        ent = chk.chats[0]
                        if ent is not None and not self.is_min_entity(ent):
                            self._persist_resolved_entity(ent, cid_str)
                            return ent
                except Exception:
                    pass

        query_val: Any = int(raw_str) if is_numeric else target
        ent = await asyncio.wait_for(cli.get_entity(query_val), timeout=25.0)
        if self.is_min_entity(ent):
            uname = str(getattr(ent, "username", "") or "").strip()
            if uname:
                try:
                    ent2 = await asyncio.wait_for(cli.get_entity(uname), timeout=25.0)
                    if ent2 is not None and not self.is_min_entity(ent2):
                        ent = ent2
                except Exception:
                    pass
            if self.is_min_entity(ent) and cid_str:
                should_refresh = force_refresh or (time.monotonic() - self._last_dialogs_refresh_ts > 45.0)
                if should_refresh:
                    try:
                        await self.refresh_dialogs()
                    except Exception:
                        pass
                mem_ent = self.entity_map.get(cid_str)
                if mem_ent is not None and not self.is_min_entity(mem_ent):
                    return mem_ent
        if not self.is_min_entity(ent):
            self._persist_resolved_entity(ent, cid_str)
        return ent

    def _extract_filter_title(self, raw_title: Any) -> str:
        if isinstance(raw_title, str):
            return raw_title.strip() or "未命名文件夹"
        txt = getattr(raw_title, "text", None)
        if txt:
            return str(txt).strip() or "未命名文件夹"
        return "未命名文件夹"

    async def refresh_dialogs(self) -> List[Dict[str, Any]]:
        client = await self.ensure_connected()
        raw_dialogs = await client.get_dialogs(limit=None)
        items: List[Dict[str, Any]] = []
        meta_map: Dict[str, Dict[str, Any]] = {}
        peer_rows: List[Dict[str, Any]] = []
        self.entity_map.clear()

        now_ts = int(time.time())
        now_dt_utc = datetime.now(timezone.utc)
        for d in raw_dialogs:
            if not d.is_group and not d.is_channel:
                continue
            id_str = str(d.id)
            ent = d.entity
            is_megagroup = bool(getattr(ent, "megagroup", False))
            if d.is_channel:
                dtype = "supergroup" if is_megagroup else "channel"
            else:
                dtype = "group"
            if ent is not None and not self.is_min_entity(ent):
                self.entity_map[id_str] = ent
                peer_rows.append(
                    {
                        "chat_id": id_str,
                        "access_hash": str(getattr(ent, "access_hash", "") or ""),
                        "peer_type": dtype,
                        "username": str(getattr(ent, "username", "") or ""),
                        "title": str(d.title or d.name or getattr(ent, "title", "") or ""),
                    }
                )
            is_group_type = dtype in ("group", "supergroup")
            is_channel_type = dtype == "channel"
            notify = getattr(getattr(d, "dialog", None), "notify_settings", None)
            raw_mute_until = getattr(notify, "mute_until", None)
            is_muted = False
            if isinstance(raw_mute_until, datetime):
                dt_utc = raw_mute_until if raw_mute_until.tzinfo else raw_mute_until.replace(tzinfo=timezone.utc)
                is_muted = dt_utc > now_dt_utc
            elif isinstance(raw_mute_until, (int, float)):
                is_muted = int(raw_mute_until) > now_ts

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
                "muted": is_muted,
            }

        self.dialogs = items
        if peer_rows:
            try:
                upsert_tg_peers_bulk(peer_rows, tg_user_id=self.current_user_id())
            except Exception:
                pass

        folders: List[Dict[str, Any]] = []
        try:
            res = await client(GetDialogFiltersRequest())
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
        self._last_dialogs_refresh_ts = time.monotonic()
        return items


tg_mgr = TgManager()


def classify_tg_media(msg: Any) -> Tuple[Optional[str], str]:
    media_obj = getattr(msg, "media", None)
    if not media_obj:
        return None, ""
    if isinstance(
        media_obj,
        (
            tl_types.MessageMediaEmpty,
            tl_types.MessageMediaWebPage,
            tl_types.MessageMediaUnsupported,
        ),
    ):
        return None, ""
    if getattr(media_obj, "ttl_seconds", None):
        return None, ""
    photo = getattr(msg, "photo", None)
    if photo and not isinstance(photo, tl_types.PhotoEmpty):
        return "photo", "jpg"
    doc = getattr(msg, "document", None)
    if doc and not isinstance(doc, tl_types.DocumentEmpty):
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


def _parse_tg_capture_limit(raw_val: Any) -> int:
    if raw_val is None or raw_val == "":
        return 200
    if isinstance(raw_val, (int, float)):
        try:
            n = int(raw_val)
        except Exception:
            return 200
        if n <= 0:
            return 0
        return min(n, 50000)
    s = str(raw_val).strip()
    if not s or s == "0":
        return 0
    m = re.match(r"^\d+\s*-\s*(\d+)$", s)
    try:
        n = int(m.group(1) if m else s)
    except Exception:
        return 200
    if n <= 0:
        return 0
    return min(n, 50000)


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

    is_ai_filter = bool(payload.get("ai_filter_enabled", False))
    limit_raw = payload.get("message_limit") if payload.get("message_limit") is not None else payload.get("limit")
    parsed_limit = _parse_tg_capture_limit(limit_raw)
    message_limit = 0 if is_ai_filter else parsed_limit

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
    no_skip = bool(payload.get("no_skip", False))
    filename_tpl = str(payload.get("filename_template") or payload.get("tg_filename_template") or "").strip() or "{msg_id}_{num}.{extension}"

    resolved_dir, display_dir = config.resolve_local_output_dir(payload.get("output_dir"))
    config.last_output_dir = resolved_dir

    ai_runtime: Optional[Dict[str, Any]] = None
    if is_ai_filter:
        if media_type == "videos":
            raise HTTPException(status_code=400, detail="AI 识图仅支持图片筛选，请将 TG 媒体类型设为「全部」或「仅照片」")

        from .ai_vision_service import (
            MAX_THUMB_EDGE,
            _detect_image_mime,
            _resolve_ai_preset_context,
            _resolve_target_file_path,
            _write_atomic_bytes,
            analyze_image_with_ai_sync,
            prepare_thumb_data_uri,
            save_tg_thumb_cache,
            tg_thumb_safe_key,
        )

        preset_ctx = _resolve_ai_preset_context(payload, resolved_dir)
        ai_cfg = preset_ctx["ai_cfg"]
        active_preset_id = str(preset_ctx["preset_id"])
        active_preset_name = str(preset_ctx["preset_name"])
        preset_folder_name = str(preset_ctx["folder_name"])
        preset_dir: Path = preset_ctx["preset_dir"]
        base_root: Path = preset_ctx["base_root"]

        batch_size = int(ai_cfg["ai_filter_batch_size"])
        prefetch_size = config.normalize_ai_filter_prefetch_size(
            ai_cfg.get("ai_filter_prefetch_size"),
            config.DEFAULT_AI_FILTER_PREFETCH_SIZE,
        )
        filter_prompt = str(ai_cfg["ai_filter_prompt"]).strip()
        if not filter_prompt:
            raise HTTPException(status_code=400, detail="请先填写 AI 识图筛选提示词")
        error_policy = str(ai_cfg["ai_filter_error_policy"])
        skip_rejected = bool(ai_cfg["ai_filter_skip_rejected"])
        skip_passed = bool(ai_cfg["ai_filter_skip_passed"])
        skip_rejected_preset_ids = list(
            ai_cfg.get("ai_filter_skip_rejected_preset_ids") or ([active_preset_id] if active_preset_id else [])
        )
        skip_passed_preset_ids = list(
            ai_cfg.get("ai_filter_skip_passed_preset_ids") or ([active_preset_id] if active_preset_id else [])
        )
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

        if not simulate:
            preset_dir.mkdir(parents=True, exist_ok=True)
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
        ai_runtime = {
            "active_preset_id": active_preset_id,
            "active_preset_name": active_preset_name,
            "preset_folder_name": preset_folder_name,
            "preset_dir": preset_dir,
            "base_root": base_root,
            "batch_size": batch_size,
            "prefetch_size": prefetch_size,
            "filter_prompt": filter_prompt,
            "error_policy": error_policy,
            "skip_rejected": skip_rejected,
            "skip_passed": skip_passed,
            "max_images": max_images,
            "vision_override": vision_override,
            "vision_reasoning_override": vision_reasoning_override,
            "vision_params_override": vision_params_override,
            "active_model": active_model,
            "effective_vision_effort": effective_vision_effort,
            "folder_idx": folder_idx,
            "ai_idx": ai_idx,
            "tg_push_opts": {
                "enabled": bool(ai_cfg.get("ai_filter_tg_push_enabled", False)),
                "target_mode": str(ai_cfg.get("ai_filter_tg_target_mode") or "auto_preset"),
                "target_chat_id": str(ai_cfg.get("ai_filter_tg_target_chat_id") or ""),
                "target_title": str(ai_cfg.get("ai_filter_tg_target_title") or ""),
                "group_template": str(ai_cfg.get("ai_filter_tg_group_template") or config.DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE),
                "album_batch": bool(ai_cfg.get("ai_filter_tg_album_batch", True)),
                "include_source": bool(ai_cfg.get("ai_filter_tg_include_source", True)),
                "delete_local": bool(ai_cfg.get("ai_filter_tg_delete_local", False)),
                "tag_hint": " ".join(tags[:2]) if tags else "",
            },
            "helpers": {
                "MAX_THUMB_EDGE": MAX_THUMB_EDGE,
                "_detect_image_mime": _detect_image_mime,
                "_resolve_target_file_path": _resolve_target_file_path,
                "_write_atomic_bytes": _write_atomic_bytes,
                "analyze_image_with_ai_sync": analyze_image_with_ai_sync,
                "prepare_thumb_data_uri": prepare_thumb_data_uri,
                "save_tg_thumb_cache": save_tg_thumb_cache,
                "tg_thumb_safe_key": tg_thumb_safe_key,
            },
        }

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

    scan_limit: Optional[int] = None

    use_streaming = not is_ai_filter and not retry_targets and link_msg_id is None and not explicit_message_ids

    header_cmd = (
        f'telegram-dl --target "{target_label}" --media {media_type} --tags "{raw_tags_input or "ALL"}" '
        f'--limit {"ai" if is_ai_filter else ("all" if message_limit == 0 else message_limit)}'
        f'{" --ai-vision" if is_ai_filter else ""}'
        f'{" --simulate" if simulate else ""}'
    )

    async def tg_runner(stop_ev: threading.Event):
        if not tg_mgr.client or not tg_mgr.client.is_connected():
            task_manager.append_log("正在恢复 Telegram 连接...")
        client = await tg_mgr.ensure_connected()

        ai_state: Optional[Dict[str, Any]] = None
        if ai_runtime is not None:
            ai_state = {
                "enabled": True,
                "phase": "collecting",
                "model": ai_runtime["active_model"],
                "preset_id": ai_runtime["active_preset_id"],
                "preset_name": ai_runtime["active_preset_name"],
                "preset_folder": ai_runtime["preset_folder_name"],
                "batch_size": ai_runtime["batch_size"],
                "prefetch_size": ai_runtime["prefetch_size"],
                "max_images": ai_runtime["max_images"],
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
            task_manager.set_ai_filter(ai_state)
            task_manager.append_log(
                f"[AI 筛选] {ai_runtime['active_preset_name']} · {ai_runtime['active_model']} ({ai_runtime['effective_vision_effort']}) · 并发 {ai_runtime['batch_size']} · 预拉 {ai_runtime['prefetch_size']} · 目标 {ai_runtime['max_images']}",
                "info",
            )
            if not no_skip and (skip_by_name or ai_runtime["skip_passed"] or ai_runtime["skip_rejected"]):
                f_cnt = int(ai_runtime["folder_idx"].get("count") or 0)
                p_cnt = len(ai_runtime["ai_idx"]["passed_pairs"]) + len(ai_runtime["ai_idx"]["passed_ids"])
                r_cnt = len(ai_runtime["ai_idx"]["rejected_pairs"]) + len(ai_runtime["ai_idx"]["rejected_ids"])
                task_manager.append_log(
                    f"去重: 预设「{ai_runtime['active_preset_name']}」通过 {p_cnt} / 淘汰 {r_cnt} / 目录 {f_cnt}",
                    "info",
                )
            global_hist = {"total": 0, "stems": set(), "tg_keys": set(), "tg_stems": set()}
        else:
            global_hist = load_history_index()
            root_folder_media = scan_folder_media_index(resolved_dir) if (skip_by_name and not no_skip) else {"count": 0}
            if not no_skip and (use_archive or skip_by_name):
                parts_d = []
                if use_archive:
                    parts_d.append(f"历史 {global_hist['total']}")
                if skip_by_name:
                    parts_d.append(f"目录 {root_folder_media['count']}")
                task_manager.append_log(f"去重: {' / '.join(parts_d)}", "info")

        if media_type == "photos":
            tl_filter = tl_types.InputMessagesFilterPhotos()
        elif media_type == "videos":
            tl_filter = tl_types.InputMessagesFilterVideo()
        else:
            tl_filter = tl_types.InputMessagesFilterPhotoVideo()

        if is_ai_filter and ai_runtime is not None:
            limit_desc = f"AI 筛选目标 {ai_runtime['max_images']} 张"
        elif message_limit == 0:
            limit_desc = "不限数量"
        else:
            limit_desc = f"最多保存 {message_limit} 个媒体"
        collected: Dict[str, Dict[str, Any]] = {}
        album_captions: Dict[str, str] = {}
        archive_cache: Dict[Path, Tuple[Path, set]] = {}
        stems_cache: Dict[Path, set] = {}
        is_single_targeted = bool(retry_targets or link_msg_id is not None)
        saved_count = 0
        sim_hit_count = 0
        scanned_candidates = 0
        limit_logged = False
        seen_stream_keys: set = set()
        expanded_albums: set = set()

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

        def _current_done_count() -> int:
            return sim_hit_count if simulate else saved_count

        def _reached_global_limit(enforce_limit: bool = True) -> bool:
            nonlocal limit_logged
            if not enforce_limit or is_single_targeted or message_limit <= 0:
                return False
            if _current_done_count() >= message_limit:
                if not limit_logged:
                    limit_logged = True
                    task_manager.append_log(f"已达单次抓图上限（{message_limit} 个），停止继续抓取。", "info")
                return True
            return False

        async def process_and_download_msg(
            msg: Any,
            cid: str,
            ctitle: str,
            cuser: str,
            entity: Any = None,
            enforce_limit: bool = True,
        ) -> str:
            nonlocal saved_count, sim_hit_count
            if stop_ev.is_set():
                return "abort"
            if _reached_global_limit(enforce_limit):
                return "limit"

            if not retry_targets and link_msg_id is None and not _msg_in_date_range(msg):
                return "filtered"

            own_text = str(msg.message or "")
            gid = getattr(msg, "grouped_id", None)
            gkey = f"{cid}_{gid}" if gid is not None else ""
            text = own_text if own_text.strip() else (album_captions.get(gkey, "") if gkey else "")
            if not retry_targets and link_msg_id is None and not (eval_boolean_query_ast(text, tag_ast) if tag_ast else matches_tg_tags(text, tags, tag_logic)):
                return "filtered"

            kind, ext = classify_tg_media(msg)
            if not kind:
                return "filtered"
            if media_type == "photos" and kind != "photo":
                return "filtered"
            if media_type == "videos" and kind != "video":
                return "filtered"

            media_bytes_size = _get_tg_media_size(msg)
            if not retry_targets and link_msg_id is None:
                if min_size_bytes > 0 and media_bytes_size < min_size_bytes:
                    return "filtered"
                if max_size_bytes > 0 and media_bytes_size > max_size_bytes:
                    return "filtered"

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
                task_manager.append_log(f"# [去重跳过] #{mid}{f' | {murl}' if murl else ''}", "skip", "skipped")
                return "skipped"

            sender_label = str(getattr(msg, "sender_id", None) or cuser or ctitle)
            ts = int(msg.date.timestamp()) if getattr(msg, "date", None) else 0
            orig_fn = _extract_orig_filename(msg)
            fname = build_tg_filename(filename_tpl, mid, 1, ext, ctitle, sender_label, ts, orig_filename=orig_fn, media_kind=kind)
            fstem_orig = Path(fname).stem
            fstem = fstem_orig.lower()

            if check_global_hist and fstem in global_hist["tg_stems"]:
                task_manager.append_log(f"# [去重跳过] {fname}{f' | {murl}' if murl else ''}", "skip", "skipped")
                return "skipped"

            if skip_by_name and fstem in existing_stems:
                task_manager.append_log(f"# [已存在跳过] {fname}{f' | {murl}' if murl else ''}", "skip", "skipped")
                return "skipped"

            disp_out = f"{display_dir}/telegram/{config.sanitize_filename_part(ctitle)}/{fname}" if folder_mode == "chat" else f"{display_dir}/{fname}"
            if simulate:
                klabel = "照片" if kind == "photo" else "视频"
                task_manager.append_log(f"# [模拟:{klabel}] [{ctitle}] {disp_out}{f' | {murl}' if murl else ''}", "simulate", "downloaded")
                sim_hit_count += 1
                return "saved"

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
                            f"下载中 #{mid} {milestone}% ({mb_done:.1f}/{mb_tot:.1f}MB)",
                            "info",
                        )

            async def _do_download(target_msg: Any) -> None:
                try:
                    await client.download_media(target_msg, file=str(part_dest), progress_callback=progress_cb)
                except FloodWaitError as fw:
                    wait_sec = int(getattr(fw, "seconds", 0) or 0)
                    if 0 < wait_sec <= 60 and not stop_ev.is_set():
                        task_manager.append_log(f"[限流保护] Telegram 要求等待 {wait_sec} 秒后继续消息 #{mid}...", "warn")
                        await asyncio.sleep(wait_sec + 1)
                        await client.download_media(target_msg, file=str(part_dest), progress_callback=progress_cb)
                    else:
                        raise

            try:
                try:
                    await _do_download(msg)
                except FileReferenceExpiredError:
                    ref_target = entity or getattr(msg, "input_chat", None) or getattr(msg, "chat_id", None)
                    if ref_target is not None and not stop_ev.is_set():
                        refreshed = await client.get_messages(ref_target, ids=mid)
                        if refreshed:
                            await _do_download(refreshed)
                    else:
                        raise

                if stop_ev.is_set():
                    return "abort"

                if not part_dest.exists() or part_dest.stat().st_size == 0:
                    ref_target = entity or getattr(msg, "input_chat", None) or getattr(msg, "chat_id", None)
                    if ref_target is not None and not stop_ev.is_set():
                        try:
                            refreshed = await client.get_messages(ref_target, ids=mid)
                            if refreshed and classify_tg_media(refreshed)[0]:
                                await _do_download(refreshed)
                        except Exception:
                            pass

                if stop_ev.is_set():
                    return "abort"
                if not part_dest.exists() or part_dest.stat().st_size == 0:
                    task_manager.append_log(f"[警告] 消息 #{mid} 未返回有效媒体数据，跳过", "warn")
                    return "empty"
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
                task_manager.append_log(f"{disp_out}{f' | {murl}' if murl else ''}", "success", "downloaded")
                return "saved"
            except RuntimeError as rt_err:
                if str(rt_err) == "__USER_ABORT__":
                    return "abort"
                task_manager.append_log(f"[错误] 消息 #{mid} 失败 [chat:{cid}]: {rt_err}{f' | {murl}' if murl else ''}", "error", "errors")
                return "error"
            except Exception as dl_err:
                task_manager.append_log(f"[错误] 消息 #{mid} 失败 [chat:{cid}]: {dl_err}{f' | {murl}' if murl else ''}", "error", "errors")
                return "error"
            finally:
                if part_dest.exists():
                    try:
                        part_dest.unlink()
                    except Exception:
                        pass

        async def handle_stream_item(
            entity: Any,
            m: Any,
            cid: str,
            ctitle: str,
            cuser: str,
            chat_saved_counter: Dict[str, int],
            chat_quota: Optional[int],
        ) -> bool:
            nonlocal scanned_candidates
            mid = int(m.id)
            ukey = f"{cid}_{mid}"
            if ukey in seen_stream_keys:
                return not _reached_global_limit(True)

            gid = getattr(m, "grouped_id", None)
            if tags and gid is not None:
                gkey = f"{cid}_{gid}"
                mtxt = str(m.message or "").strip()
                if mtxt and gkey not in album_captions:
                    album_captions[gkey] = mtxt
                if gkey not in expanded_albums:
                    expanded_albums.add(gkey)
                    album_msgs: List[Any] = [m]
                    cand_ids = [mid + d for d in range(-9, 10) if d != 0 and mid + d > 0 and f"{cid}_{mid + d}" not in seen_stream_keys]
                    if cand_ids and entity is not None and not stop_ev.is_set():
                        try:
                            sibs = await client.get_messages(entity, ids=cand_ids)
                            sib_list = sibs if isinstance(sibs, list) else ([sibs] if sibs else [])
                            for sib in sib_list:
                                if not sib or getattr(sib, "grouped_id", None) != gid:
                                    continue
                                album_msgs.append(sib)
                                stxt = str(sib.message or "").strip()
                                if stxt and gkey not in album_captions:
                                    album_captions[gkey] = stxt
                        except Exception:
                            pass
                    album_msgs.sort(key=lambda x: int(x.id), reverse=True)
                    for am in album_msgs:
                        if stop_ev.is_set() or _reached_global_limit(True):
                            return False
                        if chat_quota is not None and chat_saved_counter["n"] >= chat_quota:
                            return False
                        akey = f"{cid}_{int(am.id)}"
                        if akey in seen_stream_keys:
                            continue
                        seen_stream_keys.add(akey)
                        scanned_candidates += 1
                        res = await process_and_download_msg(am, cid, ctitle, cuser, entity=entity, enforce_limit=True)
                        if res == "abort":
                            return False
                        if res == "saved":
                            chat_saved_counter["n"] += 1
                        if _reached_global_limit(True):
                            return False
                        if chat_quota is not None and chat_saved_counter["n"] >= chat_quota:
                            return False
                    return True

            seen_stream_keys.add(ukey)
            scanned_candidates += 1
            res = await process_and_download_msg(m, cid, ctitle, cuser, entity=entity, enforce_limit=True)
            if res == "abort":
                return False
            if res == "saved":
                chat_saved_counter["n"] += 1
            if _reached_global_limit(True):
                return False
            if chat_quota is not None and chat_saved_counter["n"] >= chat_quota:
                return False
            return True

        async def stream_entity(
            entity: Any,
            chat_id_str: str,
            chat_title: str,
            chat_username: str,
            chat_quota: Optional[int] = None,
        ) -> None:
            chat_saved_counter = {"n": 0}
            if tags:
                queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                for q in queries:
                    if stop_ev.is_set() or _reached_global_limit(True):
                        break
                    if chat_quota is not None and chat_saved_counter["n"] >= chat_quota:
                        break
                    async for m in client.iter_messages(entity, limit=None, search=q, filter=tl_filter):
                        if stop_ev.is_set() or _reached_global_limit(True):
                            break
                        mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                        if until_ts and mts and mts > until_ts:
                            continue
                        if since_ts and mts and mts < since_ts:
                            break
                        should_continue = await handle_stream_item(
                            entity,
                            m,
                            chat_id_str,
                            chat_title,
                            chat_username,
                            chat_saved_counter,
                            chat_quota,
                        )
                        if not should_continue:
                            break
            else:
                async for m in client.iter_messages(entity, limit=None, filter=tl_filter):
                    if stop_ev.is_set() or _reached_global_limit(True):
                        break
                    if chat_quota is not None and chat_saved_counter["n"] >= chat_quota:
                        break
                    mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                    if until_ts and mts and mts > until_ts:
                        continue
                    if since_ts and mts and mts < since_ts:
                        break
                    should_continue = await handle_stream_item(
                        entity,
                        m,
                        chat_id_str,
                        chat_title,
                        chat_username,
                        chat_saved_counter,
                        chat_quota,
                    )
                    if not should_continue:
                        break

        if use_streaming:
            if source_mode == "dialog" and dialog_scope == "all_chats":
                if tags:
                    queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                    task_manager.append_log(
                        f"TG 全局流式检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}，边拉边下）"
                    )
                    global_counter = {"n": 0}
                    for q in queries:
                        if stop_ev.is_set() or _reached_global_limit(True):
                            break
                        async for m in client.iter_messages(None, limit=None, search=q, filter=tl_filter):
                            if stop_ev.is_set() or _reached_global_limit(True):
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
                            if chat_obj is not None and not tg_mgr.is_min_entity(chat_obj):
                                tg_mgr._persist_resolved_entity(chat_obj, cid)
                                peer_ent = getattr(m, "input_chat", None) or chat_obj
                            else:
                                peer_ent = tg_mgr.entity_map.get(cid)
                                if peer_ent is None:
                                    try:
                                        peer_ent = await tg_mgr.resolve_peer_entity(cid, client=client)
                                    except Exception:
                                        peer_ent = getattr(m, "input_chat", None)
                            should_continue = await handle_stream_item(
                                peer_ent,
                                m,
                                cid,
                                ctitle,
                                cuser,
                                global_counter,
                                None,
                            )
                            if not should_continue:
                                break
                else:
                    task_manager.append_log(f"遍历 {len(target_dialog_ids)} 个群组/频道（{limit_desc}，边拉边下）")
                    for idx_d, did in enumerate(target_dialog_ids):
                        if stop_ev.is_set() or _reached_global_limit(True):
                            break
                        rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                        rem_quota = max(1, math.ceil((message_limit - _current_done_count()) / rem_dialogs)) if message_limit > 0 else None
                        dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                        ent = await tg_mgr.resolve_peer_entity(did, client=client)
                        await stream_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem_quota)
            elif source_mode == "dialog" and dialog_scope in ("folder", "multi"):
                task_manager.append_log(f"检索 {target_label}（{len(target_dialog_ids)} 个对话 · {limit_desc}，边拉边下）")
                for idx_d, did in enumerate(target_dialog_ids):
                    if stop_ev.is_set() or _reached_global_limit(True):
                        break
                    rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                    rem_quota = max(1, math.ceil((message_limit - _current_done_count()) / rem_dialogs)) if message_limit > 0 else None
                    dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                    try:
                        ent = await tg_mgr.resolve_peer_entity(did, client=client)
                        await stream_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem_quota)
                    except Exception as exc:
                        task_manager.append_log(f"[警告] 读取「{dlg['title'] if dlg else did}」失败: {exc}", "warn")
            else:
                task_manager.append_log(f"目标对话: {target_label}")
                ent = await tg_mgr.resolve_peer_entity(target_query, client=client)
                cid = tg_mgr._extract_peer_id_safe(ent) or str(getattr(ent, "id", target_query))
                ctitle = str(getattr(ent, "title", None) or getattr(ent, "username", None) or target_label)
                cuser = str(getattr(ent, "username", None) or "")
                if tags:
                    task_manager.append_log(
                        f"正在流式检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}，边拉边下）..."
                    )
                else:
                    task_manager.append_log(f"流式抓取「{ctitle}」媒体（{limit_desc}，边拉边下）...")
                await stream_entity(ent, cid, ctitle, cuser, None)

            if not stop_ev.is_set():
                task_manager.append_log(
                    f"TG 完成: 检查 {scanned_candidates} · 保存 {saved_count}",
                    "info",
                )
            return

        if is_ai_filter and ai_runtime is not None and ai_state is not None:
            h = ai_runtime["helpers"]
            preset_dir = ai_runtime["preset_dir"]
            base_root = ai_runtime["base_root"]
            active_preset_id = ai_runtime["active_preset_id"]
            active_preset_name = ai_runtime["active_preset_name"]
            preset_folder_name = ai_runtime["preset_folder_name"]
            batch_size = ai_runtime["batch_size"]
            prefetch_size = ai_runtime["prefetch_size"]
            filter_prompt = ai_runtime["filter_prompt"]
            error_policy = ai_runtime["error_policy"]
            skip_passed = ai_runtime["skip_passed"]
            skip_rejected = ai_runtime["skip_rejected"]
            max_images = ai_runtime["max_images"]
            active_model = ai_runtime["active_model"]
            vision_override = ai_runtime["vision_override"]
            vision_reasoning_override = ai_runtime["vision_reasoning_override"]
            vision_params_override = ai_runtime["vision_params_override"]
            ai_idx = ai_runtime["ai_idx"]

            cand_queue: asyncio.Queue[Optional[Dict[str, Any]]] = asyncio.Queue(
                maxsize=max(prefetch_size * 2, batch_size * 4, 150)
            )
            producer_done_ev = asyncio.Event()
            ready_ev = asyncio.Event()
            target_reached_ev = asyncio.Event()

            seen_cand_keys: set = set()
            expanded_ai_albums: set = set()
            dir_stems_cache: Dict[Path, set] = {}
            sim_candidates: List[Dict[str, Any]] = []
            sim_cap = min(max(prefetch_size, 40), max_images * 2)
            last_prefetch_log_ts = time.monotonic()

            def _should_stop_fetch() -> bool:
                return bool(
                    stop_ev.is_set()
                    or target_reached_ev.is_set()
                    or (simulate and len(sim_candidates) >= sim_cap)
                )

            async def _tg_rpc(coro_factory: Callable[[], Any], op_label: str = "读取对话") -> Any:
                attempts = 0
                while not stop_ev.is_set():
                    attempts += 1
                    try:
                        return await asyncio.wait_for(coro_factory(), timeout=25.0)
                    except FloodWaitError as fw:
                        wait_sec = int(getattr(fw, "seconds", 0) or 0)
                        if attempts <= 3 and 0 < wait_sec <= 120:
                            task_manager.append_log(
                                f"[TG 限流] {op_label}等待 {wait_sec + 1}s...",
                                "warn",
                            )
                            ok = await _sleep_interruptible(wait_sec + 1, stop_ev)
                            if not ok:
                                raise RuntimeError("任务已停止")
                            continue
                        raise
                    except Exception as exc:
                        wait_sec = int(getattr(exc, "seconds", 0) or 0)
                        if wait_sec > 0 and "FLOOD" in str(exc).upper() and attempts <= 3 and wait_sec <= 120:
                            task_manager.append_log(
                                f"[TG 限流] {op_label}等待 {wait_sec + 1}s...",
                                "warn",
                            )
                            ok = await _sleep_interruptible(wait_sec + 1, stop_ev)
                            if not ok:
                                raise RuntimeError("任务已停止")
                            continue
                        raise
                raise RuntimeError("任务已停止")

            async def _try_enqueue_msg(
                msg: Any,
                cid: str,
                ctitle: str,
                cuser: str,
                entity: Any = None,
            ) -> bool:
                nonlocal last_prefetch_log_ts
                if _should_stop_fetch():
                    return False
                if not msg or getattr(msg, "id", None) is None:
                    return True
                mid = int(msg.id)
                akey = f"{cid}_{mid}"
                if akey in seen_cand_keys:
                    return True
                seen_cand_keys.add(akey)

                if not retry_targets and link_msg_id is None and not _msg_in_date_range(msg):
                    return True

                own_text = str(getattr(msg, "message", None) or "")
                gid = getattr(msg, "grouped_id", None)
                gkey = f"{cid}_{gid}" if gid is not None else ""
                if own_text.strip() and gkey and gkey not in album_captions:
                    album_captions[gkey] = own_text.strip()
                text = own_text if own_text.strip() else (album_captions.get(gkey, "") if gkey else "")
                if not retry_targets and link_msg_id is None and not (
                    eval_boolean_query_ast(text, tag_ast) if tag_ast else matches_tg_tags(text, tags, tag_logic)
                ):
                    return True

                kind, ext = classify_tg_media(msg)
                if not kind:
                    return True

                media_bytes_size = _get_tg_media_size(msg)
                if not retry_targets and link_msg_id is None:
                    if min_size_bytes > 0 and media_bytes_size < min_size_bytes:
                        return True
                    if max_size_bytes > 0 and media_bytes_size > max_size_bytes:
                        return True

                ai_state["total_candidates"] += 1
                if kind != "photo":
                    ai_state["videos_filtered"] += 1
                    task_manager.set_ai_filter(ai_state)
                    return True

                pair_key = f"tg:{akey}"
                murl = build_tg_msg_link(cuser, cid, mid)
                orig_uri = f"tg://{cid}/{mid}"
                clean_author = config.sanitize_filename_part(ctitle) or cid
                sender_label = str(getattr(msg, "sender_id", None) or cuser or ctitle)
                ts = int(msg.date.timestamp()) if getattr(msg, "date", None) else 0
                orig_fn = _extract_orig_filename(msg)
                fname = build_tg_filename(filename_tpl, mid, 1, ext, ctitle, sender_label, ts, orig_filename=orig_fn, media_kind="photo")
                fstem_orig = Path(fname).stem
                fstem = fstem_orig.lower()

                target_save_dir = (preset_dir / clean_author) if folder_mode == "chat" else preset_dir
                if target_save_dir not in dir_stems_cache:
                    dir_stems_cache[target_save_dir] = scan_existing_stems(target_save_dir) if (skip_by_name and not no_skip) else set()
                dir_stems = dir_stems_cache[target_save_dir]

                is_dup = False
                if not no_skip:
                    if skip_by_name and fstem and fstem in dir_stems:
                        is_dup = True
                    elif skip_passed and pair_key in ai_idx["passed_pairs"]:
                        is_dup = True
                    elif skip_rejected and pair_key in ai_idx["rejected_pairs"]:
                        is_dup = True

                if is_dup:
                    ai_state["dedup_skipped"] += 1
                    if not ready_ev.is_set() and time.monotonic() - last_prefetch_log_ts >= 3.5:
                        last_prefetch_log_ts = time.monotonic()
                        task_manager.append_log(
                            f"预拉候选中... 已入队 {ai_state['queued_images']}/{prefetch_size}（已过滤重复 {ai_state['dedup_skipped']}）",
                            "info",
                        )
                    task_manager.set_ai_filter(ai_state)
                    return True

                safe_thumb_key = h["tg_thumb_safe_key"](cid, mid)
                thumb_uri = f"tg-thumb://{safe_thumb_key}.jpg"
                cand = {
                    "msg": msg,
                    "entity": entity,
                    "cid": cid,
                    "mid": mid,
                    "akey": akey,
                    "pair_key": pair_key,
                    "author": clean_author,
                    "chat_title": ctitle,
                    "chat_username": cuser,
                    "filename": fname,
                    "fstem_orig": fstem_orig,
                    "fstem": fstem,
                    "ts": ts,
                    "text": text,
                    "media_url": murl or orig_uri,
                    "thumb_url": thumb_uri,
                    "safe_thumb_key": safe_thumb_key,
                    "orig_url": orig_uri,
                    "source_url": murl,
                    "meta": {
                        "platform": "telegram",
                        "author_name": ctitle,
                        "content": text,
                    },
                }

                if simulate:
                    sim_candidates.append(cand)
                    ai_state["queued_images"] = len(sim_candidates)
                    task_manager.set_ai_filter(ai_state)
                    if len(sim_candidates) >= prefetch_size or len(sim_candidates) >= sim_cap:
                        ready_ev.set()
                    return len(sim_candidates) < sim_cap

                while not _should_stop_fetch():
                    try:
                        await asyncio.wait_for(cand_queue.put(cand), timeout=0.35)
                        break
                    except asyncio.TimeoutError:
                        continue

                if _should_stop_fetch():
                    return False

                ai_state["queued_images"] += 1
                task_manager.set_ai_filter(ai_state)
                if not ready_ev.is_set():
                    if ai_state["queued_images"] >= prefetch_size:
                        ready_ev.set()
                        task_manager.append_log(
                            f"[AI 开筛] 已预拉 {ai_state['queued_images']} 张，启动 {batch_size} 并发识图（后台继续预拉）",
                            "info",
                        )
                    elif time.monotonic() - last_prefetch_log_ts >= 3.5:
                        last_prefetch_log_ts = time.monotonic()
                        task_manager.append_log(
                            f"预拉候选中... 已入队 {ai_state['queued_images']}/{prefetch_size}（已过滤重复 {ai_state['dedup_skipped']}）",
                            "info",
                        )
                return True

            async def _expand_album_if_needed(
                entity: Any,
                anchor_msg: Any,
                cid: str,
                ctitle: str,
                cuser: str,
            ) -> bool:
                if _should_stop_fetch():
                    return False
                gid = getattr(anchor_msg, "grouped_id", None)
                if not tags or gid is None:
                    return True
                gkey = f"{cid}_{gid}"
                mtxt = str(getattr(anchor_msg, "message", None) or "").strip()
                if mtxt and gkey not in album_captions:
                    album_captions[gkey] = mtxt
                if gkey in expanded_ai_albums:
                    return True
                expanded_ai_albums.add(gkey)
                mid = int(anchor_msg.id)
                cand_ids = [
                    mid + d
                    for d in range(-9, 10)
                    if d != 0 and mid + d > 0 and f"{cid}_{mid + d}" not in seen_cand_keys
                ]
                if not cand_ids or entity is None:
                    return True
                try:
                    sibs = await _tg_rpc(lambda: client.get_messages(entity, ids=cand_ids), "拉取相册成员")
                    sib_list = sibs if isinstance(sibs, list) else ([sibs] if sibs else [])
                    sib_hits = [s for s in sib_list if s and getattr(s, "grouped_id", None) == gid]
                    sib_hits.sort(key=lambda x: int(x.id), reverse=True)
                    for sib in sib_hits:
                        stxt = str(getattr(sib, "message", None) or "").strip()
                        if stxt and gkey not in album_captions:
                            album_captions[gkey] = stxt
                    for sib in sib_hits:
                        if not await _try_enqueue_msg(sib, cid, ctitle, cuser, entity=entity):
                            return False
                except Exception:
                    pass
                return True

            async def _fetch_exact_to_queue(
                entity: Any,
                cid: str,
                ctitle: str,
                cuser: str,
                msg_ids: List[int],
                include_album: bool = True,
            ) -> None:
                clean_ids = sorted({int(x) for x in msg_ids if int(x) > 0}, reverse=True)
                for i in range(0, len(clean_ids), 100):
                    if _should_stop_fetch():
                        break
                    chunk_ids = clean_ids[i : i + 100]
                    batch = await _tg_rpc(lambda cids=chunk_ids: client.get_messages(entity, ids=cids), "拉取指定消息")
                    msg_list = batch if isinstance(batch, list) else ([batch] if batch else [])
                    for m in msg_list:
                        if not m or _should_stop_fetch():
                            continue
                        if not await _try_enqueue_msg(m, cid, ctitle, cuser, entity=entity):
                            return
                        gid = getattr(m, "grouped_id", None)
                        if include_album and gid is not None:
                            gkey = f"{cid}_{gid}"
                            if gkey not in expanded_ai_albums:
                                expanded_ai_albums.add(gkey)
                                mid_m = int(m.id)
                                c_ids = [
                                    mid_m + d
                                    for d in range(-9, 10)
                                    if d != 0 and mid_m + d > 0 and f"{cid}_{mid_m + d}" not in seen_cand_keys
                                ]
                                if c_ids:
                                    try:
                                        sibs = await _tg_rpc(lambda sc=c_ids: client.get_messages(entity, ids=sc), "拉取相册成员")
                                        s_list = sibs if isinstance(sibs, list) else ([sibs] if sibs else [])
                                        for s in sorted(
                                            [x for x in s_list if x and getattr(x, "grouped_id", None) == gid],
                                            key=lambda x: int(x.id),
                                            reverse=True,
                                        ):
                                            stxt = str(getattr(s, "message", None) or "").strip()
                                            if stxt and gkey not in album_captions:
                                                album_captions[gkey] = stxt
                                            if not await _try_enqueue_msg(s, cid, ctitle, cuser, entity=entity):
                                                return
                                    except Exception:
                                        pass

            async def _run_round_robin_dialogs(dialog_ids: List[str]) -> None:
                PAGE_SIZE = 35
                queries = (
                    (tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)]))
                    if tags
                    else [None]
                )
                until_dt = datetime.fromtimestamp(until_ts, tz=timezone.utc) if until_ts else None
                dlg_lookup = {d["id"]: d for d in tg_mgr.dialogs}
                queue_rr = deque(
                    {
                        "did": did,
                        "entity": None,
                        "title": (dlg_lookup[did]["title"] if did in dlg_lookup else did),
                        "user": (dlg_lookup[did].get("username", "") if did in dlg_lookup else ""),
                        "q_idx": 0,
                        "offset_id": 0,
                    }
                    for did in dialog_ids
                )

                while queue_rr and not _should_stop_fetch():
                    st_d = queue_rr.popleft()
                    did = st_d["did"]
                    if st_d["entity"] is None:
                        try:
                            ent = await _tg_rpc(lambda d_id=did: tg_mgr.resolve_peer_entity(d_id, client=client), f"解析「{st_d['title']}」")
                            st_d["entity"] = ent
                            st_d["title"] = str(getattr(ent, "title", None) or getattr(ent, "username", None) or st_d["title"])
                            st_d["user"] = str(getattr(ent, "username", None) or st_d["user"] or "")
                        except Exception as exc:
                            task_manager.append_log(f"[警告] 读取「{st_d['title']}」失败: {exc}", "warn")
                            continue

                    if st_d["q_idx"] >= len(queries):
                        continue

                    q_val = queries[st_d["q_idx"]]
                    prev_off = st_d["offset_id"]
                    kwargs: Dict[str, Any] = {
                        "limit": PAGE_SIZE,
                        "filter": tl_filter,
                    }
                    if prev_off > 0:
                        kwargs["offset_id"] = prev_off
                    elif until_dt is not None:
                        kwargs["offset_date"] = until_dt
                    if q_val:
                        kwargs["search"] = q_val

                    try:
                        msgs = await _tg_rpc(
                            lambda e=st_d["entity"], kw=kwargs: client.get_messages(e, **kw),
                            f"读取「{st_d['title']}」",
                        )
                    except Exception as exc:
                        task_manager.append_log(f"[警告] 读取「{st_d['title']}」失败: {exc}", "warn")
                        continue

                    msg_list = list(msgs) if msgs else []
                    if not msg_list:
                        st_d["q_idx"] += 1
                        st_d["offset_id"] = 0
                        if st_d["q_idx"] < len(queries):
                            queue_rr.append(st_d)
                        continue

                    hit_since_limit = False
                    last_mid = prev_off
                    for m in msg_list:
                        if _should_stop_fetch():
                            break
                        last_mid = int(m.id)
                        mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                        if until_ts and mts and mts > until_ts:
                            continue
                        if since_ts and mts and mts < since_ts:
                            hit_since_limit = True
                            if not q_val:
                                break
                            continue
                        if not await _try_enqueue_msg(m, did, st_d["title"], st_d["user"], entity=st_d["entity"]):
                            break
                        if q_val and getattr(m, "grouped_id", None) is not None:
                            if not await _expand_album_if_needed(st_d["entity"], m, did, st_d["title"], st_d["user"]):
                                break

                    if _should_stop_fetch():
                        break

                    if hit_since_limit or (prev_off > 0 and last_mid >= prev_off) or len(msg_list) < PAGE_SIZE:
                        st_d["q_idx"] += 1
                        st_d["offset_id"] = 0
                        if st_d["q_idx"] < len(queries):
                            queue_rr.append(st_d)
                    else:
                        st_d["offset_id"] = last_mid
                        queue_rr.append(st_d)

            async def _ai_tg_producer() -> None:
                try:
                    if retry_targets:
                        by_chat_retry: Dict[str, List[int]] = {}
                        for rt_cid, rt_mid in retry_targets:
                            by_chat_retry.setdefault(rt_cid, []).append(rt_mid)
                        task_manager.append_log(f"拉取 {len(retry_targets)} 条重试消息...")
                        for cid, mids in by_chat_retry.items():
                            if _should_stop_fetch():
                                break
                            dlg = next((d for d in tg_mgr.dialogs if d["id"] == cid), None)
                            try:
                                ent = await _tg_rpc(lambda c_id=cid: tg_mgr.resolve_peer_entity(c_id, client=client), f"解析对话 {cid}")
                                ctitle = str(getattr(ent, "title", None) or (dlg["title"] if dlg else "") or getattr(ent, "username", None) or cid)
                                cuser = str(getattr(ent, "username", None) or (dlg.get("username", "") if dlg else "") or "")
                                await _fetch_exact_to_queue(ent, cid, ctitle, cuser, mids, include_album=False)
                            except Exception as exc:
                                task_manager.append_log(f"[警告] 读取重试消息失败 [chat:{cid}]: {exc}", "warn")
                    elif source_mode == "dialog" and dialog_scope == "all_chats":
                        if tags:
                            queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                            task_manager.append_log(
                                f"TG 全局检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}，预拉 {prefetch_size}）"
                            )
                            for q in queries:
                                if _should_stop_fetch():
                                    break
                                it = client.iter_messages(None, limit=None, search=q, filter=tl_filter)
                                while not _should_stop_fetch():
                                    try:
                                        m = await asyncio.wait_for(it.__anext__(), timeout=25.0)
                                    except StopAsyncIteration:
                                        break
                                    except FloodWaitError as fw:
                                        wait_sec = int(getattr(fw, "seconds", 0) or 0)
                                        if 0 < wait_sec <= 120:
                                            task_manager.append_log(f"[TG 限流] 全局检索等待 {wait_sec + 1}s...", "warn")
                                            if not await _sleep_interruptible(wait_sec + 1, stop_ev):
                                                break
                                            continue
                                        raise
                                    except asyncio.TimeoutError:
                                        task_manager.append_log("[警告] 全局检索单页超时（25s），结束当前关键词", "warn")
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
                                    if chat_obj is not None and not tg_mgr.is_min_entity(chat_obj):
                                        tg_mgr._persist_resolved_entity(chat_obj, cid)
                                        peer_ent = getattr(m, "input_chat", None) or chat_obj
                                    else:
                                        peer_ent = tg_mgr.entity_map.get(cid)
                                        if peer_ent is None:
                                            try:
                                                peer_ent = await _tg_rpc(lambda c_id=cid: tg_mgr.resolve_peer_entity(c_id, client=client), f"解析对话 {cid}")
                                            except Exception:
                                                peer_ent = getattr(m, "input_chat", None)
                                    if not await _try_enqueue_msg(m, cid, ctitle, cuser, entity=peer_ent):
                                        break
                                    if getattr(m, "grouped_id", None) is not None and peer_ent:
                                        if not await _expand_album_if_needed(peer_ent, m, cid, ctitle, cuser):
                                            break
                        else:
                            task_manager.append_log(f"轮询 {len(target_dialog_ids)} 个群组/频道（{limit_desc}，预拉 {prefetch_size}）")
                            await _run_round_robin_dialogs(target_dialog_ids)
                    elif source_mode == "dialog" and dialog_scope in ("folder", "multi"):
                        task_manager.append_log(f"轮询 {target_label}（{len(target_dialog_ids)} 个对话 · {limit_desc}，预拉 {prefetch_size}）")
                        await _run_round_robin_dialogs(target_dialog_ids)
                    else:
                        task_manager.append_log(f"目标对话: {target_label}")
                        ent = await _tg_rpc(lambda: tg_mgr.resolve_peer_entity(target_query, client=client), f"解析「{target_label}」")
                        cid = tg_mgr._extract_peer_id_safe(ent) or str(getattr(ent, "id", target_query))
                        ctitle = str(getattr(ent, "title", None) or getattr(ent, "username", None) or target_label)
                        cuser = str(getattr(ent, "username", None) or "")
                        if explicit_message_ids:
                            task_manager.append_log(f"拉取 {len(explicit_message_ids)} 条指定消息...")
                            await _fetch_exact_to_queue(ent, cid, ctitle, cuser, explicit_message_ids, include_album=False)
                        elif source_mode == "link" and link_msg_id is not None:
                            task_manager.append_log(f"拉取消息 #{link_msg_id}{'（单条）' if link_single_only else '（含相册）'}")
                            await _fetch_exact_to_queue(ent, cid, ctitle, cuser, [link_msg_id], include_album=not link_single_only)
                        else:
                            if tags:
                                task_manager.append_log(
                                    f"检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}，预拉 {prefetch_size}）"
                                )
                            else:
                                task_manager.append_log(f"拉取「{ctitle}」媒体（{limit_desc}，预拉 {prefetch_size}）")
                            queries = (
                                (tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)]))
                                if tags
                                else [None]
                            )
                            until_dt = datetime.fromtimestamp(until_ts, tz=timezone.utc) if until_ts else None
                            for q_val in queries:
                                if _should_stop_fetch():
                                    break
                                off_id = 0
                                while not _should_stop_fetch():
                                    kw: Dict[str, Any] = {"limit": 35, "filter": tl_filter}
                                    if off_id > 0:
                                        kw["offset_id"] = off_id
                                    elif until_dt is not None:
                                        kw["offset_date"] = until_dt
                                    if q_val:
                                        kw["search"] = q_val
                                    msgs = await _tg_rpc(lambda k=kw: client.get_messages(ent, **k), f"读取「{ctitle}」")
                                    msg_list = list(msgs) if msgs else []
                                    if not msg_list:
                                        break
                                    prev_off = off_id
                                    hit_since = False
                                    for m in msg_list:
                                        if _should_stop_fetch():
                                            break
                                        off_id = int(m.id)
                                        mts = int(m.date.timestamp()) if getattr(m, "date", None) else 0
                                        if until_ts and mts and mts > until_ts:
                                            continue
                                        if since_ts and mts and mts < since_ts:
                                            hit_since = True
                                            if not q_val:
                                                break
                                            continue
                                        if not await _try_enqueue_msg(m, cid, ctitle, cuser, entity=ent):
                                            break
                                        if q_val and getattr(m, "grouped_id", None) is not None:
                                            if not await _expand_album_if_needed(ent, m, cid, ctitle, cuser):
                                                break
                                    if hit_since or (prev_off > 0 and off_id >= prev_off) or len(msg_list) < 35:
                                        break
                except Exception as prod_exc:
                    if not stop_ev.is_set() and not target_reached_ev.is_set():
                        task_manager.append_log(f"[警告] TG 候选拉取中断: {prod_exc}", "warn")
                finally:
                    ai_state["fetch_done"] = True
                    producer_done_ev.set()
                    ready_ev.set()
                    task_manager.set_ai_filter(ai_state)
                    if not simulate:
                        for _ in range(batch_size):
                            while True:
                                try:
                                    cand_queue.put_nowait(None)
                                    break
                                except asyncio.QueueFull:
                                    if stop_ev.is_set() or target_reached_ev.is_set():
                                        break
                                    await asyncio.sleep(0.05)

            producer_task = asyncio.create_task(_ai_tg_producer())
            while not ready_ev.is_set() and not stop_ev.is_set():
                try:
                    await asyncio.wait_for(ready_ev.wait(), timeout=0.25)
                except asyncio.TimeoutError:
                    continue

            if stop_ev.is_set():
                if not producer_task.done():
                    producer_task.cancel()
                await asyncio.gather(producer_task, return_exceptions=True)
                return

            if simulate:
                if not producer_task.done():
                    await asyncio.gather(producer_task, return_exceptions=True)
                ai_state["phase"] = "done"
                task_manager.set_ai_filter(ai_state)
                if not sim_candidates:
                    task_manager.append_log("[AI 筛选] 未找到符合条件的候选图片", "info")
                    return
                for c in sim_candidates[:30]:
                    task_manager.append_log(
                        f"# [模拟送审] {c['filename']} -> {preset_folder_name}/ | {c['source_url'] or c['orig_url']}",
                        "simulate",
                        "downloaded",
                    )
                if len(sim_candidates) > 30:
                    task_manager.append_log(f"... 以及其余 {len(sim_candidates) - 30} 张待送审缩略图（模拟模式未调用视觉 API）。", "info")
                push_opts = ai_runtime.get("tg_push_opts") or {}
                if push_opts.get("enabled"):
                    preview_label = describe_ai_tg_target_preview(
                        preset_id=active_preset_id,
                        preset_name=active_preset_name,
                        opts=push_opts,
                    )
                    task_manager.append_log(
                        f"[试跑预览] {preview_label}（转发优先，禁转发自动上传；预计同步通过图片）",
                        "simulate",
                    )
                return

            if producer_done_ev.is_set() and cand_queue.empty():
                await asyncio.gather(producer_task, return_exceptions=True)
                ai_state["phase"] = "done"
                task_manager.set_ai_filter(ai_state)
                extra_s = []
                if ai_state["videos_filtered"] > 0:
                    extra_s.append(f"过滤视频 {ai_state['videos_filtered']}")
                if ai_state["dedup_skipped"] > 0:
                    extra_s.append(f"去重跳过 {ai_state['dedup_skipped']}")
                note = f"（{' / '.join(extra_s)}）" if extra_s else ""
                task_manager.append_log(f"[AI 筛选] 无新增待审图片{note}", "info")
                return

            if producer_done_ev.is_set() and ai_state["queued_images"] < prefetch_size and ai_state["queued_images"] > 0:
                task_manager.append_log(
                    f"[AI 开筛] 共 {ai_state['queued_images']} 张候选，启动 {batch_size} 并发识图",
                    "info",
                )

            async def _tg_dl_bytes(msg_obj: Any, thumb_opt: Any = None) -> bytes:
                kwargs: Dict[str, Any] = {"file": bytes}
                if thumb_opt is not None:
                    kwargs["thumb"] = thumb_opt
                attempts = 0
                while not stop_ev.is_set():
                    attempts += 1
                    try:
                        data = await asyncio.wait_for(client.download_media(msg_obj, **kwargs), timeout=45.0)
                        return bytes(data) if isinstance(data, (bytes, bytearray)) else b""
                    except FloodWaitError as fw:
                        wait_sec = int(getattr(fw, "seconds", 0) or 0)
                        if attempts <= 2 and 0 < wait_sec <= 120:
                            task_manager.append_log(f"[TG 限流] 下载媒体等待 {wait_sec + 1}s...", "warn")
                            if not await _sleep_interruptible(wait_sec + 1, stop_ev):
                                raise RuntimeError("任务已停止")
                            continue
                        raise
                raise RuntimeError("任务已停止")

            async def _fetch_tg_thumb_bytes(msg_obj: Any) -> bytes:
                if getattr(msg_obj, "photo", None):
                    for t_size in ("x", "m"):
                        try:
                            b = await _tg_dl_bytes(msg_obj, thumb_opt=t_size)
                            if b:
                                return b
                        except Exception:
                            pass
                elif getattr(msg_obj, "document", None) and getattr(msg_obj.document, "thumbs", None):
                    try:
                        b = await _tg_dl_bytes(msg_obj, thumb_opt=-1)
                        if b:
                            return b
                    except Exception:
                        pass
                return await _tg_dl_bytes(msg_obj, thumb_opt=None)

            recent_items: List[Dict[str, Any]] = []

            def _push_recent(entry: Dict[str, Any]) -> None:
                recent_items.append(entry)
                if len(recent_items) > 80:
                    del recent_items[:-80]
                ai_state["recent_items"] = list(recent_items)

            tg_dl_sem = asyncio.Semaphore(3)

            async def _recognize_one(cand: Dict[str, Any]) -> Dict[str, Any]:
                if stop_ev.is_set():
                    return {"cand": cand, "status": "stopped"}
                try:
                    async with tg_dl_sem:
                        raw_bytes = await _fetch_tg_thumb_bytes(cand["msg"])
                    if not raw_bytes:
                        raise RuntimeError("Telegram 未返回缩略图数据")
                    data_uri, _ = await asyncio.to_thread(
                        h["prepare_thumb_data_uri"],
                        raw_bytes,
                        "",
                        h["MAX_THUMB_EDGE"],
                    )
                    if "," in data_uri:
                        try:
                            compact_bytes = base64.b64decode(data_uri.split(",", 1)[1])
                            saved_uri = await asyncio.to_thread(h["save_tg_thumb_cache"], cand["safe_thumb_key"], compact_bytes)
                            if saved_uri:
                                cand["thumb_url"] = saved_uri
                        except Exception:
                            pass
                    ai_res = await asyncio.to_thread(
                        h["analyze_image_with_ai_sync"],
                        data_uri,
                        filter_prompt,
                        cand["meta"],
                        vision_model_override=vision_override,
                        vision_reasoning_override=vision_reasoning_override,
                        vision_params_override=vision_params_override,
                    )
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

            ai_state["phase"] = "filtering"
            task_manager.set_ai_filter(ai_state)

            downloaded_count = 0
            in_flight_clean = 0
            quota_lock = asyncio.Lock()
            tg_send_lock = asyncio.Lock()

            push_opts = ai_runtime.get("tg_push_opts") or {}
            tg_push_enabled = bool(push_opts.get("enabled"))
            tg_album_batch = bool(push_opts.get("album_batch", True))
            pending_tg_deliveries: List[Dict[str, Any]] = []
            tg_target_info: Optional[Dict[str, Any]] = None
            tg_sent_total = 0
            tg_skipped_dup = 0
            tg_failed_total = 0
            tg_deleted_local = 0
            tg_push_aborted = False

            async def _send_tg_items_locked(items_to_send: List[Dict[str, Any]], suppress_success_log: bool = False) -> Optional[Dict[str, Any]]:
                nonlocal tg_target_info, tg_sent_total, tg_skipped_dup, tg_failed_total, tg_deleted_local, tg_push_aborted
                if not tg_push_enabled or tg_push_aborted or not items_to_send:
                    return None
                async with tg_send_lock:
                    if tg_push_aborted:
                        return None
                    try:
                        if tg_target_info is None:
                            tg_target_info = await ensure_ai_tg_target_entity(
                                client,
                                preset_id=active_preset_id,
                                preset_name=active_preset_name,
                                opts=push_opts,
                                log_cb=lambda m, lvl="info": task_manager.append_log(m, lvl),
                            )
                        summary = await deliver_ai_items_to_tg(
                            client,
                            items=items_to_send,
                            target_info=tg_target_info,
                            opts=push_opts,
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

            dl_queue: asyncio.Queue[Optional[Tuple[Dict[str, Any], bool, str, str]]] = asyncio.Queue(
                maxsize=max(16, batch_size * 3)
            )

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
                        if stop_ev.is_set() or (verdict_clean and downloaded_count >= max_images):
                            if verdict_clean:
                                async with quota_lock:
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                            continue

                        hd_bytes = await _tg_dl_bytes(cand["msg"], thumb_opt=None)
                        if not hd_bytes:
                            raise RuntimeError("Telegram 未返回原图数据")
                        mime = h["_detect_image_mime"](hd_bytes, "") or "image/jpeg"
                        real_ext = (
                            "png"
                            if mime == "image/png"
                            else ("webp" if mime == "image/webp" else ("gif" if mime == "image/gif" else "jpg"))
                        )
                        raw_name = str(cand["filename"])
                        final_name = raw_name if "." in Path(raw_name).name else f"{raw_name}.{real_ext}"
                        eff_folder_mode = "author" if folder_mode == "chat" else "flat"
                        target_path = h["_resolve_target_file_path"](
                            preset_dir,
                            eff_folder_mode,
                            cand["author"],
                            final_name,
                            include_twitter_subdir=False,
                        )
                        if target_path.exists() and not no_skip and skip_by_name:
                            ai_state["skipped"] += 1
                            if verdict_clean:
                                async with quota_lock:
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                            task_manager.append_log(
                                f"# [已存在跳过] {preset_folder_name}/{target_path.name}{src_suffix}",
                                "skip",
                                "skipped",
                            )
                        else:
                            await asyncio.to_thread(h["_write_atomic_bytes"], target_path, hd_bytes)
                            invalidate_local_thumb_index_cache()
                            rel = target_path.relative_to(base_root).as_posix()
                            task_manager.add_artifact(
                                {
                                    "name": target_path.name,
                                    "relPath": rel,
                                    "kind": "image",
                                    "size": len(hd_bytes),
                                }
                            )
                            if caption_mode == "txt":
                                txt_path = target_path.with_suffix(".txt")
                                date_iso = datetime.fromtimestamp(cand["ts"], tz=timezone.utc).isoformat() if cand["ts"] else ""
                                txt_body = f"群组: {cand['chat_title']}\n消息ID: {cand['mid']}\n时间: {date_iso}\n链接: {cand['source_url']}\n\n{cand['text']}"
                                await asyncio.to_thread(txt_path.write_text, txt_body, "utf-8")
                                task_manager.add_artifact(
                                    {
                                        "name": txt_path.name,
                                        "relPath": txt_path.relative_to(base_root).as_posix(),
                                        "size": len(txt_body.encode("utf-8")),
                                        "kind": "text",
                                    }
                                )
                            elif caption_mode == "json":
                                json_path = target_path.with_suffix(".json")
                                json_body = json.dumps(
                                    {
                                        "chat_id": cand["cid"],
                                        "chat_title": cand["chat_title"],
                                        "chat_username": cand["chat_username"],
                                        "message_id": cand["mid"],
                                        "date": cand["ts"],
                                        "link": cand["source_url"],
                                        "media_kind": "photo",
                                        "text": cand["text"],
                                    },
                                    ensure_ascii=False,
                                    indent=2,
                                )
                                await asyncio.to_thread(json_path.write_text, json_body, "utf-8")
                                task_manager.add_artifact(
                                    {
                                        "name": json_path.name,
                                        "relPath": json_path.relative_to(base_root).as_posix(),
                                        "size": len(json_body.encode("utf-8")),
                                        "kind": "json",
                                    }
                                )

                            append_history_entry(target_path.name, cand["pair_key"], cand["source_url"])

                            if verdict_clean:
                                async with quota_lock:
                                    downloaded_count += 1
                                    in_flight_clean = max(0, in_flight_clean - 1)
                                    released_slot = True
                                    ai_state["matched"] = downloaded_count
                                    if downloaded_count >= max_images:
                                        target_reached_ev.set()

                                upsert_ai_filter_record(
                                    verdict="passed",
                                    x_pair_key=cand["pair_key"],
                                    x_tweet_id="",
                                    author=cand["author"],
                                    filename=target_path.name,
                                    media_url=cand["media_url"],
                                    thumb_url=cand["thumb_url"],
                                    orig_url=cand["orig_url"],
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
                                        "x_tweet_id": "",
                                        "author": cand["author"],
                                        "filename": target_path.name,
                                        "media_url": cand["media_url"],
                                        "verdict": "match",
                                        "reason": reason_text,
                                        "source_url": cand["source_url"],
                                        "thumb_url": cand["thumb_url"],
                                        "orig_url": cand["orig_url"],
                                    }
                                )

                                delivery_item = {
                                    "media_key": cand["pair_key"],
                                    "platform": "telegram",
                                    "preset_id": active_preset_id,
                                    "preset_name": active_preset_name,
                                    "local_path": target_path,
                                    "source_url": cand["source_url"],
                                    "author": cand["chat_title"] or cand["author"],
                                    "source_chat_id": cand["cid"],
                                    "source_entity": cand.get("entity"),
                                    "tg_msg_id": cand["mid"],
                                    "tg_msg": cand["msg"],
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
                                        to_flush: Optional[List[Dict[str, Any]]] = None
                                        async with tg_send_lock:
                                            pending_tg_deliveries.append(delivery_item)
                                            if len(pending_tg_deliveries) >= 10:
                                                to_flush = list(pending_tg_deliveries)
                                                pending_tg_deliveries.clear()
                                        if to_flush:
                                            await _send_tg_items_locked(to_flush, suppress_success_log=False)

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
                        ai_state["errors"] += 1
                        task_manager.append_log(
                            f"[错误] 原图失败 ({cand['filename']}): {dl_exc}",
                            "error",
                            "errors",
                        )
                    finally:
                        task_manager.set_ai_filter(ai_state)
                        dl_queue.task_done()

            async def _ai_worker() -> None:
                nonlocal in_flight_clean
                while not stop_ev.is_set() and not target_reached_ev.is_set():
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
                        if stop_ev.is_set() or target_reached_ev.is_set():
                            break
                        item_res = await _recognize_one(cand)
                        st = item_res["status"]
                        if st == "stopped" or stop_ev.is_set():
                            break

                        is_error = st == "error"
                        model_used = str(item_res.get("model") or active_model)
                        src_suffix = f" | {cand['source_url']}" if cand.get("source_url") else ""

                        if not is_error:
                            ai_state["processed"] += 1
                            matched = bool(item_res.get("match"))
                            reason_text = str(item_res.get("reason") or "")
                            if matched:
                                can_enqueue = False
                                async with quota_lock:
                                    if downloaded_count + in_flight_clean < max_images:
                                        in_flight_clean += 1
                                        can_enqueue = True
                                    elif downloaded_count >= max_images:
                                        target_reached_ev.set()
                                if can_enqueue:
                                    await dl_queue.put((cand, True, reason_text, model_used))
                            else:
                                ai_state["skipped"] += 1
                                upsert_ai_filter_record(
                                    verdict="rejected",
                                    x_pair_key=cand["pair_key"],
                                    x_tweet_id="",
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
                                        "x_tweet_id": "",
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
                            ai_state["processed"] += 1
                            ai_state["errors"] += 1
                            err_msg = str(item_res.get("error") or "未知错误")
                            reason_text = f"识别异常: {err_msg[:36]}"
                            if error_policy == "download":
                                task_manager.append_log(
                                    f"[AI 兜底保存] {cand['filename']} ({err_msg}){src_suffix}",
                                    "warn",
                                    "errors",
                                )
                                if not target_reached_ev.is_set() and downloaded_count < max_images:
                                    await dl_queue.put((cand, False, reason_text, model_used))
                            else:
                                _push_recent(
                                    {
                                        "preset_id": active_preset_id,
                                        "preset_name": active_preset_name,
                                        "x_pair_key": cand["pair_key"],
                                        "x_tweet_id": "",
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
                    finally:
                        task_manager.set_ai_filter(ai_state)
                        cand_queue.task_done()

            dl_worker_count = min(4, max(2, batch_size))
            dl_workers = [asyncio.create_task(_dl_worker()) for _ in range(dl_worker_count)]
            ai_workers = [asyncio.create_task(_ai_worker()) for _ in range(batch_size)]

            await asyncio.gather(*ai_workers, return_exceptions=True)

            for _ in range(dl_worker_count):
                await dl_queue.put(None)
            await asyncio.gather(*dl_workers, return_exceptions=True)

            if not producer_task.done():
                try:
                    await asyncio.wait_for(producer_task, timeout=1.5)
                except asyncio.TimeoutError:
                    producer_task.cancel()
                    await asyncio.gather(producer_task, return_exceptions=True)
            else:
                await asyncio.gather(producer_task, return_exceptions=True)

            if tg_push_enabled and pending_tg_deliveries and not stop_ev.is_set():
                to_send = list(pending_tg_deliveries)
                pending_tg_deliveries.clear()
                await _send_tg_items_locked(to_send, suppress_success_log=False)

            ai_state["phase"] = "done"
            task_manager.set_ai_filter(ai_state)
            tg_note = ""
            if tg_push_enabled and (tg_sent_total or tg_skipped_dup or tg_failed_total):
                tg_note = (
                    f" · TG 同步 {tg_sent_total}（已发跳过 {tg_skipped_dup} / 失败 {tg_failed_total}"
                    + (f" / 删本地 {tg_deleted_local}" if tg_deleted_local else "")
                    + "）"
                )
            task_manager.append_log(
                f"[AI 完成] 保存 {downloaded_count}/{max_images} · 跳过 {ai_state['skipped']} · 异常 {ai_state['errors']}{tg_note}",
                "info",
            )
            return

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
            task_manager.append_log(f"拉取 {len(retry_targets)} 条重试消息...")
            for cid, mids in by_chat_retry.items():
                if stop_ev.is_set():
                    break
                dlg = next((d for d in tg_mgr.dialogs if d["id"] == cid), None)
                try:
                    ent = await tg_mgr.resolve_peer_entity(cid, client=client)
                    ctitle = str(getattr(ent, "title", None) or (dlg["title"] if dlg else "") or getattr(ent, "username", None) or cid)
                    cuser = str(getattr(ent, "username", None) or (dlg.get("username", "") if dlg else "") or "")
                    await fetch_exact_messages(ent, cid, ctitle, cuser, mids, include_album=False)
                except Exception as exc:
                    task_manager.append_log(f"[警告] 读取重试消息失败 [chat:{cid}]: {exc}", "warn")
        elif source_mode == "dialog" and dialog_scope == "all_chats":
            if tags:
                queries = tg_search_queries or (tags if (tag_logic == "or" and len(tags) > 1) else [" ".join(tags)])
                task_manager.append_log(f"TG 全局检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}）")
                global_anchors: List[Tuple[Any, str, int, str, str, str]] = []
                for q in queries:
                    if stop_ev.is_set():
                        break
                    q_count = 0
                    async for m in client.iter_messages(None, limit=scan_limit, search=q, filter=tl_filter):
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
                            if chat_obj is not None and not tg_mgr.is_min_entity(chat_obj):
                                tg_mgr._persist_resolved_entity(chat_obj, cid)
                                peer_ent = getattr(m, "input_chat", None) or chat_obj
                            else:
                                peer_ent = tg_mgr.entity_map.get(cid)
                                if peer_ent is None:
                                    try:
                                        peer_ent = await tg_mgr.resolve_peer_entity(cid, client=client)
                                    except Exception:
                                        peer_ent = getattr(m, "input_chat", None)
                            if peer_ent:
                                global_anchors.append((peer_ent, cid, int(m.id), gkey, ctitle, cuser))
                        if scan_limit and q_count >= scan_limit:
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
                task_manager.append_log(f"遍历 {len(target_dialog_ids)} 个群组/频道（{limit_desc}）")
                for idx_d, did in enumerate(target_dialog_ids):
                    if stop_ev.is_set() or (scan_limit and len(collected) >= scan_limit):
                        break
                    rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                    rem = max(1, math.ceil((scan_limit - len(collected)) / rem_dialogs)) if scan_limit else None
                    dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                    ent = await tg_mgr.resolve_peer_entity(did, client=client)
                    await scan_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem)
        elif source_mode == "dialog" and dialog_scope in ("folder", "multi"):
            task_manager.append_log(f"检索 {target_label}（{len(target_dialog_ids)} 个对话 · {limit_desc}）")
            for idx_d, did in enumerate(target_dialog_ids):
                if stop_ev.is_set() or (scan_limit and len(collected) >= scan_limit):
                    break
                rem_dialogs = max(1, len(target_dialog_ids) - idx_d)
                rem = max(1, math.ceil((scan_limit - len(collected)) / rem_dialogs)) if scan_limit else None
                dlg = next((d for d in tg_mgr.dialogs if d["id"] == did), None)
                try:
                    ent = await tg_mgr.resolve_peer_entity(did, client=client)
                    await scan_entity(ent, did, dlg["title"] if dlg else did, dlg.get("username", "") if dlg else "", rem)
                except Exception as exc:
                    task_manager.append_log(f"[警告] 读取「{dlg['title'] if dlg else did}」失败: {exc}", "warn")
        else:
            task_manager.append_log(f"目标对话: {target_label}")
            ent = await tg_mgr.resolve_peer_entity(target_query, client=client)
            cid = tg_mgr._extract_peer_id_safe(ent) or str(getattr(ent, "id", target_query))
            ctitle = str(getattr(ent, "title", None) or getattr(ent, "username", None) or target_label)
            cuser = str(getattr(ent, "username", None) or "")
            if explicit_message_ids:
                task_manager.append_log(f"拉取 {len(explicit_message_ids)} 条指定消息...")
                await fetch_exact_messages(ent, cid, ctitle, cuser, explicit_message_ids, include_album=False)
            elif source_mode == "link" and link_msg_id is not None:
                task_manager.append_log(f"拉取消息 #{link_msg_id}{'（单条）' if link_single_only else '（含相册）'}")
                await fetch_exact_messages(ent, cid, ctitle, cuser, [link_msg_id], include_album=not link_single_only)
            else:
                if tags:
                    task_manager.append_log(f"TG 服务端检索「{raw_tags_input or (' OR ' if tag_logic == 'or' else ' ').join(tags)}」（{limit_desc}）")
                else:
                    task_manager.append_log(f"拉取「{ctitle}」媒体（{limit_desc}）")
                await scan_entity(ent, cid, ctitle, cuser, scan_limit)

        sorted_items = sorted(collected.values(), key=lambda it: (int(getattr(it["msg"], "date", None).timestamp() if getattr(it["msg"], "date", None) else 0), int(it["msg"].id)), reverse=True)
        if not stop_ev.is_set() and tags and link_msg_id is None and not retry_targets:
            task_manager.append_log(f"命中 {len(sorted_items)} 条候选消息", "info")

        for item in sorted_items:
            if stop_ev.is_set():
                break
            item_msg = item["msg"]
            item_chat = getattr(item_msg, "chat", None)
            item_ent = tg_mgr.entity_map.get(item["chatIdStr"])
            if item_ent is None and item_chat is not None and not tg_mgr.is_min_entity(item_chat):
                item_ent = getattr(item_msg, "input_chat", None) or item_chat
            res = await process_and_download_msg(
                item_msg,
                item["chatIdStr"],
                item["chatTitle"],
                item["chatUsername"],
                entity=item_ent,
                enforce_limit=not is_single_targeted,
            )
            if res in ("abort", "limit"):
                break

        if not stop_ev.is_set():
            task_manager.append_log(
                f"TG 完成: 候选 {len(sorted_items)} · 保存 {saved_count}",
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


def describe_ai_tg_target_preview(
    preset_id: str,
    preset_name: str,
    opts: Optional[Dict[str, Any]] = None,
) -> str:
    cfg_opts = opts if isinstance(opts, dict) else {}
    tmode = str(cfg_opts.get("target_mode") or "auto_preset").strip().lower()
    if tmode == "existing":
        cid = str(cfg_opts.get("target_chat_id") or "").strip()
        if cid == "me":
            return "将发送至 TG「我的收藏 (Saved Messages)」"
        title = str(cfg_opts.get("target_title") or "").strip() or cid or "未选群组"
        return f"将发送至指定 TG 群组《{title}》"
    tpl = str(cfg_opts.get("group_template") or config.DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE)
    tag_hint = str(cfg_opts.get("tag_hint") or "")
    rendered = config.render_ai_tg_group_title(tpl, preset_name, tag_hint)
    return f"将创建或复用 TG 私有超级群《{rendered}》"


def _is_tg_forward_restricted_error(exc: BaseException) -> bool:
    if ChatForwardsRestrictedError is not Exception and isinstance(exc, ChatForwardsRestrictedError):
        return True
    up = str(exc or "").upper()
    return (
        "CHAT_FORWARDS_RESTRICTED" in up
        or "FORWARDS_RESTRICTED" in up
        or "NOFORWARDS" in up
        or "FORWARDING" in up and "RESTRICT" in up
        or "PROTECTED" in up and "CHAT" in up
    )


def _is_tg_missing_chat_error(exc: BaseException) -> bool:
    if (ChannelPrivateError is not Exception and isinstance(exc, ChannelPrivateError)) or (
        ChannelInvalidError is not Exception and isinstance(exc, ChannelInvalidError)
    ):
        return True
    up = str(exc or "").upper()
    return any(
        tok in up
        for tok in (
            "CHANNEL_PRIVATE",
            "CHANNEL_INVALID",
            "PEER_ID_INVALID",
            "AN INVALID PEER WAS USED",
            "CHAT_ID_INVALID",
            "USER_NOT_PARTICIPANT",
            "CHAT_WRITE_FORBIDDEN",
        )
    )


def _is_tg_peer_invalid_error(exc: BaseException) -> bool:
    if (
        (PeerIdInvalidError is not Exception and isinstance(exc, PeerIdInvalidError))
        or (ChatIdInvalidError is not Exception and isinstance(exc, ChatIdInvalidError))
        or (ChannelInvalidError is not Exception and isinstance(exc, ChannelInvalidError))
        or (MsgIdInvalidError is not Exception and isinstance(exc, MsgIdInvalidError))
    ):
        return True
    up = str(exc or "").upper()
    return any(
        tok in up
        for tok in (
            "PEER_ID_INVALID",
            "AN INVALID PEER WAS USED",
            "CHAT_ID_INVALID",
            "CHANNEL_INVALID",
            "MSG_ID_INVALID",
            "MESSAGE_ID_INVALID",
        )
    )


async def _sleep_interruptible(seconds: float, stop_ev: Optional[threading.Event] = None) -> bool:
    rem = max(0.0, float(seconds))
    while rem > 0:
        if stop_ev is not None and stop_ev.is_set():
            return False
        step = min(0.25, rem)
        await asyncio.sleep(step)
        rem -= step
    return True


async def _call_tg_with_floodwait(
    coro_factory: Callable[[], Any],
    log_cb: Optional[Callable[[str, str], None]] = None,
    stop_ev: Optional[threading.Event] = None,
) -> Any:
    attempts = 0
    while True:
        attempts += 1
        try:
            return await coro_factory()
        except FloodWaitError as fw:
            wait_sec = int(getattr(fw, "seconds", 0) or 0)
            if attempts <= 2 and 0 < wait_sec <= 120:
                if log_cb:
                    log_cb(f"[限流保护] Telegram 触发 FloodWait，等待 {wait_sec + 1} 秒后继续发送...", "warn")
                ok = await _sleep_interruptible(wait_sec + 1, stop_ev)
                if not ok:
                    raise RuntimeError("任务已停止")
                continue
            raise
        except Exception as exc:
            wait_sec = int(getattr(exc, "seconds", 0) or 0)
            if wait_sec > 0 and "FLOOD" in str(exc).upper() and attempts <= 2 and wait_sec <= 120:
                if log_cb:
                    log_cb(f"[限流保护] Telegram 触发 FloodWait，等待 {wait_sec + 1} 秒后继续发送...", "warn")
                ok = await _sleep_interruptible(wait_sec + 1, stop_ev)
                if not ok:
                    raise RuntimeError("任务已停止")
                continue
            raise


class _TgTargetAccessError(RuntimeError):
    pass


def _sent_ledger_chat_id(target_chat_id: str, tg_user_id: str = "") -> str:
    cid = str(target_chat_id or "").strip()
    if cid == "me":
        uid = str(tg_user_id or tg_mgr.current_user_id() or "").strip()
        if uid:
            return f"me:{uid}"
    return cid


def _is_tg_photo_constraint_error(exc: BaseException) -> bool:
    up = str(exc or "").upper()
    return any(
        tok in up
        for tok in (
            "PHOTO_INVALID_DIMENSIONS",
            "PHOTO_EXT_INVALID",
            "PHOTO_SAVE_FILE_INVALID",
            "IMAGE_PROCESS_FAILED",
            "MEDIA_EMPTY",
            "MEDIA_INVALID",
            "PHOTO_CROP_SIZE_SMALL",
        )
    )


def _check_tg_target_write_rights(ent: Any, title_hint: str = "") -> None:
    if isinstance(ent, (tl_types.ChannelForbidden, tl_types.ChatForbidden)):
        raise _TgTargetAccessError(f"无权访问目标群组《{title_hint or '目标群组'}》（已被封禁或无权限）")
    if bool(getattr(ent, "left", False)) or bool(getattr(ent, "kicked", False)) or bool(getattr(ent, "deactivated", False)):
        raise _TgTargetAccessError(f"当前账号已退出、被移出目标群组《{title_hint or '目标群组'}》或该群组已停用")

    is_creator = bool(getattr(ent, "creator", False))
    admin_rights = getattr(ent, "admin_rights", None)
    banned_rights = getattr(ent, "banned_rights", None)
    default_banned = getattr(ent, "default_banned_rights", None)

    is_channel_type = isinstance(ent, tl_types.Channel)
    is_broadcast = bool(getattr(ent, "broadcast", False)) and not bool(getattr(ent, "megagroup", False))
    if is_channel_type and is_broadcast:
        can_post = is_creator or bool(getattr(admin_rights, "post_messages", False))
        if not can_post:
            raise _TgTargetAccessError(f"当前账号不是目标频道《{title_hint or '目标频道'}》的管理员或没有发帖权限")

    if not is_creator and not admin_rights:
        if bool(getattr(banned_rights, "send_messages", False)) or bool(getattr(banned_rights, "send_media", False)):
            raise _TgTargetAccessError(f"当前账号在目标群组《{title_hint or '目标群组'}》中被禁言或禁止发送媒体")
        if bool(getattr(default_banned, "send_messages", False)) or bool(getattr(default_banned, "send_media", False)):
            raise _TgTargetAccessError(f"目标群组《{title_hint or '目标群组'}》当前全员禁止普通成员发送消息或媒体")


async def _verify_and_update_target_chat(
    client: Any,
    raw_cid: str,
    title_hint: str = "",
) -> Tuple[str, Any, str]:
    uid = tg_mgr.current_user_id()
    cid_str = str(raw_cid or "").strip()
    ent = await tg_mgr.resolve_peer_entity(cid_str, client=client, force_refresh=True)

    # Handle regular chat -> supergroup migration automatically
    migrated = getattr(ent, "migrated_to", None)
    if migrated is not None:
        try:
            ent = await asyncio.wait_for(client.get_entity(migrated), timeout=25.0)
            new_cid = tg_mgr._extract_peer_id_safe(ent) or f"-100{int(getattr(ent, 'id', 0) or 0)}"
            if new_cid:
                cid_str = new_cid
        except Exception:
            pass

    if tl_functions is not None:
        if cid_str.startswith("-100"):
            inp_chan = await asyncio.wait_for(client.get_input_entity(ent), timeout=25.0)
            chk = await asyncio.wait_for(client(tl_functions.channels.GetChannelsRequest([inp_chan])), timeout=25.0)
            if getattr(chk, "chats", None):
                ent = chk.chats[0]
        elif cid_str.startswith("-") and cid_str[1:].isdigit():
            chk = await asyncio.wait_for(client(tl_functions.messages.GetChatsRequest([abs(int(cid_str))])), timeout=25.0)
            if getattr(chk, "chats", None):
                ent = chk.chats[0]
                migrated2 = getattr(ent, "migrated_to", None)
                if migrated2 is not None:
                    ent = await asyncio.wait_for(client.get_entity(migrated2), timeout=25.0)
                    cid_str = tg_mgr._extract_peer_id_safe(ent) or cid_str

    actual_title = str(getattr(ent, "title", None) or title_hint or cid_str)
    _check_tg_target_write_rights(ent, actual_title)
    tg_mgr._persist_resolved_entity(ent, cid_str)
    if uid and not isinstance(ent, (tl_types.ChannelForbidden, tl_types.ChatForbidden)):
        try:
            upsert_tg_peer_cache(
                chat_id=cid_str,
                access_hash=str(getattr(ent, "access_hash", "") or ""),
                peer_type="supergroup" if bool(getattr(ent, "megagroup", False)) else ("channel" if cid_str.startswith("-100") else "group"),
                username=str(getattr(ent, "username", "") or ""),
                title=actual_title,
                tg_user_id=uid,
            )
        except Exception:
            pass
    return cid_str, ent, actual_title


async def ensure_ai_tg_target_entity(
    client: Any,
    preset_id: str,
    preset_name: str,
    opts: Optional[Dict[str, Any]] = None,
    log_cb: Optional[Callable[[str, str], None]] = None,
) -> Dict[str, Any]:
    if not client:
        raise RuntimeError("Telegram 客户端未就绪")
    client = await tg_mgr.ensure_connected()
    uid = tg_mgr.current_user_id()

    cfg_opts = opts if isinstance(opts, dict) else {}
    target_mode = str(cfg_opts.get("target_mode") or "auto_preset").strip().lower()

    if target_mode == "existing":
        raw_cid = config.normalize_ai_tg_target_chat_id(cfg_opts.get("target_chat_id"))
        if not raw_cid:
            raise RuntimeError("已选择「指定群组 / 收藏夹」，请先选择目标群组或 Saved Messages")
        if raw_cid == "me":
            ent = await client.get_input_entity("me")
            return {"chat_id": "me", "title": "我的收藏 (Saved Messages)", "entity": ent, "created": False}
        dlg_meta = next((d for d in tg_mgr.dialogs if d["id"] == raw_cid), None)
        title_hint = str((dlg_meta["title"] if dlg_meta else "") or cfg_opts.get("target_title") or raw_cid)
        try:
            verified_cid, ent, actual_title = await _verify_and_update_target_chat(client, raw_cid, title_hint=title_hint)
        except Exception as exc:
            if _is_tg_missing_chat_error(exc):
                raise RuntimeError(
                    f"目标群组《{title_hint}》({raw_cid}) 当前账号不可用（可能切换了 TG 账号、已退群、被移出或无发送权限）: {exc}"
                ) from exc
            raise
        return {"chat_id": verified_cid, "title": actual_title, "entity": ent, "created": False}

    desired_title = config.render_ai_tg_group_title(
        cfg_opts.get("group_template") or config.DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
        preset_name,
        cfg_opts.get("tag_hint") or "",
    )
    cached = get_ai_tg_preset_group(preset_id, tg_user_id=uid)
    if cached and cached.get("chat_id"):
        cid_str = str(cached["chat_id"])
        try:
            verified_cid, ent, actual_title = await _verify_and_update_target_chat(
                client,
                cid_str,
                title_hint=str(cached.get("group_title") or desired_title),
            )
            if log_cb:
                log_cb(f"[TG 同步] 复用预设群组《{actual_title}》 ({verified_cid})", "info")
            return {"chat_id": verified_cid, "title": actual_title, "entity": ent, "created": False}
        except Exception as check_exc:
            if isinstance(check_exc, _TgTargetAccessError) or _is_tg_missing_chat_error(check_exc):
                if log_cb:
                    log_cb(f"[TG 同步] 原映射群组不可用（{check_exc}），将自动重新创建私人群组", "warn")
                delete_ai_tg_preset_group(preset_id, tg_user_id=uid)
            else:
                raise

    if tl_functions is None:
        raise RuntimeError("当前环境未安装 Telethon，无法自动创建 Telegram 群组")

    about_text = f"AI 识图预设「{str(preset_name or '默认预设')[:40]}」自动同步图库"
    res = await _call_tg_with_floodwait(
        lambda: client(
            tl_functions.channels.CreateChannelRequest(
                title=desired_title,
                about=about_text[:240],
                megagroup=True,
            )
        ),
        log_cb=log_cb,
    )
    chats = getattr(res, "chats", None) or []
    if not chats:
        raise RuntimeError("Telegram 创建私有超级群失败：未返回群组实体")
    chat = chats[0]
    raw_cid = tg_mgr._extract_peer_id_safe(chat) or f"-100{int(chat.id)}"
    acc_hash = str(getattr(chat, "access_hash", "") or "")
    actual_title = str(getattr(chat, "title", None) or desired_title)
    upsert_ai_tg_preset_group(
        preset_id=preset_id,
        group_title=actual_title,
        chat_id=raw_cid,
        access_hash=acc_hash,
        is_megagroup=True,
        tg_user_id=uid,
    )
    tg_mgr._persist_resolved_entity(chat, raw_cid, peer_type_hint="supergroup")
    if not any(d.get("id") == raw_cid for d in tg_mgr.dialogs):
        tg_mgr.dialogs.insert(
            0,
            {
                "id": raw_cid,
                "title": actual_title,
                "username": str(getattr(chat, "username", "") or ""),
                "type": "supergroup",
                "unreadCount": 0,
            },
        )
    if log_cb:
        log_cb(f"[TG 建群] 已为预设「{preset_name}」创建私有超级群《{actual_title}》 ({raw_cid})", "success")
    return {"chat_id": raw_cid, "title": actual_title, "entity": chat, "created": True}


def _build_tg_upload_caption(items: List[Dict[str, Any]], include_source: bool) -> str:
    if not include_source or not items:
        return ""
    if len(items) == 1:
        it = items[0]
        parts = []
        author = str(it.get("author") or "").strip()
        src = str(it.get("source_url") or "").strip()
        pname = str(it.get("preset_name") or "").strip()
        if author:
            parts.append(f"来源: {author}")
        if src:
            parts.append(src)
        if pname:
            parts.append(f"预设: {pname}")
        return "\n".join(parts)[:960]

    pname = str(items[0].get("preset_name") or "").strip()
    seen_urls: List[str] = []
    for it in items:
        su = str(it.get("source_url") or "").strip()
        if su and su not in seen_urls:
            seen_urls.append(su)
    header = f"{pname} · 共 {len(items)} 张" if pname else f"AI 精选合集 · 共 {len(items)} 张"
    lines = [header]
    for su in seen_urls[:6]:
        lines.append(su)
    if len(seen_urls) > 6:
        lines.append(f"... 共 {len(seen_urls)} 条原帖链接")
    return "\n".join(lines)[:960]


async def deliver_ai_items_to_tg(
    client: Any,
    items: List[Dict[str, Any]],
    target_info: Dict[str, Any],
    opts: Optional[Dict[str, Any]] = None,
    log_cb: Optional[Callable[[str, str], None]] = None,
    stop_ev: Optional[threading.Event] = None,
    suppress_success_log: bool = False,
) -> Dict[str, Any]:
    cfg_opts = opts if isinstance(opts, dict) else {}
    target_chat_id = str(target_info.get("chat_id") or "")
    target_entity = target_info.get("entity")
    target_title = str(target_info.get("title") or target_chat_id)
    album_batch = bool(cfg_opts.get("album_batch", True))
    include_source = bool(cfg_opts.get("include_source", True))
    delete_local = bool(cfg_opts.get("delete_local", False))
    batch_cap = 10 if album_batch else 1

    ledger_chat_id = _sent_ledger_chat_id(target_chat_id)
    sent_keys = load_ai_tg_sent_keys(ledger_chat_id)
    pending: List[Dict[str, Any]] = []
    skipped_dup = 0
    seen_in_call = set()
    for it in items:
        mkey = str(it.get("media_key") or "").strip()
        if not mkey or mkey in seen_in_call:
            continue
        seen_in_call.add(mkey)
        bare_x_key = mkey[2:] if mkey.startswith("x:") else ""
        if mkey in sent_keys or (bare_x_key and bare_x_key in sent_keys):
            skipped_dup += 1
            continue
        pending.append(it)

    if not pending:
        return {
            "sent": 0,
            "forwarded": 0,
            "uploaded": 0,
            "skipped_dup": skipped_dup,
            "failed": 0,
            "failed_items": [],
            "deleted_local": 0,
            "target_title": target_title,
        }

    forward_groups: Dict[str, List[Dict[str, Any]]] = {}
    upload_queue: List[Dict[str, Any]] = []

    for it in pending:
        src_cid = str(it.get("source_chat_id") or "").strip()
        tg_mid = int(it.get("tg_msg_id") or 0)
        msg_obj = it.get("tg_msg")
        src_ent = it.get("source_entity") or (getattr(msg_obj, "input_chat", None) if msg_obj else None) or tg_mgr.entity_map.get(src_cid)
        msg_noforwards = bool(getattr(msg_obj, "noforwards", False)) if msg_obj is not None else False
        chat_noforwards = bool(getattr(src_ent, "noforwards", False)) if src_ent is not None else False
        if src_cid and tg_mid > 0 and not msg_noforwards and not chat_noforwards:
            forward_groups.setdefault(src_cid, []).append(it)
        else:
            upload_queue.append(it)

    forwarded_cnt = 0
    uploaded_cnt = 0
    failed_cnt = 0
    failed_items: List[Dict[str, str]] = []
    deleted_local_cnt = 0
    batch_counter = 0

    def _record_failed(it: Dict[str, Any], err_text: str) -> None:
        nonlocal failed_cnt
        failed_cnt += 1
        failed_items.append({"media_key": str(it.get("media_key") or ""), "error": str(err_text or "发送失败")})

    def _cleanup_item_local_if_needed(it: Dict[str, Any], allow_persistent_delete: bool) -> None:
        nonlocal deleted_local_cnt
        lp = it.get("local_path")
        if not lp:
            return
        lp_path = Path(lp)
        if bool(it.get("delete_temp_after")):
            try:
                if lp_path.is_file():
                    lp_path.unlink()
            except Exception:
                pass
            return
        if allow_persistent_delete and delete_local:
            try:
                if lp_path.is_file():
                    lp_path.unlink()
                    invalidate_local_thumb_index_cache()
                    deleted_local_cnt += 1
                    try:
                        mark_ai_filter_local_pruned(
                            preset_id=str(it.get("preset_id") or ""),
                            media_key=str(it.get("media_key") or ""),
                            local_path=str(lp_path),
                        )
                    except Exception:
                        pass
            except Exception:
                pass

    # 1) Try native TG forward first (carries original source attribution)
    for src_cid, group_items in forward_groups.items():
        if stop_ev is not None and stop_ev.is_set():
            break
        sample_msg = group_items[0].get("tg_msg")
        sample_chat = getattr(sample_msg, "chat", None) if sample_msg else None
        src_ent = group_items[0].get("source_entity")
        if src_ent is not None and tg_mgr.is_min_entity(src_ent):
            src_ent = None
        if src_ent is None and sample_chat is not None and not tg_mgr.is_min_entity(sample_chat):
            src_ent = getattr(sample_msg, "input_chat", None) or sample_chat
        if src_ent is None:
            try:
                src_ent = await tg_mgr.resolve_peer_entity(src_cid, client=client)
            except Exception:
                src_ent = None

        if src_ent is None or bool(getattr(src_ent, "noforwards", False)):
            upload_queue.extend(group_items)
            continue

        async def _forward_chunk_with_bisect(chunk: List[Dict[str, Any]], active_src_ent: Any) -> None:
            nonlocal batch_counter, forwarded_cnt, target_entity, target_title, target_chat_id
            if not chunk or (stop_ev is not None and stop_ev.is_set()):
                return
            if batch_counter > 0:
                if not await _sleep_interruptible(2.0, stop_ev):
                    return
            batch_counter += 1
            msg_ids = [int(it["tg_msg_id"]) for it in chunk]
            try:
                sent_res = await _call_tg_with_floodwait(
                    lambda: client.forward_messages(target_entity, msg_ids, from_peer=active_src_ent),
                    log_cb=log_cb,
                    stop_ev=stop_ev,
                )
                sent_list = sent_res if isinstance(sent_res, list) else ([sent_res] if sent_res else [])
                rows_to_record = []
                for i_c, it in enumerate(chunk):
                    sent_m = sent_list[i_c] if i_c < len(sent_list) else None
                    rows_to_record.append(
                        {
                            "media_key": it["media_key"],
                            "preset_id": it.get("preset_id") or "",
                            "platform": it.get("platform") or "telegram",
                            "source_url": it.get("source_url") or "",
                            "tg_msg_id": str(getattr(sent_m, "id", "") or ""),
                            "delivery_mode": "forward",
                        }
                    )
                    _cleanup_item_local_if_needed(it, allow_persistent_delete=bool(it.get("allow_delete_local", True)))
                record_ai_tg_sent_items(ledger_chat_id, rows_to_record)
                forwarded_cnt += len(chunk)
                if log_cb and not suppress_success_log:
                    log_cb(f"[TG 转发] 已转发 {len(chunk)} 张到《{target_title}》", "success")
            except Exception as fwd_exc:
                if _is_tg_forward_restricted_error(fwd_exc):
                    if log_cb:
                        log_cb(
                            f"[TG 同步] 源群禁止转发/保存内容，自动改用本地原图上传 {len(chunk)} 张",
                            "warn",
                        )
                    upload_queue.extend(chunk)
                    return

                if len(chunk) > 1:
                    mid_pt = len(chunk) // 2
                    await _forward_chunk_with_bisect(chunk[:mid_pt], active_src_ent)
                    await _forward_chunk_with_bisect(chunk[mid_pt:], active_src_ent)
                    return

                # Single-item forward failure recovery
                single_it = chunk[0]
                if _is_tg_peer_invalid_error(fwd_exc):
                    target_ok = True
                    if target_chat_id and target_chat_id != "me":
                        try:
                            verified_cid, verified_ent, verified_title = await _verify_and_update_target_chat(
                                client,
                                target_chat_id,
                                title_hint=target_title,
                            )
                            target_chat_id = verified_cid
                            target_entity = verified_ent
                            target_title = verified_title
                        except Exception as target_exc:
                            target_ok = False
                            err_s = f"目标群组《{target_title}》校验失败: {target_exc}"
                            _record_failed(single_it, err_s)
                            if log_cb:
                                log_cb(f"[TG 转发失败] {err_s}", "warn")
                    if target_ok:
                        retried = False
                        try:
                            fresh_src = await tg_mgr.resolve_peer_entity(src_cid, client=client, force_refresh=True)
                            if fresh_src is not None:
                                sent_res = await _call_tg_with_floodwait(
                                    lambda: client.forward_messages(target_entity, [int(single_it["tg_msg_id"])], from_peer=fresh_src),
                                    log_cb=log_cb,
                                    stop_ev=stop_ev,
                                )
                                sent_list = sent_res if isinstance(sent_res, list) else ([sent_res] if sent_res else [])
                                sent_m = sent_list[0] if sent_list else None
                                record_ai_tg_sent_items(
                                    ledger_chat_id,
                                    [
                                        {
                                            "media_key": single_it["media_key"],
                                            "preset_id": single_it.get("preset_id") or "",
                                            "platform": single_it.get("platform") or "telegram",
                                            "source_url": single_it.get("source_url") or "",
                                            "tg_msg_id": str(getattr(sent_m, "id", "") or ""),
                                            "delivery_mode": "forward",
                                        }
                                    ],
                                )
                                _cleanup_item_local_if_needed(
                                    single_it,
                                    allow_persistent_delete=bool(single_it.get("allow_delete_local", True)),
                                )
                                forwarded_cnt += 1
                                retried = True
                                if log_cb and not suppress_success_log:
                                    log_cb(f"[TG 转发] 刷新实体后已转发 1 张到《{target_title}》", "success")
                        except Exception:
                            retried = False

                        if not retried:
                            has_local = bool(single_it.get("local_path") and Path(single_it["local_path"]).is_file())
                            has_loader = callable(single_it.get("lazy_file_loader"))
                            if has_local or has_loader:
                                if log_cb:
                                    log_cb(
                                        f"[TG 同步] 转发 Peer 校验异常（#{single_it.get('tg_msg_id')}），自动改用本地原图上传到《{target_title}》",
                                        "warn",
                                    )
                                upload_queue.append(single_it)
                            else:
                                _record_failed(single_it, str(fwd_exc))
                                if log_cb:
                                    log_cb(f"[TG 转发失败] 到《{target_title}》失败: {fwd_exc}", "warn")
                    return

                has_local = bool(single_it.get("local_path") and Path(single_it["local_path"]).is_file())
                has_loader = callable(single_it.get("lazy_file_loader"))
                if has_local or has_loader:
                    if log_cb:
                        log_cb(
                            f"[TG 同步] 单条转发失败（{fwd_exc}），改用本地原图上传",
                            "warn",
                        )
                    upload_queue.append(single_it)
                else:
                    _record_failed(single_it, str(fwd_exc))
                    if log_cb:
                        log_cb(f"[TG 转发失败] 到《{target_title}》失败: {fwd_exc}", "warn")

        for idx in range(0, len(group_items), batch_cap):
            if stop_ev is not None and stop_ev.is_set():
                break
            chunk = group_items[idx : idx + batch_cap]
            await _forward_chunk_with_bisect(chunk, src_ent)

    # 2) Upload fallback / X images / Manual pushes without source forwarding
    resolved_uploads: List[Dict[str, Any]] = []
    for it in upload_queue:
        if stop_ev is not None and stop_ev.is_set():
            break
        lp = it.get("local_path")
        if lp and Path(lp).is_file():
            resolved_uploads.append(it)
            continue
        loader = it.get("lazy_file_loader")
        if callable(loader):
            try:
                loaded_path = await loader()
                if loaded_path and Path(loaded_path).is_file():
                    it["local_path"] = Path(loaded_path)
                    it["delete_temp_after"] = True
                    resolved_uploads.append(it)
                    continue
            except Exception as load_exc:
                _record_failed(it, str(load_exc))
                if log_cb:
                    log_cb(f"[TG 上传跳过] 无法准备图片 ({it.get('media_key')}): {load_exc}", "warn")
                continue
        _record_failed(it, "本地图片已移除且无可用来源")

    async def _send_upload_chunk_once(
        chunk: List[Dict[str, Any]],
        force_document: bool = False,
    ) -> Any:
        file_paths = [str(Path(it["local_path"])) for it in chunk]
        caption_str = _build_tg_upload_caption(chunk, include_source=include_source)
        if len(file_paths) == 1:
            return await _call_tg_with_floodwait(
                lambda: client.send_file(
                    target_entity,
                    file_paths[0],
                    caption=caption_str or None,
                    force_document=force_document,
                ),
                log_cb=log_cb,
                stop_ev=stop_ev,
            )
        captions = [caption_str] + [""] * (len(file_paths) - 1) if caption_str else None
        return await _call_tg_with_floodwait(
            lambda: client.send_file(
                target_entity,
                file_paths,
                caption=captions,
                force_document=force_document,
            ),
            log_cb=log_cb,
            stop_ev=stop_ev,
        )

    async def _upload_chunk_with_bisect(chunk: List[Dict[str, Any]]) -> None:
        nonlocal batch_counter, uploaded_cnt, target_entity, target_title, target_chat_id
        if not chunk or (stop_ev is not None and stop_ev.is_set()):
            return
        if batch_counter > 0:
            if not await _sleep_interruptible(2.0, stop_ev):
                return
        batch_counter += 1

        try:
            single_oversized = len(chunk) == 1 and Path(chunk[0]["local_path"]).stat().st_size > int(9.5 * 1024 * 1024)
        except Exception:
            single_oversized = False

        try:
            sent_res = await _send_upload_chunk_once(chunk, force_document=single_oversized)
            sent_list = sent_res if isinstance(sent_res, list) else ([sent_res] if sent_res else [])
            rows_to_record = []
            for i_c, it in enumerate(chunk):
                sent_m = sent_list[i_c] if i_c < len(sent_list) else None
                rows_to_record.append(
                    {
                        "media_key": it["media_key"],
                        "preset_id": it.get("preset_id") or "",
                        "platform": it.get("platform") or "x",
                        "source_url": it.get("source_url") or "",
                        "tg_msg_id": str(getattr(sent_m, "id", "") or ""),
                        "delivery_mode": "upload",
                    }
                )
                _cleanup_item_local_if_needed(it, allow_persistent_delete=bool(it.get("allow_delete_local", True)))
            record_ai_tg_sent_items(ledger_chat_id, rows_to_record)
            uploaded_cnt += len(chunk)
            if log_cb and not suppress_success_log:
                mode_lbl = "原图文件" if single_oversized else ("相册" if len(chunk) > 1 else "图片")
                log_cb(f"[TG 上传] 已发送 {len(chunk)} 张{mode_lbl}到《{target_title}》", "success")
        except Exception as up_exc:
            if len(chunk) > 1:
                mid_pt = len(chunk) // 2
                await _upload_chunk_with_bisect(chunk[:mid_pt])
                await _upload_chunk_with_bisect(chunk[mid_pt:])
                return

            single_it = chunk[0]
            retried_ok = False
            last_single_exc: BaseException = up_exc

            if _is_tg_peer_invalid_error(up_exc) and target_chat_id and target_chat_id != "me":
                try:
                    verified_cid, verified_ent, verified_title = await _verify_and_update_target_chat(
                        client,
                        target_chat_id,
                        title_hint=target_title,
                    )
                    target_chat_id = verified_cid
                    target_entity = verified_ent
                    target_title = verified_title
                    sent_res = await _send_upload_chunk_once([single_it], force_document=single_oversized)
                    sent_list = sent_res if isinstance(sent_res, list) else ([sent_res] if sent_res else [])
                    sent_m = sent_list[0] if sent_list else None
                    record_ai_tg_sent_items(
                        ledger_chat_id,
                        [
                            {
                                "media_key": single_it["media_key"],
                                "preset_id": single_it.get("preset_id") or "",
                                "platform": single_it.get("platform") or "x",
                                "source_url": single_it.get("source_url") or "",
                                "tg_msg_id": str(getattr(sent_m, "id", "") or ""),
                                "delivery_mode": "upload",
                            }
                        ],
                    )
                    _cleanup_item_local_if_needed(single_it, allow_persistent_delete=bool(single_it.get("allow_delete_local", True)))
                    uploaded_cnt += 1
                    retried_ok = True
                    if log_cb and not suppress_success_log:
                        log_cb(f"[TG 上传] 刷新目标群后已发送 1 张到《{target_title}》", "success")
                except Exception as retry_exc:
                    last_single_exc = retry_exc

            if not retried_ok and not single_oversized and _is_tg_photo_constraint_error(last_single_exc):
                try:
                    sent_res = await _send_upload_chunk_once([single_it], force_document=True)
                    sent_list = sent_res if isinstance(sent_res, list) else ([sent_res] if sent_res else [])
                    sent_m = sent_list[0] if sent_list else None
                    record_ai_tg_sent_items(
                        ledger_chat_id,
                        [
                            {
                                "media_key": single_it["media_key"],
                                "preset_id": single_it.get("preset_id") or "",
                                "platform": single_it.get("platform") or "x",
                                "source_url": single_it.get("source_url") or "",
                                "tg_msg_id": str(getattr(sent_m, "id", "") or ""),
                                "delivery_mode": "upload",
                            }
                        ],
                    )
                    _cleanup_item_local_if_needed(single_it, allow_persistent_delete=bool(single_it.get("allow_delete_local", True)))
                    uploaded_cnt += 1
                    retried_ok = True
                    if log_cb and not suppress_success_log:
                        log_cb(f"[TG 上传] 图片尺寸/体积受限，已改用原文件格式发送到《{target_title}》", "success")
                except Exception as doc_exc:
                    last_single_exc = doc_exc

            if not retried_ok:
                _record_failed(single_it, str(last_single_exc))
                if bool(single_it.get("delete_temp_after")):
                    try:
                        Path(single_it["local_path"]).unlink(missing_ok=True)
                    except Exception:
                        pass
                if log_cb:
                    log_cb(f"[TG 上传失败] 到《{target_title}》失败: {last_single_exc}", "warn")

    for idx in range(0, len(resolved_uploads), batch_cap):
        if stop_ev is not None and stop_ev.is_set():
            break
        chunk = resolved_uploads[idx : idx + batch_cap]
        await _upload_chunk_with_bisect(chunk)

    return {
        "sent": forwarded_cnt + uploaded_cnt,
        "forwarded": forwarded_cnt,
        "uploaded": uploaded_cnt,
        "skipped_dup": skipped_dup,
        "failed": failed_cnt,
        "failed_items": failed_items,
        "deleted_local": deleted_local_cnt,
        "target_title": target_title,
    }


async def push_ai_records_to_tg(payload: Dict[str, Any]) -> Dict[str, Any]:
    if tg_mgr.stage != "authorized" or not tg_mgr.client:
        raise HTTPException(status_code=400, detail="请先登录 Telegram 后再推送到群组")
    client = await tg_mgr.ensure_connected()

    raw_ids = payload.get("record_ids") or []
    if not isinstance(raw_ids, list) or not raw_ids:
        raise HTTPException(status_code=400, detail="请先在 AI 通过库勾选至少一张图片")

    records = get_ai_filter_records_by_ids(raw_ids)
    if not records:
        raise HTTPException(status_code=404, detail="未找到选中的 AI 通过记录")

    saved_ai = config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS)
    eff_opts = {
        "target_mode": str(payload.get("target_mode") or saved_ai.get("ai_filter_tg_target_mode") or "auto_preset"),
        "target_chat_id": str(
            payload.get("target_chat_id")
            if payload.get("target_chat_id") is not None
            else (saved_ai.get("ai_filter_tg_target_chat_id") or "")
        ),
        "target_title": str(payload.get("target_title") or saved_ai.get("ai_filter_tg_target_title") or ""),
        "group_template": str(
            payload.get("group_template")
            or saved_ai.get("ai_filter_tg_group_template")
            or config.DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE
        ),
        "album_batch": bool(
            payload.get("album_batch")
            if "album_batch" in payload
            else saved_ai.get("ai_filter_tg_album_batch", True)
        ),
        "include_source": bool(
            payload.get("include_source")
            if "include_source" in payload
            else saved_ai.get("ai_filter_tg_include_source", True)
        ),
        "delete_local": False,  # manual push never deletes local user files
    }

    from .ai_vision_service import _detect_image_mime, _download_orig_image_bytes_sync, _write_atomic_bytes
    from .files_service import find_local_thumb_file

    resolved_dir, _ = config.resolve_local_output_dir(payload.get("output_dir") or "./downloads")
    x_proxy = str(config.user_settings.get("proxy") or "").strip()
    try:
        x_proxy = config.normalize_proxy_url(x_proxy) if x_proxy else ""
    except Exception:
        x_proxy = ""

    presets_cfg = saved_ai.get("ai_filter_prompt_presets") or []
    preset_folder_map = {
        str(p.get("id") or ""): str(p.get("folderName") or p.get("name") or "")
        for p in presets_cfg
        if isinstance(p, dict)
    }

    tmp_dir = Path(tempfile.mkdtemp(prefix="gdl-tg-push-"))
    delivery_groups: Dict[str, Dict[str, Any]] = {}
    failed_records: List[Dict[str, Any]] = []

    try:
        for rec in records:
            pid = str(rec.get("preset_id") or "preset-default")
            pname = str(rec.get("preset_name") or pid)
            pk = str(rec.get("x_pair_key") or "").strip()
            tid = str(rec.get("x_tweet_id") or "").strip()
            orig_u = str(rec.get("orig_url") or "").strip()
            media_u = str(rec.get("media_url") or "").strip()
            author = str(rec.get("author") or "").strip()
            fname = str(rec.get("filename") or "").strip() or f"ai_{rec.get('id')}.jpg"
            src_u = str(rec.get("source_url") or "").strip()
            preset_folder = preset_folder_map.get(pid) or pname

            local_file = find_local_thumb_file(
                raw_dir=str(resolved_dir),
                filename=fname,
                author=author,
                preset_folder=preset_folder,
                x_pair_key=pk,
                x_tweet_id=tid,
                allow_fuzzy=False,
            )

            is_tg_rec = pk.startswith("tg:") or orig_u.startswith("tg://")
            tg_cid = ""
            tg_mid = 0
            if is_tg_rec:
                m_uri = re.match(r"^tg://(-?\d+)/(\d+)$", orig_u)
                if m_uri:
                    tg_cid, tg_mid = m_uri.group(1), int(m_uri.group(2))
                else:
                    m_pk = re.match(r"^tg:(-?\d+)_(\d+)$", pk)
                    if m_pk:
                        tg_cid, tg_mid = m_pk.group(1), int(m_pk.group(2))

            def _make_lazy_loader(
                rec_id: int,
                is_tg_flag: bool,
                cid_val: str,
                mid_val: int,
                orig_val: str,
                media_val: str,
                fallback_name: str,
            ):
                async def _load() -> Optional[Path]:
                    if is_tg_flag and cid_val and mid_val > 0:
                        ent = await tg_mgr.resolve_peer_entity(cid_val, client=client)
                        msgs = await client.get_messages(ent, ids=[mid_val])
                        m_obj = msgs[0] if isinstance(msgs, list) and msgs else msgs
                        if not m_obj:
                            raise RuntimeError(f"原 TG 消息 #{mid_val} 已不存在")
                        raw_bytes = await client.download_media(m_obj, file=bytes)
                        if not isinstance(raw_bytes, (bytes, bytearray)) or not raw_bytes:
                            raise RuntimeError("Telegram 未返回图片数据")
                        raw_b = bytes(raw_bytes)
                        mime = _detect_image_mime(raw_b, "") or "image/jpeg"
                        real_ext = "png" if mime == "image/png" else ("webp" if mime == "image/webp" else ("gif" if mime == "image/gif" else "jpg"))
                        stem = Path(config.sanitize_filename_part(fallback_name)).stem or f"tg_{rec_id}"
                        out_p = tmp_dir / f"{rec_id}_{stem}.{real_ext}"
                        await asyncio.to_thread(_write_atomic_bytes, out_p, raw_b)
                        return out_p

                    dl_urls = [u for u in (orig_val, media_val) if u and u.startswith(("http://", "https://"))]
                    if not dl_urls:
                        raise RuntimeError("本地文件已移除且无可用原图链接")
                    raw_bytes, real_ext, _ = await asyncio.to_thread(_download_orig_image_bytes_sync, dl_urls, x_proxy)
                    stem = Path(config.sanitize_filename_part(fallback_name)).stem or f"x_{rec_id}"
                    out_p = tmp_dir / f"{rec_id}_{stem}.{real_ext}"
                    await asyncio.to_thread(_write_atomic_bytes, out_p, raw_bytes)
                    return out_p

                return _load

            if is_tg_rec:
                media_key = pk or (f"tg:{tg_cid}_{tg_mid}" if (tg_cid and tg_mid) else f"rec:{rec.get('id')}")
            else:
                media_key = (pk if pk.startswith("x:") else f"x:{pk}") if pk else f"rec:{rec.get('id')}"
            item_obj: Dict[str, Any] = {
                "media_key": media_key,
                "platform": "telegram" if is_tg_rec else "x",
                "preset_id": pid,
                "preset_name": pname,
                "local_path": local_file,
                "source_url": src_u,
                "author": author,
                "source_chat_id": tg_cid if is_tg_rec else "",
                "tg_msg_id": tg_mid if is_tg_rec else 0,
                "allow_delete_local": False,
                "lazy_file_loader": _make_lazy_loader(int(rec["id"]), is_tg_rec, tg_cid, tg_mid, orig_u, media_u, fname),
            }

            group_bucket_key = "__existing__" if eff_opts["target_mode"] == "existing" else pid
            bucket = delivery_groups.setdefault(
                group_bucket_key,
                {"preset_id": pid, "preset_name": pname, "items": []},
            )
            bucket["items"].append(item_obj)

        targets_out: List[Dict[str, Any]] = []
        total_sent = 0
        total_skipped = 0
        total_failed = len(failed_records)

        for bucket in delivery_groups.values():
            try:
                target_info = await ensure_ai_tg_target_entity(
                    client,
                    preset_id=bucket["preset_id"],
                    preset_name=bucket["preset_name"],
                    opts=eff_opts,
                )
                res = await deliver_ai_items_to_tg(
                    client,
                    items=bucket["items"],
                    target_info=target_info,
                    opts=eff_opts,
                )
                total_sent += int(res.get("sent", 0))
                total_skipped += int(res.get("skipped_dup", 0))
                total_failed += int(res.get("failed", 0))
                for fi in (res.get("failed_items") or []):
                    failed_records.append(fi)
                targets_out.append(
                    {
                        "chat_id": target_info["chat_id"],
                        "title": target_info["title"],
                        "created": bool(target_info.get("created")),
                        "preset_id": bucket["preset_id"],
                        "preset_name": bucket["preset_name"],
                        **res,
                    }
                )
            except Exception as bucket_exc:
                err_txt = str(bucket_exc)
                for it in bucket["items"]:
                    failed_records.append({"media_key": it["media_key"], "error": err_txt})
                total_failed += len(bucket["items"])
                if len(delivery_groups) == 1:
                    raise HTTPException(status_code=400, detail=err_txt) from bucket_exc

        return {
            "ok": True,
            "sentCount": total_sent,
            "skippedDupCount": total_skipped,
            "failedCount": total_failed,
            "targets": targets_out,
            "failed": failed_records,
        }
    finally:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)


async def recall_tg_messages_for_cleanup(targets: List[Dict[str, Any]]) -> Dict[str, Any]:
    clean_targets = [t for t in (targets or []) if isinstance(t, dict)]
    if not clean_targets:
        return {"attempted": 0, "deleted": 0, "failedChats": 0, "skippedOffline": False}
    if tg_mgr.stage != "authorized" or not tg_mgr.client:
        try:
            await tg_mgr.try_auto_restore_if_idle()
        except Exception:
            pass
    if tg_mgr.stage != "authorized" or not tg_mgr.client:
        return {"attempted": 0, "deleted": 0, "failedChats": 0, "skippedOffline": True}

    try:
        client = await tg_mgr.ensure_connected()
    except Exception:
        return {"attempted": 0, "deleted": 0, "failedChats": len(clean_targets), "skippedOffline": True}

    attempted = 0
    deleted = 0
    failed_chats = 0

    for item in clean_targets:
        cid = str(item.get("targetChatId") or item.get("target_chat_id") or "").strip()
        raw_ids = item.get("msgIds") or item.get("msg_ids") or []
        msg_ids: List[int] = []
        seen = set()
        for rid in raw_ids:
            try:
                nid = int(str(rid).strip())
            except Exception:
                continue
            if nid > 0 and nid not in seen:
                seen.add(nid)
                msg_ids.append(nid)
        if not cid or not msg_ids:
            continue

        attempted += len(msg_ids)
        try:
            if cid == "me":
                ent: Any = "me"
            else:
                ent = tg_mgr.entity_map.get(cid)
                if ent is None or tg_mgr.is_min_entity(ent):
                    ent = await tg_mgr.resolve_peer_entity(cid, client=client, force_refresh=True)
            for idx in range(0, len(msg_ids), 100):
                chunk = msg_ids[idx : idx + 100]
                try:
                    await asyncio.wait_for(client.delete_messages(ent, chunk, revoke=True), timeout=25.0)
                    deleted += len(chunk)
                except Exception:
                    # Fallback individually in case part of the chunk was already removed
                    for single_id in chunk:
                        try:
                            await asyncio.wait_for(client.delete_messages(ent, [single_id], revoke=True), timeout=12.0)
                            deleted += 1
                        except Exception:
                            pass
        except Exception:
            failed_chats += 1

    return {
        "attempted": attempted,
        "deleted": deleted,
        "failedChats": failed_chats,
        "skippedOffline": False,
    }

