import React from 'react';
import { DownloadCloud, Moon, Send, Sun } from 'lucide-react';
import type { Platform } from '../types/console';

interface HeaderProps {
  activePlatform: Platform;
  onSwitchPlatform: (platform: Platform) => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePlatform,
  onSwitchPlatform,
  darkMode,
  onToggleTheme,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/80 dark:border-stone-800/80 bg-[#FAF9F5]/90 dark:bg-[#141413]/90 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-6">
        <div className="flex items-center gap-3 min-w-0 group">
          <div className="w-8 h-8 rounded-lg bg-[#C96442] dark:bg-[#D97757] text-white flex items-center justify-center shrink-0 shadow-xs transition-transform duration-200 group-hover:scale-105">
            <DownloadCloud className="w-4 h-4" />
          </div>
          <h1 className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 truncate whitespace-nowrap">
            X &amp; Telegram 媒体下载控制台
          </h1>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-stone-200/70 dark:bg-stone-900 border border-stone-200/90 dark:border-stone-800"
            role="tablist"
            aria-label="下载平台切换"
          >
            <button
              id="platform-tab-x"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'x'}
              onClick={() => onSwitchPlatform('x')}
              className={`ui-btn-tactile px-3.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'x'
                  ? 'bg-white dark:bg-[#262421] text-[#C96442] dark:text-[#D97757] shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              X
            </button>
            <button
              id="platform-tab-tg"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'telegram'}
              onClick={() => onSwitchPlatform('telegram')}
              className={`ui-btn-tactile px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'telegram'
                  ? 'bg-white dark:bg-[#262421] text-[#C96442] dark:text-[#D97757] shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Telegram</span>
            </button>
          </div>

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onToggleTheme}
            className="ui-btn-tactile w-9 h-9 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-600 dark:text-stone-300 flex items-center justify-center cursor-pointer shrink-0 group"
            aria-label="切换深色/浅色主题"
            title="切换深色/浅色主题"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#D97757] transition-transform duration-300 group-hover:rotate-45" />
            ) : (
              <Moon className="w-4 h-4 transition-transform duration-300 group-hover:-rotate-12" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
