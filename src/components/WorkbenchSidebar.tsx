import React from 'react';
import {
  AlertTriangle,
  Database,
  Eye,
  Folder,
  FolderCog,
  FolderOpen,
  Image as ImageIcon,
  LogOut,
  RefreshCw,
  Send,
  Settings,
  Target,
} from 'lucide-react';
import type {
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
  historyCount: number;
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
  historyCount,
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
    ? '需刷新'
    : extensionReady
      ? extensionBridgeInfo?.inSplitView
        ? '已连接 · 分屏'
        : extensionBridgeInfo?.hasXTab
          ? '已绑定 X'
          : '已连接'
      : '未连接';

  const folderLabel =
    saveOpts.folderMode === 'flat'
      ? '同目录'
      : activePlatform === 'telegram'
        ? '按对话'
        : '按作者';

  return (
    <aside className="w-full lg:w-[224px] xl:w-[240px] 2xl:w-[252px] shrink-0 min-w-0 min-h-0 lg:h-full overflow-x-hidden border-b lg:border-b-0 lg:border-r border-[var(--ui-border)] bg-[var(--ui-rail)] flex flex-col justify-between transition-colors">
      {/* Upper Navigation: horizontal wrap bar on < lg, vertical scrollable rail on lg+ */}
      <div className="p-2.5 sm:px-4 lg:p-3 xl:p-3.5 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:overflow-x-hidden ui-scroll flex flex-wrap lg:flex-col items-center lg:items-stretch justify-between lg:justify-start gap-2 lg:gap-4 min-w-0">
        {!backendAvailable && (
          <div
            id="static-preview-notice"
            className="w-full rounded-lg border border-amber-300/80 dark:border-amber-700/50 bg-amber-50/75 dark:bg-amber-950/30 px-2.5 py-2 flex items-start gap-2 text-[11px] leading-snug text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--ui-warning)] mt-0.5" />
            <span>后端未连接，当前处于预览模式。</span>
          </div>
        )}

        {/* Platform Switch */}
        <div className="flex items-center lg:block lg:space-y-1.5 shrink-0 min-w-0">
          <div className="hidden lg:block px-2 text-[11px] font-medium text-[var(--ui-text-muted)]">
            平台
          </div>
          <div
            className="inline-grid lg:grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]"
            role="tablist"
            aria-label="平台切换"
          >
            <button
              id="platform-tab-x"
              type="button"
              role="tab"
              aria-selected={activePlatform === 'x'}
              onClick={() => onSwitchPlatform('x')}
              className={`ui-btn-tactile h-7 lg:h-7 px-3 lg:px-2 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'x'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-2xs border border-[var(--ui-border)]'
                  : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] border border-transparent'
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
              className={`ui-btn-tactile h-7 lg:h-7 px-2.5 lg:px-2 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activePlatform === 'telegram'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-2xs border border-[var(--ui-border)]'
                  : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] border border-transparent'
              }`}
            >
              <Send className="w-3 h-3" />
              <span>Telegram</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation */}
        <div className="flex items-center gap-1 lg:flex-col lg:items-stretch lg:space-y-0.5 shrink-0 min-w-0">
          <div className="hidden lg:block px-2 pb-1 text-[11px] font-medium text-[var(--ui-text-muted)]">
            主流程
          </div>

          <button
            id="nav-workspace-target"
            type="button"
            onClick={() => onSelectWorkspaceTab('target')}
            className={`ui-btn-tactile px-2.5 py-1.5 lg:py-2 rounded-lg text-left flex items-center gap-2 lg:gap-2.5 cursor-pointer whitespace-nowrap lg:whitespace-normal shrink-0 border transition-colors ${
              workspaceTab === 'target'
                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)] font-medium'
                : 'border-transparent text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-subtle)]'
            }`}
          >
            <Target
              className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${
                workspaceTab === 'target'
                  ? 'text-[var(--ui-accent)]'
                  : 'text-[var(--ui-text-muted)]'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs lg:text-[13px] truncate">
                {activePlatform === 'x' ? 'X 检索' : 'TG 抓取'}
              </div>
            </div>
          </button>

          <button
            id="nav-workspace-ai"
            type="button"
            onClick={() => onSelectWorkspaceTab('ai')}
            className={`ui-btn-tactile px-2.5 py-1.5 lg:py-2 rounded-lg text-left flex items-center gap-2 lg:gap-2.5 cursor-pointer whitespace-nowrap lg:whitespace-normal shrink-0 border transition-colors ${
              workspaceTab === 'ai'
                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)] font-medium'
                : 'border-transparent text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-subtle)]'
            }`}
          >
            <Eye
              className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${
                workspaceTab === 'ai'
                  ? 'text-[var(--ui-accent)]'
                  : 'text-[var(--ui-text-muted)]'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs lg:text-[13px] truncate">AI 识图</span>
                <span
                  className={`text-[11px] shrink-0 font-medium ${
                    saveOpts.aiFilterEnabled
                      ? 'text-[var(--ui-success)]'
                      : workspaceTab === 'ai'
                        ? 'text-[var(--ui-accent-text)] opacity-80'
                        : 'text-[var(--ui-text-muted)]'
                  }`}
                >
                  {saveOpts.aiFilterEnabled ? '已开' : '未开'}
                </span>
              </div>
            </div>
          </button>
        </div>

        {/* Storage & Ledger Shortcuts */}
        <div className="flex flex-wrap items-center gap-1 lg:flex-col lg:items-stretch lg:pt-3 lg:border-t lg:border-[var(--ui-border)] lg:space-y-0.5 shrink-0 min-w-0">
          <div className="hidden lg:block px-2 pb-1 text-[11px] font-medium text-[var(--ui-text-muted)]">
            数据与存储
          </div>

          <button
            id="btn-sidebar-downloads"
            type="button"
            onClick={onViewDownloads}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-subtle)] flex items-center justify-between gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <ImageIcon className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
              <span className="truncate">已下载</span>
            </span>
          </button>

          <button
            id="btn-sidebar-ledger"
            type="button"
            onClick={onManageHistory}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-subtle)] flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <Database className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
              <span className="truncate">去重台账</span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ui-text-muted)] tabular-nums shrink-0">
              {historyCount}
            </span>
          </button>

          <button
            id="btn-open-save-drawer"
            type="button"
            onClick={onOpenSaveDrawer}
            className="ui-btn-tactile px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-subtle)] flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 lg:gap-2 min-w-0">
              <FolderCog className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
              <span className="truncate">存储与高级</span>
            </span>
          </button>
        </div>
      </div>

      {/* Sidebar Bottom: Compact Output Directory + Runtime Environment */}
      <div className="w-full min-w-0 px-3 py-2 sm:px-4 lg:p-3 xl:p-3.5 border-t border-[var(--ui-border)] flex flex-wrap lg:flex-col items-center lg:items-stretch justify-between gap-x-3 gap-y-2 lg:gap-2.5 text-[11px] bg-[var(--ui-surface-subtle)]/55 shrink-0 overflow-hidden">
        {/* Save Dir Row */}
        <div className="flex items-center lg:block gap-2 lg:space-y-1 min-w-0 flex-1 lg:w-full lg:flex-none overflow-hidden">
          <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
            <button
              type="button"
              onClick={onPickFolder}
              title={`选取目录：${saveOpts.outputDir || './downloads'}`}
              className="inline-flex items-center gap-1.5 text-[var(--ui-text-secondary)] hover:text-[var(--ui-accent-text)] min-w-0 flex-1 overflow-hidden text-left cursor-pointer transition-colors"
            >
              <Folder className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
              <span className="font-mono truncate max-w-[160px] sm:max-w-[220px] lg:max-w-full">
                {saveOpts.outputDir || './downloads'}
              </span>
            </button>
            <button
              id="btn-open-folder-bar"
              type="button"
              onClick={onOpenFolder}
              title="打开目录"
              aria-label="打开目录"
              className="p-1 rounded text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-hover)] cursor-pointer shrink-0 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="hidden lg:block text-[var(--ui-text-muted)] truncate">
            {folderLabel} · 去重{saveOpts.useArchive ? '开' : '关'}
          </div>
        </div>

        {/* Runtime Status Lines */}
        {activePlatform === 'x' ? (
          <div className="order-3 lg:order-none w-full min-w-0 flex flex-wrap lg:flex-col items-center lg:items-stretch gap-x-3.5 gap-y-1.5 pt-1.5 lg:pt-2 border-t border-[var(--ui-border)] lg:space-y-1.5 text-[var(--ui-text-muted)] overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0 lg:w-full">
              <span className="min-w-0 flex-1 truncate whitespace-nowrap">
                内核：<strong className="font-medium text-[var(--ui-text)]">{health.exe_found ? '已就绪' : '兼容模式'}</strong>
              </span>
              <button
                id="btn-update-core"
                type="button"
                disabled={isTaskRunning}
                onClick={onUpdateCore}
                title="更新 gallery-dl 下载内核"
                className="inline-flex items-center gap-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-45 cursor-pointer shrink-0 whitespace-nowrap transition-colors"
              >
                <RefreshCw className="w-3 h-3 shrink-0" />
                <span>更新</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 min-w-0 lg:w-full">
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center min-w-0 max-w-[150px] sm:max-w-[200px] lg:max-w-full lg:flex-1 overflow-hidden text-left hover:text-[var(--ui-text)] cursor-pointer transition-colors"
                title={`配置代理与接口密钥（当前：${health.has_proxy ? health.proxy : '直连'}）`}
              >
                <span className="shrink-0 whitespace-nowrap">代理：</span>
                <span className="font-mono text-[var(--ui-text-secondary)] truncate min-w-0">
                  {health.has_proxy ? health.proxy : '直连'}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                title={health.has_token ? '接口凭证已配置，点击查看或修改' : '尚未配置 X 接口凭证，点击前往配置'}
                className={`shrink-0 whitespace-nowrap font-medium cursor-pointer hover:underline transition-colors ${
                  health.has_token
                    ? 'text-[var(--ui-success)]'
                    : 'text-[var(--ui-warning)]'
                }`}
              >
                {health.has_token ? '凭证已配' : '未配凭证'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 min-w-0 lg:w-full">
              <span className="min-w-0 flex-1 truncate whitespace-nowrap" title={`扩展：${extStatusText}`}>
                扩展：{extStatusText}
              </span>
            </div>
          </div>
        ) : (
          <div className="order-3 lg:order-none w-full min-w-0 flex flex-wrap lg:flex-col items-center lg:items-stretch gap-x-3.5 gap-y-1.5 pt-1.5 lg:pt-2 border-t border-[var(--ui-border)] lg:space-y-1.5 text-[var(--ui-text-muted)] overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0 lg:w-full">
              <button
                type="button"
                onClick={onOpenTgLogin}
                className="min-w-0 flex-1 text-left truncate whitespace-nowrap hover:text-[var(--ui-text)] cursor-pointer transition-colors"
              >
                账号：<strong className="font-medium text-[var(--ui-text)]">
                  {tgStatus.isAuthorized ? tgStatus.user?.firstName || '已登录' : '未登录'}
                </strong>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  id="btn-tg-refresh-dialogs"
                  type="button"
                  disabled={!tgStatus.isAuthorized}
                  onClick={onRefreshTgDialogs}
                  className="text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  刷新
                </button>
                {tgStatus.isAuthorized && (
                  <button
                    id="btn-tg-logout"
                    type="button"
                    onClick={onLogoutTg}
                    title="退出登录"
                    className="text-[var(--ui-danger)] hover:underline cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 min-w-0 lg:w-full tabular-nums">
              <span className="min-w-0 flex-1 truncate whitespace-nowrap">
                对话：{tgStatus.isAuthorized ? `${tgStatus.dialogsCount} 个 · ${tgFoldersCount} 组` : '未同步'}
              </span>
            </div>
            {tgStatus.lastError && (
              <div className="w-full text-[var(--ui-danger)] truncate" title={tgStatus.lastError}>
                {tgStatus.lastError}
              </div>
            )}
          </div>
        )}

        <button
          id="btn-open-settings"
          type="button"
          onClick={onOpenSettings}
          className="ui-btn-tactile ui-btn-secondary order-2 lg:order-none w-auto lg:w-full h-7 lg:h-8 px-2.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Settings className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
          <span>设置与模型</span>
        </button>
      </div>
    </aside>
  );
};
