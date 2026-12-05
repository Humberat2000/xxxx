import React from 'react';
import { DownloadCloud, Moon, RefreshCw, Send, Settings, Sun } from 'lucide-react';
import type { Platform, TgStatus } from '../types/console';

interface HeaderProps {
  activePlatform: Platform;
  onSwitchPlatform: (platform: Platform) => void;
  onOpenSettings: () => void;
  onUpdateCore: () => void;
  onOpenTgLogin: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  tgStatus: TgStatus;
  hasToken: boolean;
  hasProxy: boolean;
  isTaskRunning: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  onSwitchPlatform,
  onOpenSettings,
  onUpdateCore,
  onOpenTgLogin,
  darkMode,
  onToggleTheme,
  tgStatus,
  hasToken,
  hasProxy,
  isTaskRunning,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-sky-500/20 border border-slate-800 dark:border-sky-500/40 text-white dark:text-sky-300 flex items-center justify-center shrink-0 shadow-sm">
            <DownloadCloud className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                X / Twitter &amp; Telegram 媒体下载控制台
              </h1>
              <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                v2
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
              gallery-dl · Telethon MTProto · SQLite 统一任务与去重底座
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Platform switcher */}
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            role="tablist"
            aria-label="下载平台切换"
          >
            <button
              id="platform-tab-x"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'x'}
              onClick={() => onSwitchPlatform('x')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activePlatform === 'x'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              X (Twitter)
            </button>
            <button
              id="platform-tab-tg"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'telegram'}
              onClick={() => onSwitchPlatform('telegram')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                activePlatform === 'telegram'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Telegram</span>
            </button>
          </div>

          {/* Settings */}
          <button
            id="btn-open-settings"
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            title="设置 Token 与网络代理"
          >
            <Settings className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <span className="hidden sm:inline">Token 与代理</span>
            <span
              className={`w-2 h-2 rounded-full ${
                hasToken && hasProxy
                  ? 'bg-emerald-500'
                  : hasToken || hasProxy
                    ? 'bg-amber-500'
                    : 'bg-slate-300 dark:bg-slate-600'
              }`}
            />
          </button>

          {/* Update Core */}
          <button
            id="btn-update-core"
            type="button"
            disabled={isTaskRunning}
            onClick={onUpdateCore}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
            title="更新 gallery-dl 下载内核"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <span>更新内核</span>
          </button>

          {/* Telegram Login */}
          <button
            id="btn-open-tg-login"
            type="button"
            onClick={onOpenTgLogin}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
              tgStatus.isAuthorized
                ? 'bg-sky-50 dark:bg-sky-900/30 border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
            title="登录或查看 Telegram 账号状态"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                tgStatus.isAuthorized ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
              }`}
            />
            <span className="hidden md:inline">
              {tgStatus.isAuthorized
                ? tgStatus.user?.firstName || tgStatus.user?.username || 'TG 已登录'
                : 'TG 登录'}
            </span>
          </button>

          {/* Theme toggle */}
          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
            aria-label="切换深色/浅色主题"
            title="切换深色/浅色主题"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
};
