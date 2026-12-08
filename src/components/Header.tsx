import React from 'react';
import { Columns2, DownloadCloud, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { Platform, TgStatus } from '../types/console';

export type WorkspaceTab = 'target' | 'ai';

interface HeaderProps {
  activePlatform: Platform;
  workspaceTab: WorkspaceTab;
  onSelectWorkspaceTab: (tab: WorkspaceTab) => void;
  aiFilterEnabled: boolean;
  tgStatus: TgStatus;
  onLaunchXBrowser: () => void;
  onOpenTgLogin: () => void;
  onViewDownloads: () => void;
  onOpenLedger: () => void;
  onOpenSettings: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  workspaceTab,
  onSelectWorkspaceTab,
  aiFilterEnabled,
  tgStatus,
  onLaunchXBrowser,
  onOpenTgLogin,
  onViewDownloads,
  onOpenLedger,
  onOpenSettings,
  darkMode,
  onToggleTheme,
}) => {
  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#13161C]/95 backdrop-blur-md">
      <div className="px-4 sm:px-6 h-13 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Wordmark */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="w-7 h-7 rounded-md bg-blue-600 dark:bg-blue-500 text-white flex items-center justify-center shrink-0">
            <DownloadCloud className="w-4 h-4" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            X &amp; Telegram 媒体工作台
          </h1>
        </div>

        {/* Zone 2: Clean Typographic Navigation Links */}
        <nav
          className="hidden md:flex items-center gap-6 text-[13px] font-medium text-slate-600 dark:text-slate-400"
          aria-label="主工作区导航"
        >
          <button
            type="button"
            onClick={() => onSelectWorkspaceTab('target')}
            className={`relative py-3.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              workspaceTab === 'target'
                ? 'text-slate-900 dark:text-slate-100 font-semibold'
                : 'hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>目标与筛选</span>
            {workspaceTab === 'target' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-500" />
            )}
          </button>

          {activePlatform === 'x' && (
            <button
              type="button"
              onClick={() => onSelectWorkspaceTab('ai')}
              className={`relative py-3.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                workspaceTab === 'ai'
                  ? 'text-slate-900 dark:text-slate-100 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>AI 视觉识图{aiFilterEnabled ? ' · 已开' : ''}</span>
              {workspaceTab === 'ai' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-500" />
              )}
            </button>
          )}

          <button
            id="btn-view-downloads-header"
            type="button"
            onClick={onViewDownloads}
            className="py-3.5 whitespace-nowrap shrink-0 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            浏览已下载
          </button>

          <button
            id="btn-header-ledger"
            type="button"
            onClick={onOpenLedger}
            className="py-3.5 whitespace-nowrap shrink-0 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            去重与台账
          </button>

          <button
            id="btn-open-settings"
            type="button"
            onClick={onOpenSettings}
            className="py-3.5 whitespace-nowrap shrink-0 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            接口与代理设置
          </button>
        </nav>

        {/* Zone 3: Single Primary Utility Action + Theme Switch */}
        <div className="flex items-center gap-2 shrink-0">
          {activePlatform === 'x' ? (
            <button
              id="btn-dual-tabs"
              type="button"
              onClick={onLaunchXBrowser}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分屏打开 X</span>
            </button>
          ) : (
            <button
              id="btn-open-tg-login"
              type="button"
              onClick={onOpenTgLogin}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{tgStatus.isAuthorized ? '切换账号' : 'TG 登录'}</span>
            </button>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            className="ui-btn-tactile w-8 h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#191D25] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="切换深色/浅色主题"
            title="切换深色/浅色主题"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
