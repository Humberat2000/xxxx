import React, { useCallback, useEffect, useState } from 'react';
import { Database, FileText, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { HistoryEntry } from '../../types/console';

interface HistoryLedgerModalProps {
  open: boolean;
  onClose: () => void;
  onChanged: (newTotal: number) => void;
}

export const HistoryLedgerModal: React.FC<HistoryLedgerModalProps> = ({ open, onClose, onChanged }) => {
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [filePath, setFilePath] = useState('');
  const [dbPath, setDbPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [armedClearAll, setArmedClearAll] = useState(false);

  const loadHistory = useCallback(
    async (q = search) => {
      setLoading(true);
      setError('');
      try {
        const res = await consoleApi.getHistory(q.trim());
        setEntries(res.entries || []);
        setTotal(res.total || 0);
        setFilePath(res.path || '');
        setDbPath(res.db_path || '');
        onChanged(res.total || 0);
      } catch (err) {
        setError(formatApiError(err, '读取去重记录失败'));
      } finally {
        setLoading(false);
      }
    },
    [search, onChanged],
  );

  useEffect(() => {
    if (!open) return;
    setArmedClearAll(false);
    loadHistory('');
  }, [open, loadHistory]);

  if (!open) return null;

  const handleRemoveEntry = async (entry: HistoryEntry) => {
    setError('');
    try {
      const res = await consoleApi.deleteHistory({
        id: entry.id,
        lineIndex: entry.lineIndex,
        raw: entry.raw,
      });
      onChanged(res.total);
      await loadHistory(search);
    } catch (err) {
      setError(formatApiError(err, '移除记录失败'));
    }
  };

  const handleClearAll = async () => {
    if (!armedClearAll) {
      setArmedClearAll(true);
      return;
    }
    setError('');
    try {
      const res = await consoleApi.deleteHistory({ clearAll: true });
      setArmedClearAll(false);
      onChanged(res.total);
      await loadHistory('');
    } catch (err) {
      setError(formatApiError(err, '清空去重记录失败'));
    }
  };

  const handleOpenFile = async () => {
    try {
      await consoleApi.openHistoryFile();
    } catch (err) {
      setError(formatApiError(err, '打开去重文本失败'));
    }
  };

  return (
    <div
      id="history-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[85vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-500" />
              <span>全局去重台账管理 (共 {total} 条)</span>
            </h3>
            <p className="text-[11px] font-mono text-slate-400 truncate">
              {dbPath ? `${dbPath} ⇄ ${filePath}` : filePath}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="history-search-input"
                type="text"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  loadHistory(val);
                }}
                placeholder="筛选文件名、推文/消息 ID 或链接..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70"
              />
            </div>
            <button
              type="button"
              onClick={() => loadHistory(search)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenFile}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>打开文本文件</span>
            </button>
            <button
              id="btn-history-clear-all"
              type="button"
              disabled={total === 0}
              onClick={handleClearAll}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium disabled:opacity-40 cursor-pointer ${
                armedClearAll
                  ? 'bg-rose-600 text-white'
                  : 'border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{armedClearAll ? '再次点击确认清空' : '清空全部记录'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-800">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {loading && entries.length === 0 ? (
            <div className="py-12 text-center text-slate-400">正在加载去重台账...</div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              {search ? '没有匹配的去重记录。' : '当前暂无任何去重记录。'}
            </div>
          ) : (
            entries.map((entry, idx) => (
              <div
                key={`${entry.id ?? entry.lineIndex}-${idx}`}
                className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {entry.filename || entry.platformId}
                    </span>
                    {entry.platformId && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-500">
                        {entry.platformId}
                      </span>
                    )}
                    {entry.timestamp && (
                      <span className="text-[10px] text-slate-400">{entry.timestamp}</span>
                    )}
                  </div>
                  {entry.url && (
                    <div className="font-mono text-[11px] text-slate-400 truncate">{entry.url}</div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleRemoveEntry(entry)}
                  className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                >
                  移除
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
