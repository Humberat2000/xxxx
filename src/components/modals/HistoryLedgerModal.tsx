import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Database, Download, ExternalLink, FileText, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { AiFilterCounts, AiFilterRecord, HistoryEntry } from '../../types/console';
import { openExternalSafe } from '../../utils/xQuery';

export type HistoryLedgerTab = 'history' | 'rejected' | 'passed';

interface HistoryLedgerModalProps {
  open: boolean;
  initialTab?: HistoryLedgerTab;
  onClose: () => void;
  onChanged: (newTotal: number) => void;
  onAiCountsChanged?: (counts: AiFilterCounts) => void;
  onAiRescued?: (msg: string) => void;
  outputDir?: string;
  folderMode?: 'flat' | 'author';
  useArchive?: boolean;
  windowsFilenames?: boolean;
}

export const HistoryLedgerModal: React.FC<HistoryLedgerModalProps> = ({
  open,
  initialTab = 'history',
  onClose,
  onChanged,
  onAiCountsChanged,
  onAiRescued,
  outputDir = './downloads',
  folderMode = 'author',
  useArchive = true,
  windowsFilenames = true,
}) => {
  const [activeTab, setActiveTab] = useState<HistoryLedgerTab>(initialTab);
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [aiRecords, setAiRecords] = useState<AiFilterRecord[]>([]);
  const [aiCounts, setAiCounts] = useState<AiFilterCounts>({ passed: 0, rejected: 0 });
  const [loading, setLoading] = useState(false);
  const [rescuingId, setRescuingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [armedClearAll, setArmedClearAll] = useState(false);

  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const onAiCountsChangedRef = useRef(onAiCountsChanged);
  onAiCountsChangedRef.current = onAiCountsChanged;
  const loadSeqRef = useRef(0);

  const loadHistory = useCallback(async (q: string) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.getHistory(q.trim());
      if (seq !== loadSeqRef.current) return;
      setEntries(res.entries || []);
      setTotal(res.total || 0);
      onChangedRef.current(res.total || 0);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(formatApiError(err, '读取去重记录失败'));
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const loadAiRecords = useCallback(async (verdict: 'rejected' | 'passed', q: string) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const res = await consoleApi.getAiFilterRecords(verdict, q.trim());
      if (seq !== loadSeqRef.current) return;
      setAiRecords(res.records || []);
      if (res.counts) {
        setAiCounts(res.counts);
        onAiCountsChangedRef.current?.(res.counts);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(formatApiError(err, '读取 AI 识图记录失败'));
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const reloadCurrentTab = useCallback(
    async (tab: HistoryLedgerTab, q: string) => {
      if (tab === 'history') {
        await loadHistory(q);
      } else {
        await loadAiRecords(tab, q);
      }
    },
    [loadHistory, loadAiRecords],
  );

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setSearch('');
    setArmedClearAll(false);
    setStatusNotice('');
    void reloadCurrentTab(initialTab, '');
    if (initialTab === 'history') {
      void consoleApi
        .getAiFilterRecords('rejected', '')
        .then((res) => {
          if (res.counts) {
            setAiCounts(res.counts);
            onAiCountsChangedRef.current?.(res.counts);
          }
        })
        .catch(() => {});
    }
  }, [open, initialTab, reloadCurrentTab]);

  if (!open) return null;

  const handleSwitchTab = (tab: HistoryLedgerTab) => {
    setActiveTab(tab);
    setArmedClearAll(false);
    setStatusNotice('');
    void reloadCurrentTab(tab, search);
  };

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

  const handleRemoveAiRecord = async (record: AiFilterRecord) => {
    setError('');
    try {
      const res = await consoleApi.deleteAiFilterRecords({ id: record.id });
      if (res.counts) {
        setAiCounts(res.counts);
        onAiCountsChanged?.(res.counts);
      }
      if (activeTab !== 'history') {
        await loadAiRecords(activeTab, search);
      }
    } catch (err) {
      setError(formatApiError(err, '移除 AI 筛选记录失败'));
    }
  };

  const handleRescueRecord = async (record: AiFilterRecord) => {
    if (rescuingId !== null) return;
    setRescuingId(record.id);
    setError('');
    setStatusNotice('');
    try {
      const res = await consoleApi.rescueAiFilterItems({
        items: [
          {
            x_pair_key: record.x_pair_key,
            x_tweet_id: record.x_tweet_id,
            author: record.author,
            filename: record.filename,
            orig_url: record.orig_url || record.media_url,
            media_url: record.media_url,
            source_url: record.source_url,
            reason: record.reason,
          },
        ],
        output_dir: outputDir.trim() || './downloads',
        folder_mode: folderMode,
        use_archive: useArchive,
        windows_filenames: windowsFilenames,
      });
      if (res.counts) {
        setAiCounts(res.counts);
        onAiCountsChanged?.(res.counts);
      }
      if (res.downloaded > 0) {
        const msg = `已补下载原图：${record.filename || record.x_pair_key}`;
        setStatusNotice(msg);
        onAiRescued?.(msg);
      } else {
        const errDetail = res.details?.[0]?.error || '下载失败或链接不可用';
        setError(`补下载失败：${errDetail}`);
      }
      await loadAiRecords('rejected', search);
    } catch (err) {
      setError(formatApiError(err, '补下载原图失败'));
    } finally {
      setRescuingId(null);
    }
  };

  const handleClearAll = async () => {
    if (!armedClearAll) {
      setArmedClearAll(true);
      return;
    }
    setError('');
    setStatusNotice('');
    try {
      if (activeTab === 'history') {
        const res = await consoleApi.deleteHistory({ clearAll: true });
        setArmedClearAll(false);
        onChanged(res.total);
        await loadHistory('');
      } else {
        const res = await consoleApi.deleteAiFilterRecords({ verdict: activeTab, clearAll: true });
        setArmedClearAll(false);
        if (res.counts) {
          setAiCounts(res.counts);
          onAiCountsChanged?.(res.counts);
        }
        await loadAiRecords(activeTab, '');
      }
    } catch (err) {
      setError(formatApiError(err, '清空记录失败'));
    }
  };

  const handleOpenFile = async () => {
    try {
      await consoleApi.openHistoryFile();
    } catch (err) {
      setError(formatApiError(err, '打开去重文本失败'));
    }
  };

  const activeCount =
    activeTab === 'history' ? total : activeTab === 'rejected' ? aiCounts.rejected : aiCounts.passed;

  return (
    <div
      id="history-modal"
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-4xl max-h-[85vh] rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1C1B19] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 pt-4 border-b border-stone-200 dark:border-stone-800 shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold tracking-tight text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-500" />
              <span>去重与 AI 识图台账管理</span>
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex items-center gap-6 overflow-x-auto text-xs" aria-label="台账分类">
            {(
              [
                { id: 'history', label: `全局去重台账 (${total})` },
                { id: 'rejected', label: `AI 淘汰记录 (${aiCounts.rejected})` },
                { id: 'passed', label: `AI 通过记录 (${aiCounts.passed})` },
              ] as Array<{ id: HistoryLedgerTab; label: string }>
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-ledger-${tab.id}`}
                  type="button"
                  onClick={() => handleSwitchTab(tab.id)}
                  className={`pb-2.5 font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-[#C96442] dark:border-[#D97757] text-[#C96442] dark:text-[#D97757]'
                      : 'border-transparent text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-5 py-3 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="history-search-input"
                type="text"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  void reloadCurrentTab(activeTab, val);
                }}
                placeholder={
                  activeTab === 'history'
                    ? '筛选文件名、推文/消息 ID 或链接...'
                    : '筛选文件名、作者、推文 ID 或 AI 理由...'
                }
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-stone-200 dark:border-stone-700/80 bg-stone-50/70 dark:bg-[#161513] text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
            </div>
            <button
              type="button"
              onClick={() => void reloadCurrentTab(activeTab, search)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'history' && (
              <button
                type="button"
                onClick={handleOpenFile}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700/80 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>打开文本文件</span>
              </button>
            )}
            <button
              id="btn-history-clear-all"
              type="button"
              disabled={activeCount === 0}
              onClick={handleClearAll}
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg font-medium disabled:opacity-40 cursor-pointer transition-colors ${
                armedClearAll
                  ? 'bg-rose-600 text-white'
                  : 'border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {armedClearAll
                  ? '再次点击确认清空'
                  : activeTab === 'history'
                    ? '清空全部记录'
                    : activeTab === 'rejected'
                      ? '清空淘汰记录'
                      : '清空通过记录'}
              </span>
            </button>
          </div>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900">
            {error}
          </div>
        )}
        {statusNotice && (
          <div className="px-5 py-2 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 border-b border-emerald-200 dark:border-emerald-900">
            {statusNotice}
          </div>
        )}

        <div className="ui-scroll flex-1 overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800 text-xs">
          {activeTab === 'history' ? (
            loading && entries.length === 0 ? (
              <div className="py-12 text-center text-stone-400">正在加载去重台账...</div>
            ) : entries.length === 0 ? (
              <div className="py-12 text-center text-stone-400">
                {search ? '没有匹配的去重记录。' : '当前暂无任何去重记录。'}
              </div>
            ) : (
              entries.map((entry, idx) => (
                <div
                  key={`${entry.id ?? entry.lineIndex}-${idx}`}
                  className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-stone-50/80 dark:hover:bg-stone-800/40 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-medium text-stone-800 dark:text-stone-100 truncate">
                        {entry.filename || entry.platformId}
                      </span>
                      {entry.platformId && (
                        <span className="font-mono text-[11px] text-stone-400 dark:text-stone-500 shrink-0 tabular-nums">
                          · {entry.platformId}
                        </span>
                      )}
                      {entry.timestamp && (
                        <span className="text-[11px] text-stone-400 dark:text-stone-500 shrink-0 tabular-nums">
                          · {entry.timestamp}
                        </span>
                      )}
                    </div>
                    {entry.url && (
                      <div className="font-mono text-[11px] text-stone-400 dark:text-stone-500 truncate">
                        {entry.url}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveEntry(entry)}
                    className="shrink-0 h-7 px-2.5 rounded-md text-xs border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    移除
                  </button>
                </div>
              ))
            )
          ) : loading && aiRecords.length === 0 ? (
            <div className="py-12 text-center text-stone-400">正在加载 AI 识图记录...</div>
          ) : aiRecords.length === 0 ? (
            <div className="py-12 text-center text-stone-400">
              {search
                ? '没有匹配的 AI 识图记录。'
                : activeTab === 'rejected'
                  ? '暂无 AI 淘汰记录。'
                  : '暂无 AI 通过记录。'}
            </div>
          ) : (
            aiRecords.map((rec) => (
              <div
                key={rec.id}
                className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-stone-50/80 dark:hover:bg-stone-800/40 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-medium text-stone-800 dark:text-stone-100 truncate">
                      {rec.filename || rec.x_pair_key}
                    </span>
                    {rec.author && (
                      <span className="text-[11px] text-stone-500 dark:text-stone-400 shrink-0">
                        @{rec.author}
                      </span>
                    )}
                    {rec.model && (
                      <span className="font-mono text-[11px] text-stone-400 dark:text-stone-500 shrink-0">
                        · {rec.model}
                      </span>
                    )}
                    {rec.created_at && (
                      <span className="text-[11px] text-stone-400 dark:text-stone-500 shrink-0 tabular-nums">
                        · {rec.created_at}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-600 dark:text-stone-300 truncate">
                    AI 原因：{rec.reason || '—'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {rec.source_url && (
                    <button
                      type="button"
                      onClick={() => openExternalSafe(rec.source_url)}
                      title="打开原推文"
                      className="h-7 px-2 rounded-md border border-stone-200 dark:border-stone-700/80 text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {activeTab === 'rejected' && (
                    <button
                      type="button"
                      disabled={rescuingId === rec.id}
                      onClick={() => void handleRescueRecord(rec)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs border border-[#C96442]/40 dark:border-[#D97757]/50 text-[#C96442] dark:text-[#D97757] hover:bg-[#C96442]/10 dark:hover:bg-[#D97757]/15 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>{rescuingId === rec.id ? '下载中...' : '补下原图'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRemoveAiRecord(rec)}
                    className="h-7 px-2.5 rounded-md text-xs border border-stone-200 dark:border-stone-700/80 text-stone-600 dark:text-stone-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    移除
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
