import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Database,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import type { Platform, SaveOptionsState } from '../types/console';
import { SelectField } from './SelectField';

interface SaveOptionsBarProps {
  activePlatform: Platform;
  saveOpts: SaveOptionsState;
  historyCount: number;
  onPickFolder: () => void;
  onOpenFolder: () => void;
  onViewDownloads: () => void;
  onManageHistory: () => void;
  onOpenDrawer: () => void;
}

interface SaveOptionsDrawerProps {
  open: boolean;
  onClose: () => void;
  activePlatform: Platform;
  saveOpts: SaveOptionsState;
  onUpdateSaveOpts: (patch: Partial<SaveOptionsState>) => void;
  onPickFolder: () => void;
  onOpenFolder: () => void;
  onViewDownloads: () => void;
  historyCount: number;
  onOpenHistoryFile: () => void;
  onManageHistory: () => void;
}

const RANGE_PRESETS = [
  { label: '不限数量', value: '' },
  { label: '1-50', value: '1-50' },
  { label: '1-100', value: '1-100' },
  { label: '1-200', value: '1-200' },
  { label: '1-500', value: '1-500' },
];

export const SaveOptionsBar: React.FC<SaveOptionsBarProps> = ({
  activePlatform,
  saveOpts,
  historyCount,
  onPickFolder,
  onOpenFolder,
  onViewDownloads,
  onManageHistory,
  onOpenDrawer,
}) => {
  const folderLabel =
    saveOpts.folderMode === 'flat'
      ? '全部同目录'
      : activePlatform === 'telegram'
        ? '按群组归类'
        : '按作者归类';

  return (
    <div
      id="save-options-bar"
      className="ui-enter ui-section-card rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
        <button
          type="button"
          onClick={onPickFolder}
          title={`当前保存目录：${saveOpts.outputDir || './downloads'}（点击更换）`}
          className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white min-w-0 cursor-pointer transition-colors"
        >
          <Folder className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
          <span className="text-zinc-400 dark:text-zinc-500 shrink-0">保存目录</span>
          <span className="font-mono font-medium truncate max-w-[160px] sm:max-w-[240px]">
            {saveOpts.outputDir || './downloads'}
          </span>
        </button>

        <span className="text-zinc-200 dark:text-zinc-800 select-none" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={onOpenDrawer}
          className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white whitespace-nowrap cursor-pointer transition-colors"
        >
          {folderLabel}
        </button>

        <span className="text-zinc-200 dark:text-zinc-800 select-none" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={onManageHistory}
          className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white whitespace-nowrap cursor-pointer transition-colors"
          title="管理全局去重与 AI 识图台账"
        >
          <Database className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span className="tabular-nums">
            去重 {saveOpts.useArchive ? `已开 (${historyCount} 条)` : '已关'}
          </span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          id="btn-open-folder-bar"
          type="button"
          onClick={onOpenFolder}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>打开目录</span>
        </button>

        <button
          id="btn-view-downloads-header"
          type="button"
          onClick={onViewDownloads}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImageIcon className="w-3.5 h-3.5" />
          <span>浏览已下载</span>
        </button>

        <button
          id="btn-open-save-drawer"
          type="button"
          onClick={onOpenDrawer}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>目录与高级设置</span>
        </button>
      </div>
    </div>
  );
};

export const SaveOptionsDrawer: React.FC<SaveOptionsDrawerProps> = ({
  open,
  onClose,
  activePlatform,
  saveOpts,
  onUpdateSaveOpts,
  onPickFolder,
  onOpenFolder,
  onViewDownloads,
  historyCount,
  onOpenHistoryFile,
  onManageHistory,
}) => {
  const [activeTab, setActiveTab] = useState<'storage' | 'advanced'>('storage');
  const { mounted, exiting } = useAnimatedPresence(open, 170);

  const effectiveTab = activePlatform === 'x' ? activeTab : 'storage';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      id="save-options-drawer-backdrop"
      className={`${
        exiting ? 'ui-modal-backdrop-exit' : 'ui-modal-backdrop'
      } fixed inset-0 z-50 bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        id="save-options-section"
        role="dialog"
        aria-modal="true"
        aria-label="目录与高级设置"
        className={`${
          exiting ? 'ui-pop-exit' : 'ui-pop'
        } w-full max-w-3xl h-[min(660px,88vh)] rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl flex flex-col overflow-hidden`}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center shrink-0">
              <Folder className="w-3.5 h-3.5 text-zinc-800 dark:text-zinc-200" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm sm:text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 truncate">
                目录与高级设置
              </h2>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 shrink-0">
                {activePlatform === 'x' ? 'X 模式' : 'TG 模式'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭目录与高级设置"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Underline Tab Bar (Unified with SettingsModal / HistoryLedgerModal) */}
        <div className="px-6 border-b border-zinc-200/80 dark:border-zinc-800/80 flex items-center gap-6 h-11 shrink-0 bg-white dark:bg-[#111113]">
          <button
            id="tab-save-storage"
            type="button"
            onClick={() => setActiveTab('storage')}
            className={`relative inline-flex items-center gap-1.5 h-full text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
              effectiveTab === 'storage'
                ? 'text-zinc-950 dark:text-zinc-50'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>存储与去重</span>
            {effectiveTab === 'storage' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-zinc-900 dark:bg-zinc-100 rounded-t-full" />
            )}
          </button>

          {activePlatform === 'x' && (
            <button
              id="btn-toggle-advanced"
              type="button"
              onClick={() => setActiveTab('advanced')}
              className={`relative inline-flex items-center gap-1.5 h-full text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                effectiveTab === 'advanced'
                  ? 'text-zinc-950 dark:text-zinc-50'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>抓取与防封控</span>
              {effectiveTab === 'advanced' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-zinc-900 dark:bg-zinc-100 rounded-t-full" />
              )}
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 overflow-y-auto ui-scroll px-6 py-5 text-xs">
          {effectiveTab === 'storage' ? (
            <div key="storage" className="ui-view-switch space-y-6">
              {/* Output Directory Row */}
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="output-dir"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    保存目录路径
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="output-dir"
                      type="text"
                      value={saveOpts.outputDir}
                      onChange={(e) => onUpdateSaveOpts({ outputDir: e.target.value })}
                      placeholder="./downloads"
                      className="flex-1 min-w-[200px] h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:bg-white dark:focus:bg-[#09090B] transition-colors"
                    />
                    <button
                      id="btn-pick-folder"
                      type="button"
                      onClick={onPickFolder}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      <span>选择</span>
                    </button>
                    <button
                      id="btn-open-folder"
                      type="button"
                      onClick={onOpenFolder}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>打开</span>
                    </button>
                    <button
                      id="btn-view-downloads"
                      type="button"
                      onClick={onViewDownloads}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-zinc-900/15 dark:border-zinc-700 bg-zinc-100/90 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-200/80 dark:hover:bg-zinc-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>浏览已下载</span>
                    </button>
                  </div>
                </div>

                {/* Folder organization + Caption mode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="folder-mode"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      目录归类方式
                    </label>
                    <SelectField
                      id="folder-mode"
                      value={saveOpts.folderMode}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) => onUpdateSaveOpts({ folderMode: val as SaveOptionsState['folderMode'] })}
                      options={[
                        { value: 'flat', label: '全部保存至同一目录' },
                        {
                          value: 'author',
                          label: activePlatform === 'telegram' ? '按群组 / 频道分目录保存' : '按推文作者分目录保存',
                        },
                      ]}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="caption-mode"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      配文与元数据保存
                    </label>
                    <SelectField
                      id="caption-mode"
                      value={saveOpts.captionMode}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) => onUpdateSaveOpts({ captionMode: val as SaveOptionsState['captionMode'] })}
                      options={[
                        { value: 'none', label: '仅保存图片和视频文件' },
                        { value: 'txt', label: '媒体 + 说明文本 (.txt)' },
                        { value: 'json', label: '媒体 + 完整元数据 (.json)' },
                      ]}
                    />
                  </div>
                </div>

                {/* Telegram filename OR X download range presets */}
                {activePlatform === 'telegram' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="tg-filename-select"
                        className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        Telegram 文件命名格式
                      </label>
                      <SelectField
                        id="tg-filename-select"
                        value={saveOpts.tgFilenameSelect}
                        fullWidth
                        tone="soft"
                        textSize="xs"
                        onChange={(val) => onUpdateSaveOpts({ tgFilenameSelect: val })}
                        options={[
                          { value: '{msg_id}_{file_name}', label: '消息 ID + 原文件名' },
                          { value: '{date}_{msg_id}_{file_name}', label: '日期 + 消息 ID + 原文件名' },
                          { value: '{chat}_{msg_id}_{file_name}', label: '群名 + 消息 ID + 原文件名' },
                          { value: 'custom', label: '自定义命名模板' },
                        ]}
                      />
                    </div>
                    {saveOpts.tgFilenameSelect === 'custom' && (
                      <div>
                        <label
                          htmlFor="tg-filename-custom"
                          className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                        >
                          自定义模板占位符
                        </label>
                        <input
                          id="tg-filename-custom"
                          type="text"
                          value={saveOpts.tgFilenameCustom}
                          onChange={(e) => onUpdateSaveOpts({ tgFilenameCustom: e.target.value })}
                          placeholder="{msg_id}_{file_name}"
                          className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
                        />
                      </div>
                    )}
                  </div>
                ) : !saveOpts.aiFilterEnabled ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mr-1">
                      单次抓图上限
                    </span>
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-zinc-100/90 dark:bg-[#09090B] border border-zinc-200/80 dark:border-zinc-800">
                      {RANGE_PRESETS.map((preset) => {
                        const active = saveOpts.advRange.trim() === preset.value;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => onUpdateSaveOpts({ advRange: preset.value })}
                            className={`ui-btn-tactile h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Dual-layer deduplication + history ledger bar */}
              <div className="pt-5 border-t border-zinc-100 dark:border-zinc-800/80 space-y-4">
                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  去重机制与历史台账
                </div>

                <div className="flex flex-wrap items-center gap-6 text-xs text-zinc-700 dark:text-zinc-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      id="opt-use-archive"
                      type="checkbox"
                      checked={saveOpts.useArchive}
                      onChange={(e) => onUpdateSaveOpts({ useArchive: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span className="font-medium">启用全局去重数据库</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      id="opt-skip-by-name"
                      type="checkbox"
                      checked={saveOpts.skipExistingByName}
                      onChange={(e) => onUpdateSaveOpts({ skipExistingByName: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span className="font-medium">扫描目录同名文件并自动跳过</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="inline-flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                    <Database className="w-3.5 h-3.5 text-emerald-500" />
                    <span>去重台账</span>
                    <span
                      id="history-count-badge"
                      className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums"
                    >
                      {historyCount} 条
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      id="btn-open-history-file"
                      type="button"
                      onClick={onOpenHistoryFile}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>打开去重文本</span>
                    </button>
                    <button
                      id="btn-manage-history"
                      type="button"
                      onClick={onManageHistory}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>管理去重记录</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Tab 2: X Advanced Scraping & Anti-Ban Settings */
            <div key="advanced" className="ui-view-switch space-y-6">
              {/* 1. Scope, Quality & Size Filter */}
              <div className="space-y-3.5">
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  抓取范围、画质与体积过滤
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="adv-include-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      下载内容范围
                    </label>
                    <SelectField
                      id="adv-include-select"
                      value={saveOpts.advInclude}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) => onUpdateSaveOpts({ advInclude: val })}
                      options={[
                        { value: 'default', label: '按链接页面默认抓取' },
                        { value: 'timeline', label: '全部时间线' },
                        { value: 'tweets', label: '仅推文' },
                        { value: 'media', label: '仅媒体标签页' },
                        { value: 'all', label: '全部栏目' },
                      ]}
                    />
                  </div>

                  <div>
                    <label htmlFor="adv-size-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      画质优先级
                    </label>
                    <SelectField
                      id="adv-size-select"
                      value={saveOpts.advSize}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) => onUpdateSaveOpts({ advSize: val })}
                      options={[
                        { value: 'orig,4096x4096,large,medium,small', label: '原图优先 (orig)' },
                        { value: 'large,medium,small', label: '高清大图 (large)' },
                        { value: 'medium,small', label: '中等尺寸 (medium)' },
                      ]}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      最小文件体积
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advFilesizeMin}
                      onChange={(e) => onUpdateSaveOpts({ advFilesizeMin: e.target.value })}
                      placeholder="例如 50k"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      最大文件体积
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advFilesizeMax}
                      onChange={(e) => onUpdateSaveOpts({ advFilesizeMax: e.target.value })}
                      placeholder="例如 200M"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      自定义 Python 过滤条件
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advCustomFilter}
                      onChange={(e) => onUpdateSaveOpts({ advCustomFilter: e.target.value })}
                      placeholder="例如 favorite_count >= 50"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-1 text-zinc-700 dark:text-zinc-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advQuoted}
                      onChange={(e) => onUpdateSaveOpts({ advQuoted: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>包含引用推文</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advConversations}
                      onChange={(e) => onUpdateSaveOpts({ advConversations: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>抓取完整对话串</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advPinned}
                      onChange={(e) => onUpdateSaveOpts({ advPinned: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>包含置顶推文</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advFilterAds}
                      onChange={(e) => onUpdateSaveOpts({ advFilterAds: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>自动跳过推广广告</span>
                  </label>
                </div>
              </div>

              {/* 2. Naming & Anti-Ban */}
              <div className="space-y-3.5 pt-5 border-t border-zinc-100 dark:border-zinc-800/80">
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  文件命名与防封控限速
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="adv-filename-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      X 文件命名模板
                    </label>
                    <SelectField
                      id="adv-filename-select"
                      value={saveOpts.advFilenameSelect}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) => onUpdateSaveOpts({ advFilenameSelect: val })}
                      options={[
                        { value: '{tweet_id}_{num}.{extension}', label: '推文 ID + 序号' },
                        { value: '{author[name]}_{tweet_id}_{num}.{extension}', label: '作者 + 推文 ID + 序号' },
                        { value: '{date:%Y-%m-%d}_{tweet_id}_{num}.{extension}', label: '日期 + 推文 ID + 序号' },
                        { value: 'custom', label: '自定义模板' },
                      ]}
                    />
                  </div>

                  {saveOpts.advFilenameSelect === 'custom' && (
                    <div>
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                        自定义文件名模板
                      </label>
                      <input
                        type="text"
                        value={saveOpts.advFilenameCustom}
                        onChange={(e) => onUpdateSaveOpts({ advFilenameCustom: e.target.value })}
                        placeholder="{tweet_id}_{num}.{extension}"
                        className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      媒体序号范围
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advRange}
                      onChange={(e) => onUpdateSaveOpts({ advRange: e.target.value })}
                      placeholder="例如 1-200"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      连续跳过即停止数量
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={saveOpts.advAbortAfter}
                      onChange={(e) => onUpdateSaveOpts({ advAbortAfter: e.target.value })}
                      placeholder="0 表示不限制"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      请求间隔秒数
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advSleepRequest}
                      onChange={(e) => onUpdateSaveOpts({ advSleepRequest: e.target.value })}
                      placeholder="如 1.5"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      文件下载间隔秒数
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advSleep}
                      onChange={(e) => onUpdateSaveOpts({ advSleep: e.target.value })}
                      placeholder="如 0.5-1.5"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      下载速率上限
                    </label>
                    <input
                      type="text"
                      value={saveOpts.advRateLimit}
                      onChange={(e) => onUpdateSaveOpts({ advRateLimit: e.target.value })}
                      placeholder="如 5M"
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
                    />
                  </div>

                  <div>
                    <label htmlFor="adv-ratelimit-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      遇到 X 限流时处理策略
                    </label>
                    <SelectField
                      id="adv-ratelimit-select"
                      value={saveOpts.advRatelimitStrategy}
                      fullWidth
                      tone="soft"
                      textSize="xs"
                      onChange={(val) =>
                        onUpdateSaveOpts({
                          advRatelimitStrategy: val as SaveOptionsState['advRatelimitStrategy'],
                        })
                      }
                      options={[
                        { value: 'wait', label: '自动等待恢复后继续' },
                        { value: 'abort', label: '立即停止当前任务' },
                      ]}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-1 text-zinc-700 dark:text-zinc-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advSyncMtime}
                      onChange={(e) => onUpdateSaveOpts({ advSyncMtime: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>将文件修改时间同步为发帖时间</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advWindowsFilenames}
                      onChange={(e) => onUpdateSaveOpts({ advWindowsFilenames: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-blue-500"
                    />
                    <span>强制清洗 Windows 非法文件名字符</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveOpts.advNoSkip}
                      onChange={(e) => onUpdateSaveOpts({ advNoSkip: e.target.checked })}
                      className="rounded border-zinc-300 dark:border-zinc-600 accent-rose-600"
                    />
                    <span className="text-rose-600 dark:text-rose-400">强制重新下载</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 border-t border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-[#0D0D10] flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate font-mono">
            {saveOpts.outputDir || './downloads'} · 去重{saveOpts.useArchive ? '已开' : '已关'}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-tactile h-8 px-4 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 cursor-pointer shrink-0 shadow-xs"
          >
            完成
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  );
};
