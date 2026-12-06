import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { DownloadedFileItem } from '../../types/console';
import { formatBytes } from '../../utils/xQuery';

interface DownloadsModalProps {
  open: boolean;
  outputDir: string;
  onClose: () => void;
}

export const DownloadsModal: React.FC<DownloadsModalProps> = ({ open, outputDir, onClose }) => {
  const [files, setFiles] = useState<DownloadedFileItem[]>([]);
  const [resolvedDir, setResolvedDir] = useState('');
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [textPreview, setTextPreview] = useState('');
  const [textLoading, setTextLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [armedDeletePath, setArmedDeletePath] = useState('');

  const refreshList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.listDownloads(outputDir);
      const list = res.files || [];
      setFiles(list);
      setResolvedDir(res.dir || res.root || outputDir);
      setSelectedIdx((prev) => {
        if (list.length === 0) return -1;
        if (prev >= 0 && prev < list.length) return prev;
        return 0;
      });
    } catch (err) {
      setError(formatApiError(err, '加载已下载文件失败'));
    } finally {
      setLoading(false);
    }
  }, [outputDir]);

  useEffect(() => {
    if (!open) return;
    setArmedDeletePath('');
    refreshList();
  }, [open, refreshList]);

  const currentFile = selectedIdx >= 0 && selectedIdx < files.length ? files[selectedIdx] : null;

  useEffect(() => {
    if (!open || !currentFile) {
      setTextPreview('');
      return;
    }
    if (currentFile.kind === 'text' || currentFile.kind === 'json') {
      setTextLoading(true);
      consoleApi
        .previewDownloadFile(currentFile.relPath, outputDir)
        .then((res) => setTextPreview(res.content || ''))
        .catch((err) => setTextPreview(formatApiError(err, '读取文件内容失败')))
        .finally(() => setTextLoading(false));
    } else {
      setTextPreview('');
    }
  }, [open, currentFile, outputDir]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (files.length === 0) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSelectedIdx((i) => (i > 0 ? i - 1 : files.length - 1));
        setArmedDeletePath('');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % files.length);
        setArmedDeletePath('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, files.length]);

  if (!open) return null;

  const mediaUrl = currentFile
    ? `/api/downloads/file?path=${encodeURIComponent(currentFile.relPath)}&dir=${encodeURIComponent(outputDir)}`
    : '';

  const handleReveal = async () => {
    if (!currentFile) return;
    try {
      await consoleApi.revealDownloadFile(currentFile.relPath, outputDir);
    } catch (err) {
      setError(formatApiError(err, '定位文件失败'));
    }
  };

  const handleDelete = async (relPath: string) => {
    if (armedDeletePath !== relPath) {
      setArmedDeletePath(relPath);
      return;
    }
    try {
      await consoleApi.deleteDownloadFile(relPath, outputDir);
      setArmedDeletePath('');
      await refreshList();
    } catch (err) {
      setError(formatApiError(err, '删除文件失败'));
    }
  };

  return (
    <div
      id="downloads-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[85vh] rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold tracking-tight text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#C96442] dark:text-[#D97757]" />
              <span>已下载媒体浏览器 ({files.length})</span>
            </h3>
            <p className="text-[11px] font-mono text-stone-400 dark:text-stone-500 truncate mt-0.5">
              {resolvedDir}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={refreshList}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700/80 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900">
            {error}
          </div>
        )}

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          {/* File list */}
          <div className="ui-scroll md:col-span-4 border-b md:border-b-0 md:border-r border-stone-200 dark:border-stone-800 overflow-y-auto p-2 space-y-1">
            {loading && files.length === 0 ? (
              <div className="p-6 text-center text-xs text-stone-400">正在扫描目录...</div>
            ) : files.length === 0 ? (
              <div className="p-6 text-center text-xs text-stone-400">当前目录暂无已下载文件。</div>
            ) : (
              files.map((f, idx) => {
                const active = idx === selectedIdx;
                return (
                  <button
                    key={f.relPath}
                    type="button"
                    onClick={() => {
                      setSelectedIdx(idx);
                      setArmedDeletePath('');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#C96442] dark:bg-[#D97757] text-white'
                        : 'hover:bg-stone-100 dark:hover:bg-stone-800/70 text-stone-700 dark:text-stone-200'
                    }`}
                  >
                    {f.kind === 'video' ? (
                      <Film className="w-4 h-4 shrink-0" />
                    ) : f.kind === 'image' ? (
                      <ImageIcon className="w-4 h-4 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{f.name}</div>
                      <div
                        className={`text-[11px] font-mono truncate ${
                          active ? 'text-white/80' : 'text-stone-400 dark:text-stone-500'
                        }`}
                      >
                        {formatBytes(f.size)} · {f.relPath}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Preview pane */}
          <div className="md:col-span-8 flex flex-col min-h-0 bg-stone-50/70 dark:bg-[#161513]">
            {currentFile ? (
              <>
                <div className="ui-scroll flex-1 min-h-0 flex items-center justify-center p-4 overflow-auto">
                  {currentFile.kind === 'image' ? (
                    <img
                      src={mediaUrl}
                      alt={currentFile.name}
                      className="max-w-full max-h-full rounded-lg object-contain shadow-sm"
                    />
                  ) : currentFile.kind === 'video' ? (
                    <video
                      key={mediaUrl}
                      src={mediaUrl}
                      controls
                      className="max-w-full max-h-full rounded-lg shadow-sm"
                    />
                  ) : (
                    <pre className="ui-scroll w-full h-full overflow-auto p-4 rounded-lg bg-white dark:bg-[#1C1B19] border border-stone-200 dark:border-stone-800 text-xs font-mono text-stone-800 dark:text-stone-200 whitespace-pre-wrap">
                      {textLoading ? '正在加载文本...' : textPreview || '（空白文件）'}
                    </pre>
                  )}
                </div>

                <div className="px-4 py-3 border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={files.length <= 1}
                      onClick={() => {
                        setSelectedIdx((i) => (i > 0 ? i - 1 : files.length - 1));
                        setArmedDeletePath('');
                      }}
                      className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700/80 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-40 cursor-pointer transition-colors"
                      title="上一个 (←)"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-mono text-xs px-2 text-stone-600 dark:text-stone-400 tabular-nums">
                      {selectedIdx + 1} / {files.length}
                    </span>
                    <button
                      type="button"
                      disabled={files.length <= 1}
                      onClick={() => {
                        setSelectedIdx((i) => (i + 1) % files.length);
                        setArmedDeletePath('');
                      }}
                      className="p-1.5 rounded-lg border border-stone-200 dark:border-stone-700/80 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-40 cursor-pointer transition-colors"
                      title="下一个 (→)"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleReveal}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>在文件夹定位</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(currentFile.relPath)}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg font-medium transition-colors cursor-pointer ${
                        armedDeletePath === currentFile.relPath
                          ? 'bg-rose-600 text-white'
                          : 'border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {armedDeletePath === currentFile.relPath ? '再次点击确认删除' : '删除文件'}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-stone-400">
                在左侧选择文件即可在此预览
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
