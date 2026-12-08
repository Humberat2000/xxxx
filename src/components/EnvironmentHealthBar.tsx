import React from 'react';
import {
  AlertTriangle,
  Columns2,
  KeyRound,
  LogOut,
  Puzzle,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { HealthData, Platform, TgStatus, XBrowserMode } from '../types/console';

interface EnvironmentHealthBarProps {
  activePlatform: Platform;
  health: HealthData;
  tgStatus: TgStatus;
  tgFoldersCount: number;
  backendAvailable: boolean;
  extensionReady: boolean;
  extensionBridgeInfo?: {
    hasXTab: boolean;
    sameWindow: boolean;
    inSplitView: boolean;
    needsReload: boolean;
  };
  xBrowserMode: XBrowserMode;
  isTaskRunning: boolean;
  onChangeXBrowserMode: (mode: XBrowserMode) => void;
  onLaunchXBrowser: (mode: XBrowserMode) => void;
  onUpdateCore: () => void;
  onOpenSettings: () => void;
  onOpenTgLogin: () => void;
  onRefreshTgDialogs: () => void;
  onLogoutTg: () => void;
}

export const EnvironmentHealthBar: React.FC<EnvironmentHealthBarProps> = ({
  activePlatform,
  health,
  tgStatus,
  tgFoldersCount,
  backendAvailable,
  extensionReady,
  extensionBridgeInfo,
  isTaskRunning,
  onLaunchXBrowser,
  onUpdateCore,
  onOpenSettings,
  onOpenTgLogin,
  onRefreshTgDialogs,
  onLogoutTg,
}) => {
  const extStatusText = extensionBridgeInfo?.needsReload
    ? '需刷新(F5)'
    : extensionReady
      ? extensionBridgeInfo?.inSplitView
        ? '已连接 · 拆分视图'
        : extensionBridgeInfo?.hasXTab
          ? '已绑定 X'
          : '已连接'
      : '未连接';

  return (
    <section className="space-y-2.5 ui-enter">
      {!backendAvailable && (
        <div
          id="static-preview-notice"
          className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="min-w-0 truncate">
            <strong className="font-medium">静态预览 / 后端未连接：</strong>
            可调试搜索表达式；执行下载或 Telegram 登录请确认后端已启动。
          </p>
        </div>
      )}

      {activePlatform === 'x' ? (
        <div className="ui-section-card rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Compact Single-Row Status Telemetry */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs min-w-0">
            <span
              className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 whitespace-nowrap"
              title={health.exe_path || 'gallery-dl 下载核心'}
            >
              <Terminal
                className={`w-3.5 h-3.5 shrink-0 ${
                  health.exe_found ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'
                }`}
              />
              <span className="text-stone-400 dark:text-stone-500">内核</span>
              <span className="font-medium text-stone-800 dark:text-stone-100">
                {health.exe_found ? '已就绪' : '兼容模式'}
              </span>
            </span>

            <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
              |
            </span>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 whitespace-nowrap cursor-pointer transition-colors"
              title="点击配置网络代理"
            >
              <span className="text-stone-400 dark:text-stone-500">代理</span>
              <span className="font-mono font-medium tabular-nums text-stone-800 dark:text-stone-100 max-w-[140px] truncate">
                {health.has_proxy ? health.proxy : '直连'}
              </span>
            </button>

            <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
              |
            </span>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              title="点击配置或更新 X 凭证"
            >
              <KeyRound
                className={`w-3.5 h-3.5 shrink-0 ${
                  health.has_token ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#C96442] dark:text-[#D97757]'
                }`}
              />
              <span className="text-stone-400 dark:text-stone-500">X 凭证</span>
              <span
                className={`font-medium ${
                  health.has_token
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-[#C96442] dark:text-[#D97757]'
                }`}
              >
                {health.has_token ? '已配置' : '未配置'}
              </span>
            </button>

            <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
              |
            </span>

            <span className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 whitespace-nowrap">
              <Puzzle
                className={`w-3.5 h-3.5 shrink-0 ${
                  extensionBridgeInfo?.needsReload
                    ? 'text-amber-500'
                    : extensionReady
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-stone-400'
                }`}
              />
              <span className="text-stone-400 dark:text-stone-500">扩展</span>
              <span className="font-medium text-stone-800 dark:text-stone-100">{extStatusText}</span>
            </span>
          </div>

          {/* Right Quick Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              id="btn-dual-tabs"
              type="button"
              onClick={() => onLaunchXBrowser('dual_tabs')}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>分屏打开 X</span>
            </button>

            <button
              id="btn-open-settings"
              type="button"
              onClick={onOpenSettings}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
              <span>Token 与代理</span>
            </button>

            <button
              id="btn-update-core"
              type="button"
              disabled={isTaskRunning}
              onClick={onUpdateCore}
              title="更新 gallery-dl 下载内核"
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-600 dark:text-stone-300 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>更新内核</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="ui-section-card rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs min-w-0">
            <button
              type="button"
              onClick={onOpenTgLogin}
              className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Send
                className={`w-3.5 h-3.5 shrink-0 ${
                  tgStatus.isAuthorized ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'
                }`}
              />
              <span className="text-stone-400 dark:text-stone-500">账号</span>
              <span className="font-medium text-stone-800 dark:text-stone-100 max-w-[180px] truncate">
                {tgStatus.isAuthorized
                  ? `${tgStatus.user?.firstName || '已登录'}${tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}`
                  : '未登录'}
              </span>
            </button>

            <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
              |
            </span>

            <span className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 whitespace-nowrap tabular-nums">
              <span className="text-stone-400 dark:text-stone-500">对话</span>
              <span className="font-medium text-stone-800 dark:text-stone-100">
                {tgStatus.isAuthorized
                  ? `${tgStatus.dialogsCount} 个对话 · ${tgFoldersCount} 分组`
                  : '未同步'}
              </span>
            </span>

            <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
              |
            </span>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 whitespace-nowrap cursor-pointer"
            >
              <span className="text-stone-400 dark:text-stone-500">代理</span>
              <span className="font-mono font-medium tabular-nums text-stone-800 dark:text-stone-100">
                {health.has_proxy ? health.proxy : '直连'}
              </span>
            </button>

            {tgStatus.lastError && (
              <span className="text-rose-600 dark:text-rose-400 truncate max-w-[240px]">
                {tgStatus.lastError}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              id="btn-open-tg-login"
              type="button"
              onClick={onOpenTgLogin}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tgStatus.isAuthorized
                  ? 'border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-800 dark:text-stone-100'
                  : 'bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white shadow-xs'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{tgStatus.isAuthorized ? '切换账号' : 'TG 登录'}</span>
            </button>

            <button
              id="btn-tg-refresh-dialogs"
              type="button"
              disabled={!tgStatus.isAuthorized}
              onClick={onRefreshTgDialogs}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
              <span>刷新对话</span>
            </button>

            <button
              id="btn-open-settings"
              type="button"
              onClick={onOpenSettings}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
              <span>代理与密钥</span>
            </button>

            {tgStatus.isAuthorized && (
              <button
                id="btn-tg-logout"
                type="button"
                onClick={onLogoutTg}
                className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 border border-stone-200 dark:border-stone-700/80 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>退出</span>
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
