import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { appendTaskLogDb, createTaskRun, finishTaskRun } from './history_ledger.ts';

export type LogLevel = 'cmd' | 'success' | 'skip' | 'simulate' | 'warn' | 'error' | 'info';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  text: string;
}

export interface TaskStats {
  downloaded: number;
  skipped: number;
  errors: number;
}

export interface DownloadedFileItem {
  name: string;
  relPath: string;
  size: number;
  kind: 'image' | 'video' | 'text' | 'json' | 'other';
  mtimeMs?: number;
}

export interface AiFilterLiveItemState {
  preset_id?: string;
  preset_name?: string;
  x_pair_key: string;
  x_tweet_id: string;
  author: string;
  filename: string;
  media_url: string;
  thumb_url: string;
  orig_url: string;
  source_url: string;
  verdict: 'match' | 'skip' | 'error_skip' | 'error_download';
  reason: string;
}

export interface AiFilterLiveState {
  enabled: boolean;
  phase: 'collecting' | 'filtering' | 'done';
  model: string;
  preset_id?: string;
  preset_name?: string;
  preset_folder?: string;
  batch_index: number;
  total_batches: number;
  batch_size: number;
  prefetch_size?: number;
  max_images?: number;
  fetch_done?: boolean;
  total_candidates: number;
  queued_images: number;
  processed: number;
  matched: number;
  skipped: number;
  dedup_skipped: number;
  videos_filtered: number;
  errors: number;
  recent_items: AiFilterLiveItemState[];
}

export function formatTimeNow(): string {
  return new Date().toTimeString().slice(0, 8);
}

export function classifyLogLine(
  line: string,
  simulate: boolean,
): { level: LogLevel; statDelta: keyof TaskStats | 'none' } {
  const stripped = line.trim();
  if (!stripped) return { level: 'info', statDelta: 'none' };
  const lower = stripped.toLowerCase();

  if (
    lower.includes('[error]') ||
    lower.includes('traceback') ||
    lower.includes('httperror') ||
    lower.includes('http error') ||
    lower.includes('unauthorized') ||
    lower.includes('could not authenticate') ||
    stripped.startsWith('[错误]')
  ) {
    return { level: 'error', statDelta: 'errors' };
  }

  if (
    lower.includes('[warning]') ||
    lower.includes('ratelimit') ||
    lower.includes('rate limit') ||
    (lower.includes('waiting') && lower.includes('minute'))
  ) {
    return { level: 'warn', statDelta: 'none' };
  }

  if (stripped.startsWith('# ')) {
    if (simulate) {
      return {
        level: 'simulate',
        statDelta: lower.includes('http') || stripped.includes('.') ? 'downloaded' : 'none',
      };
    }
    return { level: 'skip', statDelta: 'skipped' };
  }

  if (/^[^[\]#\s].+\.[a-zA-Z0-9]{2,5}$/.test(stripped)) {
    return { level: 'success', statDelta: 'downloaded' };
  }

  return { level: 'info', statDelta: 'none' };
}

export class TaskManager {
  private process: ChildProcess | null = null;
  private simTimers: NodeJS.Timeout[] = [];
  private abortController: AbortController | null = null;
  private status: 'idle' | 'running' | 'completed' | 'stopped' | 'error' = 'idle';
  private taskId: number | null = null;
  private taskType = 'idle';
  private platform: 'x' | 'telegram' = 'x';
  private logs: LogEntry[] = [];
  private stats: TaskStats = { downloaded: 0, skipped: 0, errors: 0 };
  private exitCode: number | null = null;
  private artifacts: DownloadedFileItem[] = [];
  private aiFilter: AiFilterLiveState | null = null;
  private activeCleanup?: () => void;

  private runActiveCleanup(): void {
    const fn = this.activeCleanup;
    this.activeCleanup = undefined;
    if (fn) {
      try {
        fn();
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  public isRunning(): boolean {
    return this.status === 'running';
  }

  public appendLog(
    text: string,
    level: LogLevel = 'info',
    statDelta: keyof TaskStats | 'none' = 'none',
  ): void {
    const ts = formatTimeNow();
    this.logs.push({ ts, level, text });
    if (this.logs.length > 5000) {
      this.logs = this.logs.slice(-4000);
    }
    if (statDelta !== 'none') {
      this.stats[statDelta] += 1;
    }
    appendTaskLogDb(this.taskId, ts, level, text);
  }

  public addArtifact(item: DownloadedFileItem): void {
    if (!this.artifacts.some((a) => a.relPath === item.relPath)) {
      this.artifacts.push(item);
      if (this.artifacts.length > 500) {
        this.artifacts = this.artifacts.slice(-500);
      }
    }
  }

  public setAiFilter(next: AiFilterLiveState | null): void {
    this.aiFilter = next
      ? {
          ...next,
          recent_items: [...(next.recent_items || [])],
        }
      : null;
  }

  private reset(
    taskType: string,
    platform: 'x' | 'telegram',
    command = '',
    targetSummary = '',
    outputDir = '',
  ): void {
    this.runActiveCleanup();
    this.clearSimTimers();
    this.abortController = new AbortController();
    this.status = 'running';
    this.taskId = createTaskRun({ platform, taskType, command, targetSummary, outputDir });
    this.taskType = taskType;
    this.platform = platform;
    this.logs = [];
    this.stats = { downloaded: 0, skipped: 0, errors: 0 };
    this.exitCode = null;
    this.artifacts = [];
    this.aiFilter = null;
  }

  private persistFinish(status: string, exitCode: number | null): void {
    finishTaskRun({
      taskId: this.taskId,
      status,
      downloaded: this.stats.downloaded,
      skipped: this.stats.skipped,
      errors: this.stats.errors,
      exitCode,
    });
  }

  private clearSimTimers(): void {
    for (const timer of this.simTimers) {
      clearTimeout(timer);
    }
    this.simTimers = [];
  }

  public startRealProcess(
    cmd: string[],
    taskType: string,
    simulate: boolean,
    displayCmd: string,
    preLogs: string[] = [],
    cwd: string = process.cwd(),
    onDownloadedLine?: (line: string) => void,
    targetSummary = '',
    outputDir = '',
    onCleanup?: () => void,
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, 'x', displayCmd, targetSummary, outputDir);
    this.activeCleanup = onCleanup;
    const cmdLabel = targetSummary
      ? `开始任务: ${targetSummary}`
      : taskType === 'update'
        ? '开始任务: 更新内核'
        : `开始任务: ${taskType}`;
    this.appendLog(cmdLabel, 'cmd');
    for (const msg of preLogs) {
      if (msg) this.appendLog(msg, 'info');
    }

    const [exe, ...args] = cmd;
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
    };
    if (!args.includes('--proxy')) {
      for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
        delete childEnv[k];
      }
      childEnv.NO_PROXY = '*';
      childEnv.no_proxy = '*';
    }
    let proc: ChildProcess;
    try {
      proc = spawn(exe, args, {
        cwd,
        detached: process.platform !== 'win32',
        windowsHide: true,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (spawnErr) {
      this.runActiveCleanup();
      this.exitCode = 1;
      this.status = 'error';
      this.appendLog(`进程启动异常: ${spawnErr instanceof Error ? spawnErr.message : String(spawnErr)}`, 'error', 'errors');
      this.persistFinish('error', 1);
      throw spawnErr;
    }
    this.process = proc;

    const handleChunk = (chunk: Buffer) => {
      const lines = chunk.toString('utf-8').split(/\r?\n/);
      for (const line of lines) {
        if (!line) continue;
        const { level, statDelta } = classifyLogLine(line, simulate);
        this.appendLog(line, level, statDelta);
        if (!simulate && level === 'success' && statDelta === 'downloaded' && onDownloadedLine) {
          try {
            onDownloadedLine(line);
          } catch {
            // ignore ledger write errors
          }
        }
      }
    };

    proc.stdout?.on('data', handleChunk);
    proc.stderr?.on('data', handleChunk);

    proc.on('close', (code) => {
      const wasStopped = this.status === 'stopped';
      this.process = null;
      this.runActiveCleanup();
      this.exitCode = code ?? 0;
      if (!wasStopped) {
        this.status = this.exitCode === 0 ? 'completed' : 'error';
      }
      if (wasStopped) {
        this.appendLog('任务已停止', 'warn');
      } else if (this.exitCode === 0) {
        this.appendLog('任务完成', 'success');
      } else {
        this.appendLog(`任务异常结束 (${this.exitCode})`, 'error', 'errors');
      }
      this.persistFinish(this.status, this.exitCode);
    });

    proc.on('error', (err) => {
      this.process = null;
      this.runActiveCleanup();
      this.exitCode = 1;
      this.status = 'error';
      this.appendLog(`进程启动异常: ${err.message}`, 'error', 'errors');
      this.persistFinish('error', 1);
    });
  }

  public startAsyncTask(
    taskType: string,
    platform: 'x' | 'telegram',
    headerLog: string,
    runner: (ctx: {
      signal: AbortSignal;
      log: (text: string, level?: LogLevel, statDelta?: keyof TaskStats | 'none') => void;
      addArtifact: (item: DownloadedFileItem) => void;
    }) => Promise<void>,
    targetSummary = '',
    outputDir = '',
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, platform, headerLog, targetSummary, outputDir);
    const cmdLabel = targetSummary ? `开始任务: ${targetSummary}` : (headerLog || `开始任务: ${taskType}`);
    this.appendLog(cmdLabel, 'cmd');
    const controller = this.abortController!;

    void (async () => {
      try {
        await runner({
          signal: controller.signal,
          log: (text, level = 'info', statDelta = 'none') => {
            if (this.status === 'running') {
              this.appendLog(text, level, statDelta);
            }
          },
          addArtifact: (item) => this.addArtifact(item),
        });
        if (controller.signal.aborted || this.status === 'stopped') {
          this.status = 'stopped';
          this.exitCode = 130;
        } else {
          this.exitCode = 0;
          this.status = 'completed';
          this.appendLog('任务完成', 'success');
        }
        this.persistFinish(this.status, this.exitCode);
      } catch (err) {
        if (controller.signal.aborted || this.status === 'stopped') {
          this.status = 'stopped';
          this.exitCode = 130;
        } else {
          this.exitCode = 1;
          this.status = 'error';
          const msg = err instanceof Error ? err.message : String(err);
          this.appendLog(`[错误] ${msg}`, 'error', 'errors');
        }
        this.persistFinish(this.status, this.exitCode);
      }
    })();
  }

  public startSimulatedTask(
    taskType: string,
    displayCmd: string,
    steps: Array<{
      delayMs: number;
      text: string;
      level: LogLevel;
      statDelta?: keyof TaskStats | 'none';
      onTrigger?: (mgr: TaskManager) => void;
    }>,
    platform: 'x' | 'telegram' = 'x',
    targetSummary = '',
    outputDir = '',
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, platform, displayCmd, targetSummary, outputDir);
    const cmdLabel = targetSummary ? `开始任务: ${targetSummary}` : `开始任务: ${taskType}`;
    this.appendLog(cmdLabel, 'cmd');

    steps.forEach((step, idx) => {
      const isLast = idx === steps.length - 1;
      const timer = setTimeout(() => {
        if (this.status !== 'running') return;
        if (step.onTrigger) {
          step.onTrigger(this);
        }
        this.appendLog(step.text, step.level, step.statDelta ?? 'none');
        if (isLast) {
          this.exitCode = 0;
          this.status = 'completed';
          this.appendLog('任务完成', 'success');
          this.persistFinish('completed', 0);
        }
      }, step.delayMs);
      this.simTimers.push(timer);
    });

    if (steps.length === 0) {
      this.exitCode = 0;
      this.status = 'completed';
      this.appendLog('任务完成', 'success');
      this.persistFinish('completed', 0);
    }
  }

  public stop(): boolean {
    if (!this.isRunning()) return false;
    this.status = 'stopped';
    this.clearSimTimers();
    this.abortController?.abort();
    if (this.process) {
      const proc = this.process;
      const pid = proc.pid;
      this.process = null;
      if (process.platform === 'win32' && pid) {
        try {
          execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } catch {
          // ignore
        }
      } else if (pid) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      this.runActiveCleanup();
      this.exitCode = 130;
      this.appendLog('任务已停止', 'warn');
      this.persistFinish('stopped', 130);
      return true;
    }
    this.runActiveCleanup();
    this.exitCode = 130;
    this.appendLog('任务已停止', 'warn');
    this.persistFinish('stopped', 130);
    return true;
  }

  public getStatus(offset = 0) {
    const safeOffset = Math.max(0, minOffset(offset, this.logs.length));
    return {
      status: this.status,
      task_id: this.taskId,
      task_type: this.taskType,
      platform: this.platform,
      stats: { ...this.stats },
      logs: this.logs.slice(safeOffset),
      next_offset: this.logs.length,
      exit_code: this.exitCode,
      artifacts: this.artifacts,
      ai_filter: this.aiFilter,
    };
  }
}

function minOffset(offset: number, len: number): number {
  return Math.min(offset, len);
}
