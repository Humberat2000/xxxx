import React from 'react';
import { Columns2, DownloadCloud, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { Platform, TgStatus } from '../types/console';

export type WorkspaceTab = 'target' | 'ai';

interface HeaderProps {
  activePlatform: Platform;
  tgStatus: TgStatus;
  onLaunchXBrowser: () => void;
  onOpenTgLogin: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  tgStatus,
  onLaunchXBrowser,
  onOpenTgLogin,
  darkMode,
  onToggleTheme,
}) => {
  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-zinc-200/80 dark:border-zinc-800/90 bg-white/92 dark:bg-[#111113]/92 backdrop-blur-md transition-colors">
      <div className="px-4 sm:px-5 h-12 flex items-center justify-between gap-4">
        {/* Zone 1: Clean Single-Line Studio Wordmark */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="w-7 h-7 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0 shadow-xs">
            <DownloadCloud className="w-3.5 h-3.5" />
          </div>
          <h1 className="text-[13px] sm:text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap">
            X &amp; Telegram 媒体工作台
          </h1>
        </div>

        {/* Zone 2: Primary Utility Action + Theme Switch */}
        <div className="flex items-center gap-2 shrink-0">
          {activePlatform === 'x' ? (
            <button
              id="btn-dual-tabs"
              type="button"
              onClick={onLaunchXBrowser}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分屏打开 X</span>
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
            aria-label="切换深色/浅色主题"
            title="切换深色/浅色主题"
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
