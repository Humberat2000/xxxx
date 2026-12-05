import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  ExternalLink,
  FolderTree,
  Globe,
  HelpCircle,
  KeyRound,
  LogOut,
  Puzzle,
  RefreshCw,
  Send,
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
  xBrowserMode: XBrowserMode;
  onChangeXBrowserMode: (mode: XBrowserMode) => void;
  onLaunchXBrowser: (mode: XBrowserMode) => void;
  onSyncTokenNow: () => void;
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
  onLaunchXBrowser,
  onSyncTokenNow,
  onOpenExtensionGuide,
  onOpenSettings,
  onOpenTgLogin,
  onRefreshTgDialogs,
  onLogoutTg,
}) => {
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
        <div className="space-y-3">
          {/* 3-card status strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  health.exe_found
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400'
                }`}
              >
                <Terminal className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  gallery-dl 下载核心
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {health.exe_found ? '已就绪 (本地可执行文件)' : '兼容模式 (可试跑预览)'}
                </div>
                {health.exe_path && (
                  <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate font-mono">
                    {health.exe_path}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenSettings}
              className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  health.has_proxy
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <Globe className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  网络代理配置
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {health.has_proxy ? health.proxy : '未配置代理 (直连)'}
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {health.proxy_mode === 'auto'
                    ? health.proxy_auto_synced
                      ? `自动同步${health.proxy_last_sync_at ? ` · ${health.proxy_last_sync_at}` : ''}`
                      : '自动跟随系统代理'
                    : '手动指定代理'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  health.has_token
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                }`}
              >
                <KeyRound className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  X 登录凭证 (auth_token)
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {health.has_token ? '已配置，支持搜索与受限媒体' : '未配置 (部分搜索可能受限)'}
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  点击可编辑或通过浏览器扩展同步
                </div>
              </div>
            </button>
          </div>

          {/* X Browser Split-Screen & Chrome Extension Bar */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Puzzle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold">X 联动分屏与 Cookie 自动同步</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ${
                      extensionReady
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        extensionReady ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    {extensionReady ? 'Chrome 扩展桥接已连接' : '扩展未连接 (可手动或安装扩展)'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  支持一边浏览 X 搜索结果、一边同步链接与 auth_token 到本控制台
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                id="btn-split-windows"
                type="button"
                onClick={() => onLaunchXBrowser('split_windows')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-700 text-white transition-colors cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>左右分屏打开 X</span>
              </button>
              <button
                id="btn-dual-tabs"
                type="button"
                onClick={() => onLaunchXBrowser('dual_tabs')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>双标签打开</span>
              </button>
              <button
                id="btn-sync-token-now"
                type="button"
                onClick={onSyncTokenNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>同步 auth_token</span>
              </button>
              <button
                id="btn-extension-guide"
                type="button"
                onClick={onOpenExtensionGuide}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>扩展安装指南</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Telegram status strip */
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  tgStatus.isAuthorized
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400'
                }`}
              >
                <Send className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Telethon MTProto 连接
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {tgStatus.isAuthorized ? '已登录授权 (长连接就绪)' : '待登录验证'}
                </div>
                {tgStatus.lastError && (
                  <div className="text-[11px] text-rose-500 truncate">{tgStatus.lastError}</div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenTgLogin}
              className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3 hover:border-sky-300 dark:hover:border-sky-700 transition-colors cursor-pointer"
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  tgStatus.isAuthorized
                    ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400'
                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                }`}
              >
                {tgStatus.isAuthorized ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  当前 Telegram 账号
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.user?.firstName || '已登录'}${tgStatus.user?.username ? ` (@${tgStatus.user.username})` : ''}`
                    : '未登录 — 点击填入 API ID 与手机号'}
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {tgStatus.phoneMasked ? `手机号: ${tgStatus.phoneMasked}` : '支持两步验证密码与本地会话缓存'}
                </div>
              </div>
            </button>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                <FolderTree className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  群组 / 频道 / 分组目录
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">
                  {tgStatus.isAuthorized
                    ? `${tgStatus.dialogsCount} 个对话 · ${tgFoldersCount} 个自定义文件夹`
                    : '登录后自动同步全部对话与分组'}
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  支持多群全局标签检索与直接链接下载
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {health.has_proxy
                ? `Telegram 代理将自动走：${health.proxy}`
                : '提示：如网络需代理访问 Telegram，请在右上角“Token 与代理”配置'}
            </span>
            <div className="flex items-center gap-2">
              <button
                id="btn-tg-login-bar"
                type="button"
                onClick={onOpenTgLogin}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{tgStatus.isAuthorized ? '查看账号 / 切换' : '登录 Telegram'}</span>
              </button>
              <button
                id="btn-tg-refresh-dialogs"
                type="button"
                disabled={!tgStatus.isAuthorized}
                onClick={onRefreshTgDialogs}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>刷新对话</span>
              </button>
              {tgStatus.isAuthorized && (
                <button
                  id="btn-tg-logout"
                  type="button"
                  onClick={onLogoutTg}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出登录</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
