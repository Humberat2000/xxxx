import React from 'react';
import {
  AlertTriangle,
  Database,
  Eye,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  LogOut,
  RefreshCw,
  Send,
  Settings,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import type {
  AiFilterCounts,
  HealthData,
  Platform,
  SaveOptionsState,
  TgStatus,
} from '../types/console';
import type { WorkspaceTab } from './Header';

interface WorkbenchSidebarProps {
  activePlatform: Platform;
  onSwitchPlatform: (platform: Platform) => void;
  workspaceTab: WorkspaceTab;
  onSelectWorkspaceTab: (tab: WorkspaceTab) => void;
  saveOpts: SaveOptionsState;
  activePresetName: string;
  historyCount: number;
  aiCounts: AiFilterCounts;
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
  isTaskRunning: boolean;
  onPickFolder: () => void;
  onOpenFolder: () => void;
  onOpenSaveDrawer: () => void;
  onViewDownloads: () => void;
  onManageHistory: () => void;
  onOpenSettings: () => void;
  onUpdateCore: () => void;
  onOpenTgLogin: () => void;
  onRefreshTgDialogs: () => void;
  onLogoutTg: () => void;
}

export const WorkbenchSidebar: React.FC<WorkbenchSidebarProps> = ({
  activePlatform,
  onSwitchPlatform,
  workspaceTab,
  onSelectWorkspaceTab,
  saveOpts,
  activePresetName,
  historyCount,
  aiCounts,
  health,
  tgStatus,
  tgFoldersCount,
  backendAvailable,
  extensionReady,
  extensionBridgeInfo,
  isTaskRunning,
  onPickFolder,
  onOpenFolder,
  onOpenSaveDrawer,
  onViewDownloads,
  onManageHistory,
  onOpenSettings,
  onUpdateCore,
  onOpenTgLogin,
  onRefreshTgDialogs,
  onLogoutTg,
}) => {
  const extStatusText = extensionBridgeInfo?.needsReload
    ? '需刷新(F5)'
    : extensionReady
      ? extensionBridgeInfo?.inSplitView
        ? '已连接 · 分屏'
        : extensionBridgeInfo?.hasXTab
          ? '已绑定 X'
          : '已连接'
      : '未连接';

  const folderLabel =
    saveOpts.folderMode === 'flat'
      ? '全部同目录'
      : activePlatform === 'telegram'
        ? '按群组归类'
        : '按作者归类';

  return (
    <aside className="w-full lg:w-[208px] xl:w-[232px] 2xl:w-[252px] shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-200/85 dark:border-zinc-800/90 bg-white dark:bg-[#111113] flex flex-col justify-between transition-colors">
      {/* Upper Navigation: horizontal wrap bar on < lg, vertical scrollable rail on lg+ */}
      <div className="p-2.5 sm:px-4 lg:p-3.5 lg:flex-1 lg:min-h-0 lg:overflow-y-auto ui-scroll flex flex-wrap lg:flex-col items-center lg:items-stretch justify-between lg:justify-start gap-2 lg:gap-4">
        {!backendAvailable && (
          <div
            id="static-preview-notice"
            className="w-full rounded-lg border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 px-2.5 py-2 flex items-start gap-2 text-[11px] leading-snug text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <span>后端未连接，当前处于预览模式。</span>
          </div>
        )}

        {/* Platform Switch */}
        <div className="flex items-center lg:block lg:space-y-1.5 shrink-0">
          <div className="hidden lg:block px-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            采集平台
          </div>
          <div
            className="inline-grid lg:grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100/90 dark:bg-[#09090B] border border-zinc-200/80 dark:border-zinc-800"
            role="tablist"
            aria-label="下载平台切换"
          >
            <button
              id="platform-tab-x"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'x'}
              onClick={() => onSwitchPlatform('x')}
              className={`ui-btn-tactile h-7 lg:h-8 px-3 lg:px-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'x'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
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
              className={`ui-btn-tactile h-7 lg:h-8 px-2.5 lg:px-2 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'telegram'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Send className="w-3 h-3" />
              <span>Telegram</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation */}
        <div className="flex items-center gap-1 lg:flex-col lg:items-stretch lg:space-y-1 shrink-0">
          <div className="hidden lg:block px-1 pb-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            配置工作区
          </div>

          <button
            id="nav-workspace-target"
            type="button"
            onClick={() => onSelectWorkspaceTab('target')}
            className={`ui-btn-tactile px-2.5 py-1.5 lg:py-2 rounded-lg text-left flex items-center gap-2 lg:gap-2.5 cursor-pointer whitespace-nowrap lg:whitespace-normal shrink-0 ${
              workspaceTab === 'target'
                ? 'bg-zinc-900 text-white dark:bg-zinc-800/90 dark:text-zinc-50 font-medium shadow-xs'
                : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50'
            }`}
          >
            <Target
              className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${
                workspaceTab === 'target'
                  ? 'text-blue-400 dark:text-blue-400'
                  : 'text-zinc-400 dark:text-zinc-500'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs lg:text-[13px] truncate">
                {activePlatform === 'x' ? 'X 搜索与链接' : 'Telegram 对话与链接'}
              </div>
              <div
                className={`hidden lg:block text-[11px] truncate ${
                  workspaceTab === 'target'
                    ? 'text-zinc-300 dark:text-zinc-400'
                    : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                关键词 · 词库 · 多语言翻译
              </div>
            </div>
          </button>

          {activePlatform === 'x' && (
            <button
              id="nav-workspace-ai"
              type="button"
              onClick={() => onSelectWorkspaceTab('ai')}
              className={`ui-btn-tactile px-2.5 py-1.5 lg:py-2 rounded-lg text-left flex items-center gap-2 lg:gap-2.5 cursor-pointer whitespace-nowrap lg:whitespace-normal shrink-0 ${
                workspaceTab === 'ai'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-800/90 dark:text-zinc-50 font-medium shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50'
              }`}
            >
              <Eye
                className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${
                  workspaceTab === 'ai'
                    ? 'text-blue-400 dark:text-blue-400'
                    : 'text-zinc-400 dark:text-zinc-500'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs lg:text-[13px] truncate">AI 视觉识图</span>
                  <span
                    className={`text-[11px] shrink-0 font-medium ${
                      saveOpts.aiFilterEnabled
                        ? 'text-emerald-400 dark:text-emerald-400'
                        : workspaceTab === 'ai'
                          ? 'text-zinc-300 dark:text-zinc-400'
                          : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                  >
                    {saveOpts.aiFilterEnabled ? '已开' : '未开'}
                  </span>
                </div>
                <div
                  className={`hidden lg:block text-[11px] truncate tabular-nums ${
                    workspaceTab === 'ai'
                      ? 'text-zinc-300 dark:text-zinc-400'
                      : 'text-zinc-400 dark:text-zinc-500'
                  }`}
                >
                  {saveOpts.aiFilterEnabled
                    ? `${activePresetName || '默认预设'} · 通过 ${aiCounts.passed}`
                    : `淘汰 ${aiCounts.rejected} · 通过 ${aiCounts.passed}`}
                </div>
              </div>
            </button>
          )}
        </div>

        {/* Storage & Ledger Shortcuts */}
        <div className="flex flex-wrap items-center gap-1 lg:flex-col lg:items-stretch lg:pt-3 lg:border-t lg:border-zinc-100 dark:lg:border-zinc-800/80 lg:space-y-1 shrink-0">
          <div className="hidden lg:block px-1 pb-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            文件与台账
          </div>

          <button
            id="btn-sidebar-downloads"
            type="button"
            onClick={onViewDownloads}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 flex items-center justify-between gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <ImageIcon className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
              <span className="truncate">已下载媒体</span>
            </span>
          </button>

          <button
            id="btn-sidebar-ledger"
            type="button"
            onClick={onManageHistory}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <Database className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
              <span className="truncate">去重与台账</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
              {historyCount}
            </span>
          </button>

          <button
            id="btn-open-save-drawer"
            type="button"
            onClick={onOpenSaveDrawer}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
              <span className="truncate">目录与高级设置</span>
            </span>
          </button>
        </div>
      </div>

      {/* Sidebar Bottom: Compact Output Directory + Runtime Environment */}
      <div className="px-3 py-2 sm:px-4 lg:p-3.5 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap lg:flex-col items-center lg:items-stretch justify-between gap-2 lg:gap-2.5 text-[11px] bg-zinc-50/70 dark:bg-[#0D0D10] shrink-0">
        {/* Save Dir Row */}
        <div className="flex items-center lg:block gap-2 lg:space-y-1 min-w-0">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onPickFolder}
              title={`点击更换目录：${saveOpts.outputDir || './downloads'}`}
              className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-400 min-w-0 cursor-pointer transition-colors"
            >
              <Folder className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span className="font-mono truncate max-w-[140px] sm:max-w-[200px] lg:max-w-none">
                {saveOpts.outputDir || './downloads'}
              </span>
            </button>
            <button
              id="btn-open-folder-bar"
              type="button"
              onClick={onOpenFolder}
              title="在资源管理器打开保存目录"
              className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer shrink-0 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="hidden lg:block text-zinc-500 dark:text-zinc-400 truncate">
            {folderLabel} · 去重{saveOpts.useArchive ? '已开' : '已关'}
          </div>
        </div>

        {/* Runtime Status Lines */}
        {activePlatform === 'x' ? (
          <div className="flex flex-wrap lg:flex-col items-center lg:items-stretch gap-x-3 gap-y-1 lg:pt-2 lg:border-t lg:border-zinc-200/70 dark:lg:border-zinc-800/80 lg:space-y-1.5 text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                内核：<strong className="font-medium text-zinc-800 dark:text-zinc-200">{health.exe_found ? '已就绪' : '兼容模式'}</strong>
              </span>
              <button
                id="btn-update-core"
                type="button"
                disabled={isTaskRunning}
                onClick={onUpdateCore}
                title="更新 gallery-dl 下载内核"
                className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-45 cursor-pointer shrink-0 transition-colors"
              >
                <RefreshCw className="w-3 h-3" />
                <span className="hidden lg:inline">更新</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenSettings}
                className="hidden lg:inline truncate hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                title="配置代理与接口密钥"
              >
                代理：<span className="font-mono text-zinc-800 dark:text-zinc-200">{health.has_proxy ? health.proxy : '直连'}</span>
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                className={`shrink-0 font-medium cursor-pointer ${
                  health.has_token
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {health.has_token ? '凭证已配' : '未配凭证'}
              </button>
            </div>
            <div className="hidden lg:flex items-center justify-between gap-2">
              <span className="truncate">扩展：{extStatusText}</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap lg:flex-col items-center lg:items-stretch gap-x-3 gap-y-1 lg:pt-2 lg:border-t lg:border-zinc-200/70 dark:lg:border-zinc-800/80 lg:space-y-1.5 text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenTgLogin}
                className="truncate hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
              >
                账号：<strong className="font-medium text-zinc-800 dark:text-zinc-200">
                  {tgStatus.isAuthorized ? tgStatus.user?.firstName || '已登录' : '未登录'}
                </strong>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  id="btn-tg-refresh-dialogs"
                  type="button"
                  disabled={!tgStatus.isAuthorized}
                  onClick={onRefreshTgDialogs}
                  className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-40 cursor-pointer"
                >
                  刷新
                </button>
                {tgStatus.isAuthorized && (
                  <button
                    id="btn-tg-logout"
                    type="button"
                    onClick={onLogoutTg}
                    title="退出登录"
                    className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="hidden lg:flex items-center justify-between gap-2 tabular-nums">
              <span className="truncate">
                对话：{tgStatus.isAuthorized ? `${tgStatus.dialogsCount} 个 · ${tgFoldersCount} 组` : '未同步'}
              </span>
            </div>
            {tgStatus.lastError && (
              <div className="hidden lg:block text-rose-600 dark:text-rose-400 truncate" title={tgStatus.lastError}>
                {tgStatus.lastError}
              </div>
            )}
          </div>
        )}

        <button
          id="btn-open-settings"
          type="button"
          onClick={onOpenSettings}
          className="ui-btn-tactile w-auto lg:w-full h-7 lg:h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Settings className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
          <span>接口与代理设置</span>
        </button>
      </div>
    </aside>
  );
};
