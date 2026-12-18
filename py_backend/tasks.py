import asyncio
import copy
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

from . import config
from .db import append_task_log_db, create_task_run, finish_task_run


def classify_log_line(line: str, simulate: bool) -> Tuple[str, str]:
    stripped = line.strip()
    if not stripped:
        return "info", "none"
    lower = stripped.lower()
    if (
        "[error]" in lower
        or "traceback" in lower
        or "httperror" in lower
        or "http error" in lower
        or "unauthorized" in lower
        or "could not authenticate" in lower
        or stripped.startswith("[错误]")
    ):
        return "error", "errors"
    if "[warning]" in lower or "ratelimit" in lower or "rate limit" in lower or ("waiting" in lower and "minute" in lower):
        return "warn", "none"
    if stripped.startswith("# "):
        if simulate:
            delta = "downloaded" if ("http" in lower or "." in stripped) else "none"
            return "simulate", delta
        return "skip", "skipped"
    if re.match(r"^[^\[\]#\s].+\.[a-zA-Z0-9]{2,5}$", stripped):
        return "success", "downloaded"
    return "info", "none"


class LocalTaskManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.status: str = "idle"
        self.task_type: str = "idle"
        self.platform: str = "x"
        self.task_id: Optional[int] = None
        self.logs: List[Dict[str, str]] = []
        self.stats: Dict[str, int] = {"downloaded": 0, "skipped": 0, "errors": 0}
        self.exit_code: Optional[int] = None
        self.artifacts: List[Dict[str, Any]] = []
        self.ai_filter: Optional[Dict[str, Any]] = None
        self.proc: Optional[subprocess.Popen] = None
        self.async_task: Optional[asyncio.Task] = None
        self.stop_event: Optional[threading.Event] = None

    def is_running(self) -> bool:
        with self._lock:
            return self.status == "running"

    def set_ai_filter(self, data: Optional[Dict[str, Any]]) -> None:
        with self._lock:
            self.ai_filter = copy.deepcopy(data) if data is not None else None

    def append_log(self, text: str, level: str = "info", stat_delta: str = "none") -> None:
        ts = config.now_hms()
        with self._lock:
            tid = self.task_id
            self.logs.append({"ts": ts, "level": level, "text": text})
            if len(self.logs) > 5000:
                self.logs = self.logs[-4000:]
            if stat_delta in self.stats:
                self.stats[stat_delta] += 1
        append_task_log_db(tid, ts, level, text)

    def add_artifact(self, item: Dict[str, Any]) -> None:
        with self._lock:
            if not any(a["relPath"] == item["relPath"] for a in self.artifacts):
                self.artifacts.append(item)
                if len(self.artifacts) > 500:
                    self.artifacts = self.artifacts[-500:]

    def reset(
        self,
        task_type: str,
        platform: str,
        command: str = "",
        target_summary: str = "",
        output_dir: str = "",
    ) -> int:
        tid = create_task_run(platform, task_type, command, target_summary, output_dir)
        with self._lock:
            self.status = "running"
            self.task_type = task_type
            self.platform = platform
            self.task_id = tid
            self.logs = []
            self.stats = {"downloaded": 0, "skipped": 0, "errors": 0}
            self.exit_code = None
            self.artifacts = []
            self.ai_filter = None
            self.proc = None
            self.async_task = None
            self.stop_event = threading.Event()
        return tid

    def _persist_finish(self, status: str, exit_code: Optional[int]) -> None:
        with self._lock:
            tid = self.task_id
            stats = dict(self.stats)
        finish_task_run(
            tid,
            status,
            stats["downloaded"],
            stats["skipped"],
            stats["errors"],
            exit_code,
        )

    def _kill_process_tree(self, proc: Optional[subprocess.Popen]) -> None:
        if not proc:
            return
        pid = getattr(proc, "pid", None)
        if sys.platform == "win32" and pid:
            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    timeout=5,
                )
            except Exception:
                pass
        elif pid:
            try:
                os.killpg(os.getpgid(pid), signal.SIGKILL)
            except Exception:
                pass
        try:
            proc.kill()
        except Exception:
            pass
        try:
            if proc.stdout:
                proc.stdout.close()
        except Exception:
            pass

    def start_subprocess(
        self,
        cmd: List[str],
        task_type: str,
        simulate: bool,
        display_cmd: str,
        tmp_dir: Optional[Path] = None,
        pre_logs: Optional[List[str]] = None,
        on_downloaded_line=None,
        target_summary: str = "",
        output_dir: str = "",
    ) -> None:
        if self.is_running():
            raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
        self.reset(task_type, "x", display_cmd, target_summary, output_dir)
        cmd_label = f"开始任务: {target_summary}" if target_summary else (
            "开始任务: 更新内核" if task_type == "update" else f"开始任务: {task_type}"
        )
        self.append_log(cmd_label, "cmd")
        for pmsg in pre_logs or []:
            if pmsg:
                self.append_log(pmsg, "info")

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

        def worker():
            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(config.APP_DIR),
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    **popen_kwargs,
                )
                stopped_early = False
                with self._lock:
                    if self.status == "stopped":
                        stopped_early = True
                    else:
                        self.proc = proc
                if stopped_early:
                    self._kill_process_tree(proc)
                    return
                if proc.stdout:
                    for raw_line in proc.stdout:
                        with self._lock:
                            if self.status == "stopped":
                                break
                        line = raw_line.rstrip("\r\n")
                        if not line:
                            continue
                        lvl, delta = classify_log_line(line, simulate)
                        self.append_log(line, lvl, delta)
                        if not simulate and lvl == "success" and delta == "downloaded" and on_downloaded_line:
                            try:
                                on_downloaded_line(line)
                            except Exception:
                                pass
                code = proc.wait()
                with self._lock:
                    was_stopped = self.status == "stopped"
                    self.proc = None
                    self.exit_code = code
                    if not was_stopped:
                        self.status = "completed" if code == 0 else "error"
                    final_status = self.status
                if was_stopped:
                    self.append_log("任务已停止", "warn")
                elif code == 0:
                    self.append_log("任务完成", "success")
                else:
                    self.append_log(f"任务异常结束 ({code})", "error", "errors")
                self._persist_finish(final_status, code)
            except Exception as exc:
                with self._lock:
                    was_stopped = self.status == "stopped"
                    self.proc = None
                    if not was_stopped:
                        self.exit_code = 1
                        self.status = "error"
                if not was_stopped:
                    self.append_log(f"进程启动异常: {exc}", "error", "errors")
                    self._persist_finish("error", 1)
            finally:
                if tmp_dir and tmp_dir.exists():
                    shutil.rmtree(tmp_dir, ignore_errors=True)

        t = threading.Thread(target=worker, daemon=True)
        t.start()

    def start_async(
        self,
        task_type: str,
        platform: str,
        header_cmd: str,
        coro_factory,
        target_summary: str = "",
        output_dir: str = "",
    ) -> None:
        if self.is_running():
            raise HTTPException(status_code=409, detail="已有任务正在运行，请先停止当前任务。")
        self.reset(task_type, platform, header_cmd, target_summary, output_dir)
        cmd_label = f"开始任务: {target_summary}" if target_summary else f"开始任务: {task_type}"
        self.append_log(cmd_label, "cmd")
        stop_ev = self.stop_event

        async def runner():
            try:
                await coro_factory(stop_ev)
                with self._lock:
                    if (stop_ev and stop_ev.is_set()) or self.status == "stopped":
                        self.status = "stopped"
                        self.exit_code = 130
                    else:
                        self.status = "completed"
                        self.exit_code = 0
                    final_status = self.status
                    final_code = self.exit_code
                if final_status == "completed":
                    self.append_log("任务完成", "success")
                self._persist_finish(final_status, final_code)
            except asyncio.CancelledError:
                with self._lock:
                    self.status = "stopped"
                    self.exit_code = 130
                self._persist_finish("stopped", 130)
            except Exception as exc:
                with self._lock:
                    is_aborted = bool((stop_ev and stop_ev.is_set()) or self.status == "stopped")
                    if is_aborted:
                        self.status = "stopped"
                        self.exit_code = 130
                    else:
                        self.status = "error"
                        self.exit_code = 1
                if is_aborted:
                    self._persist_finish("stopped", 130)
                else:
                    self.append_log(f"[错误] {exc}", "error", "errors")
                    self._persist_finish("error", 1)

        self.async_task = asyncio.create_task(runner())

    def stop(self) -> bool:
        with self._lock:
            if self.status != "running":
                return False
            self.status = "stopped"
            self.exit_code = 130
            if self.stop_event:
                self.stop_event.set()
            proc = self.proc
            atask = self.async_task
            self.proc = None
        if proc:
            self._kill_process_tree(proc)
        if atask and not atask.done():
            atask.cancel()
        if not proc:
            self.append_log("任务已停止", "warn")
        self._persist_finish("stopped", 130)
        return True

    def get_status(self, offset: int = 0) -> Dict[str, Any]:
        with self._lock:
            safe_offset = max(0, min(offset, len(self.logs)))
            return {
                "status": self.status,
                "task_id": self.task_id,
                "task_type": self.task_type,
                "platform": self.platform,
                "stats": dict(self.stats),
                "logs": self.logs[safe_offset:],
                "next_offset": len(self.logs),
                "exit_code": self.exit_code,
                "artifacts": list(self.artifacts),
                "ai_filter": copy.deepcopy(self.ai_filter),
            }


task_manager = LocalTaskManager()
