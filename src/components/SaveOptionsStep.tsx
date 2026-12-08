import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Database,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Platform, SaveOptionsState } from '../types/console';
import { CollapsibleBody } from './CollapsibleBody';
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
      className="ui-enter ui-section-card rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1C1B19] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
        <button
          type="button"
          onClick={onPickFolder}
          title={`当前保存目录：${saveOpts.outputDir || './downloads'}（点击更换）`}
          className="inline-flex items-center gap-1.5 text-stone-700 dark:text-stone-200 hover:text-[#C96442] dark:hover:text-[#D97757] min-w-0 cursor-pointer transition-colors"
        >
          <Folder className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757] shrink-0" />
          <span className="text-stone-400 dark:text-stone-500 shrink-0">保存目录</span>
          <span className="font-mono font-medium truncate max-w-[160px] sm:max-w-[240px]">
            {saveOpts.outputDir || './downloads'}
          </span>
        </button>

        <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={onOpenDrawer}
          className="text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 whitespace-nowrap cursor-pointer transition-colors"
        >
          {folderLabel}
        </button>

        <span className="text-stone-200 dark:text-stone-800 select-none" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={onManageHistory}
          className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 whitespace-nowrap cursor-pointer transition-colors"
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
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>打开目录</span>
        </button>

        <button
          id="btn-view-downloads-header"
          type="button"
          onClick={onViewDownloads}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-[#C96442]/35 bg-[#C96442]/8 text-[#B55535] hover:bg-[#C96442]/14 dark:border-[#D97757]/40 dark:bg-[#D97757]/12 dark:text-[#F0A88D] dark:hover:bg-[#D97757]/20 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImageIcon className="w-3.5 h-3.5" />
          <span>浏览已下载</span>
        </button>

        <button
          id="btn-open-save-drawer"
          type="button"
          onClick={onOpenDrawer}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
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
  const [showAdvanced, setShowAdvanced] = useState(false);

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

  if (!open) return null;

  return createPortal(
    <div
      id="save-options-drawer-backdrop"
      className="ui-modal-backdrop fixed inset-0 z-50 flex justify-end bg-stone-950/45 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        id="save-options-section"
        role="dialog"
        aria-modal="true"
        aria-label="保存目录、去重与高级选项"
        className="ui-drawer-right w-full max-w-2xl h-full bg-white dark:bg-[#1C1B19] border-l border-stone-200 dark:border-stone-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
              保存目录、去重与高级选项
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
              修改后立即自动保存，不影响当前主界面操作流
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭保存与高级设置"
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto ui-scroll px-5 py-5 space-y-6 text-xs">
          {/* Output Directory Row */}
          <div className="space-y-4">
            <div>
              <label
                htmlFor="output-dir"
                className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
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
                  className="flex-1 min-w-[200px] h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] focus:bg-white dark:focus:bg-[#161513] transition-colors"
                />
                <button
                  id="btn-pick-folder"
                  type="button"
                  onClick={onPickFolder}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  <span>选择</span>
                </button>
                <button
                  id="btn-open-folder"
                  type="button"
                  onClick={onOpenFolder}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>打开</span>
                </button>
                <button
                  id="btn-view-downloads"
                  type="button"
                  onClick={onViewDownloads}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-[#C96442]/35 bg-[#C96442]/8 text-[#B55535] hover:bg-[#C96442]/14 dark:border-[#D97757]/40 dark:bg-[#D97757]/12 dark:text-[#F0A88D] dark:hover:bg-[#D97757]/20 whitespace-nowrap shrink-0 cursor-pointer"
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
                  className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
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
                  className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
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
                    className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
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
                      className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
                    >
                      自定义模板占位符
                    </label>
                    <input
                      id="tg-filename-custom"
                      type="text"
                      value={saveOpts.tgFilenameCustom}
                      onChange={(e) => onUpdateSaveOpts({ tgFilenameCustom: e.target.value })}
                      placeholder="{msg_id}_{file_name}"
                      className="w-full h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] transition-colors"
                    />
                  </div>
                )}
              </div>
            ) : !saveOpts.aiFilterEnabled ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-medium text-stone-600 dark:text-stone-400 mr-1">
                  单次抓图上限
                </span>
                {RANGE_PRESETS.map((preset) => {
                  const active = saveOpts.advRange.trim() === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onUpdateSaveOpts({ advRange: preset.value })}
                      className={`ui-btn-tactile h-7 px-2.5 rounded-md text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
                          : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:border-stone-300 dark:hover:border-stone-600'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Dual-layer deduplication + history ledger bar */}
          <div className="pt-5 border-t border-stone-100 dark:border-stone-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-5 text-xs text-stone-700 dark:text-stone-300">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="opt-use-archive"
                    type="checkbox"
                    checked={saveOpts.useArchive}
                    onChange={(e) => onUpdateSaveOpts({ useArchive: e.target.checked })}
                    className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                  />
                  <span className="font-medium">启用全局去重数据库</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    id="opt-skip-by-name"
                    type="checkbox"
                    checked={saveOpts.skipExistingByName}
                    onChange={(e) => onUpdateSaveOpts({ skipExistingByName: e.target.checked })}
                    className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                  />
                  <span className="font-medium">扫描目录同名文件并自动跳过</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="inline-flex items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400">
                <Database className="w-3.5 h-3.5 text-emerald-500" />
                <span>去重台账</span>
                <span
                  id="history-count-badge"
                  className="font-mono font-medium text-stone-800 dark:text-stone-200 tabular-nums"
                >
                  {historyCount} 条
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  id="btn-open-history-file"
                  type="button"
                  onClick={onOpenHistoryFile}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>打开去重文本</span>
                </button>
                <button
                  id="btn-manage-history"
                  type="button"
                  onClick={onManageHistory}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>管理去重记录</span>
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Advanced Options (X-focused) */}
          {activePlatform === 'x' && (
            <div className="pt-5 border-t border-stone-100 dark:border-stone-800">
              <button
                id="btn-toggle-advanced"
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="ui-btn-tactile inline-flex items-center gap-1.5 text-xs font-medium text-stone-700 dark:text-stone-300 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
              >
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    showAdvanced ? 'rotate-0' : '-rotate-90'
                  }`}
                />
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>高级筛选与防封控设置</span>
              </button>

              <CollapsibleBody open={showAdvanced} className="pt-4">
                <div className="pt-4 border-t border-stone-100 dark:border-stone-800/80 space-y-5 text-xs">
                  {/* 1. Scope, Quality & Size Filter */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      抓取范围、画质与体积过滤
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="adv-include-select" className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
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
                        <label htmlFor="adv-size-select" className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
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
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          最小文件体积
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advFilesizeMin}
                          onChange={(e) => onUpdateSaveOpts({ advFilesizeMin: e.target.value })}
                          placeholder="例如 50k"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          最大文件体积
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advFilesizeMax}
                          onChange={(e) => onUpdateSaveOpts({ advFilesizeMax: e.target.value })}
                          placeholder="例如 200M"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          自定义 Python 过滤条件
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advCustomFilter}
                          onChange={(e) => onUpdateSaveOpts({ advCustomFilter: e.target.value })}
                          placeholder="例如 favorite_count >= 50"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-5 pt-1 text-stone-700 dark:text-stone-300">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advQuoted}
                          onChange={(e) => onUpdateSaveOpts({ advQuoted: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>包含引用推文</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advConversations}
                          onChange={(e) => onUpdateSaveOpts({ advConversations: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>抓取完整对话串</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advPinned}
                          onChange={(e) => onUpdateSaveOpts({ advPinned: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>包含置顶推文</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advFilterAds}
                          onChange={(e) => onUpdateSaveOpts({ advFilterAds: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>自动跳过推广广告</span>
                      </label>
                    </div>
                  </div>

                  {/* 2. Naming & Anti-Ban */}
                  <div className="space-y-3 pt-4 border-t border-stone-100 dark:border-stone-800/80">
                    <h3 className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      文件命名与防封控限速
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="adv-filename-select" className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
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
                          <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                            自定义文件名模板
                          </label>
                          <input
                            type="text"
                            value={saveOpts.advFilenameCustom}
                            onChange={(e) => onUpdateSaveOpts({ advFilenameCustom: e.target.value })}
                            placeholder="{tweet_id}_{num}.{extension}"
                            className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          媒体序号范围
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advRange}
                          onChange={(e) => onUpdateSaveOpts({ advRange: e.target.value })}
                          placeholder="例如 1-200"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs font-mono text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          连续跳过即停止数量
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={saveOpts.advAbortAfter}
                          onChange={(e) => onUpdateSaveOpts({ advAbortAfter: e.target.value })}
                          placeholder="0 表示不限制"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          请求间隔秒数
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advSleepRequest}
                          onChange={(e) => onUpdateSaveOpts({ advSleepRequest: e.target.value })}
                          placeholder="如 1.5"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          文件下载间隔秒数
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advSleep}
                          onChange={(e) => onUpdateSaveOpts({ advSleep: e.target.value })}
                          placeholder="如 0.5-1.5"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                          下载速率上限
                        </label>
                        <input
                          type="text"
                          value={saveOpts.advRateLimit}
                          onChange={(e) => onUpdateSaveOpts({ advRateLimit: e.target.value })}
                          placeholder="如 5M"
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
                        />
                      </div>

                      <div>
                        <label htmlFor="adv-ratelimit-select" className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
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

                    <div className="flex flex-wrap items-center gap-5 pt-1 text-stone-700 dark:text-stone-300">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advSyncMtime}
                          onChange={(e) => onUpdateSaveOpts({ advSyncMtime: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>将文件修改时间同步为发帖时间</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advWindowsFilenames}
                          onChange={(e) => onUpdateSaveOpts({ advWindowsFilenames: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
                        />
                        <span>强制清洗 Windows 非法文件名字符</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveOpts.advNoSkip}
                          onChange={(e) => onUpdateSaveOpts({ advNoSkip: e.target.checked })}
                          className="rounded border-stone-300 dark:border-stone-600 accent-rose-600"
                        />
                        <span className="text-rose-600 dark:text-rose-400">强制重新下载</span>
                      </label>
                    </div>
                  </div>
                </div>
              </CollapsibleBody>
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        <div className="px-5 py-3 border-t border-stone-200 dark:border-stone-800 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-tactile h-8 px-4 rounded-lg text-xs font-medium bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white cursor-pointer"
          >
            完成
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  );
};
