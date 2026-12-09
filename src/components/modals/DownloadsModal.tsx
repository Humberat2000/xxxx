import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { AiFilterCounts, DownloadedFileItem } from '../../types/console';
import { extractTweetIdFromText, formatBytes, openExternalSafe } from '../../utils/xQuery';
import { SelectField } from '../SelectField';

interface DownloadsModalProps {
  open: boolean;
  outputDir: string;
  onClose: () => void;
  onOpenUrl?: (url: string) => void;
  onLedgerSynced?: (info: { historyTotal?: number; counts?: AiFilterCounts }) => void;
}

type KindFilter = 'all' | 'image' | 'video' | 'text' | 'json' | 'other';
type SortMode = 'mtime_desc' | 'mtime_asc' | 'size_desc' | 'name_asc';
type ViewMode = 'list' | 'grid';

function getTopFolder(relPath: string): string {
  const parts = String(relPath || '').split('/').filter(Boolean);
  return parts.length > 1 ? parts[0] : '(根目录)';
}

function getAllFolderAncestors(relPath: string): string[] {
  const parts = String(relPath || '').split('/').filter(Boolean);
  if (parts.length <= 1) return ['(根目录)'];
  const out: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

export const DownloadsModal: React.FC<DownloadsModalProps> = ({ open, outputDir, onClose, onOpenUrl, onLedgerSynced }) => {
  const openTargetUrl = onOpenUrl || openExternalSafe;
  const [files, setFiles] = useState<DownloadedFileItem[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [resolvedDir, setResolvedDir] = useState('');
  const [selectedPath, setSelectedPath] = useState('');
  const [checkedPaths, setCheckedPaths] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [sortBy, setSortBy] = useState<SortMode>('mtime_desc');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [textPreview, setTextPreview] = useState('');
  const [textLoading, setTextLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [armedDeletePath, setArmedDeletePath] = useState('');
  const [armedBatchDelete, setArmedBatchDelete] = useState(false);

  const listPaneRef = useRef<HTMLDivElement>(null);

  const refreshList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.listDownloads(outputDir);
      const list = res.files || [];
      setFiles(list);
      const folderSet = new Set<string>();
      if (Array.isArray(res.folders)) {
        res.folders.forEach((f) => {
          const clean = String(f || '').trim();
          if (clean) folderSet.add(clean);
        });
      }
      list.forEach((f) => {
        getAllFolderAncestors(f.relPath).forEach((anc) => folderSet.add(anc));
      });
      setFolders(Array.from(folderSet));
      setResolvedDir(res.dir || res.root || outputDir);
      const validPaths = new Set(list.map((f) => f.relPath));
      setCheckedPaths((prev) => prev.filter((p) => validPaths.has(p)));
      setSelectedPath((prev) => {
        if (prev && validPaths.has(prev)) return prev;
        return list[0]?.relPath || '';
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
    setArmedBatchDelete(false);
    setNotice('');
    refreshList();
  }, [open, refreshList]);

  const visibleFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = files.filter((f) => {
      if (kindFilter !== 'all' && f.kind !== kindFilter) return false;
      if (selectedFolder !== 'all') {
        if (selectedFolder === '(根目录)') {
          if (f.relPath.includes('/')) return false;
        } else if (f.relPath !== selectedFolder && !f.relPath.startsWith(`${selectedFolder}/`)) {
          return false;
        }
      }
      if (q && !f.name.toLowerCase().includes(q) && !f.relPath.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'mtime_asc') return (a.mtimeMs || 0) - (b.mtimeMs || 0);
      if (sortBy === 'size_desc') return b.size - a.size;
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name, 'zh-CN');
      return (b.mtimeMs || 0) - (a.mtimeMs || 0);
    });
    return sorted;
  }, [files, query, kindFilter, selectedFolder, sortBy]);

  useEffect(() => {
    if (!open) return;
    if (visibleFiles.length === 0) {
      if (selectedPath) setSelectedPath('');
      return;
    }
    if (!visibleFiles.some((f) => f.relPath === selectedPath)) {
      setSelectedPath(visibleFiles[0].relPath);
    }
  }, [open, visibleFiles, selectedPath]);

  const selectedIdx = useMemo(
    () => visibleFiles.findIndex((f) => f.relPath === selectedPath),
    [visibleFiles, selectedPath],
  );
  const currentFile = selectedIdx >= 0 ? visibleFiles[selectedIdx] : null;
  const currentTweetId = useMemo(
    () =>
      currentFile
        ? extractTweetIdFromText(currentFile.name) || extractTweetIdFromText(currentFile.relPath)
        : '',
    [currentFile],
  );
  const checkedSet = useMemo(() => new Set(checkedPaths), [checkedPaths]);
  const allVisibleChecked =
    visibleFiles.length > 0 && visibleFiles.every((f) => checkedSet.has(f.relPath));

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

  // Keep keyboard-selected item scrolled into view
  useEffect(() => {
    if (!open || selectedIdx < 0 || !listPaneRef.current) return;
    const el = listPaneRef.current.querySelector<HTMLElement>(
      `[data-download-idx="${selectedIdx}"]`,
    );
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, selectedIdx, viewMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (visibleFiles.length === 0) return;

      const cur = visibleFiles.findIndex((f) => f.relPath === selectedPath);
      const baseIdx = cur >= 0 ? cur : 0;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIdx = baseIdx > 0 ? baseIdx - 1 : visibleFiles.length - 1;
        setSelectedPath(visibleFiles[nextIdx].relPath);
        setArmedDeletePath('');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextIdx = (baseIdx + 1) % visibleFiles.length;
        setSelectedPath(visibleFiles[nextIdx].relPath);
        setArmedDeletePath('');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextIdx =
          viewMode === 'grid' && visibleFiles.length > 2
            ? baseIdx - 2 >= 0
              ? baseIdx - 2
              : baseIdx
            : baseIdx > 0
              ? baseIdx - 1
              : visibleFiles.length - 1;
        setSelectedPath(visibleFiles[nextIdx].relPath);
        setArmedDeletePath('');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx =
          viewMode === 'grid' && visibleFiles.length > 2
            ? baseIdx + 2 < visibleFiles.length
              ? baseIdx + 2
              : baseIdx
            : (baseIdx + 1) % visibleFiles.length;
        setSelectedPath(visibleFiles[nextIdx].relPath);
        setArmedDeletePath('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, visibleFiles, selectedPath, viewMode]);

  const folderOptions = useMemo(() => {
    const counts = new Map<string, number>();
    const dirSet = new Set<string>(folders);
    for (const f of files) {
      const ancestors = getAllFolderAncestors(f.relPath);
      for (const anc of ancestors) {
        dirSet.add(anc);
        counts.set(anc, (counts.get(anc) || 0) + 1);
      }
      if (ancestors.length === 0) {
        const top = getTopFolder(f.relPath);
        dirSet.add(top);
        counts.set(top, (counts.get(top) || 0) + 1);
      }
    }
    const sortedDirs = Array.from(dirSet)
      .filter(Boolean)
      .sort((a, b) => {
        if (a === '(根目录)') return -1;
        if (b === '(根目录)') return 1;
        return a.localeCompare(b, 'zh-CN');
      });
    return [
      { value: 'all', label: `全部目录 (${files.length})` },
      ...sortedDirs.map((dir) => ({
        value: dir,
        label: counts.has(dir) ? `${dir} (${counts.get(dir)})` : dir,
      })),
    ];
  }, [files, folders]);

  if (!open) return null;

  const downloadUrl = currentFile
    ? `/api/downloads/file?path=${encodeURIComponent(currentFile.relPath)}&dir=${encodeURIComponent(outputDir)}`
    : '';
  const mediaUrl = downloadUrl ? `${downloadUrl}&inline=1` : '';

  const toggleCheckedPath = (relPath: string) => {
    setArmedBatchDelete(false);
    setCheckedPaths((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath],
    );
  };

  const handleToggleSelectAllVisible = () => {
    setArmedBatchDelete(false);
    const visPaths = visibleFiles.map((f) => f.relPath);
    if (allVisibleChecked) {
      const visSet = new Set(visPaths);
      setCheckedPaths((prev) => prev.filter((p) => !visSet.has(p)));
    } else {
      setCheckedPaths((prev) => Array.from(new Set([...prev, ...visPaths])));
    }
  };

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
      const res = await consoleApi.deleteDownloadFile(relPath, outputDir);
      setArmedDeletePath('');
      setNotice('已删除选中文件，并同步更新去重与 AI 记录。');
      if (onLedgerSynced && (typeof res.historyTotal === 'number' || res.counts)) {
        onLedgerSynced({ historyTotal: res.historyTotal, counts: res.counts });
      }
      await refreshList();
    } catch (err) {
      setError(formatApiError(err, '删除文件失败'));
    }
  };

  const handleBatchDelete = async () => {
    if (checkedPaths.length === 0 || batchDeleting) return;
    if (!armedBatchDelete) {
      setArmedBatchDelete(true);
      return;
    }
    setBatchDeleting(true);
    setError('');
    setNotice('');
    try {
      const res = await consoleApi.batchDeleteDownloads(checkedPaths, outputDir);
      setArmedBatchDelete(false);
      setCheckedPaths([]);
      if (onLedgerSynced && (typeof res.historyTotal === 'number' || res.counts)) {
        onLedgerSynced({ historyTotal: res.historyTotal, counts: res.counts });
      }
      if (res.failed && res.failed.length > 0) {
        setError(`已删除 ${res.deletedCount} 个文件，另有 ${res.failed.length} 个删除失败。`);
      } else {
        setNotice(`已批量删除 ${res.deletedCount} 个文件，并同步更新去重与 AI 记录。`);
      }
      await refreshList();
    } catch (err) {
      setError(formatApiError(err, '批量删除文件失败'));
    } finally {
      setBatchDeleting(false);
    }
  };

  const kindOptions = [
    { value: 'all', label: '全部类型' },
    { value: 'image', label: '图片' },
    { value: 'video', label: '视频' },
    { value: 'text', label: '文本' },
    { value: 'json', label: 'JSON' },
    { value: 'other', label: '其他' },
  ];

  const sortOptions = [
    { value: 'mtime_desc', label: '最新优先' },
    { value: 'mtime_asc', label: '最早优先' },
    { value: 'size_desc', label: '体积降序' },
    { value: 'name_asc', label: '名称 A-Z' },
  ];

  return (
    <div
      id="downloads-modal"
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/55 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-6xl h-[88vh] rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center shrink-0">
              <ImageIcon className="w-3.5 h-3.5 text-zinc-800 dark:text-zinc-200" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 tabular-nums">
                已下载文件 ({visibleFiles.length}
                {visibleFiles.length !== files.length ? ` / ${files.length}` : ''})
              </h3>
              <p className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 truncate mt-0.5">
                {resolvedDir}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={refreshList}
              className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="ui-btn-tactile p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter, Sort, View & Batch Actions Toolbar */}
        <div className="px-5 py-2.5 border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10]/70 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="downloads-search-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选文件名或路径..."
                className="w-full h-7 pl-8 pr-7 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <SelectField
              ariaLabel="目录筛选"
              value={selectedFolder}
              options={folderOptions}
              onChange={setSelectedFolder}
              size="sm"
              tone="card"
            />
            <SelectField
              ariaLabel="文件类型筛选"
              value={kindFilter}
              options={kindOptions}
              onChange={(val) => setKindFilter(val as KindFilter)}
              size="sm"
              tone="card"
            />
            <SelectField
              ariaLabel="文件排序"
              value={sortBy}
              options={sortOptions}
              onChange={(val) => setSortBy(val as SortMode)}
              size="sm"
              tone="card"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleSelectAllVisible}
              disabled={visibleFiles.length === 0}
              className="ui-btn-tactile h-7 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              {allVisibleChecked ? '取消全选' : '全选当前'}
            </button>

            {checkedPaths.length > 0 && (
              <button
                id="btn-batch-delete-downloads"
                type="button"
                disabled={batchDeleting}
                onClick={handleBatchDelete}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  armedBatchDelete
                    ? 'bg-rose-600 text-white'
                    : 'border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-[#111113] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {batchDeleting
                    ? '删除中...'
                    : armedBatchDelete
                      ? `确认批量删除 (${checkedPaths.length})`
                      : `批量删除 (${checkedPaths.length})`}
                </span>
              </button>
            )}

            <div className="inline-flex items-center p-0.5 rounded-md bg-zinc-100/90 dark:bg-[#09090B] border border-zinc-200/80 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title="列表视图"
                className={`ui-btn-tactile p-1 rounded transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="缩略图网格视图"
                className={`ui-btn-tactile p-1 rounded transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900 shrink-0 flex items-center justify-between gap-2">
            <span className="truncate">{error}</span>
            <button
              type="button"
              onClick={refreshList}
              className="ui-btn-tactile shrink-0 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-white dark:bg-zinc-900 text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 cursor-pointer"
            >
              重试
            </button>
          </div>
        )}
        {!error && notice && (
          <div className="px-5 py-2 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300 border-b border-emerald-200 dark:border-emerald-900 shrink-0">
            {statusMessageOrNotice(notice)}
          </div>
        )}

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          {/* File list / grid */}
          <div
            ref={listPaneRef}
            className={`ui-scroll ${viewMode === 'grid' ? 'md:col-span-5' : 'md:col-span-4'} border-b md:border-b-0 md:border-r border-zinc-200/80 dark:border-zinc-800 overflow-y-auto p-2.5`}
          >
            {loading && files.length === 0 ? (
              <div className="p-8 flex flex-col items-center justify-center gap-2 text-center text-xs text-zinc-400 dark:text-zinc-500">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>正在扫描目录...</span>
              </div>
            ) : visibleFiles.length === 0 ? (
              files.length === 0 ? (
                <div className="p-6 text-center space-y-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                  <p className="font-medium text-zinc-700 dark:text-zinc-300">当前目录暂无已下载文件</p>
                  <p className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 break-all">
                    {resolvedDir || outputDir}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={refreshList}
                      className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>刷新目录</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="ui-btn-tactile h-7 px-3 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-medium cursor-pointer"
                    >
                      返回工作区
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center space-y-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                  <p>没有符合当前筛选条件的文件（共 {files.length} 项被筛选）</p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedFolder('all');
                      setKindFilter('all');
                    }}
                    className="ui-btn-tactile h-7 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    重置筛选条件
                  </button>
                </div>
              )
            ) : viewMode === 'list' ? (
              <div className="space-y-1">
                {visibleFiles.map((f, idx) => {
                  const active = f.relPath === selectedPath;
                  const checked = checkedSet.has(f.relPath);
                  return (
                    <div
                      key={f.relPath}
                      data-download-idx={idx}
                      className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 transition-colors ${
                        active
                          ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                          : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={`选择 ${f.name}`}
                        onChange={() => toggleCheckedPath(f.relPath)}
                        className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPath(f.relPath);
                          setArmedDeletePath('');
                        }}
                        className="min-w-0 flex-1 text-left flex items-center gap-2 cursor-pointer"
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
                              active ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {formatBytes(f.size)} · {f.relPath}
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {visibleFiles.map((f, idx) => {
                  const active = f.relPath === selectedPath;
                  const checked = checkedSet.has(f.relPath);
                  const thumbUrl = `/api/downloads/file?path=${encodeURIComponent(f.relPath)}&dir=${encodeURIComponent(outputDir)}&inline=1`;
                  return (
                    <div
                      key={f.relPath}
                      data-download-idx={idx}
                      className={`relative rounded-lg border overflow-hidden transition-all ${
                        active
                          ? 'border-zinc-900 dark:border-zinc-100 ring-2 ring-zinc-900/20 dark:ring-zinc-100/20'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                      }`}
                    >
                      <label
                        className="absolute top-1.5 left-1.5 z-10 p-1 rounded bg-white/85 dark:bg-[#09090B]/85 backdrop-blur-xs cursor-pointer flex items-center"
                        title={`勾选 ${f.name}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCheckedPath(f.relPath)}
                          className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 cursor-pointer"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPath(f.relPath);
                          setArmedDeletePath('');
                        }}
                        className="w-full text-left cursor-pointer block"
                      >
                        <div className="aspect-square bg-zinc-100 dark:bg-[#09090B] flex items-center justify-center overflow-hidden">
                          {f.kind === 'image' ? (
                            <img
                              src={thumbUrl}
                              alt={f.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : f.kind === 'video' ? (
                            <div className="flex flex-col items-center gap-1 text-zinc-400 dark:text-zinc-500">
                              <Film className="w-7 h-7" />
                              <span className="text-[10px] font-mono uppercase">VIDEO</span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-zinc-400 dark:text-zinc-500">
                              <FileText className="w-7 h-7" />
                              <span className="text-[10px] font-mono uppercase">{f.kind}</span>
                            </div>
                          )}
                        </div>
                        <div className="px-2 py-1.5 bg-white dark:bg-[#111113]">
                          <div className="truncate text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                            {f.name}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 truncate">
                            {formatBytes(f.size)}
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Preview pane */}
          <div
            className={`${viewMode === 'grid' ? 'md:col-span-7' : 'md:col-span-8'} flex flex-col min-h-0 bg-zinc-50/75 dark:bg-[#09090B]`}
          >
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
                  ) : currentFile.kind === 'text' || currentFile.kind === 'json' ? (
                    <pre className="ui-scroll w-full h-full overflow-auto p-4 rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800 text-xs font-mono text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">
                      {textLoading ? '正在加载文本...' : textPreview || '（空白文件）'}
                    </pre>
                  ) : (
                    <div className="w-full max-w-md rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800 p-6 text-center space-y-3 shadow-xs">
                      <FileText className="w-10 h-10 text-zinc-400 dark:text-zinc-500 mx-auto" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 break-all">
                          {currentFile.name}
                        </p>
                        <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400 break-all">
                          {formatBytes(currentFile.size)} · {currentFile.relPath}
                        </p>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        该文件为非图片/视频/纯文本格式，不支持直接预览内容。
                      </p>
                      <a
                        href={downloadUrl}
                        download={currentFile.name}
                        className="ui-btn-tactile inline-flex items-center justify-center h-8 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium transition-colors shadow-xs"
                      >
                        下载此文件
                      </a>
                    </div>
                  )}
                </div>

                <div className="px-4 py-3 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={visibleFiles.length <= 1}
                      onClick={() => {
                        const prevIdx = selectedIdx > 0 ? selectedIdx - 1 : visibleFiles.length - 1;
                        setSelectedPath(visibleFiles[prevIdx].relPath);
                        setArmedDeletePath('');
                      }}
                      className="ui-btn-tactile p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer transition-colors"
                      title="上一个 (↑ / ←)"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span
                      id="downloads-selection-counter"
                      className="font-mono text-xs px-2 text-zinc-600 dark:text-zinc-400 tabular-nums"
                    >
                      {selectedIdx + 1} / {visibleFiles.length}
                    </span>
                    <button
                      type="button"
                      disabled={visibleFiles.length <= 1}
                      onClick={() => {
                        const nextIdx = (selectedIdx + 1) % visibleFiles.length;
                        setSelectedPath(visibleFiles[nextIdx].relPath);
                        setArmedDeletePath('');
                      }}
                      className="ui-btn-tactile p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer transition-colors"
                      title="下一个 (↓ / →)"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <span className="hidden sm:inline text-[11px] text-zinc-400 dark:text-zinc-500 pl-1">
                      方向键切换
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {currentTweetId && (
                      <button
                        id="btn-open-download-tweet"
                        type="button"
                        onClick={() =>
                          openTargetUrl(`https://x.com/i/web/status/${currentTweetId}`)
                        }
                        title="打开原帖"
                        aria-label="打开原帖"
                        className="ui-btn-tactile inline-flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleReveal}
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>定位</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(currentFile.relPath)}
                      className={`ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        armedDeletePath === currentFile.relPath
                          ? 'bg-rose-600 text-white'
                          : 'border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-zinc-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {armedDeletePath === currentFile.relPath ? '确认删除' : '删除'}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-400 dark:text-zinc-500">
                在左侧选择文件即可在此预览
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

function statusMessageOrNotice(msg: string): string {
  return msg;
}
