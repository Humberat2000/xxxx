import React from 'react';
import { Columns2, DownloadCloud, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { Platform, TaskStatusResponse, TgFormState, TgStatus, XMode } from '../types/console';

export type WorkspaceTab = 'target' | 'ai';

interface HeaderProps {
  activePlatform: Platform;
  workspaceTab: WorkspaceTab;
  xMode: XMode;
  tgSourceMode: TgFormState['sourceMode'];
  tgStatus: TgStatus;
  taskStatus: TaskStatusResponse;
  queueCount: number;
  aiFilterEnabled: boolean;
  onLaunchXBrowser: () => void;
  onOpenTgLogin: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  workspaceTab,
  xMode,
  tgSourceMode,
  tgStatus,
  taskStatus,
  queueCount,
  aiFilterEnabled,
  onLaunchXBrowser,
  onOpenTgLogin,
  darkMode,
  onToggleTheme,
}) => {
  const platformLabel = activePlatform === 'x' ? 'X' : 'Telegram';
  const subViewLabel =
    activePlatform === 'x'
      ? workspaceTab === 'ai'
        ? 'AI 识图'
        : xMode === 'search'
          ? '条件搜索'
          : '链接抓取'
      : tgSourceMode === 'dialog'
        ? '群组列表'
        : '链接抓取';
  const isRunning = taskStatus.status === 'running';

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-zinc-200/80 dark:border-zinc-800/90 bg-white/92 dark:bg-[#111113]/92 backdrop-blur-md transition-colors">
      <div className="px-4 sm:px-5 h-12 flex items-center justify-between gap-4">
        {/* Zone 1: Clean Single-Line Studio Wordmark + Location Breadcrumb */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0 shadow-xs">
            <DownloadCloud className="w-3.5 h-3.5" />
          </div>
          <h1 className="text-[13px] sm:text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap shrink-0">
            X &amp; Telegram 媒体工作台
          </h1>
          <nav
            id="header-location-breadcrumb"
            aria-label="当前位置"
            className="hidden sm:inline-flex items-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500 min-w-0 truncate"
          >
            <span className="text-zinc-300 dark:text-zinc-700">/</span>
            <span className="text-zinc-600 dark:text-zinc-300 font-medium whitespace-nowrap">{platformLabel}</span>
            <span className="text-zinc-300 dark:text-zinc-700">/</span>
            <span className="text-zinc-900 dark:text-zinc-100 font-medium whitespace-nowrap truncate">{subViewLabel}</span>
            {activePlatform === 'x' && aiFilterEnabled && workspaceTab !== 'ai' && (
              <span className="ml-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                · AI 识图已开
              </span>
            )}
          </nav>
        </div>

        {/* Zone 2: Global Run State + Primary Utility Action + Theme Switch */}
        <div className="flex items-center gap-2 shrink-0">
          {(isRunning || queueCount > 0) && (
            <div
              id="header-task-indicator"
              className={`hidden md:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap tabular-nums ${
                isRunning
                  ? 'border-blue-200 dark:border-blue-800/80 bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
              }`}
            >
              {isRunning && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />}
              <span>
                {isRunning
                  ? queueCount > 0
                    ? `运行中 · 队列 ${queueCount}`
                    : '任务运行中'
                  : `队列待跑 ${queueCount}`}
              </span>
            </div>
          )}

          {activePlatform === 'x' ? (
            <button
              id="btn-dual-tabs"
              type="button"
              onClick={onLaunchXBrowser}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分屏 X</span>
            </button>
          ) : (
            <button
              id="btn-open-tg-login"
              type="button"
              onClick={onOpenTgLogin}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{tgStatus.isAuthorized ? '切换账号' : 'TG 登录'}</span>
            </button>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            className="ui-btn-tactile w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="切换主题"
            title="切换主题"
          >
            {darkMode ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
