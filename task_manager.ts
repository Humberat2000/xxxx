import { execFileSync, spawn, type ChildProcess } from 'node:child_process';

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
  private taskType = 'idle';
  private platform: 'x' | 'telegram' = 'x';
  private logs: LogEntry[] = [];
  private stats: TaskStats = { downloaded: 0, skipped: 0, errors: 0 };
  private exitCode: number | null = null;
  private artifacts: DownloadedFileItem[] = [];

  public isRunning(): boolean {
    return this.status === 'running';
  }

  public appendLog(
    text: string,
    level: LogLevel = 'info',
    statDelta: keyof TaskStats | 'none' = 'none',
  ): void {
    this.logs.push({ ts: formatTimeNow(), level, text });
    if (this.logs.length > 5000) {
      this.logs = this.logs.slice(-4000);
    }
    if (statDelta !== 'none') {
      this.stats[statDelta] += 1;
    }
  }

  public addArtifact(item: DownloadedFileItem): void {
    if (!this.artifacts.some((a) => a.relPath === item.relPath)) {
      this.artifacts.push(item);
      if (this.artifacts.length > 500) {
        this.artifacts = this.artifacts.slice(-500);
      }
    }
  }

  private reset(taskType: string, platform: 'x' | 'telegram'): void {
    this.clearSimTimers();
    this.abortController = new AbortController();
    this.status = 'running';
    this.taskType = taskType;
    this.platform = platform;
    this.logs = [];
    this.stats = { downloaded: 0, skipped: 0, errors: 0 };
    this.exitCode = null;
    this.artifacts = [];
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
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, 'x');
    if (displayCmd) {
      this.appendLog(`执行命令: ${displayCmd}`, 'cmd');
    }
    for (const msg of preLogs) {
      if (msg) this.appendLog(msg, 'info');
    }

    const [exe, ...args] = cmd;
    const proc = spawn(exe, args, {
      cwd,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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
      this.exitCode = code ?? 0;
      if (!wasStopped) {
        this.status = this.exitCode === 0 ? 'completed' : 'error';
      }
      if (wasStopped) {
        this.appendLog('任务已由用户手动停止。', 'warn');
      } else if (this.exitCode === 0) {
        this.appendLog('任务执行完毕 (退出码 0)。', 'success');
      } else {
        this.appendLog(`任务结束，退出码: ${this.exitCode}`, 'error', 'errors');
      }
    });

    proc.on('error', (err) => {
      this.process = null;
      this.exitCode = 1;
      this.status = 'error';
      this.appendLog(`进程启动异常: ${err.message}`, 'error', 'errors');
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
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, platform);
    if (headerLog) {
      this.appendLog(headerLog, 'cmd');
    }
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
          this.appendLog('任务执行完毕 (退出码 0)。', 'success');
        }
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
      }
    })();
  }

  public startSimulatedTask(
    taskType: string,
    displayCmd: string,
    steps: Array<{ delayMs: number; text: string; level: LogLevel; statDelta?: keyof TaskStats | 'none' }>,
    platform: 'x' | 'telegram' = 'x',
  ): void {
    if (this.isRunning()) {
      throw new Error('当前已有任务正在运行，请先停止或等待其完成');
    }
    this.reset(taskType, platform);
    this.appendLog(`执行命令: ${displayCmd}`, 'cmd');

    steps.forEach((step, idx) => {
      const isLast = idx === steps.length - 1;
      const timer = setTimeout(() => {
        if (this.status !== 'running') return;
        this.appendLog(step.text, step.level, step.statDelta ?? 'none');
        if (isLast) {
          this.exitCode = 0;
          this.status = 'completed';
          this.appendLog('任务执行完毕 (退出码 0)。', 'success');
        }
      }, step.delayMs);
      this.simTimers.push(timer);
    });

    if (steps.length === 0) {
      this.exitCode = 0;
      this.status = 'completed';
      this.appendLog('任务执行完毕 (退出码 0)。', 'success');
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
      this.exitCode = 130;
      this.appendLog('任务已由用户手动停止（已强制结束后台进程树）。', 'warn');
      return true;
    }
    this.exitCode = 130;
    this.appendLog('任务已由用户手动停止。', 'warn');
    return true;
  }

  public getStatus(offset = 0) {
    const safeOffset = Math.max(0, Math.min(offset, this.logs.length));
    return {
      status: this.status,
      task_type: this.taskType,
      platform: this.platform,
      stats: { ...this.stats },
      logs: this.logs.slice(safeOffset),
      next_offset: this.logs.length,
      exit_code: this.exitCode,
      artifacts: this.artifacts,
    };
  }
}
