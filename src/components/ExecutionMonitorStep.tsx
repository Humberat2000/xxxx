import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ClipboardCopy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FlaskConical,
  Link2,
  ListOrdered,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiFilterLiveItem,
  CapturedLinkItem,
  FailedRetryInfo,
  LogEntry,
  LogFilterMode,
  Platform,
  QueuedTaskItem,
  TaskLogDbRow,
  TaskRunRecord,
  TaskStatusResponse,
} from '../types/console';
import { openExternalSafe } from '../utils/xQuery';
import { CollapsibleBody } from './CollapsibleBody';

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
  taskQueue: QueuedTaskItem[];
  queuePaused: boolean;
  onEnqueueCurrentTask: () => void;
  onMoveQueueItem: (id: string, delta: -1 | 1) => void;
  onRemoveQueueItem: (id: string) => void;
  onClearQueue: () => void;
  onToggleQueuePaused: () => void;
  failedRetryInfo: FailedRetryInfo | null;
  onRetryFailedItems: () => void;
  onCopyLogs: () => void;
  onClearLogs: () => void;
  capturedLinks: CapturedLinkItem[];
  onClearCapturedLinks: () => void;
  onFillCapturedLink: (item: CapturedLinkItem) => void;
  recentTasks: TaskRunRecord[];
  recentTasksLoading: boolean;
  onRefreshRecentTasks: () => void;
  onLoadTaskLogs: (taskId: number) => Promise<TaskLogDbRow[]>;
  onRescueAiItems?: (items: AiFilterLiveItem[]) => Promise<void> | void;
  rescuingKeys?: Record<string, boolean>;
  collapsed: boolean;
  onToggleCollapse: () => void;
  dragHandle?: React.ReactNode;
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
  taskQueue,
  queuePaused,
  onEnqueueCurrentTask,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearQueue,
  onToggleQueuePaused,
  failedRetryInfo,
  onRetryFailedItems,
  onCopyLogs,
  onClearLogs,
  capturedLinks,
  onClearCapturedLinks,
  onFillCapturedLink,
  recentTasks,
  recentTasksLoading,
  onRefreshRecentTasks,
  onLoadTaskLogs,
  onRescueAiItems,
  rescuingKeys = {},
  collapsed,
  onToggleCollapse,
  dragHandle,
}) => {
  const logContainerRef = useRef<HTMLDivElement>(null);
  const [showTaskHistory, setShowTaskHistory] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [taskDbLogsMap, setTaskDbLogsMap] = useState<Record<number, TaskLogDbRow[]>>({});
  const [loadingTaskLogId, setLoadingTaskLogId] = useState<number | null>(null);
  const [showAiVerdicts, setShowAiVerdicts] = useState(true);

  const isRunning = taskStatus.status === 'running';
  const aiFilter = taskStatus.ai_filter?.enabled ? taskStatus.ai_filter : null;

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

  const statusSummary = `${STATUS_BADGE_LABEL[taskStatus.status] || taskStatus.status} · 已下 ${taskStatus.stats.downloaded} · 跳过 ${taskStatus.stats.skipped} · 异常 ${taskStatus.stats.errors}`;

  return (
    <section
      id="execution-monitor-section"
      className="ui-section-card rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          {dragHandle}
          <button
            id="btn-collapse-step3"
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            className="group flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                  运行任务与实时终端监控
                </h2>
                <ChevronDown
                  className={`w-4 h-4 text-stone-400 group-hover:text-[#C96442] dark:group-hover:text-[#D97757] transition-transform duration-200 shrink-0 ${
                    collapsed ? '-rotate-90' : 'rotate-0'
                  }`}
                />
              </div>
              {collapsed && (
                <p className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400 truncate mt-0.5">
                  {statusSummary}
                </p>
              )}
            </div>
          </button>
        </div>

        <div
          className="flex flex-wrap items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            id="btn-simulate"
            type="button"
            disabled={isRunning}
            onClick={onRunSimulate}
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
            <span>试跑预览</span>
          </button>

          <button
            id="btn-enqueue-task"
            type="button"
            onClick={onEnqueueCurrentTask}
            title="将当前筛选条件加入待执行队列，当前任务结束后自动续跑"
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ListPlus className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
            <span>{taskQueue.length > 0 ? `队列 (${taskQueue.length})` : '+ 队列'}</span>
          </button>

          {failedRetryInfo && failedRetryInfo.count > 0 && !isRunning && (
            <button
              id="btn-retry-failed"
              type="button"
              onClick={onRetryFailedItems}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重试失败 ({failedRetryInfo.count})</span>
            </button>
          )}

          <button
            id="btn-primary-action"
            type="button"
            onClick={onRunOrStopPrimary}
            className={`ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              isRunning
                ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm'
                : 'bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white shadow-xs'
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
                <span>开始下载</span>
              </>
            )}
          </button>
        </div>
      </div>

      <CollapsibleBody open={!collapsed} className="pt-4">
        <div className="space-y-4">
      {/* Hairline-divided 4-column metrics strip */}
      <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/60 dark:bg-[#161513]/60 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-stone-200/80 dark:divide-stone-800">
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-stone-500 dark:text-stone-400">当前状态</div>
          <div
            id="stat-status"
            className={`text-sm font-semibold mt-0.5 ${STATUS_BADGE_STYLE[taskStatus.status] || ''}`}
          >
            {STATUS_BADGE_LABEL[taskStatus.status] || taskStatus.status}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-stone-500 dark:text-stone-400">本次匹配 / 已下载</div>
          <div
            id="stat-downloaded"
            className="text-sm font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5"
          >
            {taskStatus.stats.downloaded}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-stone-500 dark:text-stone-400">去重 / 同名跳过</div>
          <div
            id="stat-skipped"
            className="text-sm font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5"
          >
            {taskStatus.stats.skipped}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-stone-500 dark:text-stone-400">警告 / 错误</div>
          <div
            id="stat-errors"
            className="text-sm font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5"
          >
            {taskStatus.stats.errors}
          </div>
        </div>
      </div>

      {/* Live AI Vision Progress Strip */}
      {aiFilter && (
        <div
          id="ai-filter-live-panel"
          className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513]/70 p-3.5 space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Eye className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757] shrink-0" />
              <span className="font-semibold text-stone-900 dark:text-stone-100">
                {aiFilter.phase === 'collecting'
                  ? '正在抓取推文与图片元数据...'
                  : aiFilter.phase === 'done'
                    ? 'AI 识图筛选完成'
                    : `第 ${Math.max(1, aiFilter.batch_index)}/${Math.max(1, aiFilter.total_batches)} 批处理中（每批 ${aiFilter.batch_size} 张）`}
              </span>
              {aiFilter.model && (
                <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                  · {aiFilter.model}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] text-stone-600 dark:text-stone-300">
              <span>
                已识别{' '}
                <strong className="text-stone-900 dark:text-stone-100">
                  {aiFilter.processed}/{aiFilter.queued_images}
                </strong>
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">命中 {aiFilter.matched}</span>
              <span className="text-amber-600 dark:text-amber-400">跳过 {aiFilter.skipped}</span>
              {aiFilter.dedup_skipped > 0 && (
                <span className="text-stone-500 dark:text-stone-400">去重跳过 {aiFilter.dedup_skipped}</span>
              )}
              {aiFilter.videos_filtered > 0 && (
                <span className="text-stone-500 dark:text-stone-400">过滤视频 {aiFilter.videos_filtered}</span>
              )}
              {aiFilter.errors > 0 && (
                <span className="text-rose-600 dark:text-rose-400">异常 {aiFilter.errors}</span>
              )}
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                aiFilter.phase !== 'done'
                  ? 'ui-progress-active'
                  : 'bg-[#C96442] dark:bg-[#D97757]'
              }`}
              style={{
                width: `${
                  aiFilter.queued_images > 0
                    ? Math.min(100, Math.round((aiFilter.processed / aiFilter.queued_images) * 100))
                    : aiFilter.phase === 'done'
                      ? 100
                      : 8
                }%`,
              }}
            />
          </div>

          {Array.isArray(aiFilter.recent_items) && aiFilter.recent_items.length > 0 && (
            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowAiVerdicts((v) => !v)}
                  className="ui-btn-tactile inline-flex items-center gap-1 text-[11px] font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 cursor-pointer"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      showAiVerdicts ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                  <span>识图判定明细（近 {aiFilter.recent_items.length} 条，错过可补下原图）</span>
                </button>

                {onRescueAiItems &&
                  aiFilter.recent_items.some(
                    (it) => (it.verdict === 'skip' || it.verdict === 'error_skip') && !it.rescued,
                  ) && (
                    <button
                      type="button"
                      onClick={() => {
                        const targets = aiFilter.recent_items.filter(
                          (it) => (it.verdict === 'skip' || it.verdict === 'error_skip') && !it.rescued,
                        );
                        if (targets.length > 0) void onRescueAiItems(targets);
                      }}
                      className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-0.5 rounded border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-[11px] font-medium text-stone-700 dark:text-stone-200 hover:border-[#C96442]/50 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>补下列表跳过项</span>
                    </button>
                  )}
              </div>

              <CollapsibleBody open={showAiVerdicts}>
                <div className="ui-scroll max-h-44 overflow-y-auto divide-y divide-stone-200/80 dark:divide-stone-800 rounded-md border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1C1B19]">
                  {aiFilter.recent_items.slice(0, 40).map((item) => {
                    const isMatch = item.verdict === 'match' || item.verdict === 'error_download';
                    const isSkipped = item.verdict === 'skip' || item.verdict === 'error_skip';
                    const rescuing = Boolean(rescuingKeys[item.x_pair_key]);
                    return (
                      <div
                        key={`${item.x_pair_key}-${item.verdict}`}
                        className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className={`font-medium shrink-0 ${
                              item.rescued
                                ? 'text-sky-600 dark:text-sky-400'
                                : isMatch
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {item.rescued
                              ? '已补下'
                              : item.verdict === 'match'
                                ? '命中'
                                : item.verdict === 'error_download'
                                  ? '异常下载'
                                  : item.verdict === 'error_skip'
                                    ? '异常跳过'
                                    : '跳过'}
                          </span>
                          <span
                            className="font-mono text-stone-700 dark:text-stone-200 truncate max-w-[180px]"
                            title={item.filename}
                          >
                            {item.filename || item.x_pair_key}
                          </span>
                          <span className="text-stone-500 dark:text-stone-400 truncate" title={item.reason}>
                            {item.reason || '—'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.source_url && (
                            <button
                              type="button"
                              onClick={() => openExternalSafe(item.source_url)}
                              title="在浏览器打开原推文"
                              className="p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )}
                          {onRescueAiItems && isSkipped && !item.rescued && (
                            <button
                              type="button"
                              disabled={rescuing}
                              onClick={() => void onRescueAiItems([item])}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:border-[#C96442]/60 hover:text-[#C96442] dark:hover:text-[#D97757] disabled:opacity-50 cursor-pointer transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              <span>{rescuing ? '下载中' : '补下原图'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CollapsibleBody>
            </div>
          )}
        </div>
      )}

      {/* Multi-task Queue Strip */}
      {(taskQueue.length > 0 || queuePaused) && (
        <div
          id="task-queue-panel"
          className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513]/70 p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <ListOrdered className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
              <span className="font-medium text-stone-800 dark:text-stone-200">
                待执行任务队列 ({taskQueue.length})
              </span>
              {queuePaused && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  · 自动调度已暂停
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleQueuePaused}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer transition-colors"
              >
                {queuePaused ? (
                  <>
                    <Play className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>恢复队列</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    <span>暂停调度</span>
                  </>
                )}
              </button>
              {taskQueue.length > 0 && (
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="px-2 py-1 text-stone-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                >
                  清空队列
                </button>
              )}
            </div>
          </div>

          {taskQueue.length > 0 && (
            <div className="ui-scroll max-h-44 overflow-y-auto divide-y divide-stone-200/80 dark:divide-stone-800 rounded-md border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1C1B19]">
              {taskQueue.map((item, idx) => (
                <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="font-mono text-[11px] text-stone-400 tabular-nums shrink-0">
                      #{idx + 1}
                    </span>
                    <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 rounded bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 shrink-0">
                      {item.platform === 'telegram' ? 'TG' : 'X'}
                    </span>
                    <span className="truncate font-medium text-stone-800 dark:text-stone-200" title={item.label}>
                      {item.label}
                    </span>
                    <span className="hidden sm:inline font-mono text-[11px] text-stone-400 tabular-nums shrink-0">
                      {item.createdAt}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveQueueItem(item.id, -1)}
                      title="上移"
                      className="p-1 rounded text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === taskQueue.length - 1}
                      onClick={() => onMoveQueueItem(item.id, 1)}
                      title="下移"
                      className="p-1 rounded text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveQueueItem(item.id)}
                      title="移出队列"
                      className="p-1 rounded text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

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
          className="log-scroll h-60 sm:h-64 overflow-y-auto p-3.5 font-mono text-xs space-y-1 leading-relaxed"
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
            aria-expanded={showTaskHistory}
            className="ui-btn-tactile inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${
                showTaskHistory ? 'rotate-0' : '-rotate-90'
              }`}
            />
            <Database className="w-3.5 h-3.5 text-emerald-500" />
            <span>历史任务记录 ({recentTasks.length})</span>
          </button>

          {showTaskHistory && (
            <button
              type="button"
              disabled={recentTasksLoading}
              onClick={onRefreshRecentTasks}
              className="ui-btn-tactile inline-flex items-center gap-1 text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recentTasksLoading ? 'animate-spin' : ''}`} />
              <span>刷新任务记录</span>
            </button>
          )}
        </div>

        <CollapsibleBody open={showTaskHistory} className="pt-3">
          <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-[#161513]/70 overflow-hidden">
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
        </CollapsibleBody>
      </div>
        </div>
      </CollapsibleBody>
    </section>
  );
};
