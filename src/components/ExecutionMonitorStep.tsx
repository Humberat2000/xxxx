import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Database,
  ExternalLink,
  FlaskConical,
  Link2,
  Play,
  RefreshCw,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  CapturedLinkItem,
  LogEntry,
  LogFilterMode,
  Platform,
  TaskLogDbRow,
  TaskRunRecord,
  TaskStatusResponse,
} from '../types/console';
import { openExternalSafe } from '../utils/xQuery';

interface ExecutionMonitorStepProps {
  activePlatform: Platform;
  taskStatus: TaskStatusResponse;
  logs: LogEntry[];
  logFilter: LogFilterMode;
  onChangeLogFilter: (filter: LogFilterMode) => void;
  autoScroll: boolean;
  onChangeAutoScroll: (autoScroll: boolean) => void;
  onRunSimulate: () => void;
  onRunOrStopPrimary: () => void;
  onCopyLogs: () => void;
  onClearLogs: () => void;
  capturedLinks: CapturedLinkItem[];
  onClearCapturedLinks: () => void;
  onFillCapturedLink: (item: CapturedLinkItem) => void;
  recentTasks: TaskRunRecord[];
  recentTasksLoading: boolean;
  onRefreshRecentTasks: () => void;
  onLoadTaskLogs: (taskId: number) => Promise<TaskLogDbRow[]>;
}

const LOG_LEVEL_CLASS: Record<string, string> = {
  cmd: 'text-sky-400 font-semibold',
  success: 'text-emerald-400',
  skip: 'text-amber-300',
  simulate: 'text-indigo-300',
  warn: 'text-amber-400',
  error: 'text-rose-400 font-semibold',
  info: 'text-slate-300',
};

const STATUS_BADGE_LABEL: Record<string, string> = {
  idle: '待命中',
  running: '执行中...',
  completed: '已完成',
  stopped: '已手动停止',
  error: '结束 (含异常)',
};

const STATUS_BADGE_STYLE: Record<string, string> = {
  idle: 'text-slate-600 dark:text-slate-300',
  running: 'text-sky-600 dark:text-sky-400',
  completed: 'text-emerald-600 dark:text-emerald-400',
  stopped: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
};

function findTweetOrTgUrl(text: string): string | null {
  const m = text.match(/https?:\/\/(?:x\.com|twitter\.com|t\.me|telegram\.me)\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[),.;]+$/, '') : null;
}

export const ExecutionMonitorStep: React.FC<ExecutionMonitorStepProps> = ({
  activePlatform,
  taskStatus,
  logs,
  logFilter,
  onChangeLogFilter,
  autoScroll,
  onChangeAutoScroll,
  onRunSimulate,
  onRunOrStopPrimary,
  onCopyLogs,
  onClearLogs,
  capturedLinks,
  onClearCapturedLinks,
  onFillCapturedLink,
  recentTasks,
  recentTasksLoading,
  onRefreshRecentTasks,
  onLoadTaskLogs,
}) => {
  const logContainerRef = useRef<HTMLDivElement>(null);
  const [showTaskHistory, setShowTaskHistory] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [taskDbLogsMap, setTaskDbLogsMap] = useState<Record<number, TaskLogDbRow[]>>({});
  const [loadingTaskLogId, setLoadingTaskLogId] = useState<number | null>(null);

  const isRunning = taskStatus.status === 'running';

  const visibleLogs = logs.filter((entry) => {
    if (logFilter === 'success') {
      return entry.level === 'success' || entry.level === 'simulate';
    }
    if (logFilter === 'issues') {
      return entry.level === 'error' || entry.level === 'warn';
    }
    return true;
  });

  useEffect(() => {
    if (!autoScroll || !logContainerRef.current) return;
    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [visibleLogs.length, autoScroll]);

  const handleToggleHistoryPanel = () => {
    const next = !showTaskHistory;
    setShowTaskHistory(next);
    if (next) {
      onRefreshRecentTasks();
    }
  };

  const handleInspectTask = async (taskId: number) => {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null);
      return;
    }
    setExpandedTaskId(taskId);
    if (!taskDbLogsMap[taskId]) {
      setLoadingTaskLogId(taskId);
      try {
        const rows = await onLoadTaskLogs(taskId);
        setTaskDbLogsMap((prev) => ({ ...prev, [taskId]: rows }));
      } finally {
        setLoadingTaskLogId(null);
      }
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold flex items-center justify-center shrink-0">
            3
          </span>
          <div>
            <h2 className="text-sm sm:text-base font-bold">运行任务与实时终端监控</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              先点「试跑预览」确认匹配数量无误，再点击「开始下载」落盘并写入全局台账
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-simulate"
            type="button"
            disabled={isRunning}
            onClick={onRunSimulate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5 text-indigo-500" />
            <span>试跑预览 (仅分析)</span>
          </button>

          <button
            id="btn-primary-action"
            type="button"
            onClick={onRunOrStopPrimary}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer ${
              isRunning
                ? 'bg-rose-600 hover:bg-rose-700'
                : activePlatform === 'telegram'
                  ? 'bg-sky-600 hover:bg-sky-700'
                  : 'bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500'
            }`}
          >
            {isRunning ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止任务</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{activePlatform === 'telegram' ? '开始下载 Telegram' : '开始下载 X 媒体'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 4-card Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">当前状态</div>
          <div
            id="stat-status"
            className={`text-sm font-bold mt-0.5 ${STATUS_BADGE_STYLE[taskStatus.status] || ''}`}
          >
            {STATUS_BADGE_LABEL[taskStatus.status] || taskStatus.status}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">本次匹配 / 已下载</div>
          <div id="stat-downloaded" className="text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
            {taskStatus.stats.downloaded}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">去重 / 同名跳过</div>
          <div id="stat-skipped" className="text-sm font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
            {taskStatus.stats.skipped}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">警告 / 错误</div>
          <div id="stat-errors" className="text-sm font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
            {taskStatus.stats.errors}
          </div>
        </div>
      </div>

      {/* Captured Links Strip */}
      {capturedLinks.length > 0 && (
        <div
          id="captured-links-bar"
          className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-800 dark:text-indigo-200">
              <Link2 className="w-3.5 h-3.5" />
              <span>捕获到的推文 / 消息链接 ({capturedLinks.length})</span>
            </span>
            <button
              type="button"
              onClick={onClearCapturedLinks}
              className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              清空列表
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {capturedLinks.slice(0, 12).map((item) => (
              <div
                key={item.url}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => onFillCapturedLink(item)}
                  className="font-mono text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                  title={`填入直接链接输入框: ${item.url}`}
                >
                  {item.label}
                </button>
                <button
                  type="button"
                  onClick={() => openExternalSafe(item.url)}
                  className="text-slate-400 hover:text-indigo-600 cursor-pointer"
                  title="打开链接"
                >
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Terminal Logs Container */}
      <div className="rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 text-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-800 bg-slate-900/90 text-xs">
          <div className="flex items-center gap-1.5">
            {(
              [
                { key: 'all', label: '全部日志' },
                { key: 'success', label: '仅成功/匹配' },
                { key: 'issues', label: '仅警告/报错' },
              ] as Array<{ key: LogFilterMode; label: string }>
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => onChangeLogFilter(f.key)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  logFilter === f.key
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                id="opt-autoscroll"
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => onChangeAutoScroll(e.target.checked)}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              <span>自动滚动</span>
            </label>

            <button
              id="btn-copy-logs"
              type="button"
              onClick={onCopyLogs}
              className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
            >
              <ClipboardCopy className="w-3 h-3" />
              <span>复制日志</span>
            </button>

            <button
              id="btn-clear-logs"
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>清屏</span>
            </button>
          </div>
        </div>

        <div
          id="terminal-logs"
          ref={logContainerRef}
          className="log-scroll h-72 overflow-y-auto p-3.5 font-mono text-xs space-y-1 leading-relaxed"
        >
          {visibleLogs.length === 0 ? (
            <div className="text-slate-500 italic">
              等待任务启动... 配置好上方搜索或链接后，点击「试跑预览」或「开始下载」。
            </div>
          ) : (
            visibleLogs.map((entry, idx) => {
              const linkInLine = findTweetOrTgUrl(entry.text);
              return (
                <div key={`${entry.ts}-${idx}`} className="flex items-start gap-2 break-all">
                  <span className="text-slate-500 shrink-0 tabular-nums">[{entry.ts}]</span>
                  <span className={`flex-1 ${LOG_LEVEL_CLASS[entry.level] || 'text-slate-300'}`}>
                    {entry.text}
                  </span>
                  {linkInLine && (
                    <button
                      type="button"
                      onClick={() => openExternalSafe(linkInLine)}
                      className="shrink-0 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-sky-300 cursor-pointer"
                    >
                      ↗ 打开
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Collapsible SQLite Recent Task Runs */}
      <div className="pt-1">
        <div className="flex items-center justify-between gap-2">
          <button
            id="btn-toggle-task-history"
            type="button"
            onClick={handleToggleHistoryPanel}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {showTaskHistory ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <Database className="w-3.5 h-3.5 text-emerald-500" />
            <span>SQLite 历史任务记录 ({recentTasks.length})</span>
          </button>

          {showTaskHistory && (
            <button
              type="button"
              disabled={recentTasksLoading}
              onClick={onRefreshRecentTasks}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${recentTasksLoading ? 'animate-spin' : ''}`} />
              <span>刷新任务记录</span>
            </button>
          )}
        </div>

        {showTaskHistory && (
          <div className="mt-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 overflow-hidden">
            {recentTasks.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                暂无持久化任务记录，执行任意试跑预览或下载后将自动记录在此。
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {recentTasks.map((task) => {
                  const expanded = expandedTaskId === task.id;
                  const rows = taskDbLogsMap[task.id] || [];
                  return (
                    <div key={task.id} className="text-xs">
                      <button
                        type="button"
                        onClick={() => handleInspectTask(task.id)}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-white dark:hover:bg-slate-900 transition-colors flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-mono text-[11px] text-slate-400">#{task.id}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              task.platform === 'telegram'
                                ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {task.platform}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300">
                            {task.task_type}
                          </span>
                          <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                            {task.target_summary || task.command || '任务'}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 text-[11px] tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">
                            下载 {task.downloaded_count}
                          </span>
                          <span className="text-amber-600 dark:text-amber-400">
                            跳过 {task.skipped_count}
                          </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            错 {task.error_count}
                          </span>
                          <span className={`font-semibold ${STATUS_BADGE_STYLE[task.status] || ''}`}>
                            {STATUS_BADGE_LABEL[task.status] || task.status}
                          </span>
                        </div>
                      </button>

                      {expanded && (
                        <div className="bg-slate-950 text-slate-200 px-3.5 py-2.5 font-mono text-[11px] space-y-1 max-h-48 overflow-y-auto border-t border-slate-800">
                          {loadingTaskLogId === task.id ? (
                            <div className="text-slate-400">正在读取 SQLite 日志...</div>
                          ) : rows.length === 0 ? (
                            <div className="text-slate-500">该任务暂无详细日志行。</div>
                          ) : (
                            rows.map((r) => (
                              <div key={r.id} className="flex gap-2 break-all">
                                <span className="text-slate-500 shrink-0">[{r.ts}]</span>
                                <span className={LOG_LEVEL_CLASS[r.level] || 'text-slate-300'}>
                                  {r.text}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
