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
  cmd: 'text-sky-400 font-medium',
  success: 'text-emerald-400',
  skip: 'text-amber-300',
  simulate: 'text-[#F0A88D]',
  warn: 'text-amber-400',
  error: 'text-rose-400 font-medium',
  info: 'text-stone-300',
};

const STATUS_BADGE_LABEL: Record<string, string> = {
  idle: '待命中',
  running: '执行中...',
  completed: '已完成',
  stopped: '已手动停止',
  error: '结束 (含异常)',
};

const STATUS_BADGE_STYLE: Record<string, string> = {
  idle: 'text-stone-700 dark:text-stone-300',
  running: 'text-[#C96442] dark:text-[#D97757]',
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
    <section className="rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-xs font-semibold text-[#C96442] dark:text-[#D97757] tabular-nums">
            03
          </span>
          <h2 className="text-sm sm:text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
            运行任务与实时终端监控
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-simulate"
            type="button"
            disabled={isRunning}
            onClick={onRunSimulate}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
            <span>试跑预览</span>
          </button>

          <button
            id="btn-primary-action"
            type="button"
            onClick={onRunOrStopPrimary}
            className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isRunning
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white'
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

      {/* Hairline-divided 4-column metrics strip */}
      <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513]/70 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-stone-200/80 dark:divide-stone-800">
        <div className="px-4 py-3">
          <div className="text-xs text-stone-500 dark:text-stone-400">当前状态</div>
          <div
            id="stat-status"
            className={`text-sm font-semibold mt-0.5 ${STATUS_BADGE_STYLE[taskStatus.status] || ''}`}
          >
            {STATUS_BADGE_LABEL[taskStatus.status] || taskStatus.status}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-stone-500 dark:text-stone-400">本次匹配 / 已下载</div>
          <div
            id="stat-downloaded"
            className="text-sm font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5"
          >
            {taskStatus.stats.downloaded}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-stone-500 dark:text-stone-400">去重 / 同名跳过</div>
          <div
            id="stat-skipped"
            className="text-sm font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5"
          >
            {taskStatus.stats.skipped}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-stone-500 dark:text-stone-400">警告 / 错误</div>
          <div
            id="stat-errors"
            className="text-sm font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5"
          >
            {taskStatus.stats.errors}
          </div>
        </div>
      </div>

      {/* Captured Links Strip */}
      {capturedLinks.length > 0 && (
        <div
          id="captured-links-bar"
          className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513]/70 p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-stone-800 dark:text-stone-200">
              <Link2 className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
              <span>捕获到的推文 / 消息链接 ({capturedLinks.length})</span>
            </span>
            <button
              type="button"
              onClick={onClearCapturedLinks}
              className="text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer transition-colors"
            >
              清空列表
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {capturedLinks.slice(0, 12).map((item) => (
              <div
                key={item.url}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-[#1C1B19] border border-stone-200 dark:border-stone-800 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onFillCapturedLink(item)}
                  className="font-mono text-stone-700 dark:text-stone-300 hover:text-[#C96442] dark:hover:text-[#D97757] hover:underline cursor-pointer"
                  title={`填入直接链接输入框: ${item.url}`}
                >
                  {item.label}
                </button>
                <button
                  type="button"
                  onClick={() => openExternalSafe(item.url)}
                  className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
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
      <div className="rounded-lg overflow-hidden border border-stone-800 bg-[#121110] text-stone-100">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-stone-800/90 bg-[#1C1B19]/90 text-xs">
          <div className="flex items-center gap-1">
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
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  logFilter === f.key
                    ? 'bg-[#D97757]/20 text-[#F0A88D]'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3.5 text-xs text-stone-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none hover:text-stone-200">
              <input
                id="opt-autoscroll"
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => onChangeAutoScroll(e.target.checked)}
                className="rounded border-stone-600 bg-stone-800 accent-[#D97757]"
              />
              <span>自动滚动</span>
            </label>

            <button
              id="btn-copy-logs"
              type="button"
              onClick={onCopyLogs}
              className="inline-flex items-center gap-1 hover:text-white cursor-pointer transition-colors"
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
              <span>复制日志</span>
            </button>

            <button
              id="btn-clear-logs"
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 hover:text-rose-400 cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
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
            <div className="text-stone-500">等待任务启动...</div>
          ) : (
            visibleLogs.map((entry, idx) => {
              const linkInLine = findTweetOrTgUrl(entry.text);
              return (
                <div key={`${entry.ts}-${idx}`} className="flex items-start gap-2 break-all">
                  <span className="text-stone-500 shrink-0 tabular-nums">[{entry.ts}]</span>
                  <span className={`flex-1 ${LOG_LEVEL_CLASS[entry.level] || 'text-stone-300'}`}>
                    {entry.text}
                  </span>
                  {linkInLine && (
                    <button
                      type="button"
                      onClick={() => openExternalSafe(linkInLine)}
                      className="shrink-0 px-1.5 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-[11px] text-[#F0A88D] cursor-pointer transition-colors"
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
      <div className="pt-3 border-t border-stone-100 dark:border-stone-800">
        <div className="flex items-center justify-between gap-2">
          <button
            id="btn-toggle-task-history"
            type="button"
            onClick={handleToggleHistoryPanel}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer transition-colors"
          >
            {showTaskHistory ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <Database className="w-3.5 h-3.5 text-emerald-500" />
            <span>历史任务记录 ({recentTasks.length})</span>
          </button>

          {showTaskHistory && (
            <button
              type="button"
              disabled={recentTasksLoading}
              onClick={onRefreshRecentTasks}
              className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recentTasksLoading ? 'animate-spin' : ''}`} />
              <span>刷新任务记录</span>
            </button>
          )}
        </div>

        {showTaskHistory && (
          <div className="mt-3 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-[#161513]/70 overflow-hidden">
            {recentTasks.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                暂无历史任务记录
              </div>
            ) : (
              <div className="ui-scroll divide-y divide-stone-200/80 dark:divide-stone-800 max-h-80 overflow-y-auto">
                {recentTasks.map((task) => {
                  const expanded = expandedTaskId === task.id;
                  const rows = taskDbLogsMap[task.id] || [];
                  return (
                    <div key={task.id} className="text-xs">
                      <button
                        type="button"
                        onClick={() => handleInspectTask(task.id)}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-white dark:hover:bg-[#1C1B19] transition-colors flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-mono text-stone-400 tabular-nums">#{task.id}</span>
                          <span className="text-stone-500 dark:text-stone-400 uppercase font-mono text-[11px] shrink-0">
                            {task.platform} · {task.task_type}
                          </span>
                          <span className="truncate font-medium text-stone-800 dark:text-stone-200">
                            {task.target_summary || task.command || '任务'}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 text-xs tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">
                            下载 {task.downloaded_count}
                          </span>
                          <span className="text-amber-600 dark:text-amber-400">
                            跳过 {task.skipped_count}
                          </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            错 {task.error_count}
                          </span>
                          <span className={`font-medium ${STATUS_BADGE_STYLE[task.status] || ''}`}>
                            {STATUS_BADGE_LABEL[task.status] || task.status}
                          </span>
                        </div>
                      </button>

                      {expanded && (
                        <div className="log-scroll bg-[#121110] text-stone-200 px-3.5 py-2.5 font-mono text-xs space-y-1 max-h-48 overflow-y-auto border-t border-stone-800">
                          {loadingTaskLogId === task.id ? (
                            <div className="text-stone-400">正在读取日志...</div>
                          ) : rows.length === 0 ? (
                            <div className="text-stone-500">该任务暂无详细日志行。</div>
                          ) : (
                            rows.map((r) => (
                              <div key={r.id} className="flex gap-2 break-all">
                                <span className="text-stone-500 shrink-0 tabular-nums">[{r.ts}]</span>
                                <span className={LOG_LEVEL_CLASS[r.level] || 'text-stone-300'}>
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
