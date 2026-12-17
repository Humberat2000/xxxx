import asyncio
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

from fastapi import HTTPException

from . import config
from .db import append_history_entry, extract_x_pair_or_id, rename_ai_filter_preset_records, strip_ext_lower


def scan_folder_media_index(folder: Path) -> Dict[str, Any]:
    stems: set = set()
    x_pair_keys: set = set()
    x_tweet_ids: set = set()
    count = 0
    if not folder.exists():
        return {"count": 0, "stems": stems, "x_pair_keys": x_pair_keys, "x_tweet_ids": x_tweet_ids}
    try:
        for p in folder.rglob("*"):
            if not p.is_file() or p.suffix.lower() not in config.MEDIA_EXTENSIONS:
                continue
            count += 1
            stem = p.stem.lower()
            if stem:
                stems.add(stem)
            pair, tid = extract_x_pair_or_id(p.name, "")
            if pair:
                x_pair_keys.add(pair)
            elif tid:
                x_tweet_ids.add(tid)
    except Exception:
        pass
    return {"count": count, "stems": stems, "x_pair_keys": x_pair_keys, "x_tweet_ids": x_tweet_ids}


def scan_existing_stems(folder: Path) -> set:
    stems = set()
    if not folder.exists():
        return stems
    try:
        for entry in folder.rglob("*"):
            if entry.is_file() and entry.suffix.lower() in config.MEDIA_EXTENSIONS:
                stems.add(entry.stem.lower())
    except Exception:
        pass
    return stems


def record_x_download_line(line: str) -> bool:
    stripped = (line or "").strip()
    if not stripped or stripped.startswith("#") or stripped.startswith("["):
        return False
    clean_path = re.sub(r"\s+\(来源:\s*https?://[^)]+\)\s*$", "", stripped, flags=re.I).strip()
    ext = Path(clean_path).suffix.lower()
    if ext not in config.MEDIA_EXTENSIONS:
        return False
    fname = Path(clean_path).name
    m_pair = re.search(r"(\d{15,20})_(\d{1,3})(?=[._\s-]|$)", fname)
    m_tid = m_pair or re.search(r"(\d{15,20})", fname)
    m_url = re.search(r"https?://(?:x|twitter)\.com/[^\s)]+", stripped, flags=re.I)
    if m_pair:
        pid = f"x:{m_pair.group(1)}_{m_pair.group(2)}"
    elif m_tid:
        pid = f"x:{m_tid.group(1)}"
    else:
        pid = f"x:{strip_ext_lower(fname)}"
    url = m_url.group(0) if m_url else (f"https://x.com/i/web/status/{m_tid.group(1)}" if m_tid else "")
    return append_history_entry(fname, pid, url)


def resolve_downloads_browse_root(custom_dir: str) -> Path:
    if custom_dir.strip():
        resolved, _ = config.resolve_local_output_dir(custom_dir.strip())
        return resolved
    return config.last_output_dir.resolve()


def resolve_safe_download_target(path_str: str, custom_dir: str) -> Path:
    if not path_str or "\x00" in path_str:
        raise HTTPException(status_code=400, detail="非法文件路径")
    cleaned = path_str.replace("\\", "/").lstrip("/")
    root = resolve_downloads_browse_root(custom_dir)
    target = (root / cleaned).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise HTTPException(status_code=400, detail="非法文件路径")
    if not target.is_file() or target.is_symlink():
        raise HTTPException(status_code=404, detail="文件不存在")
    return target


def list_downloaded_files(custom_dir: str) -> Dict[str, Any]:
    try:
        root = resolve_downloads_browse_root(custom_dir)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not root.exists():
        return {"ok": True, "root": str(root), "files": [], "folders": [], "totalCount": 0}
    items: List[Tuple[float, Dict[str, Any]]] = []
    folder_set: set = set()
    for p in root.rglob("*"):
        if not p.is_file() or p.name in ("tg_archive.json", "archive.sqlite3", "console_data.sqlite3") or p.name.endswith(".part"):
            continue
        try:
            st = p.stat()
        except Exception:
            continue
        rel = p.relative_to(root).as_posix()
        if "/" in rel:
            folder_set.add(rel.rsplit("/", 1)[0])
        ext = p.suffix.lower()
        kind = "other"
        if ext in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".jfif", ".bmp", ".heic"):
            kind = "image"
        elif ext in (".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".ts", ".flv", ".wmv", ".3gp", ".ogv", ".gifv"):
            kind = "video"
        elif ext == ".txt":
            kind = "text"
        elif ext == ".json":
            kind = "json"
        items.append((st.st_mtime, {
            "name": p.name,
            "relPath": rel,
            "size": st.st_size,
            "kind": kind,
            "mtimeMs": int(st.st_mtime * 1000),
        }))
    items.sort(key=lambda pair: pair[0], reverse=True)
    return {
        "ok": True,
        "root": str(root),
        "files": [pair[1] for pair in items[:2000]],
        "folders": sorted(folder_set),
        "totalCount": len(items),
    }


def batch_delete_downloaded_files(paths: List[str], custom_dir: str) -> Dict[str, Any]:
    deleted: List[str] = []
    failed: List[Dict[str, str]] = []
    seen: set = set()
    for raw_p in (paths or [])[:500]:
        rel = str(raw_p or "").strip()
        if not rel or rel in seen:
            continue
        seen.add(rel)
        try:
            target = resolve_safe_download_target(rel, custom_dir)
            target.unlink()
            deleted.append(rel)
        except Exception as exc:
            msg = str(getattr(exc, "detail", "") or exc)
            failed.append({"path": rel, "error": msg})
    return {
        "ok": True,
        "deleted": deleted,
        "failed": failed,
        "deletedCount": len(deleted),
    }


def open_folder_native(raw_path: str) -> Dict[str, Any]:
    try:
        resolved, _ = config.resolve_local_output_dir(raw_path or "./downloads")
        resolved.mkdir(parents=True, exist_ok=True)
        config.last_output_dir = resolved
        if sys.platform == "win32":
            os.startfile(str(resolved))  # type: ignore[attr-defined]
            return {"ok": True, "path": str(resolved), "message": "已在 Windows 资源管理器中打开保存目录"}
        return {"ok": True, "path": str(resolved), "message": "已确认本地保存目录"}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def ensure_ai_filter_preset_folder(
    output_dir: str,
    folder_name: str,
    old_folder_name: str = "",
    preset_id: str = "",
    preset_name: str = "",
) -> Dict[str, Any]:
    try:
        base_dir, _ = config.resolve_local_output_dir(output_dir or "./downloads")
        base_root = base_dir.resolve()
        base_root.mkdir(parents=True, exist_ok=True)
        config.last_output_dir = base_root
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    safe_folder = config.sanitize_preset_folder_name(
        folder_name or preset_name or "ai_preset",
        None,
        preset_id or "ai_preset",
    )
    target_dir = (base_root / safe_folder).resolve()
    try:
        target_dir.relative_to(base_root)
    except ValueError:
        raise HTTPException(status_code=400, detail="预设子目录路径越界")

    renamed = False
    clean_old = str(old_folder_name or "").strip()
    if clean_old:
        safe_old = config.sanitize_preset_folder_name(clean_old, None, "ai_preset")
        old_dir = (base_root / safe_old).resolve()
        try:
            old_dir.relative_to(base_root)
        except ValueError:
            old_dir = base_root
        if old_dir != base_root and old_dir != target_dir and old_dir.is_dir() and not target_dir.exists():
            try:
                old_dir.rename(target_dir)
                renamed = True
            except Exception:
                pass

    target_dir.mkdir(parents=True, exist_ok=True)
    if str(preset_id or "").strip() and str(preset_name or "").strip():
        rename_ai_filter_preset_records(str(preset_id), str(preset_name))
    return {
        "ok": True,
        "root": str(base_root),
        "folderName": safe_folder,
        "folderPath": str(target_dir),
        "renamed": renamed,
    }


_IMAGE_THUMB_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".jfif", ".bmp", ".heic"}
_THUMB_INDEX_CACHE: Dict[str, Tuple[float, Dict[str, Dict[str, Path]]]] = {}


def invalidate_local_thumb_index_cache() -> None:
    _THUMB_INDEX_CACHE.clear()


def _get_cached_image_index(root: Path, force_refresh: bool = False) -> Tuple[Dict[str, Dict[str, Path]], float]:
    import time

    key = str(root)
    now = time.monotonic()
    cached = _THUMB_INDEX_CACHE.get(key)
    if not force_refresh and cached and (now - cached[0]) < 10.0:
        return cached[1], cached[0]
    by_name: Dict[str, Path] = {}
    by_stem: Dict[str, Path] = {}
    by_pair: Dict[str, Path] = {}
    by_tid: Dict[str, Path] = {}
    if root.exists():
        try:
            for p in root.rglob("*"):
                if not p.is_file() or p.is_symlink():
                    continue
                if p.suffix.lower() not in _IMAGE_THUMB_EXTS:
                    continue
                nl = p.name.lower()
                if nl not in by_name:
                    by_name[nl] = p
                sl = p.stem.lower()
                if sl and sl not in by_stem:
                    by_stem[sl] = p
                pair, tid = extract_x_pair_or_id(p.name, "")
                if pair and pair not in by_pair:
                    by_pair[pair] = p
                elif tid and tid not in by_tid:
                    by_tid[tid] = p
        except Exception:
            pass
    idx = {"by_name": by_name, "by_stem": by_stem, "by_pair": by_pair, "by_tid": by_tid}
    _THUMB_INDEX_CACHE[key] = (now, idx)
    return idx, now


def _lookup_in_image_index(
    idx: Dict[str, Dict[str, Path]],
    clean_fname: str,
    x_pair_key: str,
    x_tweet_id: str,
    allow_tid_fallback: bool = True,
) -> Path | None:
    if clean_fname:
        hit = idx["by_name"].get(clean_fname.lower())
        if hit and hit.is_file():
            return hit
        stem = strip_ext_lower(clean_fname)
        if stem:
            hit = idx["by_stem"].get(stem)
            if hit and hit.is_file():
                return hit

    pk = str(x_pair_key or "").strip()
    if pk:
        hit = idx["by_pair"].get(pk)
        if hit and hit.is_file():
            return hit

    tid = str(x_tweet_id or "").strip()
    if allow_tid_fallback and tid:
        hit = idx["by_pair"].get(f"{tid}_1") or idx["by_tid"].get(tid)
        if hit and hit.is_file():
            return hit
    return None


def find_local_thumbnail_file(
    custom_dir: str = "",
    filename: str = "",
    author: str = "",
    preset_folder: str = "",
    x_pair_key: str = "",
    x_tweet_id: str = "",
    allow_fuzzy: bool = True,
) -> Path | None:
    import time

    try:
        root = resolve_downloads_browse_root(custom_dir)
    except Exception:
        return None
    if not root.exists():
        return None

    clean_fname = Path(str(filename or "").strip()).name if str(filename or "").strip() else ""
    clean_author = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(author or "").strip()).strip()
    clean_preset = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(preset_folder or "").strip()).strip()

    if clean_fname:
        rel_candidates: List[Path] = []
        if clean_preset:
            if clean_author:
                rel_candidates.append(root / clean_preset / clean_author / clean_fname)
            rel_candidates.append(root / clean_preset / clean_fname)
        rel_candidates.append(root / clean_fname)
        if clean_author:
            rel_candidates.append(root / "twitter" / clean_author / clean_fname)
            rel_candidates.append(root / "telegram" / clean_author / clean_fname)
            rel_candidates.append(root / clean_author / clean_fname)
        for cand in rel_candidates:
            try:
                resolved = cand.resolve()
                resolved.relative_to(root)
                if resolved.is_file() and not resolved.is_symlink() and resolved.suffix.lower() in _IMAGE_THUMB_EXTS:
                    return resolved
            except Exception:
                continue

    if not allow_fuzzy:
        return None

    idx, built_ts = _get_cached_image_index(root)
    hit = _lookup_in_image_index(idx, clean_fname, x_pair_key, x_tweet_id, allow_tid_fallback=True)
    if hit is not None:
        return hit

    if (time.monotonic() - built_ts) > 1.5:
        idx_fresh, _ = _get_cached_image_index(root, force_refresh=True)
        hit_fresh = _lookup_in_image_index(idx_fresh, clean_fname, x_pair_key, x_tweet_id, allow_tid_fallback=True)
        if hit_fresh is not None:
            return hit_fresh

    return None


def delete_local_media_for_ai_record(
    custom_dir: str = "",
    filename: str = "",
    author: str = "",
    preset_folder: str = "",
    x_pair_key: str = "",
    x_tweet_id: str = "",
) -> bool:
    try:
        root = resolve_downloads_browse_root(custom_dir)
    except Exception:
        return False
    if not root.exists():
        return False

    clean_fname = Path(str(filename or "").strip()).name if str(filename or "").strip() else ""
    clean_author = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(author or "").strip()).strip()
    clean_preset = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(preset_folder or "").strip()).strip()

    if clean_fname:
        rel_candidates: List[Path] = []
        if clean_preset:
            if clean_author:
                rel_candidates.append(root / clean_preset / clean_author / clean_fname)
            rel_candidates.append(root / clean_preset / clean_fname)
        rel_candidates.append(root / clean_fname)
        if clean_author:
            rel_candidates.append(root / "twitter" / clean_author / clean_fname)
            rel_candidates.append(root / "telegram" / clean_author / clean_fname)
            rel_candidates.append(root / clean_author / clean_fname)
        for cand in rel_candidates:
            try:
                resolved = cand.resolve()
                resolved.relative_to(root)
                if resolved.is_file() and not resolved.is_symlink() and resolved.suffix.lower() in _IMAGE_THUMB_EXTS:
                    resolved.unlink()
                    invalidate_local_thumb_index_cache()
                    return True
            except Exception:
                continue

    if str(x_pair_key or "").startswith("tg:"):
        return False

    idx, _ = _get_cached_image_index(root, force_refresh=True)
    allow_tid = not bool(x_pair_key and "_" in str(x_pair_key))
    hit = _lookup_in_image_index(idx, clean_fname, x_pair_key, x_tweet_id, allow_tid_fallback=allow_tid)
    if hit is not None:
        try:
            resolved = hit.resolve()
            resolved.relative_to(root)
            if resolved.is_file() and not resolved.is_symlink():
                resolved.unlink()
                invalidate_local_thumb_index_cache()
                return True
        except Exception:
            pass
    return False


async def pick_folder_native() -> Dict[str, Any]:
    if sys.platform != "win32":
        return {
            "ok": False,
            "unsupported": True,
            "detail": "非 Windows 环境不支持原生目录选择器，请直接在输入框中填写目录路径。",
        }

    def _run_picker() -> str:
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$dlg.Description = '选择媒体保存目录'; "
            "$dlg.ShowNewFolderButton = $true; "
            "if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }"
        )
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return (proc.stdout or "").strip()

    try:
        picked = await asyncio.to_thread(_run_picker)
        if not picked:
            return {"ok": True, "cancelled": True, "path": ""}
        return {"ok": True, "cancelled": False, "path": picked}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

