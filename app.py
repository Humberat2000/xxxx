import os
import subprocess
import sys

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

from py_backend import config
from py_backend.db import (
    delete_history_entry,
    get_task_logs_db,
    init_db,
    list_task_runs,
    load_history_index,
)
from py_backend.files_service import (
    list_downloaded_files,
    open_folder_native,
    pick_folder_native,
    resolve_safe_download_target,
)
from py_backend.tasks import task_manager
from py_backend.tg_service import start_tg_download_task, tg_mgr
from py_backend.translate_service import translate_terms
from py_backend.x_service import (
    find_desktop_browser,
    find_gallery_dl_binary,
    start_core_update_task,
    start_x_download_task,
    test_proxy_connectivity,
    x_browser_state,
)

app = FastAPI(title="X & Telegram 媒体下载控制台")

if (config.DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(config.DIST_DIR / "assets")), name="dist_assets")


@app.on_event("startup")
async def on_startup() -> None:
    init_db()
    config.auto_sync_system_proxy()
    await tg_mgr.restore_from_disk_if_present()


@app.get("/", response_class=HTMLResponse)
async def serve_index():
    dist_index = config.DIST_DIR / "index.html"
    target_html = dist_index if dist_index.is_file() else config.INDEX_HTML_PATH
    if not target_html.exists():
        raise HTTPException(status_code=404, detail="index.html not found")
    return FileResponse(
        target_html,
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
        return {"ok": True, "synced": False, "detail": "未收到有效 auth_token"}
    config.user_settings["auth_token"] = token
    config.save_user_settings(config.user_settings)
    x_browser_state["token_synced"] = True
    x_browser_state["last_sync_at"] = config.now_hms()
    return {"ok": True, "synced": True, "has_token": True, "last_sync_at": x_browser_state["last_sync_at"]}


@app.post("/api/test-proxy")
async def api_test_proxy(req: Request):
    body = await req.json()
    return await test_proxy_connectivity(body)


@app.get("/api/settings")
async def api_get_settings():
    config.auto_sync_system_proxy()
    return {
        **config.user_settings,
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

        config.user_settings["auth_token"] = auth_token
        config.user_settings["proxy"] = proxy
        config.user_settings["proxy_mode"] = proxy_mode
        config.save_user_settings(config.user_settings)
        if proxy_mode == "auto":
            config.auto_sync_system_proxy()
        else:
            config.proxy_sync_state["auto_synced"] = False
        return {
            "ok": True,
            "has_token": bool(config.user_settings.get("auth_token")),
            "has_proxy": bool(config.user_settings.get("proxy")),
            "proxy": config.user_settings.get("proxy", ""),
            "proxy_mode": config.user_settings.get("proxy_mode", "auto"),
            "proxy_auto_synced": bool(config.proxy_sync_state.get("auto_synced")),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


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


@app.post("/api/open-folder")
async def api_open_folder(req: Request):
    body = await req.json()
    return open_folder_native(str(body.get("path") or "./downloads"))


@app.post("/api/run")
async def api_run_x(req: Request):
    payload = await req.json()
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
        return {"ok": True, "deleted": rel_path, "message": "已删除文件"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"删除文件失败: {exc}")


@app.get("/api/downloads/file")
async def api_downloads_file(path: str = Query(""), dir: str = Query(""), inline: str = Query("0")):
    target = resolve_safe_download_target(path, dir)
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
    return {"ok": True, **res}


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
    payload = await req.json()
    return await start_tg_download_task(payload)


if __name__ == "__main__":
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=config.PORT,
        log_level="warning",
        log_config=None if not sys.stderr.isatty() else uvicorn.config.LOGGING_CONFIG,
    )
