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
    <aside className="w-full lg:w-[244px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161C] flex flex-col justify-between">
      <div className="p-3.5 space-y-5">
        {!backendAvailable && (
          <div
            id="static-preview-notice"
            className="rounded-md border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-2.5 py-2 flex items-start gap-2 text-[11px] leading-snug text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <span>后端未连接，当前处于预览模式。</span>
          </div>
        )}

        {/* Platform Switch */}
        <div className="space-y-1.5">
          <div className="px-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
            采集平台
          </div>
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F1F3F6] dark:bg-[#0B0D11] border border-slate-200/80 dark:border-slate-800"
            role="tablist"
            aria-label="下载平台切换"
          >
            <button
              id="platform-tab-x"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'x'}
              onClick={() => onSwitchPlatform('x')}
              className={`ui-btn-tactile h-8 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'x'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
              className={`ui-btn-tactile h-8 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'telegram'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Send className="w-3 h-3" />
              <span>Telegram</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation */}
        <div className="space-y-1">
          <div className="px-1 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
            配置工作区
          </div>

          <button
            id="nav-workspace-target"
            type="button"
            onClick={() => onSelectWorkspaceTab('target')}
            className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
              workspaceTab === 'target'
                ? 'bg-blue-50 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 font-medium'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
            }`}
          >
            <Target className="w-4 h-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] truncate">
                {activePlatform === 'x' ? 'X 搜索与链接' : 'Telegram 对话与链接'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                关键词 · 词库 · 多语言翻译
              </div>
            </div>
          </button>

          {activePlatform === 'x' && (
            <button
              id="nav-workspace-ai"
              type="button"
              onClick={() => onSelectWorkspaceTab('ai')}
              className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                workspaceTab === 'ai'
                  ? 'bg-blue-50 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 font-medium'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
              }`}
            >
              <Eye className="w-4 h-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] truncate">AI 视觉识图</span>
                  <span
                    className={`text-[11px] shrink-0 font-medium ${
                      saveOpts.aiFilterEnabled
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {saveOpts.aiFilterEnabled ? '已开' : '未开'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  {saveOpts.aiFilterEnabled
                    ? `${activePresetName || '默认预设'} · 通过 ${aiCounts.passed}`
                    : `淘汰 ${aiCounts.rejected} · 通过 ${aiCounts.passed}`}
                </div>
              </div>
            </button>
          )}
        </div>

        {/* Storage & Ledger Shortcuts */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
          <div className="px-1 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
            文件与台账
          </div>

          <button
            id="btn-sidebar-downloads"
            type="button"
            onClick={onViewDownloads}
            className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 flex items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <ImageIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">浏览已下载媒体</span>
            </span>
          </button>

          <button
            id="btn-sidebar-ledger"
            type="button"
            onClick={onManageHistory}
            className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 flex items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">去重与 AI 台账</span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {historyCount}
            </span>
          </button>

          <button
            id="btn-open-save-drawer"
            type="button"
            onClick={onOpenSaveDrawer}
            className="w-full px-2.5 py-1.5 rounded-md text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 flex items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">目录与高级设置</span>
            </span>
          </button>
        </div>
      </div>

      {/* Sidebar Bottom: Compact Output Directory + Runtime Environment */}
      <div className="p-3.5 border-t border-slate-100 dark:border-slate-800/80 space-y-3 text-[11px] bg-[#FAFBFD] dark:bg-[#101217]">
        {/* Save Dir Row */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onPickFolder}
              title={`点击更换目录：${saveOpts.outputDir || './downloads'}`}
              className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 min-w-0 cursor-pointer transition-colors"
            >
              <Folder className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-mono truncate">{saveOpts.outputDir || './downloads'}</span>
            </button>
            <button
              id="btn-open-folder-bar"
              type="button"
              onClick={onOpenFolder}
              title="在资源管理器打开保存目录"
              className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="text-slate-500 dark:text-slate-400 truncate">
            {folderLabel} · 去重{saveOpts.useArchive ? '已开' : '已关'}
          </div>
        </div>

        {/* Runtime Status Lines */}
        {activePlatform === 'x' ? (
          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5 text-slate-600 dark:text-slate-400">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                内核：<strong className="font-medium text-slate-800 dark:text-slate-200">{health.exe_found ? '已就绪' : '兼容模式'}</strong>
              </span>
              <button
                id="btn-update-core"
                type="button"
                disabled={isTaskRunning}
                onClick={onUpdateCore}
                title="更新 gallery-dl 下载内核"
                className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-45 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                <span>更新</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenSettings}
                className="truncate hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                title="配置代理与接口密钥"
              >
                代理：<span className="font-mono text-slate-800 dark:text-slate-200">{health.has_proxy ? health.proxy : '直连'}</span>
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
            <div className="flex items-center justify-between gap-2">
              <span>扩展：{extStatusText}</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
              >
                设置
              </button>
            </div>
          </div>
        ) : (
          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5 text-slate-600 dark:text-slate-400">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenTgLogin}
                className="truncate hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                账号：<strong className="font-medium text-slate-800 dark:text-slate-200">
                  {tgStatus.isAuthorized ? tgStatus.user?.firstName || '已登录' : '未登录'}
                </strong>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  id="btn-tg-refresh-dialogs"
                  type="button"
                  disabled={!tgStatus.isAuthorized}
                  onClick={onRefreshTgDialogs}
                  className="text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 cursor-pointer"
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
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span>
                对话：{tgStatus.isAuthorized ? `${tgStatus.dialogsCount} 个 · ${tgFoldersCount} 组` : '未同步'}
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
              >
                代理
              </button>
            </div>
            {tgStatus.lastError && (
              <div className="text-rose-600 dark:text-rose-400 truncate" title={tgStatus.lastError}>
                {tgStatus.lastError}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
