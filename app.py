import asyncio
import hashlib
import mimetypes
import os
import re
import subprocess
import sys
import time
from typing import Any, Dict, Optional

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
import uvicorn

from py_backend import config
from py_backend.db import (
    delete_ai_filter_records,
    delete_custom_lexicon_entry,
    delete_history_entry,
    export_all_custom_lexicon_entries,
    get_ai_filter_counts,
    get_ai_filter_record_by_id,
    get_task_logs_db,
    init_db,
    list_ai_filter_records,
    list_custom_lexicon_entries,
    list_task_runs,
    load_history_index,
    lookup_ai_record_media_urls,
    reconcile_locally_deleted_ai_files,
    reject_passed_ai_filter_record,
    rename_ai_filter_preset_records,
    replace_custom_lexicon_entries,
    sync_deleted_files_with_ledgers,
    upsert_custom_lexicon_entry,
)
from py_backend.ai_vision_service import (
    _detect_image_mime,
    fetch_binary_sync,
    is_allowed_x_media_url,
    is_video_or_gif_media,
    rescue_rejected_items,
    to_x_thumb_and_orig,
)
from py_backend.files_service import (
    batch_delete_downloaded_files,
    delete_local_media_for_ai_record,
    ensure_ai_filter_preset_folder,
    find_local_thumbnail_file,
    invalidate_local_thumb_index_cache,
    list_downloaded_files,
    open_folder_native,
    pick_folder_native,
    resolve_safe_download_target,
)
from py_backend.translate_service import _is_proxy_tcp_reachable
from py_backend.tasks import task_manager
from py_backend.tg_service import push_ai_records_to_tg, recall_tg_messages_for_cleanup, start_tg_download_task, tg_mgr
from py_backend.translate_service import (
    add_builtin_lexicon_category,
    add_builtin_lexicon_word,
    clear_translate_cache,
    delete_builtin_lexicon_category,
    delete_builtin_lexicon_word,
    export_builtin_lexicon_bundle,
    import_builtin_lexicon_bundle,
    list_builtin_lexicon,
    move_builtin_lexicon_word,
    record_builtin_lexicon_click,
    reorder_builtin_lexicon_categories,
    reorder_builtin_lexicon_words,
    translate_terms,
    update_builtin_lexicon_entry,
)
from py_backend.x_service import (
    find_desktop_browser,
    find_gallery_dl_binary,
    start_core_update_task,
    start_x_download_task,
    test_proxy_connectivity,
    x_browser_state,
)

app = FastAPI(title="X & Telegram 媒体下载控制台")

_ALLOWED_ORIGIN_RE = re.compile(
    r"^(?:chrome-extension://[a-z0-9]+|edge-extension://[a-z0-9]+|https?://(?:127\.0\.0\.1|localhost)(?::\d+)?|https://[a-z0-9.-]+\.run\.app)$",
    re.I,
)


@app.middleware("http")
async def extension_cors_middleware(request: Request, call_next):
    origin = request.headers.get("origin", "")
    allowed = bool(origin and _ALLOWED_ORIGIN_RE.match(origin))
    if request.method == "OPTIONS" and request.url.path.startswith("/api/"):
        resp = Response(status_code=204)
    else:
        resp = await call_next(request)
    if allowed:
        resp.headers["Access-Control-Allow-Origin"] = origin
        resp.headers["Vary"] = "Origin"
        resp.headers["Access-Control-Allow-Credentials"] = "true"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
        resp.headers["Access-Control-Allow-Private-Network"] = "true"
    return resp


app.mount(
    "/assets",
    StaticFiles(directory=str(config.DIST_DIR / "assets"), check_dir=False),
    name="dist_assets",
)


_LAST_AUTO_RECONCILE_TS = 0.0
_AUTO_RECONCILE_LOCK: Optional[asyncio.Lock] = None
_AUTO_RECONCILE_BG_TASK: Optional[asyncio.Task] = None


async def auto_reconcile_deleted_ai_files_and_sync_tg(
    force: bool = False,
    custom_dir: str = "",
) -> Dict[str, Any]:
    global _LAST_AUTO_RECONCILE_TS, _AUTO_RECONCILE_LOCK
    if task_manager.is_running():
        return {"movedToRejected": 0, "tgSentRemoved": 0, "tgRecall": None}
    now = time.monotonic()
    if not force and (now - _LAST_AUTO_RECONCILE_TS) < 2.0:
        return {"movedToRejected": 0, "tgSentRemoved": 0, "tgRecall": None}
    if _AUTO_RECONCILE_LOCK is None:
        _AUTO_RECONCILE_LOCK = asyncio.Lock()
    async with _AUTO_RECONCILE_LOCK:
        if task_manager.is_running():
            return {"movedToRejected": 0, "tgSentRemoved": 0, "tgRecall": None}
        now2 = time.monotonic()
        if not force and (now2 - _LAST_AUTO_RECONCILE_TS) < 2.0:
            return {"movedToRejected": 0, "tgSentRemoved": 0, "tgRecall": None}
        _LAST_AUTO_RECONCILE_TS = now2
        ai_cfg = config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS)
        if custom_dir:
            root_dir, _ = config.resolve_local_output_dir(custom_dir)
        elif config.last_output_dir is not None:
            root_dir = config.last_output_dir
        else:
            root_dir, _ = config.resolve_local_output_dir("./downloads")
        rec_res = await asyncio.to_thread(
            reconcile_locally_deleted_ai_files,
            str(root_dir),
            ai_cfg.get("ai_filter_prompt_presets") or [],
            bool(ai_cfg.get("ai_filter_tg_delete_local", False)),
        )
        tg_recall = None
        targets = rec_res.get("tgRecallTargets") or []
        if targets:
            tg_recall = await recall_tg_messages_for_cleanup(targets)
        return {
            "movedToRejected": int(rec_res.get("movedToRejected") or 0),
            "tgSentRemoved": int(rec_res.get("tgSentRemoved") or 0),
            "tgRecall": tg_recall,
        }


async def _idle_local_reconcile_loop() -> None:
    while True:
        try:
            await asyncio.sleep(5.0)
            await auto_reconcile_deleted_ai_files_and_sync_tg(force=False)
        except asyncio.CancelledError:
            break
        except Exception:
            pass


@app.on_event("startup")
async def on_startup() -> None:
    global _AUTO_RECONCILE_BG_TASK
    init_db()
    config.auto_sync_system_proxy()
    await tg_mgr.restore_from_disk_if_present()
    if _AUTO_RECONCILE_BG_TASK is None or _AUTO_RECONCILE_BG_TASK.done():
        _AUTO_RECONCILE_BG_TASK = asyncio.create_task(_idle_local_reconcile_loop())


@app.get("/", response_class=HTMLResponse)
async def serve_index():
    dist_index = config.DIST_DIR / "index.html"
    if not dist_index.is_file() or not (config.DIST_DIR / "assets").is_dir():
        missing_html = """<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>前端尚未构建</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:680px;margin:60px auto;padding:24px;line-height:1.7;color:#1e293b;background:#f8fafc;">
  <h2 style="margin-top:0;color:#b91c1c;">控制台前端尚未构建（缺少 dist 目录）</h2>
  <p>Python 后端已正常运行，但当前目录缺少打包后的前端静态文件（<code>dist/index.html</code>），因此无法渲染界面。</p>
  <p>请在项目根目录打开终端依次运行以下命令后再刷新本页：</p>
  <pre style="background:#0f172a;color:#e2e8f0;padding:14px 16px;border-radius:8px;overflow:auto;">npm install
npm run build</pre>
  <p style="color:#475569;font-size:14px;">或者先运行 <code>npm run dev</code> 直接使用开发服务器访问（默认端口 3000）。</p>
</body>
</html>"""
        return HTMLResponse(
            content=missing_html,
            status_code=503,
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
                "Expires": "0",
            },
        )
    return FileResponse(
        dist_index,
        media_type="text/html; charset=utf-8",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


@app.get("/api/health")
async def api_health():
    init_db()
    config.auto_sync_system_proxy()
    await tg_mgr.try_auto_restore_if_idle()
    auto_sync_reconcile = await auto_reconcile_deleted_ai_files_and_sync_tg()
    bin_path = find_gallery_dl_binary()
    browser_path, browser_name = find_desktop_browser()
    hist = load_history_index()
    return {
        "ok": True,
        "app_id": "x-gallery-dl-console",
        "backend": "python-fastapi-sqlite",
        "exe_found": bool(bin_path),
        "exe_path": bin_path or "",
        "proxy": config.user_settings.get("proxy", ""),
        "has_proxy": bool(config.user_settings.get("proxy", "")),
        "proxy_mode": config.user_settings.get("proxy_mode", "auto"),
        "proxy_auto_synced": bool(config.proxy_sync_state.get("auto_synced")),
        "proxy_last_sync_at": config.proxy_sync_state.get("last_sync_at", ""),
        "has_token": bool(config.user_settings.get("auth_token", "")),
        "token_fingerprint": (
            hashlib.sha256(str(config.user_settings.get("auth_token", "")).strip().encode("utf-8")).hexdigest()[:16]
            if str(config.user_settings.get("auth_token", "")).strip()
            else ""
        ),
        "has_grok_api_key": bool(config.get_effective_grok_config().get("any_key_configured")),
        "grok_model": config.get_effective_grok_config().get("model", ""),
        "ai_vision_model": str(config.user_settings.get("ai_vision_model") or "").strip(),
        "ai_vision_reasoning_effort": config.get_effective_grok_config().get("vision_reasoning_effort", "auto"),
        "ai_vision_model_params": config.get_effective_grok_config().get("vision_model_params", config.DEFAULT_AI_MODEL_PARAMS),
        "ai_vision_model_catalog": config.get_ai_model_catalog_status(),
        "grok_temperature": config.normalize_grok_temperature(config.user_settings.get("grok_temperature")),
        "grok_model_params": config.normalize_ai_model_params(config.user_settings, config.DEFAULT_AI_MODEL_PARAMS, strict=False),
        "ai_filter_settings": config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS),
        "ai_filter_counts": get_ai_filter_counts(),
        "auto_reconcile": auto_sync_reconcile,
        "is_windows": sys.platform == "win32",
        "history_count": hist["total"],
        "history_path": hist["path"],
        "db_path": hist["db_path"],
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
    safe_url = config.validate_x_url(str(body.get("x_url") or "https://x.com"))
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
    safe_url = config.validate_x_url(str(body.get("url") or "https://x.com"))
    x_browser_state["last_x_url"] = safe_url
    return {"ok": True, "fallback": True, "url": safe_url}


@app.post("/api/x-browser/sync-token")
async def api_xbrowser_sync_token():
    has_token = bool(config.user_settings.get("auth_token", ""))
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
        return {"ok": True, "synced": False, "changed": False, "detail": "未收到有效 auth_token"}
    prev_token = str(config.user_settings.get("auth_token") or "").strip()
    changed = prev_token != token
    if changed:
        config.user_settings["auth_token"] = token
        config.save_user_settings(config.user_settings)
    x_browser_state["token_synced"] = True
    x_browser_state["last_sync_at"] = config.now_hms()
    token_fp = hashlib.sha256(token.encode("utf-8")).hexdigest()[:16]
    return {
        "ok": True,
        "synced": True,
        "changed": changed,
        "has_token": True,
        "token_fingerprint": token_fp,
        "last_sync_at": x_browser_state["last_sync_at"],
    }


@app.post("/api/test-proxy")
async def api_test_proxy(req: Request):
    body = await req.json()
    return await test_proxy_connectivity(body)


@app.get("/api/settings")
async def api_get_settings():
    config.auto_sync_system_proxy()
    grok_cfg = config.get_effective_grok_config()
    raw_saved_key = str(config.user_settings.get("grok_api_key") or "").strip()
    effective_key = str(grok_cfg.get("api_key") or "").strip()
    ai_models = config.user_settings.get("ai_models")
    if not isinstance(ai_models, list):
        ai_models = list(config.DEFAULT_AI_MODELS)
    custom_prompt = str(config.user_settings.get("grok_system_prompt") or "").strip()
    model_params = (
        grok_cfg.get("model_params")
        if isinstance(grok_cfg.get("model_params"), dict)
        else config.normalize_ai_model_params(config.user_settings, config.DEFAULT_AI_MODEL_PARAMS, strict=False)
    )
    ai_filter_params = config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS)
    return {
        "auth_token": config.user_settings.get("auth_token", ""),
        "proxy": config.user_settings.get("proxy", ""),
        "proxy_mode": config.user_settings.get("proxy_mode", "auto"),
        "grok_api_base": grok_cfg["api_base"],
        "grok_model": grok_cfg["model"],
        "ai_vision_model": str(config.user_settings.get("ai_vision_model") or "").strip(),
        "ai_vision_reasoning_effort": grok_cfg.get("vision_reasoning_effort", "auto"),
        "ai_vision_model_params": grok_cfg.get("vision_model_params", config.DEFAULT_AI_MODEL_PARAMS),
        "grok_use_proxy": bool(grok_cfg["use_proxy"]),
        "grok_temperature": config.normalize_grok_temperature(grok_cfg.get("temperature")),
        **model_params,
        **ai_filter_params,
        "default_ai_filter_prompt": config.DEFAULT_AI_FILTER_PROMPT,
        "grok_system_prompt": custom_prompt or config.DEFAULT_GROK_SYSTEM_PROMPT,
        "default_grok_system_prompt": config.DEFAULT_GROK_SYSTEM_PROMPT,
        "grok_system_prompt_customized": bool(custom_prompt),
        "has_grok_api_key": bool(grok_cfg.get("any_key_configured")),
        "grok_api_key_masked": config.mask_secret_key(raw_saved_key or effective_key),
        "ai_models": ai_models,
        "ai_api_groups": config.get_sanitized_ai_api_groups(),
        "ai_api_keys": config.get_sanitized_ai_api_keys(),
        "proxy_auto_synced": bool(config.proxy_sync_state.get("auto_synced")),
        "proxy_last_sync_at": config.proxy_sync_state.get("last_sync_at", ""),
    }


@app.post("/api/settings")
async def api_save_settings(req: Request):
    body = await req.json()
    try:
        auth_token = str(body.get("auth_token") or "").strip()
        proxy = config.normalize_proxy_url(str(body.get("proxy") or ""))
        req_mode = str(body.get("proxy_mode") or "").strip().lower()
        if req_mode in ("auto", "manual"):
            proxy_mode = req_mode
        else:
            sys_res = config.read_windows_system_proxy()
            proxy_mode = "auto" if (proxy and sys_res.get("enabled") and sys_res.get("proxy") == proxy) else "manual"

        grok_api_base = config.normalize_grok_api_base(
            str(body.get("grok_api_base") if "grok_api_base" in body else config.user_settings.get("grok_api_base", ""))
        )
        grok_model = config.normalize_grok_model(
            str(body.get("grok_model") if "grok_model" in body else config.user_settings.get("grok_model", ""))
        )
        ai_vision_model = config.normalize_grok_model(
            str(body.get("ai_vision_model") if "ai_vision_model" in body else config.user_settings.get("ai_vision_model", ""))
        )
        ai_vision_reasoning_effort = config.normalize_grok_reasoning_effort(
            body.get("ai_vision_reasoning_effort")
            if "ai_vision_reasoning_effort" in body
            else config.user_settings.get("ai_vision_reasoning_effort"),
            strict=("ai_vision_reasoning_effort" in body),
        )
        curr_vp_raw = config.user_settings.get("ai_vision_model_params")
        current_vision_params = config.normalize_ai_model_params(
            curr_vp_raw if isinstance(curr_vp_raw, dict) else {},
            {**config.DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": config.normalize_grok_reasoning_effort(config.user_settings.get("ai_vision_reasoning_effort"))},
            strict=False,
        )
        raw_vp = body.get("ai_vision_model_params") if isinstance(body, dict) else None
        next_vision_params = config.normalize_ai_model_params(
            raw_vp if isinstance(raw_vp, dict) else {},
            {**current_vision_params, "grok_reasoning_effort": ai_vision_reasoning_effort},
            strict=isinstance(raw_vp, dict),
        )
        if isinstance(raw_vp, dict) and "grok_reasoning_effort" in raw_vp:
            ai_vision_reasoning_effort = next_vision_params["grok_reasoning_effort"]
        else:
            next_vision_params["grok_reasoning_effort"] = ai_vision_reasoning_effort
        grok_use_proxy = (
            bool(body.get("grok_use_proxy"))
            if "grok_use_proxy" in body
            else bool(config.user_settings.get("grok_use_proxy", False))
        )
        current_model_params = config.normalize_ai_model_params(
            config.user_settings, config.DEFAULT_AI_MODEL_PARAMS, strict=False
        )
        next_model_params = config.normalize_ai_model_params(
            body if isinstance(body, dict) else {}, current_model_params, strict=True
        )
        current_ai_filter = config.normalize_ai_filter_settings(
            config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS
        )
        next_ai_filter = config.normalize_ai_filter_settings(
            body if isinstance(body, dict) else {}, current_ai_filter
        )
        grok_system_prompt = (
            config.normalize_grok_system_prompt(body.get("grok_system_prompt"))
            if "grok_system_prompt" in body
            else str(config.user_settings.get("grok_system_prompt") or "").strip()
        )

        if "ai_models" in body and isinstance(body.get("ai_models"), list):
            ai_models = config.normalize_ai_models(body.get("ai_models"), fallback_to_default=False)
        else:
            existing_models = config.user_settings.get("ai_models")
            ai_models = list(existing_models) if isinstance(existing_models, list) else list(config.DEFAULT_AI_MODELS)

        existing_groups = config.user_settings.get("ai_api_groups")
        existing_keys = config.user_settings.get("ai_api_keys")
        if "ai_api_groups" in body and isinstance(body.get("ai_api_groups"), list):
            ai_api_groups = config.normalize_ai_api_groups(
                body.get("ai_api_groups"),
                existing_groups=existing_groups if isinstance(existing_groups, list) else None,
                existing_keys=existing_keys if isinstance(existing_keys, list) else None,
                legacy_base=grok_api_base,
                legacy_model=grok_model,
                strict=True,
            )
            ai_api_keys = config.flatten_ai_api_groups(ai_api_groups)
            p_base, p_key = config._pick_primary_pair(ai_api_groups, grok_model)
            grok_api_base = p_base or grok_api_base
            grok_api_key = p_key
        elif "ai_api_keys" in body and isinstance(body.get("ai_api_keys"), list):
            ai_api_groups = config.normalize_ai_api_groups(
                None,
                existing_groups=existing_groups if isinstance(existing_groups, list) else None,
                existing_keys=existing_keys if isinstance(existing_keys, list) else None,
                legacy_keys_list=body.get("ai_api_keys"),
                legacy_base=grok_api_base,
                legacy_model=grok_model,
                strict=True,
            )
            ai_api_keys = config.flatten_ai_api_groups(ai_api_groups)
            p_base, p_key = config._pick_primary_pair(ai_api_groups, grok_model)
            grok_api_base = p_base or grok_api_base
            grok_api_key = p_key
        else:
            if bool(body.get("clear_grok_api_key")):
                grok_api_key = ""
            elif "grok_api_key" in body and str(body.get("grok_api_key") or "").strip():
                grok_api_key = str(body.get("grok_api_key") or "").strip()
            else:
                grok_api_key = str(config.user_settings.get("grok_api_key") or "").strip()
            ai_api_groups = config.normalize_ai_api_groups(
                existing_groups if isinstance(existing_groups, list) else None,
                existing_groups=existing_groups if isinstance(existing_groups, list) else None,
                existing_keys=existing_keys if isinstance(existing_keys, list) else None,
                legacy_keys_list=existing_keys if isinstance(existing_keys, list) else None,
                legacy_base=grok_api_base,
                legacy_key=grok_api_key,
                legacy_model=grok_model,
            )
            has_scalar_api_mutation = ("grok_api_base" in body) or ("grok_api_key" in body) or bool(body.get("clear_grok_api_key"))
            if has_scalar_api_mutation and ai_api_groups:
                model_low = grok_model.strip().lower()
                target_group = ai_api_groups[0]
                target_key = target_group["keys"][0] if target_group.get("keys") else None
                if model_low:
                    found = False
                    for grp in ai_api_groups:
                        for k_slot in (grp.get("keys") or []):
                            if any(str(m or "").strip().lower() == model_low for m in (k_slot.get("bound_models") or [])):
                                target_group = grp
                                target_key = k_slot
                                found = True
                                break
                        if found:
                            break
                if "grok_api_base" in body:
                    target_group["api_base"] = grok_api_base
                if target_key is not None and (bool(body.get("clear_grok_api_key")) or ("grok_api_key" in body)):
                    target_key["api_key"] = grok_api_key
            p_base, p_key = config._pick_primary_pair(ai_api_groups, grok_model)
            grok_api_base = p_base or grok_api_base
            grok_api_key = p_key
            ai_api_keys = config.flatten_ai_api_groups(ai_api_groups)

        config.user_settings["auth_token"] = auth_token
        config.user_settings["proxy"] = proxy
        config.user_settings["proxy_mode"] = proxy_mode
        config.user_settings["grok_api_base"] = grok_api_base
        config.user_settings["grok_api_key"] = grok_api_key
        config.user_settings["grok_model"] = grok_model
        config.user_settings["ai_vision_model"] = ai_vision_model
        config.user_settings["ai_vision_reasoning_effort"] = ai_vision_reasoning_effort
        config.user_settings["ai_vision_model_params"] = next_vision_params
        config.user_settings["grok_use_proxy"] = grok_use_proxy
        config.user_settings.update(next_model_params)
        config.user_settings.update(next_ai_filter)
        config.user_settings["grok_system_prompt"] = grok_system_prompt
        config.user_settings["ai_models"] = ai_models
        config.user_settings["ai_api_groups"] = ai_api_groups
        config.user_settings["ai_api_keys"] = ai_api_keys
        config.save_user_settings(config.user_settings)
        for p in next_ai_filter.get("ai_filter_prompt_presets") or []:
            if isinstance(p, dict) and p.get("id") and p.get("name"):
                rename_ai_filter_preset_records(str(p["id"]), str(p["name"]))
        clear_translate_cache()

        if proxy_mode == "auto":
            config.auto_sync_system_proxy()
        else:
            config.proxy_sync_state["auto_synced"] = False
        effective_cfg = config.get_effective_grok_config()
        effective_key = str(effective_cfg.get("api_key") or "").strip()
        return {
            "ok": True,
            "has_token": bool(config.user_settings.get("auth_token")),
            "has_proxy": bool(config.user_settings.get("proxy")),
            "proxy": config.user_settings.get("proxy", ""),
            "proxy_mode": config.user_settings.get("proxy_mode", "auto"),
            "grok_api_base": effective_cfg.get("api_base", grok_api_base),
            "grok_model": grok_model,
            "ai_vision_model": ai_vision_model,
            "ai_vision_reasoning_effort": ai_vision_reasoning_effort,
            "ai_vision_model_params": next_vision_params,
            "grok_use_proxy": grok_use_proxy,
            **next_model_params,
            **next_ai_filter,
            "default_ai_filter_prompt": config.DEFAULT_AI_FILTER_PROMPT,
            "grok_system_prompt": grok_system_prompt or config.DEFAULT_GROK_SYSTEM_PROMPT,
            "default_grok_system_prompt": config.DEFAULT_GROK_SYSTEM_PROMPT,
            "grok_system_prompt_customized": bool(grok_system_prompt),
            "has_grok_api_key": bool(effective_cfg.get("any_key_configured")),
            "grok_api_key_masked": config.mask_secret_key(grok_api_key or effective_key),
            "ai_models": ai_models,
            "ai_api_groups": config.get_sanitized_ai_api_groups(),
            "ai_api_keys": config.get_sanitized_ai_api_keys(),
            "proxy_auto_synced": bool(config.proxy_sync_state.get("auto_synced")),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/settings/temperature")
async def api_save_temperature(req: Request):
    body = await req.json()
    try:
        raw_temp = body.get("grok_temperature") if "grok_temperature" in body else body.get("temperature")
        grok_temperature = config.normalize_grok_temperature(raw_temp, strict=True)
        config.user_settings["grok_temperature"] = grok_temperature
        config.save_user_settings(config.user_settings)
        clear_translate_cache()
        return {
            "ok": True,
            "grok_temperature": grok_temperature,
            "model_params": config.normalize_ai_model_params(
                config.user_settings, config.DEFAULT_AI_MODEL_PARAMS, strict=False
            ),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/settings/model-params")
async def api_save_model_params(req: Request):
    body = await req.json()
    try:
        src = body if isinstance(body, dict) else {}
        current_params = config.normalize_ai_model_params(
            config.user_settings, config.DEFAULT_AI_MODEL_PARAMS, strict=False
        )
        next_params = config.normalize_ai_model_params(src, current_params, strict=True)
        config.user_settings.update(next_params)
        if "grok_model" in src:
            next_grok_model = config.normalize_grok_model(str(src.get("grok_model") or ""))
            config.user_settings["grok_model"] = next_grok_model
            groups = config.user_settings.get("ai_api_groups") or []
            p_base, p_key = config._pick_primary_pair(groups, next_grok_model)
            if p_base:
                config.user_settings["grok_api_base"] = p_base
            if p_key:
                config.user_settings["grok_api_key"] = p_key
        config.save_user_settings(config.user_settings)
        clear_translate_cache()
        return {
            "ok": True,
            "grok_model": str(config.user_settings.get("grok_model") or "").strip(),
            "grok_temperature": next_params["grok_temperature"],
            "model_params": next_params,
            "ai_vision_model_catalog": config.get_ai_model_catalog_status(),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/settings/ai-filter")
async def api_save_ai_filter(req: Request):
    body = await req.json()
    try:
        current_cfg = config.normalize_ai_filter_settings(
            config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS
        )
        next_cfg = config.normalize_ai_filter_settings(
            body if isinstance(body, dict) else {}, current_cfg
        )
        config.user_settings.update(next_cfg)
        config.save_user_settings(config.user_settings)
        for p in next_cfg.get("ai_filter_prompt_presets") or []:
            if isinstance(p, dict) and p.get("id") and p.get("name"):
                rename_ai_filter_preset_records(str(p["id"]), str(p["name"]))
        return {"ok": True, "ai_filter_settings": next_cfg, "ai_filter_counts": get_ai_filter_counts()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/settings/ai-vision")
async def api_save_ai_vision(req: Request):
    body = await req.json()
    try:
        src = body if isinstance(body, dict) else {}
        ai_vision_model = (
            config.normalize_grok_model(str(src.get("ai_vision_model") or ""))
            if "ai_vision_model" in src
            else str(config.user_settings.get("ai_vision_model") or "").strip()
        )
        curr_effort = config.normalize_grok_reasoning_effort(config.user_settings.get("ai_vision_reasoning_effort"))
        curr_vp_raw = config.user_settings.get("ai_vision_model_params")
        current_vision_params = config.normalize_ai_model_params(
            curr_vp_raw if isinstance(curr_vp_raw, dict) else {},
            {**config.DEFAULT_AI_MODEL_PARAMS, "grok_reasoning_effort": curr_effort},
            strict=False,
        )
        raw_vp = src.get("ai_vision_model_params")
        if isinstance(raw_vp, dict):
            next_vision_params = config.normalize_ai_model_params(raw_vp, current_vision_params, strict=True)
            if "ai_vision_reasoning_effort" in src and "grok_reasoning_effort" not in raw_vp:
                ai_vision_reasoning_effort = config.normalize_grok_reasoning_effort(src.get("ai_vision_reasoning_effort"), strict=True)
                next_vision_params["grok_reasoning_effort"] = ai_vision_reasoning_effort
            else:
                ai_vision_reasoning_effort = next_vision_params["grok_reasoning_effort"]
        elif "ai_vision_reasoning_effort" in src:
            ai_vision_reasoning_effort = config.normalize_grok_reasoning_effort(src.get("ai_vision_reasoning_effort"), strict=True)
            next_vision_params = {**current_vision_params, "grok_reasoning_effort": ai_vision_reasoning_effort}
        else:
            ai_vision_reasoning_effort = current_vision_params["grok_reasoning_effort"]
            next_vision_params = current_vision_params

        config.user_settings["ai_vision_model"] = ai_vision_model
        config.user_settings["ai_vision_reasoning_effort"] = ai_vision_reasoning_effort
        config.user_settings["ai_vision_model_params"] = next_vision_params
        config.save_user_settings(config.user_settings)
        return {
            "ok": True,
            "ai_vision_model": ai_vision_model,
            "ai_vision_reasoning_effort": ai_vision_reasoning_effort,
            "ai_vision_model_params": next_vision_params,
            "ai_vision_model_catalog": config.get_ai_model_catalog_status(),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/ai-filter/presets/ensure-folder")
async def api_ai_filter_ensure_folder(req: Request):
    body = await req.json()
    if not isinstance(body, dict):
        body = {}
    return ensure_ai_filter_preset_folder(
        output_dir=str(body.get("output_dir") or "./downloads"),
        folder_name=str(body.get("folder_name") or body.get("folderName") or ""),
        old_folder_name=str(body.get("old_folder_name") or body.get("oldFolderName") or ""),
        preset_id=str(body.get("preset_id") or body.get("presetId") or ""),
        preset_name=str(body.get("preset_name") or body.get("presetName") or ""),
    )


@app.get("/api/system-proxy")
async def api_system_proxy(apply: bool = Query(False)):
    if apply:
        res = config.auto_sync_system_proxy(force_enable_auto=True)
        return {
            "enabled": res["enabled"],
            "proxy": res["proxy"] if res["enabled"] else "",
            "detail": res["detail"],
            "applied": bool(res["synced"]),
        }
    return config.read_windows_system_proxy()


@app.post("/api/translate")
async def api_translate(req: Request):
    body = await req.json()
    return await translate_terms(body)


@app.get("/api/lexicon/custom")
async def api_lexicon_custom_list(q: str = Query("")):
    res = list_custom_lexicon_entries(q)
    return {"ok": True, **res}


@app.post("/api/lexicon/custom")
async def api_lexicon_custom_save(req: Request):
    body = await req.json()
    source_text = str(body.get("source_text") or "").strip()
    source_lang = str(body.get("source_lang") or "").strip().lower()
    target_lang = str(body.get("target_lang") or "").strip().lower()
    raw_terms = body.get("terms")
    if isinstance(raw_terms, list):
        terms_list = [str(x or "") for x in raw_terms]
    elif isinstance(body.get("text"), str):
        terms_list = [str(body.get("text"))]
    else:
        terms_list = []

    if not source_text or target_lang not in ("zh", "en", "ja", "ko"):
        raise HTTPException(status_code=400, detail="请提供有效的原词条和目标语言")
    entry = upsert_custom_lexicon_entry(
        source_text=source_text,
        target_lang=target_lang,
        terms=terms_list,
        source_lang=source_lang,
    )
    if not entry:
        raise HTTPException(status_code=400, detail="译词内容不能为空")
    return {"ok": True, "entry": entry}


@app.post("/api/lexicon/custom/delete")
async def api_lexicon_custom_delete(req: Request):
    body = await req.json()
    res = delete_custom_lexicon_entry(
        record_id=body.get("id") if isinstance(body.get("id"), int) else None,
        source_text=body.get("source_text") if isinstance(body.get("source_text"), str) else None,
        source_key=body.get("source_key") if isinstance(body.get("source_key"), str) else None,
        target_lang=body.get("target_lang") if isinstance(body.get("target_lang"), str) else None,
        clear_all=bool(body.get("clearAll")),
    )
    return {"ok": True, **res}


@app.get("/api/lexicon/builtin")
async def api_lexicon_builtin_list():
    return list_builtin_lexicon()


@app.post("/api/lexicon/builtin/add")
async def api_lexicon_builtin_add(req: Request):
    body = await req.json()
    return await add_builtin_lexicon_word(
        str(body.get("word") or ""),
        str(body.get("sourceLang") or "auto"),
        str(body.get("category") or ""),
    )


@app.post("/api/lexicon/builtin/update")
async def api_lexicon_builtin_update(req: Request):
    body = await req.json()
    return update_builtin_lexicon_entry(body)


@app.post("/api/lexicon/builtin/delete")
async def api_lexicon_builtin_delete(req: Request):
    body = await req.json()
    return delete_builtin_lexicon_word(str(body.get("word") or ""))


@app.post("/api/lexicon/builtin/click")
async def api_lexicon_builtin_click(req: Request):
    body = await req.json()
    return record_builtin_lexicon_click(str(body.get("word") or ""))


@app.post("/api/lexicon/builtin/move")
async def api_lexicon_builtin_move(req: Request):
    body = await req.json()
    return move_builtin_lexicon_word(str(body.get("word") or ""), str(body.get("category") or ""))


@app.post("/api/lexicon/builtin/reorder")
async def api_lexicon_builtin_reorder(req: Request):
    body = await req.json()
    return reorder_builtin_lexicon_words(
        str(body.get("sourceWord") or ""),
        str(body.get("targetWord") or ""),
        str(body.get("targetCategory") or ""),
    )


@app.post("/api/lexicon/builtin/categories/add")
async def api_lexicon_builtin_category_add(req: Request):
    body = await req.json()
    return add_builtin_lexicon_category(str(body.get("name") or ""))


@app.post("/api/lexicon/builtin/categories/delete")
async def api_lexicon_builtin_category_delete(req: Request):
    body = await req.json()
    return delete_builtin_lexicon_category(str(body.get("name") or ""))


@app.post("/api/lexicon/builtin/categories/reorder")
async def api_lexicon_builtin_category_reorder(req: Request):
    body = await req.json()
    return reorder_builtin_lexicon_categories(body.get("categories"))


@app.post("/api/open-folder")
async def api_open_folder(req: Request):
    body = await req.json()
    return open_folder_native(str(body.get("path") or "./downloads"))


@app.post("/api/run")
async def api_run_x(req: Request):
    payload = await req.json()
    raw_dir = str(payload.get("output_dir") or "") if isinstance(payload, dict) else ""
    await auto_reconcile_deleted_ai_files_and_sync_tg(force=True, custom_dir=raw_dir)
    return start_x_download_task(payload)


@app.post("/api/update-core")
async def api_update_core():
    return start_core_update_task()


@app.post("/api/stop")
async def api_stop():
    return {"ok": True, "stopped": task_manager.stop()}


@app.get("/api/status")
async def api_status(offset: int = Query(0, ge=0)):
    return task_manager.get_status(offset)


@app.get("/api/tasks")
async def api_tasks_list(limit: int = Query(50, ge=1, le=200)):
    return {"ok": True, "tasks": list_task_runs(limit)}


@app.get("/api/tasks/{task_id}/logs")
async def api_task_logs(task_id: int, limit: int = Query(500, ge=1, le=2000)):
    return {"ok": True, "task_id": task_id, "logs": get_task_logs_db(task_id, limit)}


@app.post("/api/pick-folder")
async def api_pick_folder():
    return await pick_folder_native()


@app.get("/api/downloads/list")
async def api_downloads_list(dir: str = Query("")):
    await auto_reconcile_deleted_ai_files_and_sync_tg(custom_dir=dir)
    return list_downloaded_files(dir)


@app.get("/api/downloads/preview")
async def api_downloads_preview(path: str = Query(""), dir: str = Query("")):
    target = resolve_safe_download_target(path, dir)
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
    target = resolve_safe_download_target(str(body.get("path") or ""), str(body.get("dir") or ""))
    if sys.platform == "win32":
        subprocess.Popen(["explorer.exe", f"/select,{target}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "opened": True, "message": "已在资源管理器中定位该文件"}
    return {"ok": True, "opened": False, "message": "仅支持在 Windows 本地定位文件"}


@app.post("/api/downloads/delete")
async def api_downloads_delete(req: Request):
    body = await req.json()
    rel_path = str(body.get("path") or "")
    custom_dir = str(body.get("dir") or "")
    target = resolve_safe_download_target(rel_path, custom_dir)
    try:
        target.unlink()
        invalidate_local_thumb_index_cache()
        sync_res = sync_deleted_files_with_ledgers([rel_path])
        tg_recall = await recall_tg_messages_for_cleanup(sync_res.get("tgRecallTargets") or [])
        return {
            "ok": True,
            "deleted": rel_path,
            "message": "已删除文件",
            "historyTotal": sync_res["historyTotal"],
            "aiMovedToRejected": sync_res["aiMovedToRejected"],
            "tgSentRemoved": sync_res.get("tgSentRemoved", 0),
            "tgRecall": tg_recall,
            "counts": sync_res["counts"],
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"删除文件失败: {exc}")


@app.post("/api/downloads/batch-delete")
async def api_downloads_batch_delete(req: Request):
    body = await req.json()
    raw_paths = body.get("paths")
    if not isinstance(raw_paths, list) or not raw_paths:
        raise HTTPException(status_code=400, detail="请至少选择一个要删除的文件")
    custom_dir = str(body.get("dir") or "")
    res = batch_delete_downloaded_files([str(p or "") for p in raw_paths], custom_dir)
    if res.get("deletedCount", 0) > 0:
        invalidate_local_thumb_index_cache()
        sync_res = sync_deleted_files_with_ledgers(res.get("deleted") or [])
        tg_recall = await recall_tg_messages_for_cleanup(sync_res.get("tgRecallTargets") or [])
        res["historyTotal"] = sync_res["historyTotal"]
        res["aiMovedToRejected"] = sync_res["aiMovedToRejected"]
        res["tgSentRemoved"] = sync_res.get("tgSentRemoved", 0)
        res["tgRecall"] = tg_recall
        res["counts"] = sync_res["counts"]
    return res


@app.get("/api/backup/export")
async def api_backup_export(include_secrets: str = Query("0")):
    include_sec = include_secrets == "1"
    builtin_bundle = export_builtin_lexicon_bundle()
    custom_entries = export_all_custom_lexicon_entries()
    settings_bundle = config.export_user_settings_bundle(include_secrets=include_sec)
    tg_session_bundle = tg_mgr.export_session_bundle(include_secrets=include_sec)
    return {
        "ok": True,
        "version": 1,
        "exported_at": config.now_timestamp(),
        "include_secrets": include_sec,
        "settings": settings_bundle,
        "tg_session": tg_session_bundle,
        "builtin_lexicon": builtin_bundle,
        "custom_lexicon": custom_entries,
    }


@app.post("/api/backup/import")
async def api_backup_import(req: Request):
    body = await req.json()
    bundle = body.get("bundle") if isinstance(body.get("bundle"), dict) else body
    if not isinstance(bundle, dict):
        raise HTTPException(status_code=400, detail="备份文件格式无效，请上传导出的 JSON 备份文件")
    mode = "overwrite" if str(body.get("mode") or "merge").strip().lower() == "overwrite" else "merge"
    import_settings_flag = body.get("import_settings", True)
    import_lexicon_flag = body.get("import_lexicon", True)

    summary: dict = {"mode": mode}
    try:
        if import_settings_flag and isinstance(bundle.get("settings"), dict):
            summary["settings"] = config.import_user_settings_bundle(bundle["settings"])
        if import_settings_flag and isinstance(bundle.get("tg_session"), dict):
            summary["tg_session"] = await tg_mgr.import_session_bundle(bundle["tg_session"], try_connect=True)
        if import_lexicon_flag:
            bl = bundle.get("builtin_lexicon")
            if isinstance(bl, dict):
                summary["builtin_lexicon"] = import_builtin_lexicon_bundle(
                    bl.get("entries"),
                    bl.get("categories"),
                    mode=mode,
                )
            cl = bundle.get("custom_lexicon")
            if isinstance(cl, list):
                summary["custom_lexicon"] = replace_custom_lexicon_entries(cl, mode=mode)
        clear_translate_cache()
        return {"ok": True, "imported": summary}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"导入备份失败: {exc}")


@app.get("/api/downloads/file")
async def api_downloads_file(path: str = Query(""), dir: str = Query(""), inline: str = Query("0")):
    target = resolve_safe_download_target(path, dir)
    safe_inline_exts = {
        ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".jfif", ".bmp", ".heic",
        ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".3gp", ".ogv",
        ".txt", ".json",
    }
    if inline == "1" and target.suffix.lower() in safe_inline_exts:
        return FileResponse(target, headers={"X-Content-Type-Options": "nosniff"})
    return FileResponse(target, filename=target.name, headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/history")
async def api_history_list(q: str = Query("")):
    await auto_reconcile_deleted_ai_files_and_sync_tg()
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
        "db_path": data["db_path"],
        "entries": list(reversed(entries))[:500],
    }


@app.post("/api/history/delete")
async def api_history_delete(req: Request):
    body = await req.json()
    res = delete_history_entry(
        record_id=body.get("id") if isinstance(body.get("id"), int) else None,
        line_index=body.get("lineIndex") if isinstance(body.get("lineIndex"), int) else None,
        raw=body.get("raw") if isinstance(body.get("raw"), str) else None,
        clear_all=bool(body.get("clearAll")),
    )
    tg_recall = await recall_tg_messages_for_cleanup(res.pop("tgRecallTargets", []) or [])
    return {"ok": True, **res, "tgRecall": tg_recall}


@app.post("/api/history/open")
async def api_history_open():
    load_history_index()
    if not config.HISTORY_TXT_PATH.exists():
        config.HISTORY_TXT_PATH.write_text(f"{config.HISTORY_HEADER}\n", encoding="utf-8")
    if sys.platform == "win32":
        try:
            subprocess.Popen(["notepad.exe", str(config.HISTORY_TXT_PATH)])
        except Exception:
            os.startfile(str(config.HISTORY_TXT_PATH))  # type: ignore[attr-defined]
        return {"ok": True, "opened": True, "path": str(config.HISTORY_TXT_PATH), "message": "已在记事本中打开 downloaded_history.txt"}
    return {"ok": True, "opened": False, "path": str(config.HISTORY_TXT_PATH), "message": "请点击右侧「管理去重记录」直接查看或删条。"}


@app.get("/api/ai-filter/records")
async def api_ai_filter_records(
    verdict: str = Query("all"),
    q: str = Query(""),
    preset_id: str = Query(""),
    output_dir: str = Query(""),
):
    await auto_reconcile_deleted_ai_files_and_sync_tg(custom_dir=output_dir)
    data = list_ai_filter_records(verdict, q, preset_id)
    return {"ok": True, **data}


@app.post("/api/ai-filter/records/delete")
async def api_ai_filter_records_delete(req: Request):
    body = await req.json()
    raw_pid = body.get("preset_id") if isinstance(body, dict) else None
    if not raw_pid and isinstance(body, dict):
        raw_pid = body.get("presetId")
    res = delete_ai_filter_records(
        record_id=body.get("id") if isinstance(body.get("id"), int) else None,
        verdict=body.get("verdict") if isinstance(body.get("verdict"), str) else None,
        preset_id=raw_pid if isinstance(raw_pid, str) else None,
        clear_all=bool(body.get("clearAll")),
    )
    tg_recall = await recall_tg_messages_for_cleanup(res.pop("tgRecallTargets", []) or [])
    return {"ok": True, **res, "tgRecall": tg_recall}


@app.post("/api/ai-filter/records/reject")
async def api_ai_filter_records_reject(req: Request):
    body = await req.json()
    if not isinstance(body, dict) or not isinstance(body.get("id"), int):
        raise HTTPException(status_code=400, detail="请提供有效的 AI 记录 ID")
    record_id = int(body["id"])
    rec = get_ai_filter_record_by_id(record_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="未找到对应 AI 记录")

    custom_dir = str(body.get("output_dir") or "./downloads")
    ai_cfg = config.normalize_ai_filter_settings(config.user_settings, config.DEFAULT_AI_FILTER_SETTINGS)
    preset_lookup = {str(p.get("id") or ""): p for p in (ai_cfg.get("ai_filter_prompt_presets") or [])}
    matched_preset = preset_lookup.get(str(rec.get("preset_id") or ""))
    preset_folder = (
        str(body.get("preset_folder") or "").strip()
        or str((matched_preset or {}).get("folderName") or "").strip()
        or str(rec.get("preset_name") or "").strip()
    )

    deleted_file = False
    if str(rec.get("verdict") or "").lower() == "passed":
        deleted_file = delete_local_media_for_ai_record(
            custom_dir=custom_dir,
            filename=str(rec.get("filename") or ""),
            author=str(rec.get("author") or ""),
            preset_folder=preset_folder,
            x_pair_key=str(rec.get("x_pair_key") or ""),
            x_tweet_id=str(rec.get("x_tweet_id") or ""),
        )

    res = reject_passed_ai_filter_record(record_id, str(body.get("reason") or ""))
    tg_recall = await recall_tg_messages_for_cleanup(res.pop("tgRecallTargets", []) or [])
    return {"ok": True, "deletedFile": deleted_file, **res, "tgRecall": tg_recall}


@app.post("/api/ai-filter/rescue")
async def api_ai_filter_rescue(req: Request):
    body = await req.json()
    return await rescue_rejected_items(body if isinstance(body, dict) else {})


_REMOTE_THUMB_CACHE: dict = {}
_SYNDICATION_MEDIA_CACHE: dict = {}
_REMOTE_THUMB_SEM = None
_INFLIGHT_THUMB_TASKS: dict = {}


def _fetch_syndication_photo_urls_sync(tweet_id: str, pair_key: str, proxy_routes: list) -> list:
    import json
    import shutil
    import urllib.request

    tid = str(tweet_id or "").strip()
    if not tid or not re.match(r"^\d{15,20}$", tid):
        return []

    url = f"https://cdn.syndication.twimg.com/tweet-result?id={tid}&token=x"
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    raw_json = ""
    for route in proxy_routes:
        if route and not _is_proxy_tcp_reachable(route, timeout_sec=1.0):
            continue
        try:
            if route and route.lower().startswith("socks"):
                curl_bin = shutil.which("curl.exe") or shutil.which("curl")
                if not curl_bin:
                    continue
                proc = subprocess.run(
                    [curl_bin, "-sS", "-L", "--fail", "--connect-timeout", "5", "--max-time", "8", "--proxy", route, "-A", ua, url],
                    capture_output=True,
                    timeout=10,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
                )
                if proc.returncode == 0 and proc.stdout:
                    raw_json = proc.stdout.decode("utf-8", errors="replace")
                    break
            else:
                req = urllib.request.Request(url, method="GET", headers={"User-Agent": ua, "Accept": "application/json"})
                opener = (
                    urllib.request.build_opener(urllib.request.ProxyHandler({"http": route, "https": route}))
                    if route
                    else urllib.request.build_opener(urllib.request.ProxyHandler({}))
                )
                with opener.open(req, timeout=8) as resp:
                    if int(getattr(resp, "status", 200) or 200) < 400:
                        raw_json = resp.read().decode("utf-8", errors="replace")
                        break
        except Exception:
            continue

    if not raw_json:
        return []
    try:
        payload = json.loads(raw_json)
    except Exception:
        return []
    if not isinstance(payload, dict):
        return []

    photo_urls = []
    media_details = payload.get("mediaDetails")
    if isinstance(media_details, list):
        for md in media_details:
            if not isinstance(md, dict):
                continue
            if str(md.get("type") or "").lower() != "photo":
                continue
            mu = str(md.get("media_url_https") or md.get("media_url") or "").strip()
            if mu:
                photo_urls.append(mu)
    if not photo_urls and isinstance(payload.get("photos"), list):
        for ph in payload["photos"]:
            if not isinstance(ph, dict):
                continue
            pu = str(ph.get("url") or "").strip()
            if pu:
                photo_urls.append(pu)
    if not photo_urls:
        return []

    idx = 0
    if pair_key and "_" in pair_key:
        try:
            n = int(pair_key.rsplit("_", 1)[-1])
            if n >= 1:
                idx = min(n - 1, len(photo_urls) - 1)
        except Exception:
            idx = 0
    return [photo_urls[idx]] if photo_urls else []


@app.get("/api/media/thumbnail")
async def api_media_thumbnail(
    dir: str = Query(""),
    filename: str = Query(""),
    author: str = Query(""),
    preset_folder: str = Query(""),
    x_pair_key: str = Query(""),
    x_tweet_id: str = Query(""),
    platform_id: str = Query(""),
    thumb_url: str = Query(""),
    orig_url: str = Query(""),
    media_url: str = Query(""),
):
    import asyncio
    import time

    global _REMOTE_THUMB_SEM
    if _REMOTE_THUMB_SEM is None:
        _REMOTE_THUMB_SEM = asyncio.Semaphore(6)

    eff_pair = str(x_pair_key or "").strip()
    if not eff_pair and platform_id.startswith("tg:"):
        eff_pair = platform_id.strip()
    if not eff_pair and platform_id.startswith("x:"):
        cand_pid = platform_id[2:].strip()
        if "_" in cand_pid:
            eff_pair = cand_pid
    if not eff_pair and filename:
        m_pair = re.search(r"(\d{15,20})_(\d{1,3})(?=[._\s-]|$)", filename)
        if m_pair:
            eff_pair = f"{m_pair.group(1)}_{m_pair.group(2)}"

    eff_tid = str(x_tweet_id or "").strip()
    is_tg_ref = eff_pair.startswith("tg:") or thumb_url.startswith("tg-thumb://") or orig_url.startswith("tg://")
    if not is_tg_ref:
        if not eff_tid and eff_pair and "_" in eff_pair:
            eff_tid = eff_pair.split("_", 1)[0]
        if not eff_tid and platform_id.startswith("x:"):
            m_tid = re.search(r"(\d{15,20})", platform_id)
            if m_tid:
                eff_tid = m_tid.group(1)
        if not eff_tid and filename:
            m_tid = re.search(r"(\d{15,20})", filename)
            if m_tid:
                eff_tid = m_tid.group(1)

    exact_local_hit = find_local_thumbnail_file(
        custom_dir=dir,
        filename=filename,
        author=author,
        preset_folder=preset_folder,
        x_pair_key=eff_pair,
        x_tweet_id=eff_tid,
        allow_fuzzy=False,
    )
    if exact_local_hit is not None and exact_local_hit.is_file():
        return FileResponse(
            exact_local_hit,
            headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "public, max-age=300",
            },
        )

    raw_urls = [thumb_url.strip(), orig_url.strip(), media_url.strip()]
    if not any(raw_urls) and (eff_pair or eff_tid or filename):
        db_urls = lookup_ai_record_media_urls(eff_pair, eff_tid, filename)
        if db_urls:
            raw_urls.extend([db_urls["thumb_url"], db_urls["orig_url"], db_urls["media_url"]])

    from py_backend.ai_vision_service import resolve_tg_thumb_cache_file, save_tg_thumb_cache, tg_thumb_safe_key

    for raw_u in raw_urls:
        tg_cache_file = resolve_tg_thumb_cache_file(raw_u)
        if tg_cache_file is not None and tg_cache_file.is_file():
            return FileResponse(
                tg_cache_file,
                media_type="image/jpeg",
                headers={
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "public, max-age=300",
                },
            )

    if not is_tg_ref:
        fuzzy_local_hit = find_local_thumbnail_file(
            custom_dir=dir,
            filename=filename,
            author=author,
            preset_folder=preset_folder,
            x_pair_key=eff_pair,
            x_tweet_id=eff_tid,
            allow_fuzzy=True,
        )
        if fuzzy_local_hit is not None and fuzzy_local_hit.is_file():
            return FileResponse(
                fuzzy_local_hit,
                headers={
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "public, max-age=300",
                },
            )

    tg_live_match = None
    for raw_u in raw_urls:
        tg_live_match = re.match(r"^tg://(-?\d+)/(\d+)$", raw_u or "")
        if tg_live_match:
            break
    if not tg_live_match and eff_pair.startswith("tg:"):
        tg_live_match = re.match(r"^tg:(-?\d+)_(\d+)$", eff_pair)
    if tg_live_match and tg_mgr.stage == "authorized" and tg_mgr.client:
        tg_cid_str, tg_mid_str = tg_live_match.group(1), tg_live_match.group(2)
        try:
            client = await tg_mgr.ensure_connected()
            ent = await tg_mgr.resolve_peer_entity(tg_cid_str, client=client)
            msg = await client.get_messages(ent, ids=int(tg_mid_str))
            if msg:
                raw_tg_bytes = b""
                if getattr(msg, "photo", None):
                    for t_size in ("m", "x"):
                        try:
                            b = await client.download_media(msg, file=bytes, thumb=t_size)
                            if isinstance(b, (bytes, bytearray)) and b:
                                raw_tg_bytes = bytes(b)
                                break
                        except Exception:
                            pass
                if not raw_tg_bytes:
                    b = await client.download_media(msg, file=bytes)
                    if isinstance(b, (bytes, bytearray)) and b:
                        raw_tg_bytes = bytes(b)
                mime_tg = _detect_image_mime(raw_tg_bytes, "") if raw_tg_bytes else ""
                if raw_tg_bytes and mime_tg:
                    save_tg_thumb_cache(tg_thumb_safe_key(tg_cid_str, int(tg_mid_str)), raw_tg_bytes)
                    return Response(
                        content=raw_tg_bytes,
                        media_type=mime_tg,
                        headers={
                            "X-Content-Type-Options": "nosniff",
                            "Cache-Control": "public, max-age=300",
                        },
                    )
        except Exception:
            pass

    config.auto_sync_system_proxy()
    x_proxy = str(config.user_settings.get("proxy") or "").strip()
    try:
        x_proxy = config.normalize_proxy_url(x_proxy) if x_proxy else ""
    except Exception:
        x_proxy = ""
    proxy_routes = config.build_proxy_route_candidates(x_proxy, prefer_proxy=True, include_socks5h=True)

    if not any(raw_urls) and eff_tid:
        syn_key = f"{eff_tid}:{eff_pair}"
        now_s = time.monotonic()
        syn_cached = _SYNDICATION_MEDIA_CACHE.get(syn_key)
        if syn_cached and (now_s - syn_cached[0]) < (300.0 if syn_cached[1] else 20.0):
            raw_urls.extend(syn_cached[1])
        else:
            async with _REMOTE_THUMB_SEM:
                syn_urls = await asyncio.to_thread(_fetch_syndication_photo_urls_sync, eff_tid, eff_pair, proxy_routes)
            if len(_SYNDICATION_MEDIA_CACHE) >= 300:
                _SYNDICATION_MEDIA_CACHE.pop(next(iter(_SYNDICATION_MEDIA_CACHE)), None)
            _SYNDICATION_MEDIA_CACHE[syn_key] = (time.monotonic(), syn_urls)
            raw_urls.extend(syn_urls)

    candidate_urls = []
    seen_urls = set()
    for raw_u in raw_urls:
        if not raw_u or not is_allowed_x_media_url(raw_u):
            continue
        if is_video_or_gif_media(raw_u, None):
            continue
        t_url, _ = to_x_thumb_and_orig(raw_u)
        for cand_u in ([t_url, raw_u] if t_url else [raw_u]):
            if cand_u and cand_u not in seen_urls and is_allowed_x_media_url(cand_u) and not is_video_or_gif_media(cand_u, None):
                seen_urls.add(cand_u)
                candidate_urls.append(cand_u)

    if not candidate_urls:
        raise HTTPException(
            status_code=404,
            detail="未找到可用缩略图",
            headers={"Cache-Control": "no-store, max-age=0"},
        )

    now = time.monotonic()
    for cand_u in candidate_urls:
        cached = _REMOTE_THUMB_CACHE.get(cand_u)
        if cached and (now - cached[0]) < 300.0:
            return Response(
                content=cached[2],
                media_type=cached[1],
                headers={
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "public, max-age=300",
                },
            )

    x_token = str(config.user_settings.get("auth_token") or "").strip()
    headers = {"Cookie": f"auth_token={x_token}"} if x_token else {}

    async def _fetch_remote_dedup(target_u: str):
        existing_task = _INFLIGHT_THUMB_TASKS.get(target_u)
        if existing_task is not None and not existing_task.done():
            return await asyncio.shield(existing_task)

        async def _do_fetch():
            async with _REMOTE_THUMB_SEM:
                for route in proxy_routes:
                    if route and not _is_proxy_tcp_reachable(route, timeout_sec=1.0):
                        continue
                    try:
                        raw_bytes, ct = await asyncio.to_thread(
                            fetch_binary_sync,
                            target_u,
                            route,
                            headers,
                            12.0,
                            8 * 1024 * 1024,
                        )
                        mime = _detect_image_mime(raw_bytes, ct)
                        if mime:
                            return mime, raw_bytes
                    except Exception:
                        continue
            return None

        task = asyncio.create_task(_do_fetch())
        _INFLIGHT_THUMB_TASKS[target_u] = task
        try:
            return await asyncio.shield(task)
        finally:
            if _INFLIGHT_THUMB_TASKS.get(target_u) is task:
                _INFLIGHT_THUMB_TASKS.pop(target_u, None)

    for cand_u in candidate_urls:
        try:
            fetched = await _fetch_remote_dedup(cand_u)
            if not fetched:
                continue
            mime, raw_bytes = fetched
            if len(_REMOTE_THUMB_CACHE) >= 180:
                oldest_key = next(iter(_REMOTE_THUMB_CACHE))
                _REMOTE_THUMB_CACHE.pop(oldest_key, None)
            _REMOTE_THUMB_CACHE[cand_u] = (time.monotonic(), mime, raw_bytes)
            return Response(
                content=raw_bytes,
                media_type=mime,
                headers={
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "public, max-age=300",
                },
            )
        except Exception:
            continue

    raise HTTPException(
        status_code=404,
        detail="未找到可用缩略图",
        headers={"Cache-Control": "no-store, max-age=0"},
    )


@app.get("/api/tg/status")
async def api_tg_status():
    await tg_mgr.try_auto_restore_if_idle()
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


@app.post("/api/tg/auth/session")
async def api_tg_login_session(req: Request):
    body = await req.json()
    if not isinstance(body, dict):
        body = {}
    try:
        return await tg_mgr.login_with_session(
            str(body.get("session_string") or body.get("sessionString") or ""),
            body.get("api_id") if body.get("api_id") is not None else body.get("apiId"),
            str(body.get("api_hash") or body.get("apiHash") or ""),
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/tg/auth/export-session")
async def api_tg_export_session():
    bundle = tg_mgr.export_session_bundle(include_secrets=True)
    if not bundle or not bundle.get("session_string"):
        raise HTTPException(status_code=400, detail="当前没有可导出的 Telegram StringSession（请先完成一次登录）")
    return {"ok": True, **bundle}


@app.post("/api/tg/auth/restore")
async def api_tg_restore_session():
    ok = await tg_mgr.try_auto_restore_if_idle(force=True)
    if not ok and tg_mgr.stage != "authorized":
        raise HTTPException(status_code=400, detail="本地保存的 StringSession 恢复失败或已过期，请重新登录")
    return {
        "ok": True,
        **tg_mgr.get_status(),
        "dialogs": tg_mgr.dialogs,
        "folders": tg_mgr.folders,
    }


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
    payload = await req.json()
    raw_dir = str(payload.get("output_dir") or "") if isinstance(payload, dict) else ""
    await auto_reconcile_deleted_ai_files_and_sync_tg(force=True, custom_dir=raw_dir)
    return await start_tg_download_task(payload)


@app.post("/api/tg/push-ai-items")
async def api_tg_push_ai_items(req: Request):
    payload = await req.json()
    return await push_ai_records_to_tg(payload if isinstance(payload, dict) else {})


if __name__ == "__main__":
    startup_log_path = config.APP_DIR / "runtime_startup.log"
    if sys.stdout is None:
        sys.stdout = open(startup_log_path, "w", encoding="utf-8", errors="replace")
    if sys.stderr is None:
        sys.stderr = open(startup_log_path, "a", encoding="utf-8", errors="replace")
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=config.PORT,
        log_level="warning",
        log_config=None if not getattr(sys.stderr, "isatty", lambda: False)() else uvicorn.config.LOGGING_CONFIG,
    )
