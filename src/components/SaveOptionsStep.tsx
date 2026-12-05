import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  SlidersHorizontal,
} from 'lucide-react';
import type { Platform, SaveOptionsState } from '../types/console';

interface SaveOptionsStepProps {
  activePlatform: Platform;
  saveOpts: SaveOptionsState;
  onUpdateSaveOpts: (patch: Partial<SaveOptionsState>) => void;
  onAdvMediaTypeChanged: (mediaType: SaveOptionsState['advMediaType']) => void;
  onAdvVideosChanged: (checked: boolean) => void;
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

export const SaveOptionsStep: React.FC<SaveOptionsStepProps> = ({
  activePlatform,
  saveOpts,
  onUpdateSaveOpts,
  onAdvMediaTypeChanged,
  onAdvVideosChanged,
  onPickFolder,
  onOpenFolder,
  onViewDownloads,
  historyCount,
  onOpenHistoryFile,
  onManageHistory,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold flex items-center justify-center shrink-0">
            2
          </span>
          <div>
            <h2 className="text-sm sm:text-base font-bold">设置保存目录、去重与高级选项</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              全局 SQLite + 文本去重与同名文件扫描双保险，避免重复下载浪费流量
            </p>
          </div>
        </div>
      </div>

      {/* Output Directory Row */}
      <div>
        <label htmlFor="output-dir" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
          保存目录路径
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="output-dir"
            type="text"
            value={saveOpts.outputDir}
            onChange={(e) => onUpdateSaveOpts({ outputDir: e.target.value })}
            placeholder="./downloads"
            className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <button
            id="btn-pick-folder"
            type="button"
            onClick={onPickFolder}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <FolderSearch className="w-3.5 h-3.5" />
            <span>选择文件夹</span>
          </button>
          <button
            id="btn-open-folder"
            type="button"
            onClick={onOpenFolder}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>打开目录</span>
          </button>
          <button
            id="btn-view-downloads"
            type="button"
            onClick={onViewDownloads}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>浏览已下载</span>
          </button>
        </div>
      </div>

      {/* Folder organization + Caption mode */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label htmlFor="folder-mode" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
            目录归类方式
          </label>
          <select
            id="folder-mode"
            value={saveOpts.folderMode}
            onChange={(e) => onUpdateSaveOpts({ folderMode: e.target.value as SaveOptionsState['folderMode'] })}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
          >
            <option value="flat">全部保存至同一目录</option>
            <option value="author">
              {activePlatform === 'telegram' ? '按群组 / 频道分目录保存' : '按推文作者分目录保存'}
            </option>
          </select>
        </div>

        <div>
          <label htmlFor="caption-mode" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
            配文与元数据保存
          </label>
          <select
            id="caption-mode"
            value={saveOpts.captionMode}
            onChange={(e) => onUpdateSaveOpts({ captionMode: e.target.value as SaveOptionsState['captionMode'] })}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
          >
            <option value="none">仅保存图片和视频文件</option>
            <option value="txt">媒体 + 说明文本 (.txt)</option>
            <option value="json">媒体 + 完整元数据 (.json)</option>
          </select>
        </div>
      </div>

      {/* Telegram filename OR X download range presets */}
      {activePlatform === 'telegram' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="tg-filename-select" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Telegram 文件命名格式
            </label>
            <select
              id="tg-filename-select"
              value={saveOpts.tgFilenameSelect}
              onChange={(e) => onUpdateSaveOpts({ tgFilenameSelect: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
            >
              <option value="{msg_id}_{file_name}">消息 ID + 原文件名</option>
              <option value="{date}_{msg_id}_{file_name}">日期 + 消息 ID + 原文件名</option>
              <option value="{chat}_{msg_id}_{file_name}">群名 + 消息 ID + 原文件名</option>
              <option value="custom">自定义命名模板</option>
            </select>
          </div>
          {saveOpts.tgFilenameSelect === 'custom' && (
            <div>
              <label htmlFor="tg-filename-custom" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                自定义模板占位符
              </label>
              <input
                id="tg-filename-custom"
                type="text"
                value={saveOpts.tgFilenameCustom}
                onChange={(e) => onUpdateSaveOpts({ tgFilenameCustom: e.target.value })}
                placeholder="{msg_id}_{file_name}"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-mono"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 mr-1">
            单次最大抓图上限：
          </span>
          {RANGE_PRESETS.map((preset) => {
            const active = saveOpts.advRange.trim() === preset.value;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onUpdateSaveOpts({ advRange: preset.value })}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 dark:bg-white border-slate-900 dark:border-white text-white dark:text-slate-900'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Dual-layer deduplication + history ledger bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              id="opt-use-archive"
              type="checkbox"
              checked={saveOpts.useArchive}
              onChange={(e) => onUpdateSaveOpts({ useArchive: e.target.checked })}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span className="font-medium">启用全局去重数据库（跳过历史已下载记录）</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              id="opt-skip-by-name"
              type="checkbox"
              checked={saveOpts.skipExistingByName}
              onChange={(e) => onUpdateSaveOpts({ skipExistingByName: e.target.checked })}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span className="font-medium">扫描目录同名文件并自动跳过（忽略扩展名差异）</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/70">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Database className="w-3.5 h-3.5 text-emerald-500" />
            <span>全局去重台账（SQLite + 文本同步）：</span>
            <span
              id="history-count-badge"
              className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-semibold tabular-nums"
            >
              {historyCount} 条记录
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              id="btn-open-history-file"
              type="button"
              onClick={onOpenHistoryFile}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <FileText className="w-3 h-3" />
              <span>打开去重文本</span>
            </button>
            <button
              id="btn-manage-history"
              type="button"
              onClick={onManageHistory}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <span>管理去重记录</span>
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Options (X-focused) */}
      {activePlatform === 'x' && (
        <div>
          <button
            id="btn-toggle-advanced"
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>展开更多高级筛选与防封控设置</span>
          </button>

          {showAdvanced && (
            <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-4 text-xs">
              {/* 1. X Content Scope */}
              <div className="space-y-2.5">
                <h3 className="font-bold text-slate-800 dark:text-slate-100">1. X 内容范围</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium mb-1">转发推文</label>
                    <select
                      value={saveOpts.advRetweets}
                      onChange={(e) =>
                        onUpdateSaveOpts({ advRetweets: e.target.value as SaveOptionsState['advRetweets'] })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="false">不包含转发</option>
                      <option value="true">包含转发</option>
                      <option value="original">提取原推文</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">回复推文</label>
                    <select
                      value={saveOpts.advReplies}
                      onChange={(e) =>
                        onUpdateSaveOpts({ advReplies: e.target.value as SaveOptionsState['advReplies'] })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="false">不包含回复</option>
                      <option value="true">包含回复</option>
                      <option value="self">仅作者自回复</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">下载内容范围</label>
                    <select
                      value={saveOpts.advInclude}
                      onChange={(e) => onUpdateSaveOpts({ advInclude: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="default">按链接页面默认抓取</option>
                      <option value="timeline">全部时间线</option>
                      <option value="tweets">仅推文</option>
                      <option value="media">仅媒体标签页</option>
                      <option value="all">全部栏目</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">画质优先级</label>
                    <select
                      value={saveOpts.advSize}
                      onChange={(e) => onUpdateSaveOpts({ advSize: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="orig,4096x4096,large,medium,small">原图优先 (orig)</option>
                      <option value="large,medium,small">高清大图 (large)</option>
                      <option value="medium,small">中等尺寸 (medium)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      id="adv-videos"
                      type="checkbox"
                      checked={saveOpts.advVideos}
                      onChange={(e) => onAdvVideosChanged(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>允许下载视频</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advQuoted}
                      onChange={(e) => onUpdateSaveOpts({ advQuoted: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>包含引用推文</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advConversations}
                      onChange={(e) => onUpdateSaveOpts({ advConversations: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>抓取完整对话串</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advPinned}
                      onChange={(e) => onUpdateSaveOpts({ advPinned: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>包含置顶推文</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advFilterAds}
                      onChange={(e) => onUpdateSaveOpts({ advFilterAds: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>自动跳过推广广告</span>
                  </label>
                </div>
              </div>

              {/* 2. Media file filter */}
              <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="font-bold text-slate-800 dark:text-slate-100">2. 媒体文件过滤</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="adv-media-type" className="block text-[11px] font-medium mb-1">
                      媒体格式过滤
                    </label>
                    <select
                      id="adv-media-type"
                      value={saveOpts.advMediaType}
                      onChange={(e) =>
                        onAdvMediaTypeChanged(e.target.value as SaveOptionsState['advMediaType'])
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="all">不限 (图片与视频均可)</option>
                      <option value="images">仅保存图片文件</option>
                      <option value="videos">仅保存视频文件</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">最小文件体积</label>
                    <input
                      type="text"
                      value={saveOpts.advFilesizeMin}
                      onChange={(e) => onUpdateSaveOpts({ advFilesizeMin: e.target.value })}
                      placeholder="例如 50k"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">最大文件体积</label>
                    <input
                      type="text"
                      value={saveOpts.advFilesizeMax}
                      onChange={(e) => onUpdateSaveOpts({ advFilesizeMax: e.target.value })}
                      placeholder="例如 200M"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">自定义 Python 过滤条件</label>
                    <input
                      type="text"
                      value={saveOpts.advCustomFilter}
                      onChange={(e) => onUpdateSaveOpts({ advCustomFilter: e.target.value })}
                      placeholder="例如 favorite_count >= 50"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Naming & Anti-Ban */}
              <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="font-bold text-slate-800 dark:text-slate-100">3. 文件命名与防封控限速</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium mb-1">X 文件命名模板</label>
                    <select
                      value={saveOpts.advFilenameSelect}
                      onChange={(e) => onUpdateSaveOpts({ advFilenameSelect: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="{tweet_id}_{num}.{extension}">推文 ID + 序号 (推荐)</option>
                      <option value="{author[name]}_{tweet_id}_{num}.{extension}">作者 + 推文 ID + 序号</option>
                      <option value="{date:%Y-%m-%d}_{tweet_id}_{num}.{extension}">日期 + 推文 ID + 序号</option>
                      <option value="custom">自定义模板</option>
                    </select>
                  </div>

                  {saveOpts.advFilenameSelect === 'custom' && (
                    <div>
                      <label className="block text-[11px] font-medium mb-1">自定义文件名模板</label>
                      <input
                        type="text"
                        value={saveOpts.advFilenameCustom}
                        onChange={(e) => onUpdateSaveOpts({ advFilenameCustom: e.target.value })}
                        placeholder="{tweet_id}_{num}.{extension}"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-medium mb-1">媒体序号范围</label>
                    <input
                      type="text"
                      value={saveOpts.advRange}
                      onChange={(e) => onUpdateSaveOpts({ advRange: e.target.value })}
                      placeholder="例如 1-200"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">连续跳过即自动停止数量</label>
                    <input
                      type="number"
                      min={0}
                      value={saveOpts.advAbortAfter}
                      onChange={(e) => onUpdateSaveOpts({ advAbortAfter: e.target.value })}
                      placeholder="0 表示不限制"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">请求间隔秒数</label>
                    <input
                      type="text"
                      value={saveOpts.advSleepRequest}
                      onChange={(e) => onUpdateSaveOpts({ advSleepRequest: e.target.value })}
                      placeholder="如 1.5"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">文件下载间隔秒数</label>
                    <input
                      type="text"
                      value={saveOpts.advSleep}
                      onChange={(e) => onUpdateSaveOpts({ advSleep: e.target.value })}
                      placeholder="如 0.5-1.5"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">下载速率上限</label>
                    <input
                      type="text"
                      value={saveOpts.advRateLimit}
                      onChange={(e) => onUpdateSaveOpts({ advRateLimit: e.target.value })}
                      placeholder="如 5M"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1">遇到 X 限流时处理策略</label>
                    <select
                      value={saveOpts.advRatelimitStrategy}
                      onChange={(e) =>
                        onUpdateSaveOpts({
                          advRatelimitStrategy: e.target.value as SaveOptionsState['advRatelimitStrategy'],
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="wait">自动等待恢复后继续</option>
                      <option value="abort">立即停止当前任务</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advSyncMtime}
                      onChange={(e) => onUpdateSaveOpts({ advSyncMtime: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>将文件修改时间同步为发帖时间</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advWindowsFilenames}
                      onChange={(e) => onUpdateSaveOpts({ advWindowsFilenames: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>强制清洗 Windows 非法文件名字符</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveOpts.advNoSkip}
                      onChange={(e) => onUpdateSaveOpts({ advNoSkip: e.target.checked })}
                      className="rounded border-slate-300 text-rose-600"
                    />
                    <span className="text-rose-600 dark:text-rose-400">强制重新下载（临时忽略去重跳过）</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
