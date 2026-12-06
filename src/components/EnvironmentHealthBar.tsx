import React from 'react';
import {
  AlertTriangle,
  Columns2,
  FolderTree,
  Globe,
  HelpCircle,
  KeyRound,
  LogOut,
  Puzzle,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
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
  onSyncTokenNow: () => void;
  onUpdateCore: () => void;
  onOpenExtensionGuide: () => void;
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
  onSyncTokenNow,
  onUpdateCore,
  onOpenExtensionGuide,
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
          className="rounded-2xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="space-y-0.5">
            <p className="font-semibold">当前处于静态预览或后端未连接状态</p>
            <p className="text-amber-800/90 dark:text-amber-200/80">
              可以正常预览搜索表达式和界面功能；如需执行真实下载、文件管理或 Telegram 登录，请确认后端服务已正常启动。
            </p>
          </div>
        </div>
      )}

      {activePlatform === 'x' ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-3">
          {/* Header row: title on left, aligned actions on right */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                X 环境与快捷控制
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="btn-dual-tabs"
                type="button"
                onClick={() => onLaunchXBrowser('dual_tabs')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>左右分屏打开 X</span>
              </button>

              <button
                id="btn-sync-token-now"
                type="button"
                onClick={onSyncTokenNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>同步 auth_token</span>
              </button>

              <button
                id="btn-open-settings"
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                title="设置 X auth_token、网络代理与翻译 API"
              >
                <Settings className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Token 与代理</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    health.has_token && health.has_proxy
                      ? 'bg-emerald-500'
                      : health.has_token || health.has_proxy
                        ? 'bg-amber-500'
                        : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                />
              </button>

              <button
                id="btn-update-core"
                type="button"
                disabled={isTaskRunning}
                onClick={onUpdateCore}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
                title="更新 gallery-dl 下载内核"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>更新内核</span>
              </button>

              <button
                id="btn-extension-guide"
                type="button"
                onClick={onOpenExtensionGuide}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>安装指南</span>
              </button>
            </div>
          </div>

          {/* Evenly balanced 4-column status grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0"
              title={health.exe_path || 'gallery-dl 下载核心'}
            >
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  health.exe_found
                    ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                    : 'bg-sky-100/80 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">下载内核</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                  {health.exe_found ? '已就绪' : '兼容模式'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  health.has_proxy
                    ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">网络代理</div>
                <div className="text-xs font-semibold font-mono text-slate-800 dark:text-slate-100 truncate mt-0.5">
                  {health.has_proxy ? health.proxy : '直连'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  health.has_token
                    ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-100/80 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">X 凭证</div>
                <div
                  className={`text-xs font-semibold truncate mt-0.5 ${
                    health.has_token
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {health.has_token ? '已配置' : '未配置'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  extensionBridgeInfo?.needsReload
                    ? 'bg-amber-100/80 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
                    : extensionReady
                      ? 'bg-indigo-100/80 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <Puzzle className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">Chrome 扩展</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                  {extStatusText}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Send className="w-3.5 h-3.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                Telegram 连接与账号
              </span>
              {tgStatus.lastError && (
                <span className="text-[11px] text-rose-500 truncate max-w-[260px]">
                  {tgStatus.lastError}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="btn-open-tg-login"
                type="button"
                onClick={onOpenTgLogin}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  tgStatus.isAuthorized
                    ? 'border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50'
                    : 'bg-sky-600 hover:bg-sky-700 text-white shadow-xs'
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>刷新对话</span>
              </button>

              {tgStatus.isAuthorized && (
                <button
                  id="btn-tg-logout"
                  type="button"
                  onClick={onLogoutTg}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出登录</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  tgStatus.isAuthorized
                    ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                    : 'bg-sky-100/80 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">当前账号</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.user?.firstName || '已登录'}${tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}`
                    : '未登录'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <FolderTree className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">对话目录</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.dialogsCount} 个对话 · ${tgFoldersCount} 个分组`
                    : '登录后同步对话与分组'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 px-3 py-2 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    health.has_proxy
                      ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">网络代理</div>
                  <div className="text-xs font-semibold font-mono text-slate-800 dark:text-slate-100 truncate mt-0.5">
                    {health.has_proxy ? health.proxy : '直连'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
              >
                调整
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

