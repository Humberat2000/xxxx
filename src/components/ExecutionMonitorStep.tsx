import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  FolderOpen,
  History,
  Image as ImageIcon,
  ListOrdered,
  ListPlus,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { getMediaThumbnailUrl } from '../api/client';
import type {
  AiFilterLiveItem,
  FailedRetryInfo,
  LogEntry,
  LogFilterMode,
  Platform,
  QueuedTaskItem,
  TaskLogDbRow,
  TaskRunRecord,
  TaskStatusResponse,
} from '../types/console';
import { extractTweetIdFromText, openExternalSafe, resolveRecordJumpUrl } from '../utils/xQuery';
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
  outputDir?: string;
  onOpenUrl?: (url: string) => void;
  recentTasks: TaskRunRecord[];
  recentTasksLoading: boolean;
  onRefreshRecentTasks: () => void;
  onLoadTaskLogs: (taskId: number) => Promise<TaskLogDbRow[]>;
  onRescueAiItems?: (items: AiFilterLiveItem[]) => Promise<void> | void;
  rescuingKeys?: Record<string, boolean>;
  onOpenDownloads?: () => void;
  onOpenAiHistory?: (tab: 'rejected' | 'passed', presetId?: string) => void;
  onOpenOutputFolder?: () => void;
  onOpenLedger?: () => void;
  targetSummary?: string;
  aiFilterSummary?: string;
}

const LOG_LEVEL_CLASS: Record<string, string> = {
  cmd: 'text-sky-400 font-medium',
  success: 'text-emerald-400',
  skip: 'text-amber-300',
  simulate: 'text-blue-300',
  warn: 'text-amber-400',
  error: 'text-rose-400 font-medium',
  info: 'text-zinc-300',
};

const STATUS_BADGE_LABEL: Record<string, string> = {
  idle: '待命',
  running: '运行中',
  completed: '已完成',
  stopped: '已停止',
  error: '含异常',
};

const STATUS_BADGE_STYLE: Record<string, string> = {
  idle: 'text-zinc-700 dark:text-zinc-300',
  running: 'text-blue-600 dark:text-blue-400',
  completed: 'text-emerald-600 dark:text-emerald-400',
  stopped: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
};

function findTweetOrTgUrl(text: string): string | null {
  const m = text.match(/https?:\/\/(?:x\.com|twitter\.com|t\.me|telegram\.me)\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[),.;]+$/, '') : null;
}

function resolveLogLineDisplay(
  entry: { level: string; text: string },
  recentItems?: AiFilterLiveItem[],
): { displayText: string; linkUrl: string | null } {
  const raw = entry.text || '';
  const isCmdOrSummary =
    entry.level === 'cmd' ||
    /^\s*(?:执行命令[:：]|\[(?:AI 视觉筛选|AI 视觉筛选完成|AI 筛选|AI 完成|沙箱演练)\]|\[AI (?:第 \d+\/\d+ 批|批次 \d+\/\d+)\]|(?:正在解析目标|目标)[:：]|(?:提取配置|已载入去重)[:：]|预设「.+」去重[:：]|gallery-dl\b)/i.test(
      raw,
    );

  if (isCmdOrSummary) {
    return { displayText: raw, linkUrl: null };
  }

  let linkUrl = findTweetOrTgUrl(raw);
  const displayText = raw
    .replace(/\s*\|\s*https?:\/\/(?:x\.com|twitter\.com|t\.me|telegram\.me)\/[^\s"'<>]+\s*$/i, '')
    .replace(/\s*\(来源:\s*https?:\/\/(?:x\.com|twitter\.com|t\.me|telegram\.me)\/[^\s"'<>)]+\)\s*$/i, '')
    .trimEnd();

  if (
    !linkUrl &&
    (entry.level === 'success' ||
      entry.level === 'skip' ||
      entry.level === 'simulate' ||
      entry.level === 'warn' ||
      entry.level === 'error')
  ) {
    const tid = extractTweetIdFromText(raw);
    if (tid) {
      const matchedItem = recentItems?.find((it) => it.x_tweet_id === tid && it.source_url);
      linkUrl = matchedItem?.source_url || `https://x.com/i/web/status/${tid}`;
    }
  }

  return { displayText, linkUrl };
}

const HoverThumbPreviewImage: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(src ? 'loading' : 'error');
  const imgRef = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    if (!src) {
      setStatus('error');
      return;
    }
    const el = imgRef.current;
    if (el && el.complete) {
      setStatus(el.naturalWidth > 0 ? 'loaded' : 'error');
    } else {
      setStatus('loading');
    }
  }, [src]);

  if (!src || status === 'error') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-zinc-400 dark:text-zinc-500">
        <ImageIcon className="w-5 h-5" />
        <span className="text-[11px]">无缩略图</span>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      {status === 'loading' && (
        <div className="absolute inset-0 bg-zinc-100 dark:bg-zinc-900 animate-pulse" />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`w-full h-full object-contain transition-opacity duration-150 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
};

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
  outputDir = './downloads',
  onOpenUrl,
  recentTasks,
  recentTasksLoading,
  onRefreshRecentTasks,
  onLoadTaskLogs,
  onRescueAiItems,
  rescuingKeys = {},
  onOpenDownloads,
  onOpenAiHistory,
  onOpenOutputFolder,
  onOpenLedger,
  targetSummary = '',
  aiFilterSummary = '',
}) => {
  const logContainerRef = useRef<HTMLDivElement>(null);
  const verdictListRef = useRef<HTMLDivElement>(null);
  const [dockTab, setDockTab] = useState<'terminal' | 'history'>('terminal');
  const [expandedTaskId, setExpandedTaskId] = useState<number | null>(null);
  const [taskDbLogsMap, setTaskDbLogsMap] = useState<Record<number, TaskLogDbRow[]>>({});
  const [loadingTaskLogId, setLoadingTaskLogId] = useState<number | null>(null);
  const [showAiVerdicts, setShowAiVerdicts] = useState(true);
  const [hoveredVerdict, setHoveredVerdict] = useState<{
    item: AiFilterLiveItem;
    rect: { left: number; top: number; right: number; bottom: number };
  } | null>(null);

  const isRunning = taskStatus.status === 'running';
  const aiFilter = taskStatus.ai_filter?.enabled ? taskStatus.ai_filter : null;
  const openTargetUrl = onOpenUrl || openExternalSafe;

  const visibleLogs = logs.filter((entry) => {
    if (logFilter === 'success') {
      return entry.level === 'success' || entry.level === 'simulate';
    }
    if (logFilter === 'skip') {
      return entry.level === 'skip';
    }
    if (logFilter === 'issues') {
      return entry.level === 'error' || entry.level === 'warn';
    }
    return true;
  });

  useEffect(() => {
    if (!showAiVerdicts || !aiFilter) {
      setHoveredVerdict(null);
    }
  }, [showAiVerdicts, aiFilter]);

  useEffect(() => {
    if (!autoScroll || dockTab !== 'terminal' || !logContainerRef.current) return;
    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [visibleLogs.length, autoScroll, dockTab]);

  const handleSelectHistoryTab = () => {
    setDockTab('history');
    onRefreshRecentTasks();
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
    <aside
      id="execution-monitor-section"
      aria-label="运行任务与实时终端监控"
      className="w-full md:w-[300px] lg:w-[340px] xl:w-[400px] 2xl:w-[456px] shrink-0 border-t md:border-t-0 md:border-l border-zinc-200/85 dark:border-zinc-800/90 bg-white dark:bg-[#111113] flex flex-col min-h-0 transition-colors"
    >
      {/* Pinned Top Execution Actions */}
      <div className="px-3.5 lg:px-4 py-2.5 lg:py-3 border-b border-zinc-100 dark:border-zinc-800/80 space-y-2 shrink-0">
        {targetSummary && (
          <div
            id="monitor-target-summary"
            className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400"
          >
            <span className="truncate min-w-0" title={targetSummary}>
              目标：<strong className="font-medium text-zinc-800 dark:text-zinc-200">{targetSummary}</strong>
            </span>
            {activePlatform === 'x' && aiFilterSummary && (
              <span className="shrink-0 font-medium text-zinc-600 dark:text-zinc-300">
                {aiFilterSummary}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-primary-action"
            type="button"
            onClick={onRunOrStopPrimary}
            className={`ui-btn-tactile flex-1 min-w-[108px] inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer shadow-xs ${
              isRunning
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950'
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

          <button
            id="btn-simulate"
            type="button"
            disabled={isRunning}
            onClick={onRunSimulate}
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-2.5 lg:px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>试跑</span>
          </button>

          <button
            id="btn-enqueue-task"
            type="button"
            onClick={onEnqueueCurrentTask}
            title="加入队列"
            className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ListPlus className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
            <span>{taskQueue.length > 0 ? `队列 (${taskQueue.length})` : '+ 队列'}</span>
          </button>

          {failedRetryInfo && failedRetryInfo.count > 0 && !isRunning && (
            <button
              id="btn-retry-failed"
              type="button"
              onClick={onRetryFailedItems}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重试 ({failedRetryInfo.count})</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact 4-Column Hairline KPI Strip */}
      <div className="border-b border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-[#0D0D10] grid grid-cols-4 divide-x divide-zinc-200/70 dark:divide-zinc-800/80 shrink-0">
        <div className="px-2.5 lg:px-3 py-2">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">状态</div>
          <div
            id="stat-status"
            className={`text-xs font-semibold mt-0.5 truncate ${STATUS_BADGE_STYLE[taskStatus.status] || ''}`}
          >
            {STATUS_BADGE_LABEL[taskStatus.status] || taskStatus.status}
          </div>
        </div>
        <div className="px-2.5 lg:px-3 py-2">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">已下载</div>
          <div
            id="stat-downloaded"
            className="text-xs font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5"
          >
            {taskStatus.stats.downloaded}
          </div>
        </div>
        <div className="px-2.5 lg:px-3 py-2">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">跳过</div>
          <div
            id="stat-skipped"
            className="text-xs font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5"
          >
            {taskStatus.stats.skipped}
          </div>
        </div>
        <div className="px-2.5 lg:px-3 py-2">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">异常</div>
          <div
            id="stat-errors"
            className="text-xs font-semibold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5"
          >
            {taskStatus.stats.errors}
          </div>
        </div>
      </div>

      {/* Post-Task Handoff Strip */}
      {!isRunning &&
        (taskStatus.status === 'completed' ||
          taskStatus.status === 'stopped' ||
          taskStatus.status === 'error') && (
          <div
            id="post-task-handoff-strip"
            className="px-3.5 lg:px-4 py-2 border-b border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/90 dark:bg-[#0B0B0E] space-y-1.5 text-[11px] shrink-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    taskStatus.status === 'completed'
                      ? 'bg-emerald-500'
                      : taskStatus.status === 'stopped'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  }`}
                />
                <span>
                  {taskStatus.status === 'completed'
                    ? taskStatus.stats.downloaded === 0 && taskStatus.stats.errors === 0 && !aiFilter
                      ? '本次未新增文件（可能已去重或无匹配）'
                      : '任务已完成，可继续查看结果'
                    : taskStatus.status === 'stopped'
                      ? '任务已停止'
                      : `任务结束（含 ${taskStatus.stats.errors} 项异常）`}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {taskStatus.stats.downloaded > 0 && onOpenDownloads && (
                <button
                  type="button"
                  onClick={onOpenDownloads}
                  className="ui-btn-tactile inline-flex items-center gap-1 h-6 px-2 rounded border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 cursor-pointer transition-colors"
                >
                  <ImageIcon className="w-3 h-3" />
                  <span>查看已下载 ({taskStatus.stats.downloaded})</span>
                </button>
              )}

              {onOpenOutputFolder && (
                <button
                  type="button"
                  onClick={onOpenOutputFolder}
                  className="ui-btn-tactile inline-flex items-center gap-1 h-6 px-2 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>打开目录</span>
                </button>
              )}

              {aiFilter && onOpenAiHistory && (
                <>
                  {aiFilter.matched > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenAiHistory('passed', aiFilter.preset_id || 'all')}
                      className="ui-btn-tactile inline-flex items-center gap-1 h-6 px-2 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                    >
                      <span>AI 通过 ({aiFilter.matched})</span>
                    </button>
                  )}
                  {aiFilter.skipped > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenAiHistory('rejected', aiFilter.preset_id || 'all')}
                      className="ui-btn-tactile inline-flex items-center gap-1 h-6 px-2 rounded border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 cursor-pointer transition-colors"
                    >
                      <span>AI 淘汰 ({aiFilter.skipped})</span>
                    </button>
                  )}
                </>
              )}

              {taskStatus.stats.downloaded === 0 && !aiFilter && onOpenLedger && (
                <button
                  type="button"
                  onClick={onOpenLedger}
                  className="ui-btn-tactile inline-flex items-center gap-1 h-6 px-2 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                >
                  <Database className="w-3 h-3" />
                  <span>查看去重台账</span>
                </button>
              )}
            </div>
          </div>
        )}

      {/* Dock Sub-Tab Switcher */}
      <div className="px-3.5 lg:px-4 h-10 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 h-full">
          <button
            id="btn-dock-tab-terminal"
            type="button"
            onClick={() => setDockTab('terminal')}
            className={`relative inline-flex items-center gap-1.5 px-2.5 h-full text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              dockTab === 'terminal'
                ? 'text-zinc-950 dark:text-zinc-50'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>终端</span>
            {dockTab === 'terminal' && (
              <span className="absolute inset-x-1 bottom-0 h-0.5 bg-zinc-900 dark:bg-zinc-100 rounded-t-full" />
            )}
          </button>

          <button
            id="btn-toggle-task-history"
            type="button"
            onClick={handleSelectHistoryTab}
            aria-expanded={dockTab === 'history'}
            className={`relative inline-flex items-center gap-1.5 px-2.5 h-full text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              dockTab === 'history'
                ? 'text-zinc-950 dark:text-zinc-50'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span className="tabular-nums">任务 ({recentTasks.length})</span>
            {dockTab === 'history' && (
              <span className="absolute inset-x-1 bottom-0 h-0.5 bg-zinc-900 dark:bg-zinc-100 rounded-t-full" />
            )}
          </button>
        </div>

        {dockTab === 'history' ? (
          <button
            type="button"
            disabled={recentTasksLoading}
            onClick={onRefreshRecentTasks}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3 h-3 ${recentTasksLoading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        ) : (
          <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 shrink-0">
            {activePlatform === 'x' ? 'X 引擎' : 'TG 引擎'}
          </span>
        )}
      </div>

      {/* Tab Body */}
      {dockTab === 'terminal' ? (
        <div
          key="terminal"
          className="ui-view-switch flex-1 min-h-0 flex flex-col p-3 lg:p-3.5 gap-2.5 lg:gap-3 overflow-y-auto md:overflow-hidden"
        >
          {/* Live AI Vision Progress Strip */}
          {aiFilter && (
            <div
              id="ai-filter-live-panel"
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D0D10] p-3 space-y-2 text-xs shrink-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {aiFilter.phase === 'collecting'
                      ? '抓图中...'
                      : aiFilter.phase === 'done'
                        ? 'AI 识图完成'
                        : `第 ${Math.max(1, aiFilter.batch_index)}/${Math.max(1, aiFilter.total_batches)} 批`}
                  </span>
                  {aiFilter.preset_name && (
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-[140px]">
                      · {aiFilter.preset_name}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5 font-mono tabular-nums text-[11px]">
                  <span className="text-zinc-700 dark:text-zinc-200">
                    {aiFilter.processed}/{aiFilter.queued_images}
                  </span>
                  <span className="text-emerald-600 dark:text-emerald-400">+{aiFilter.matched}</span>
                  <span className="text-amber-600 dark:text-amber-400">-{aiFilter.skipped}</span>
                </div>
              </div>

              <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    aiFilter.phase !== 'done'
                      ? 'ui-progress-active'
                      : 'bg-zinc-900 dark:bg-blue-500'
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
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAiVerdicts((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-200 ${
                          showAiVerdicts ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                      <span>判定明细 ({aiFilter.recent_items.length})</span>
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
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-zinc-400 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>补下载</span>
                        </button>
                      )}
                  </div>

                  <CollapsibleBody open={showAiVerdicts}>
                    <div
                      ref={verdictListRef}
                      onScroll={() => setHoveredVerdict(null)}
                      className="ui-scroll max-h-32 overflow-y-auto divide-y divide-zinc-200/80 dark:divide-zinc-800 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#111113]"
                    >
                      {aiFilter.recent_items.slice(0, 40).map((item) => {
                        const isMatch = item.verdict === 'match' || item.verdict === 'error_download';
                        const isSkipped = item.verdict === 'skip' || item.verdict === 'error_skip';
                        const rescuing = Boolean(rescuingKeys[item.x_pair_key]);
                        const reasonDisplay = item.reason?.trim() || item.filename || item.x_pair_key;
                        const jumpUrl = resolveRecordJumpUrl({
                          sourceUrl: item.source_url,
                          tweetId: item.x_tweet_id,
                          filename: item.filename,
                          author: item.author,
                        });
                        return (
                          <div
                            key={`${item.x_pair_key}-${item.verdict}`}
                            className="px-2.5 py-1 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div
                              onMouseEnter={(e) => {
                                const r = e.currentTarget.getBoundingClientRect();
                                setHoveredVerdict({
                                  item,
                                  rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
                                });
                              }}
                              onMouseLeave={() => {
                                setHoveredVerdict((prev) =>
                                  prev && prev.item.x_pair_key === item.x_pair_key && prev.item.verdict === item.verdict
                                    ? null
                                    : prev,
                                );
                              }}
                              className="flex items-center gap-1.5 min-w-0 flex-1 cursor-default"
                            >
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
                                  ? '已补下载'
                                  : item.verdict === 'match'
                                    ? '命中'
                                    : item.verdict === 'error_download'
                                      ? '异常'
                                      : '跳过'}
                              </span>
                              <span className="text-zinc-700 dark:text-zinc-200 truncate">
                                {reasonDisplay}
                              </span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {jumpUrl && (
                                <button
                                  type="button"
                                  onClick={() => openTargetUrl(jumpUrl)}
                                  title="打开原帖"
                                  aria-label="打开原帖"
                                  className="p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              )}
                              {onRescueAiItems && isSkipped && !item.rescued && (
                                <button
                                  type="button"
                                  disabled={rescuing}
                                  onClick={() => void onRescueAiItems([item])}
                                  className="px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                                >
                                  {rescuing ? '下载中' : '补下载'}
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
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D0D10] p-3 space-y-2 shrink-0"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <ListOrdered className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    队列 ({taskQueue.length})
                  </span>
                  {queuePaused && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">· 已暂停</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleQueuePaused}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] text-zinc-700 dark:text-zinc-200 cursor-pointer"
                  >
                    {queuePaused ? (
                      <>
                        <Play className="w-3 h-3 text-emerald-600" />
                        <span>继续</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3 text-amber-600" />
                        <span>暂停</span>
                      </>
                    )}
                  </button>
                  {taskQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearQueue}
                      className="px-1.5 py-0.5 text-[11px] text-zinc-500 hover:text-rose-600 cursor-pointer"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              {taskQueue.length > 0 && (
                <div className="ui-scroll max-h-28 overflow-y-auto divide-y divide-zinc-200/80 dark:divide-zinc-800 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#111113]">
                  {taskQueue.map((item, idx) => (
                    <div key={item.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="font-mono text-zinc-400 tabular-nums shrink-0">#{idx + 1}</span>
                        <span className="truncate font-medium text-zinc-800 dark:text-zinc-200" title={item.label}>
                          {item.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveQueueItem(item.id, -1)}
                          className="p-0.5 text-zinc-400 hover:text-zinc-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === taskQueue.length - 1}
                          onClick={() => onMoveQueueItem(item.id, 1)}
                          className="p-0.5 text-zinc-400 hover:text-zinc-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveQueueItem(item.id)}
                          className="p-0.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Full-Height Dark Terminal Container */}
          <div className="flex-1 min-h-[180px] flex flex-col rounded-xl overflow-hidden border border-zinc-800/90 bg-[#09090B] text-zinc-100">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800/90 bg-[#111113] text-[11px] shrink-0">
              <div className="flex items-center gap-1">
                {(
                  [
                    { key: 'all', label: '全部' },
                    { key: 'success', label: '成功' },
                    { key: 'skip', label: '淘汰' },
                    { key: 'issues', label: '警告/错' },
                  ] as Array<{ key: LogFilterMode; label: string }>
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => onChangeLogFilter(f.key)}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      logFilter === f.key
                        ? 'bg-zinc-800 text-zinc-50'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 text-[11px] text-zinc-400">
                <label className="inline-flex items-center gap-1 cursor-pointer select-none hover:text-zinc-200">
                  <input
                    id="opt-autoscroll"
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => onChangeAutoScroll(e.target.checked)}
                    className="rounded border-zinc-600 bg-zinc-800 accent-blue-500"
                  />
                  <span>滚屏</span>
                </label>

                <button
                  id="btn-copy-logs"
                  type="button"
                  onClick={onCopyLogs}
                  className="inline-flex items-center gap-1 hover:text-white cursor-pointer transition-colors"
                  title="复制全部日志"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  <span>复制</span>
                </button>

                <button
                  id="btn-clear-logs"
                  type="button"
                  onClick={onClearLogs}
                  className="inline-flex items-center gap-1 hover:text-rose-400 cursor-pointer transition-colors"
                  title="清空终端"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>清屏</span>
                </button>
              </div>
            </div>

            <div
              id="terminal-logs"
              ref={logContainerRef}
              className="log-scroll flex-1 min-h-0 overflow-y-auto p-3 font-mono text-xs space-y-1 leading-relaxed"
            >
              {visibleLogs.length === 0 ? (
                logs.length === 0 ? (
                  <div className="h-full min-h-[120px] flex flex-col items-center justify-center text-center px-4 py-6 space-y-1">
                    <div className="text-xs font-medium text-zinc-300">等待发起任务</div>
                    <div className="text-[11px] text-zinc-500">
                      在左侧设置目标或条件后，点击上方「试跑」或「开始下载」
                    </div>
                  </div>
                ) : (
                  <div className="h-full min-h-[120px] flex flex-col items-center justify-center text-center px-4 py-6 space-y-2">
                    <div className="text-xs text-zinc-400">
                      当前筛选下暂无日志（共 {logs.length} 条记录）
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeLogFilter('all')}
                      className="px-2.5 py-1 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] text-zinc-200 cursor-pointer transition-colors"
                    >
                      查看全部日志
                    </button>
                  </div>
                )
              ) : (
                visibleLogs.map((entry, idx) => {
                  const { displayText, linkUrl } = resolveLogLineDisplay(entry, aiFilter?.recent_items);
                  return (
                    <div key={`${entry.ts}-${idx}`} className="flex items-start gap-2 break-all">
                      <span className="text-zinc-500 shrink-0 tabular-nums">[{entry.ts}]</span>
                      <span className={`flex-1 ${LOG_LEVEL_CLASS[entry.level] || 'text-zinc-300'}`}>
                        {displayText}
                      </span>
                      {linkUrl && (
                        <button
                          type="button"
                          onClick={() => openTargetUrl(linkUrl)}
                          title="打开原帖"
                          aria-label="打开原帖"
                          className="shrink-0 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-blue-300 cursor-pointer transition-colors"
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
        </div>
      ) : (
        /* History Tasks Tab */
        <div key="history" className="ui-view-switch flex-1 min-h-0 overflow-y-auto ui-scroll p-3.5">
          {recentTasksLoading && recentTasks.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>正在读取任务记录...</span>
            </div>
          ) : recentTasks.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 px-4">
              <p className="font-medium text-zinc-700 dark:text-zinc-300">暂无历史任务记录</p>
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                执行一次试跑或下载任务后，这里会自动记录运行结果与日志
              </p>
              <button
                type="button"
                onClick={onRefreshRecentTasks}
                className="ui-btn-tactile mt-1 inline-flex items-center gap-1.5 h-7 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3 h-3" />
                <span>刷新记录</span>
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10] divide-y divide-zinc-200/80 dark:divide-zinc-800 overflow-hidden">
              {recentTasks.map((task) => {
                const expanded = expandedTaskId === task.id;
                const rows = taskDbLogsMap[task.id] || [];
                return (
                  <div key={task.id} className="text-xs">
                    <button
                      type="button"
                      onClick={() => handleInspectTask(task.id)}
                      className="w-full text-left px-3 py-2.5 hover:bg-white dark:hover:bg-zinc-900/70 transition-colors space-y-1 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-zinc-400 tabular-nums shrink-0">#{task.id}</span>
                          <span className="uppercase font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                            {task.platform} · {task.task_type}
                          </span>
                        </div>
                        <span className={`text-[11px] font-medium shrink-0 ${STATUS_BADGE_STYLE[task.status] || ''}`}>
                          {STATUS_BADGE_LABEL[task.status] || task.status}
                        </span>
                      </div>

                      <div className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                        {task.target_summary || task.command || '任务'}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] tabular-nums">
                        <span className="text-emerald-600 dark:text-emerald-400">
                          下载 {task.downloaded_count}
                        </span>
                        <span className="text-amber-600 dark:text-amber-400">
                          跳过 {task.skipped_count}
                        </span>
                        <span className="text-rose-600 dark:text-rose-400">
                          异常 {task.error_count}
                        </span>
                      </div>
                    </button>

                    {expanded && (
                      <div className="log-scroll bg-[#09090B] text-zinc-200 px-3 py-2 font-mono text-xs space-y-1 max-h-48 overflow-y-auto border-t border-zinc-800">
                        {loadingTaskLogId === task.id ? (
                          <div className="text-zinc-400">正在读取日志...</div>
                        ) : rows.length === 0 ? (
                          <div className="text-zinc-500">该任务暂无详细日志行。</div>
                        ) : (
                          rows.map((r) => (
                            <div key={r.id} className="flex gap-2 break-all">
                              <span className="text-zinc-500 shrink-0 tabular-nums">[{r.ts}]</span>
                              <span className={LOG_LEVEL_CLASS[r.level] || 'text-zinc-300'}>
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

      {hoveredVerdict &&
        typeof document !== 'undefined' &&
        (() => {
          const item = hoveredVerdict.item;
          const r = hoveredVerdict.rect;
          const cardW = 224;
          const cardH = 268;
          const placeLeft = r.left >= cardW + 20;
          const left = placeLeft
            ? r.left - cardW - 12
            : Math.max(12, Math.min(r.left, window.innerWidth - cardW - 12));
          const top = placeLeft
            ? Math.max(12, Math.min(r.top - 48, window.innerHeight - cardH - 12))
            : r.top > cardH + 16
              ? r.top - cardH - 8
              : Math.min(r.bottom + 8, window.innerHeight - cardH - 12);

          const thumbSrc = getMediaThumbnailUrl({
            dir: outputDir,
            filename: item.filename,
            author: item.author,
            presetFolder: aiFilter?.preset_folder,
            xPairKey: item.x_pair_key,
            xTweetId: item.x_tweet_id,
            thumbUrl: item.thumb_url,
            origUrl: item.orig_url,
            mediaUrl: item.media_url,
          });
          const isMatch = item.verdict === 'match' || item.verdict === 'error_download';
          const badgeLabel = item.rescued
            ? '已补下载'
            : item.verdict === 'match'
              ? '命中'
              : item.verdict === 'error_download'
                ? '异常'
                : '跳过';

          return createPortal(
            <div
              id="ai-verdict-hover-preview"
              style={{ position: 'fixed', left: `${left}px`, top: `${top}px`, width: `${cardW}px`, zIndex: 95 }}
              className="pointer-events-none ui-pop rounded-xl border border-zinc-200/90 dark:border-zinc-700 bg-white dark:bg-[#111113] shadow-2xl overflow-hidden"
            >
              <div className="w-full h-48 bg-zinc-100 dark:bg-zinc-900">
                <HoverThumbPreviewImage src={thumbSrc} alt={item.reason || item.filename || item.x_pair_key} />
              </div>
              <div className="px-2.5 py-2 border-t border-zinc-200/80 dark:border-zinc-800 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`font-medium ${
                      item.rescued
                        ? 'text-sky-600 dark:text-sky-400'
                        : isMatch
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {badgeLabel}
                  </span>
                  {item.author && (
                    <span className="text-zinc-400 dark:text-zinc-500 truncate">@{item.author}</span>
                  )}
                </div>
                <div className="text-[11px] leading-snug text-zinc-700 dark:text-zinc-200 break-words line-clamp-3">
                  {item.reason?.trim() || item.filename || item.x_pair_key}
                </div>
              </div>
            </div>,
            document.body,
          );
        })()}
    </aside>
  );
};
