import React from 'react';
import {
  AlertTriangle,
  Columns2,
  FolderTree,
  Globe,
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
    ? '需刷新页面 (F5)'
    : extensionReady
      ? extensionBridgeInfo?.inSplitView
        ? '已连接 · 拆分视图'
        : extensionBridgeInfo?.hasXTab
          ? '已连接 · 已绑定 X'
          : '已连接'
      : '未连接';

  return (
    <section className="space-y-3">
      {!backendAvailable && (
        <div
          id="static-preview-notice"
          className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 flex items-start gap-3 text-[13px] text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="space-y-0.5">
            <p className="font-medium">当前处于静态预览或后端未连接状态</p>
            <p className="text-xs text-amber-800/85 dark:text-amber-200/80">
              可预览界面与搜索表达式；如需执行下载、文件管理或 Telegram 登录，请确认后端服务已启动。
            </p>
          </div>
        </div>
      )}

      {activePlatform === 'x' ? (
        <div className="rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-100 dark:border-stone-800/80 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
              运行环境
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="btn-dual-tabs"
                type="button"
                onClick={() => onLaunchXBrowser('dual_tabs')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>左右分屏打开 X</span>
              </button>

              <button
                id="btn-open-settings"
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
                <span>Token 与代理</span>
              </button>

              <button
                id="btn-update-core"
                type="button"
                disabled={isTaskRunning}
                onClick={onUpdateCore}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
                <span>更新内核</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-100 dark:divide-stone-800/80">
            <div
              className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3"
              title={health.exe_path || 'gallery-dl 下载核心'}
            >
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">下载内核</div>
                <div className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate mt-1">
                  {health.exe_found ? '已就绪' : '兼容模式'}
                </div>
              </div>
              <Terminal
                className={`w-4 h-4 shrink-0 ${
                  health.exe_found ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'
                }`}
              />
            </div>

            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">网络代理</div>
                <div className="text-[13px] font-semibold font-mono tabular-nums text-stone-900 dark:text-stone-100 truncate mt-1">
                  {health.has_proxy ? health.proxy : '直连'}
                </div>
              </div>
              <Globe
                className={`w-4 h-4 shrink-0 ${
                  health.has_proxy ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'
                }`}
              />
            </div>

            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">X 凭证</div>
                <div
                  className={`text-[13px] font-semibold truncate mt-1 ${
                    health.has_token
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[#C96442] dark:text-[#D97757]'
                  }`}
                >
                  {health.has_token ? '已配置' : '未配置'}
                </div>
              </div>
              <KeyRound
                className={`w-4 h-4 shrink-0 ${
                  health.has_token ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#C96442] dark:text-[#D97757]'
                }`}
              />
            </div>

            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">Chrome 扩展</div>
                <div className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate mt-1">
                  {extStatusText}
                </div>
              </div>
              <Puzzle
                className={`w-4 h-4 shrink-0 ${
                  extensionBridgeInfo?.needsReload
                    ? 'text-amber-500'
                    : extensionReady
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-stone-400'
                }`}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-100 dark:border-stone-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
                Telegram 连接
              </span>
              {tgStatus.lastError && (
                <span className="text-xs text-rose-600 dark:text-rose-400 truncate max-w-[300px]">
                  {tgStatus.lastError}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="btn-open-tg-login"
                type="button"
                onClick={onOpenTgLogin}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tgStatus.isAuthorized
                    ? 'border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-800 dark:text-stone-100'
                    : 'bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{tgStatus.isAuthorized ? '切换 / 查看账号' : 'TG 登录'}</span>
              </button>

              <button
                id="btn-tg-refresh-dialogs"
                type="button"
                disabled={!tgStatus.isAuthorized}
                onClick={onRefreshTgDialogs}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
                <span>刷新对话</span>
              </button>

              {tgStatus.isAuthorized && (
                <button
                  id="btn-tg-logout"
                  type="button"
                  onClick={onLogoutTg}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 border border-stone-200 dark:border-stone-700/80 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出登录</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-stone-100 dark:divide-stone-800/80">
            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">当前账号</div>
                <div className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate mt-1">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.user?.firstName || '已登录'}${tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}`
                    : '未登录'}
                </div>
              </div>
              <Send
                className={`w-4 h-4 shrink-0 ${
                  tgStatus.isAuthorized ? 'text-emerald-600 dark:text-emerald-400' : 'text-stone-400'
                }`}
              />
            </div>

            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">对话目录</div>
                <div className="text-[13px] font-semibold tabular-nums text-stone-900 dark:text-stone-100 truncate mt-1">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.dialogsCount} 个对话 · ${tgFoldersCount} 个分组`
                    : '未同步'}
                </div>
              </div>
              <FolderTree className="w-4 h-4 shrink-0 text-stone-400" />
            </div>

            <div className="px-5 py-3.5 min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 dark:text-stone-400">网络代理</div>
                <div className="text-[13px] font-semibold font-mono tabular-nums text-stone-900 dark:text-stone-100 truncate mt-1">
                  {health.has_proxy ? health.proxy : '直连'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs font-medium text-[#C96442] dark:text-[#D97757] hover:underline underline-offset-4 shrink-0 cursor-pointer"
              >
                设置
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
