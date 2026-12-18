import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Database,
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { consoleApi, formatApiError, getMediaThumbnailUrl } from '../../api/client';
import type {
  AiFilterCounts,
  AiFilterPromptPreset,
  AiFilterRecord,
  HistoryEntry,
  TgDialogItem,
  TgPushRescueSummary,
  TgRecallSummary,
  TgStatus,
} from '../../types/console';
import { extractTweetIdFromText, openExternalSafe, resolveRecordJumpUrl } from '../../utils/xQuery';
import { SelectField } from '../SelectField';

export type HistoryLedgerTab = 'history' | 'rejected' | 'passed';

interface HistoryLedgerModalProps {
  open: boolean;
  initialTab?: HistoryLedgerTab;
  initialPresetId?: string;
  presets?: AiFilterPromptPreset[];
  onClose: () => void;
  onChanged: (newTotal: number) => void;
  onAiCountsChanged?: (counts: AiFilterCounts) => void;
  onAiRescued?: (msg: string) => void;
  onAiPushedToTg?: (msg: string) => void;
  outputDir?: string;
  folderMode?: 'flat' | 'author';
  useArchive?: boolean;
  windowsFilenames?: boolean;
  tgStatus?: TgStatus;
  tgDialogs?: TgDialogItem[];
  tgDialogsLoading?: boolean;
  onRefreshTgDialogs?: () => void;
  onOpenTgLogin?: () => void;
  onOpenUrl?: (url: string) => void;
}

interface PreviewTarget {
  src: string;
  title: string;
  subtitle?: string;
  jumpUrl?: string;
}

const VIDEO_EXT_RE = /\.(?:mp4|m4v|mov|webm|mkv|avi|ts|flv|wmv|m3u8|mpd|gifv|3gp|ogv)$/i;

function formatTgRecallSuffix(recall?: TgRecallSummary, tgSentRemoved?: number): string {
  const parts: string[] = [];
  const deleted = Number(recall?.deleted || 0);
  const attempted = Number(recall?.attempted || 0);
  const failedChats = Number(recall?.failedChats || 0);
  if (deleted > 0) {
    parts.push(`并撤回 ${deleted} 条 TG 群消息`);
  } else if (recall?.skippedOffline && (attempted > 0 || (tgSentRemoved || 0) > 0)) {
    parts.push('TG 未登录已跳过群消息撤回');
  } else if ((tgSentRemoved || 0) > 0 && failedChats === 0) {
    parts.push('已清理 TG 发送去重记录');
  }
  if (failedChats > 0) {
    parts.push(`${failedChats} 个 TG 对话撤回失败`);
  }
  return parts.length > 0 ? `（${parts.join('，')}）` : '';
}

function formatTgPushSuffix(tgPush?: TgPushRescueSummary | null): string {
  if (!tgPush || !tgPush.enabled) return '';
  if (tgPush.skippedOffline) return '，TG 未登录已跳过同步推送';
  const parts: string[] = [];
  if (tgPush.sentCount > 0) parts.push(`已同步推送 TG ${tgPush.sentCount} 张`);
  if (tgPush.skippedDupCount > 0) parts.push(`跳过 TG 重复 ${tgPush.skippedDupCount} 张`);
  if (tgPush.failedCount > 0) parts.push(`TG 推送失败 ${tgPush.failedCount} 张`);
  if (tgPush.deletedLocalCount > 0) parts.push(`已清理本地原图 ${tgPush.deletedLocalCount} 张`);
  if (parts.length === 0 && tgPush.error) return `，TG 同步推送失败：${tgPush.error}`;
  return parts.length > 0 ? `，${parts.join('、')}` : '';
}

const LedgerThumbnail: React.FC<{
  src: string;
  alt: string;
  isVideo?: boolean;
  onClick?: () => void;
}> = ({ src, alt, isVideo = false, onClick }) => {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(src ? 'loading' : 'error');
  const [retryCount, setRetryCount] = useState(0);
  const [manualAttempt, setManualAttempt] = useState(0);
  const imgRef = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    setRetryCount(0);
    setManualAttempt(0);
    if (isVideo || !src) {
      setStatus(src ? 'loading' : 'error');
      return;
    }
    setStatus('loading');
  }, [src, isVideo]);

  const attemptToken = retryCount + manualAttempt;
  const effectiveSrc = src && attemptToken > 0
    ? `${src}${src.includes('?') ? '&' : '?'}_rt=${attemptToken}`
    : src;

  useLayoutEffect(() => {
    if (isVideo || !effectiveSrc) return;
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setStatus('loaded');
    }
  }, [effectiveSrc, isVideo]);

  useEffect(() => {
    if (isVideo || !src || status !== 'error' || retryCount >= 2) return;
    const timer = window.setTimeout(() => {
      setStatus('loading');
      setRetryCount((c) => c + 1);
    }, (retryCount + 1) * 900);
    return () => window.clearTimeout(timer);
  }, [isVideo, src, status, retryCount]);

  if (isVideo) {
    return (
      <div
        title="视频"
        className="w-12 h-12 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] flex items-center justify-center shrink-0 text-[var(--ui-text-muted)]"
      >
        <Film className="w-4 h-4" />
      </div>
    );
  }

  if (!src) {
    return (
      <div
        title="无缩略图"
        className="w-12 h-12 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] flex items-center justify-center shrink-0 text-[var(--ui-text-muted)]"
      >
        <ImageIcon className="w-4 h-4" />
      </div>
    );
  }

  if (status === 'error' && retryCount >= 2) {
    return (
      <button
        type="button"
        title="缩略图加载失败，点击重试"
        onClick={() => {
          setStatus('loading');
          setManualAttempt((n) => n + 1);
        }}
        className="w-12 h-12 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] hover:border-[var(--ui-border-strong)] flex items-center justify-center shrink-0 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer transition-colors"
      >
        <RefreshCw className="w-3.5 h-3.5" />
      </button>
    );
  }

  const interactive = status === 'loaded' && Boolean(onClick);
  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={interactive ? onClick : undefined}
      title={interactive ? '预览大图' : alt}
      className={`group relative w-12 h-12 rounded-lg overflow-hidden border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] shrink-0 ${
        interactive ? 'cursor-zoom-in hover:border-[var(--ui-border-strong)]' : 'cursor-default'
      }`}
    >
      {status !== 'loaded' && (
        <div className="absolute inset-0 bg-[var(--ui-surface-subtle)] animate-pulse" />
      )}
      <img
        ref={imgRef}
        src={effectiveSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {interactive && (
        <span className="pointer-events-none absolute inset-0 bg-zinc-950/0 group-hover:bg-zinc-950/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all">
          <ZoomIn className="w-4 h-4 text-white drop-shadow" />
        </span>
      )}
    </button>
  );
};

export const HistoryLedgerModal: React.FC<HistoryLedgerModalProps> = ({
  open,
  initialTab = 'history',
  initialPresetId = 'all',
  presets = [],
  onClose,
  onChanged,
  onAiCountsChanged,
  onAiRescued,
  onAiPushedToTg,
  outputDir = './downloads',
  folderMode = 'author',
  useArchive = true,
  windowsFilenames = true,
  tgStatus,
  tgDialogs = [],
  tgDialogsLoading = false,
  onRefreshTgDialogs,
  onOpenTgLogin,
  onOpenUrl,
}) => {
  const openTargetUrl = onOpenUrl || openExternalSafe;
  const [activeTab, setActiveTab] = useState<HistoryLedgerTab>(initialTab);
  const [selectedPresetFilter, setSelectedPresetFilter] = useState<string>(initialPresetId || 'all');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [aiRecords, setAiRecords] = useState<AiFilterRecord[]>([]);
  const [aiCounts, setAiCounts] = useState<AiFilterCounts>({ passed: 0, rejected: 0, byPreset: {} });
  const [loading, setLoading] = useState(false);
  const [rescuingId, setRescuingId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [selectedPassedIds, setSelectedPassedIds] = useState<number[]>([]);
  const [pushTargetValue, setPushTargetValue] = useState<string>('auto_preset');
  const [pushingToTg, setPushingToTg] = useState(false);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [armedClearAll, setArmedClearAll] = useState(false);
  const [previewItem, setPreviewItem] = useState<PreviewTarget | null>(null);
  const [previewError, setPreviewError] = useState(false);

  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const onAiCountsChangedRef = useRef(onAiCountsChanged);
  onAiCountsChangedRef.current = onAiCountsChanged;
  const loadSeqRef = useRef(0);

  const presetFolderMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of presets) {
      if (p.id && p.folderName) m.set(p.id, p.folderName);
    }
    return m;
  }, [presets]);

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

  const loadAiRecords = useCallback(
    async (verdict: 'rejected' | 'passed', q: string, presetId: string) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError('');
      try {
        const res = await consoleApi.getAiFilterRecords(
          verdict,
          q.trim(),
          presetId && presetId !== 'all' ? presetId : '',
          outputDir.trim() || '',
        );
        if (seq !== loadSeqRef.current) return;
        setAiRecords(res.records || []);
        if (res.counts) {
          setAiCounts(res.counts);
          onAiCountsChangedRef.current?.(res.counts);
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setError(formatApiError(err, '读取 AI 记录失败'));
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [outputDir],
  );

  const reloadCurrentTab = useCallback(
    async (tab: HistoryLedgerTab, q: string, presetId: string) => {
      if (tab === 'history') {
        await loadHistory(q);
      } else {
        await loadAiRecords(tab, q, presetId);
      }
    },
    [loadHistory, loadAiRecords],
  );

  useEffect(() => {
    if (!open) {
      setPreviewItem(null);
      return;
    }
    const nextPreset = initialPresetId || 'all';
    setActiveTab(initialTab);
    setSelectedPresetFilter(nextPreset);
    setSearch('');
    setArmedClearAll(false);
    setStatusNotice('');
    setSelectedPassedIds([]);
    setPreviewItem(null);
    void reloadCurrentTab(initialTab, '', nextPreset);
    if (initialTab === 'history') {
      void consoleApi
        .getAiFilterRecords('rejected', '', '', outputDir.trim() || '')
        .then((res) => {
          if (res.counts) {
            setAiCounts(res.counts);
            onAiCountsChangedRef.current?.(res.counts);
          }
        })
        .catch(() => {});
    }
  }, [open, initialTab, initialPresetId, outputDir, reloadCurrentTab]);

  useEffect(() => {
    setPreviewError(false);
  }, [previewItem?.src]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (previewItem) {
          setPreviewItem(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, previewItem, onClose]);

  const presetFilterOptions = useMemo(() => {
    const byPreset = aiCounts.byPreset || {};
    const totalForTab = activeTab === 'passed' ? aiCounts.passed : aiCounts.rejected;
    const opts: Array<{ value: string; label: string }> = [
      { value: 'all', label: `全部预设 (${totalForTab})` },
    ];
    const seen = new Set<string>();
    for (const p of presets) {
      if (!p.id || seen.has(p.id)) continue;
      seen.add(p.id);
      const cnt = byPreset[p.id];
      const n = activeTab === 'passed' ? (cnt?.passed ?? 0) : (cnt?.rejected ?? 0);
      opts.push({ value: p.id, label: `${p.name} (${n})` });
    }
    for (const [pid, cnt] of Object.entries(byPreset)) {
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      const n = activeTab === 'passed' ? cnt.passed : cnt.rejected;
      if (cnt.passed + cnt.rejected > 0 || pid === selectedPresetFilter) {
        opts.push({ value: pid, label: `${cnt.preset_name || pid} (${n})` });
      }
    }
    return opts;
  }, [presets, aiCounts, activeTab, selectedPresetFilter]);

  if (!open) return null;

  const handleSwitchTab = (tab: HistoryLedgerTab) => {
    setActiveTab(tab);
    setArmedClearAll(false);
    setStatusNotice('');
    setSelectedPassedIds([]);
    void reloadCurrentTab(tab, search, selectedPresetFilter);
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
      const recallSuffix = formatTgRecallSuffix(res.tgRecall, res.tgSentRemoved);
      if (recallSuffix) {
        setStatusNotice(`已移除去重记录${recallSuffix}`);
      }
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
      const recallSuffix = formatTgRecallSuffix(res.tgRecall, res.tgSentRemoved);
      if (recallSuffix) {
        setStatusNotice(`已移除 AI 记录${recallSuffix}`);
      }
      if (activeTab !== 'history') {
        await loadAiRecords(activeTab, search, selectedPresetFilter);
      }
    } catch (err) {
      setError(formatApiError(err, '移除记录失败'));
    }
  };

  const handleRescueRecord = async (record: AiFilterRecord) => {
    if (rescuingId !== null) return;
    setRescuingId(record.id);
    setError('');
    setStatusNotice('');
    try {
      const matchedPreset = presets.find((p) => p.id === record.preset_id);
      const res = await consoleApi.rescueAiFilterItems({
        items: [
          {
            preset_id: record.preset_id || '',
            preset_name: record.preset_name || matchedPreset?.name || '',
            preset_folder: matchedPreset?.folderName || '',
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
      const savedTotal = res.savedCount ?? res.downloaded ?? (res.saved?.length || 0);
      if (savedTotal > 0) {
        const tgSuffix = formatTgPushSuffix(res.tgPush);
        const msg = `已补下载：${record.filename || record.x_pair_key}${tgSuffix}`;
        setStatusNotice(msg);
        onAiRescued?.(msg);
        if ((res.tgPush?.sentCount || 0) > 0) {
          onRefreshTgDialogs?.();
        }
      } else {
        const errDetail =
          (Array.isArray(res.failed) ? res.failed[0]?.error : undefined) ||
          res.details?.[0]?.error ||
          '下载失败';
        setError(`补下载失败：${errDetail}`);
      }
      await loadAiRecords('rejected', search, selectedPresetFilter);
    } catch (err) {
      setError(formatApiError(err, '补下载失败'));
    } finally {
      setRescuingId(null);
    }
  };

  const handleRejectRecord = async (record: AiFilterRecord) => {
    if (rejectingId !== null || rescuingId !== null) return;
    setRejectingId(record.id);
    setError('');
    setStatusNotice('');
    try {
      const matchedPreset = presets.find((p) => p.id === record.preset_id);
      const res = await consoleApi.rejectAiFilterRecord({
        id: record.id,
        output_dir: outputDir.trim() || './downloads',
        preset_folder: matchedPreset?.folderName || '',
      });
      if (res.counts) {
        setAiCounts(res.counts);
        onAiCountsChanged?.(res.counts);
      }
      if (typeof res.historyTotal === 'number') {
        setTotal(res.historyTotal);
        onChanged(res.historyTotal);
      }
      const extras: string[] = [];
      if (res.deletedFile) extras.push('并删本地图');
      const recallInner = formatTgRecallSuffix(res.tgRecall, res.tgSentRemoved).replace(/^[（(]|[）)]$/g, '');
      if (recallInner) extras.push(recallInner);
      const msg = `已移入淘汰${extras.length ? `（${extras.join('，')}）` : ''}：${record.filename || record.x_pair_key}`;
      setStatusNotice(msg);
      await loadAiRecords('passed', search, selectedPresetFilter);
    } catch (err) {
      setError(formatApiError(err, '移入淘汰失败'));
    } finally {
      setRejectingId(null);
    }
  };

  const visiblePassedIds = activeTab === 'passed' ? aiRecords.map((r) => r.id) : [];
  const selectedPassedSet = new Set(selectedPassedIds);
  const selectedVisibleIds = visiblePassedIds.filter((id) => selectedPassedSet.has(id));
  const allVisiblePassedSelected =
    visiblePassedIds.length > 0 && selectedVisibleIds.length === visiblePassedIds.length;

  const togglePassedSelection = (id: number, checked: boolean) => {
    setSelectedPassedIds((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((item) => item !== id);
    });
  };

  const toggleSelectAllVisiblePassed = () => {
    if (allVisiblePassedSelected) {
      setSelectedPassedIds([]);
    } else {
      setSelectedPassedIds(visiblePassedIds);
    }
  };

  const handleBatchPushToTg = async () => {
    if (pushingToTg) return;
    if (!tgStatus?.isAuthorized) {
      setError('请先登录 Telegram 账号后再推送图片');
      onOpenTgLogin?.();
      return;
    }
    if (selectedVisibleIds.length === 0) return;

    setPushingToTg(true);
    setError('');
    setStatusNotice('');
    try {
      const isAutoPreset = pushTargetValue === 'auto_preset';
      const matchedDialog = tgDialogs.find((d) => d.id === pushTargetValue);
      const targetTitle = isAutoPreset
        ? ''
        : pushTargetValue === 'me'
          ? 'Saved Messages'
          : matchedDialog?.title || pushTargetValue;

      const res = await consoleApi.pushAiItemsToTg({
        record_ids: selectedVisibleIds,
        target_mode: isAutoPreset ? 'auto_preset' : 'existing',
        target_chat_id: isAutoPreset ? 'me' : pushTargetValue,
        target_title: targetTitle,
        output_dir: outputDir.trim() || './downloads',
      });

      const targetSummary =
        res.targets && res.targets.length > 0
          ? res.targets
              .map((t) => `${t.title || t.preset_name}${t.created ? '(新建)' : ''}`)
              .join('、')
          : '';
      const parts: string[] = [`TG 推送完成：发送 ${res.sentCount} 条`];
      if (res.skippedDupCount > 0) parts.push(`跳过已发 ${res.skippedDupCount} 条`);
      if (res.failedCount > 0) parts.push(`失败 ${res.failedCount} 条`);
      if (targetSummary) parts.push(`目标：${targetSummary}`);
      const msg = parts.join('，');

      if (res.sentCount > 0 || res.skippedDupCount > 0) {
        setStatusNotice(msg);
      }
      if (res.sentCount > 0) {
        onAiPushedToTg?.(msg);
      }
      if (res.failedCount > 0) {
        const firstErr = res.failed?.[0]?.error || '部分或全部条目推送失败';
        setError(res.sentCount > 0 ? `部分推送失败（${res.failedCount} 条）：${firstErr}` : `推送失败：${firstErr}`);
      } else {
        setSelectedPassedIds([]);
      }
    } catch (err) {
      setError(formatApiError(err, '推送到 Telegram 失败'));
    } finally {
      setPushingToTg(false);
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
        const recallSuffix = formatTgRecallSuffix(res.tgRecall, res.tgSentRemoved);
        if (recallSuffix) {
          setStatusNotice(`已清空全局去重记录${recallSuffix}`);
        }
        await loadHistory('');
      } else {
        const scopedPreset = selectedPresetFilter !== 'all' ? selectedPresetFilter : undefined;
        const res = await consoleApi.deleteAiFilterRecords({
          verdict: activeTab,
          presetId: scopedPreset,
          clearAll: true,
        });
        setArmedClearAll(false);
        if (res.counts) {
          setAiCounts(res.counts);
          onAiCountsChanged?.(res.counts);
        }
        const recallSuffix = formatTgRecallSuffix(res.tgRecall, res.tgSentRemoved);
        if (recallSuffix) {
          setStatusNotice(`已清空 AI 记录${recallSuffix}`);
        }
        await loadAiRecords(activeTab, '', selectedPresetFilter);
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
    activeTab === 'history'
      ? total
      : selectedPresetFilter !== 'all'
        ? aiRecords.length
        : activeTab === 'rejected'
          ? aiCounts.rejected
          : aiCounts.passed;

  return (
    <div
      id="history-modal"
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/45"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-pop w-full max-w-4xl max-h-[85vh] rounded-xl border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] shadow-lg flex flex-col overflow-hidden">
        <div className="px-5 pt-4 border-b border-[var(--ui-border)] bg-[var(--ui-rail)] shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold tracking-tight text-[var(--ui-text)] flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)] flex items-center justify-center">
                <Database className="w-3.5 h-3.5 text-[var(--ui-text)]" />
              </span>
              <span>去重台账</span>
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="ui-btn-tactile p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-hover)] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex items-center gap-6 overflow-x-auto text-xs" aria-label="台账分类">
            {(
              [
                { id: 'history', label: `全局去重记录 (${total})` },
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
                  className={`relative pb-2.5 font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'text-[var(--ui-text)]'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-[var(--ui-accent)] rounded-t-full" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-5 py-3 border-b border-[var(--ui-border)] bg-[var(--ui-rail)] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[var(--ui-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="history-search-input"
                type="text"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  void reloadCurrentTab(activeTab, val, selectedPresetFilter);
                }}
                placeholder={
                  activeTab === 'history'
                    ? '筛选文件名、ID 或链接'
                    : '筛选文件名、作者、ID 或原因'
                }
                className="ui-input-base w-full h-9 pl-8 pr-3 rounded-lg placeholder:text-[var(--ui-text-muted)]"
              />
            </div>

            {activeTab !== 'history' && (
              <SelectField
                id="select-ledger-preset-filter"
                ariaLabel="按预设筛选"
                value={selectedPresetFilter}
                options={presetFilterOptions}
                onChange={(val) => {
                  setSelectedPresetFilter(val);
                  setArmedClearAll(false);
                  void loadAiRecords(activeTab, search, val);
                }}
                size="md"
                tone="card"
              />
            )}

            <button
              type="button"
              onClick={() => void reloadCurrentTab(activeTab, search, selectedPresetFilter)}
              className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-9 px-3 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'history' && (
              <button
                type="button"
                onClick={handleOpenFile}
                className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-9 px-3 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>打开文本</span>
              </button>
            )}
            <button
              id="btn-history-clear-all"
              type="button"
              disabled={activeCount === 0}
              onClick={handleClearAll}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg font-medium disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                armedClearAll
                  ? 'bg-rose-600 text-white'
                  : 'border border-rose-200 dark:border-rose-900/60 bg-[var(--ui-surface)] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {armedClearAll
                  ? '确认清空'
                  : activeTab === 'history'
                    ? '全部清空'
                    : selectedPresetFilter !== 'all'
                      ? '清空预设'
                      : '清空'}
              </span>
            </button>
          </div>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900 flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{error}</span>
            <button
              type="button"
              onClick={() => void reloadCurrentTab(activeTab, search, selectedPresetFilter)}
              className="ui-btn-tactile shrink-0 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-[var(--ui-surface)] text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 cursor-pointer"
            >
              重试
            </button>
          </div>
        )}
        {statusNotice && (
          <div className="px-5 py-2 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 border-b border-emerald-200 dark:border-emerald-900 shrink-0">
            {statusNotice}
          </div>
        )}

        {activeTab === 'passed' && aiRecords.length > 0 && (
          <div className="px-5 py-2.5 border-b border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[var(--ui-text)]">
                <input
                  id="opt-ledger-passed-select-all"
                  type="checkbox"
                  checked={allVisiblePassedSelected}
                  onChange={toggleSelectAllVisiblePassed}
                  className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                />
                <span className="tabular-nums">
                  {allVisiblePassedSelected ? '取消全选' : '全选当前'}（已选 {selectedVisibleIds.length} / {visiblePassedIds.length}）
                </span>
              </label>
              {selectedVisibleIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedPassedIds([])}
                  className="text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer whitespace-nowrap shrink-0"
                >
                  清空选择
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                id="select-ledger-push-target"
                ariaLabel="选择推送目标群组"
                value={pushTargetValue}
                options={[
                  { value: 'auto_preset', label: '目标：跟随预设私人群' },
                  { value: 'me', label: '目标：我的收藏 (Saved Messages)' },
                  ...tgDialogs.map((d) => ({
                    value: d.id,
                    label: `目标：${d.title}`,
                  })),
                ]}
                onChange={setPushTargetValue}
                size="sm"
                tone="card"
              />
              {tgStatus?.isAuthorized && onRefreshTgDialogs && (
                <button
                  type="button"
                  disabled={tgDialogsLoading}
                  onClick={onRefreshTgDialogs}
                  title="刷新 Telegram 对话列表"
                  aria-label="刷新 Telegram 对话列表"
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center w-7 h-7 rounded-md cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tgDialogsLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
              {!tgStatus?.isAuthorized && onOpenTgLogin ? (
                <button
                  id="btn-ledger-open-tg-login"
                  type="button"
                  onClick={onOpenTgLogin}
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Send className="w-3 h-3" />
                  <span>登录 TG 后推送</span>
                </button>
              ) : (
                <button
                  id="btn-ledger-batch-push-tg"
                  type="button"
                  disabled={selectedVisibleIds.length === 0 || pushingToTg}
                  onClick={() => void handleBatchPushToTg()}
                  className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Send className="w-3 h-3" />
                  <span>
                    {pushingToTg
                      ? '推送中...'
                      : `推送到 TG${selectedVisibleIds.length > 0 ? ` (${selectedVisibleIds.length})` : ''}`}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="ui-scroll flex-1 overflow-y-auto divide-y divide-[var(--ui-border)] text-xs">
          {activeTab === 'history' ? (
            loading && entries.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-[var(--ui-text-muted)]">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>正在加载记录...</span>
              </div>
            ) : entries.length === 0 ? (
              search.trim() ? (
                <div className="py-12 px-4 text-center space-y-2.5 text-[var(--ui-text-muted)]">
                  <p>没有匹配「{search.trim()}」的去重记录</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      void loadHistory('');
                    }}
                    className="ui-btn-tactile ui-btn-secondary h-7 px-3 rounded-md cursor-pointer"
                  >
                    清空搜索
                  </button>
                </div>
              ) : (
                <div className="py-12 px-4 text-center space-y-2 text-[var(--ui-text-muted)]">
                  <p className="font-medium text-[var(--ui-text-secondary)]">全局去重台账为空</p>
                  <p className="text-[11px] text-[var(--ui-text-muted)]">
                    完成下载任务后会自动写入去重记录，用于跳过已抓过的推文与文件
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void loadHistory(search)}
                      className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 h-7 px-3 rounded-md cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>刷新</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="ui-btn-tactile ui-btn-primary h-7 px-3 rounded-md font-medium cursor-pointer"
                    >
                      关闭返回
                    </button>
                  </div>
                </div>
              )
            ) : (
              entries.map((entry, idx) => {
                const jumpUrl = resolveRecordJumpUrl({
                  url: entry.url,
                  platformId: entry.platformId,
                  filename: entry.filename,
                });
                const isVideo = VIDEO_EXT_RE.test(entry.filename || '');
                const pidRaw = String(entry.platformId || '').trim();
                const pidSub = pidRaw.startsWith('x:') ? pidRaw.slice(2).trim() : '';
                const fnamePairM = (entry.filename || '').match(/(\d{15,20})_(\d{1,3})(?=[._\s-]|$)/);
                const xPairKey = pidSub.includes('_')
                  ? pidSub
                  : fnamePairM
                    ? `${fnamePairM[1]}_${fnamePairM[2]}`
                    : '';
                const tweetId =
                  extractTweetIdFromText(entry.platformId) ||
                  extractTweetIdFromText(entry.url) ||
                  extractTweetIdFromText(entry.filename);
                const thumbSrc = isVideo
                  ? ''
                  : getMediaThumbnailUrl({
                      dir: outputDir,
                      filename: entry.filename,
                      platformId: entry.platformId,
                      xPairKey,
                      xTweetId: tweetId,
                    });
                const displayTitle = entry.filename || entry.platformId;
                return (
                  <div
                    key={`${entry.id ?? entry.lineIndex}-${idx}`}
                    className="px-4 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-[var(--ui-surface-hover)] transition-colors"
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-3">
                      <LedgerThumbnail
                        src={thumbSrc}
                        alt={displayTitle}
                        isVideo={isVideo}
                        onClick={() =>
                          setPreviewItem({
                            src: thumbSrc,
                            title: displayTitle,
                            subtitle: [entry.platformId, entry.timestamp].filter(Boolean).join(' · '),
                            jumpUrl,
                          })
                        }
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                          <span className="font-mono font-medium text-[var(--ui-text)] truncate max-w-full">
                            {displayTitle}
                          </span>
                          {entry.platformId && (
                            <span className="font-mono text-[11px] text-[var(--ui-text-muted)] shrink-0 tabular-nums">
                              · {entry.platformId}
                            </span>
                          )}
                          {entry.timestamp && (
                            <span className="text-[11px] text-[var(--ui-text-muted)] shrink-0 tabular-nums">
                              · {entry.timestamp}
                            </span>
                          )}
                        </div>
                        {jumpUrl && (
                          <button
                            type="button"
                            onClick={() => openTargetUrl(jumpUrl)}
                            title={jumpUrl}
                            className="font-mono text-[11px] text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:underline truncate block max-w-full text-left cursor-pointer"
                          >
                            {jumpUrl}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 shrink-0">
                      {jumpUrl && (
                        <button
                          type="button"
                          onClick={() => openTargetUrl(jumpUrl)}
                          title={`打开原帖：${jumpUrl}`}
                          aria-label="打开原帖"
                          className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center w-7 h-7 rounded-md cursor-pointer shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveEntry(entry)}
                        className="ui-btn-tactile shrink-0 h-7 px-2.5 rounded-md text-xs border border-[var(--ui-border)] text-[var(--ui-text-secondary)] hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        移除
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : loading && aiRecords.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-[var(--ui-text-muted)]">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>正在加载记录...</span>
            </div>
          ) : aiRecords.length === 0 ? (
            search.trim() || selectedPresetFilter !== 'all' ? (
              <div className="py-12 px-4 text-center space-y-2.5 text-[var(--ui-text-muted)]">
                <p>
                  当前筛选条件下暂无{activeTab === 'rejected' ? '淘汰' : '通过'}记录
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSelectedPresetFilter('all');
                    void loadAiRecords(activeTab, '', 'all');
                  }}
                  className="ui-btn-tactile ui-btn-secondary h-7 px-3 rounded-md cursor-pointer"
                >
                  重置筛选
                </button>
              </div>
            ) : (
              <div className="py-12 px-4 text-center space-y-2 text-[var(--ui-text-muted)]">
                <p className="font-medium text-[var(--ui-text-secondary)]">
                  暂无 AI {activeTab === 'rejected' ? '淘汰' : '通过'}记录
                </p>
                <p className="text-[11px] text-[var(--ui-text-muted)]">
                  开启「AI 识图」并执行检索下载后，{activeTab === 'rejected' ? '被判定跳过' : '筛选命中'}的图片会汇总于此
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void loadAiRecords(activeTab, search, selectedPresetFilter)}
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 h-7 px-3 rounded-md cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>刷新</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="ui-btn-tactile ui-btn-primary h-7 px-3 rounded-md font-medium cursor-pointer"
                  >
                    关闭返回
                  </button>
                </div>
              </div>
            )
          ) : (
            aiRecords.map((rec) => {
              const jumpUrl = resolveRecordJumpUrl({
                sourceUrl: rec.source_url,
                tweetId: rec.x_tweet_id,
                filename: rec.filename,
                author: rec.author,
              });
              const isVideo =
                VIDEO_EXT_RE.test(rec.filename || '') ||
                VIDEO_EXT_RE.test(rec.orig_url || '') ||
                VIDEO_EXT_RE.test(rec.media_url || '') ||
                (rec.media_url || '').toLowerCase().includes('video.twimg.com');
              const presetFolder = (rec.preset_id ? presetFolderMap.get(rec.preset_id) : '') || rec.preset_name || '';
              const thumbSrc = isVideo
                ? ''
                : getMediaThumbnailUrl({
                    dir: outputDir,
                    filename: rec.filename,
                    author: rec.author,
                    presetFolder,
                    xPairKey: rec.x_pair_key,
                    xTweetId: rec.x_tweet_id,
                    thumbUrl: rec.thumb_url,
                    origUrl: rec.orig_url,
                    mediaUrl: rec.media_url,
                  });
              const displayTitle = rec.filename || rec.x_pair_key;
              const isRowSelected = activeTab === 'passed' && selectedPassedSet.has(rec.id);
              return (
                <div
                  key={rec.id}
                  className={`px-4 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 transition-colors ${
                    isRowSelected ? 'bg-[var(--ui-accent-soft)]/35' : 'hover:bg-[var(--ui-surface-hover)]'
                  }`}
                >
                  <div className="min-w-0 flex-1 flex items-center gap-3">
                    {activeTab === 'passed' && (
                      <input
                        type="checkbox"
                        aria-label={`选择 ${displayTitle}`}
                        checked={isRowSelected}
                        onChange={(e) => togglePassedSelection(rec.id, e.target.checked)}
                        className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox shrink-0 cursor-pointer"
                      />
                    )}
                    <LedgerThumbnail
                      src={thumbSrc}
                      alt={displayTitle}
                      isVideo={isVideo}
                      onClick={() =>
                        setPreviewItem({
                          src: thumbSrc,
                          title: displayTitle,
                          subtitle: [
                            rec.preset_name || '默认预设',
                            rec.author ? (rec.x_pair_key?.startsWith('tg:') ? rec.author : `@${rec.author}`) : '',
                            rec.reason || '',
                          ]
                            .filter(Boolean)
                            .join(' · '),
                          jumpUrl,
                        })
                      }
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-mono font-medium text-[var(--ui-text)] truncate max-w-full">
                          {displayTitle}
                        </span>
                        <span className="text-[11px] text-[var(--ui-text-secondary)] shrink-0">
                          · {rec.preset_name || '默认预设'}
                        </span>
                        {rec.author && (
                          <span className="text-[11px] text-[var(--ui-text-secondary)] shrink-0">
                            {rec.x_pair_key?.startsWith('tg:') ? rec.author : `@${rec.author}`}
                          </span>
                        )}
                        {rec.model && (
                          <span className="font-mono text-[11px] text-[var(--ui-text-muted)] shrink-0">
                            · {rec.model}
                          </span>
                        )}
                        {rec.created_at && (
                          <span className="text-[11px] text-[var(--ui-text-muted)] shrink-0 tabular-nums">
                            · {rec.created_at}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ui-text-secondary)] min-w-0">
                        <span className="truncate max-w-full sm:max-w-xl">原因：{rec.reason || '—'}</span>
                        {jumpUrl && (
                          <button
                            type="button"
                            onClick={() => openTargetUrl(jumpUrl)}
                            title={jumpUrl}
                            className="font-mono text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:underline truncate max-w-full sm:max-w-xs cursor-pointer text-left"
                          >
                            · {jumpUrl}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 shrink-0">
                    {jumpUrl && (
                      <button
                        type="button"
                        onClick={() => openTargetUrl(jumpUrl)}
                        title={`打开原帖：${jumpUrl}`}
                        aria-label="打开原帖"
                        className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center w-7 h-7 rounded-md cursor-pointer shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {activeTab === 'rejected' && (
                      <button
                        type="button"
                        disabled={rescuingId === rec.id}
                        onClick={() => void handleRescueRecord(rec)}
                        className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3 h-3" />
                        <span>{rescuingId === rec.id ? '下载中...' : '补下载'}</span>
                      </button>
                    )}
                    {activeTab === 'passed' && (
                      <button
                        type="button"
                        disabled={rejectingId === rec.id}
                        onClick={() => void handleRejectRecord(rec)}
                        title="删除本地图片、清除去重记录并移入 AI 淘汰记录"
                        className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{rejectingId === rec.id ? '处理中...' : '移入淘汰'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemoveAiRecord(rec)}
                      className="ui-btn-tactile h-7 px-2.5 rounded-md text-xs border border-[var(--ui-border)] text-[var(--ui-text-secondary)] hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      移除
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {previewItem &&
        createPortal(
          <div
            id="ledger-image-lightbox"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-8 bg-zinc-950/85"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPreviewItem(null);
            }}
          >
            <div className="relative max-w-[92vw] max-h-[90vh] flex flex-col items-center gap-3">
              <div className="flex items-center justify-between gap-4 w-full max-w-2xl text-xs text-zinc-200">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-medium truncate">{previewItem.title}</div>
                  {previewItem.subtitle && (
                    <div className="text-[11px] text-zinc-400 truncate mt-0.5">{previewItem.subtitle}</div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {previewItem.jumpUrl && (
                    <button
                      type="button"
                      onClick={() => openTargetUrl(previewItem.jumpUrl!)}
                      title={`打开原帖：${previewItem.jumpUrl}`}
                      aria-label="打开原帖"
                      className="p-2 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 hover:text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewItem(null)}
                    aria-label="关闭预览"
                    className="p-2 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 hover:text-white hover:bg-zinc-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {previewError || !previewItem.src ? (
                <div className="w-72 h-48 rounded-xl border border-zinc-800 bg-zinc-950 flex flex-col items-center justify-center gap-2 text-zinc-400 text-xs">
                  <ImageIcon className="w-6 h-6 text-zinc-500" />
                  <span>无法加载大图预览</span>
                  {previewItem.jumpUrl && (
                    <button
                      type="button"
                      onClick={() => openTargetUrl(previewItem.jumpUrl!)}
                      className="px-2.5 py-1 rounded-md border border-zinc-700 text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                    >
                      打开原帖
                    </button>
                  )}
                </div>
              ) : (
                <img
                  src={previewItem.src}
                  alt={previewItem.title}
                  referrerPolicy="no-referrer"
                  onError={() => setPreviewError(true)}
                  className="max-w-[90vw] max-h-[80vh] rounded-xl object-contain shadow-lg border border-zinc-800 bg-zinc-950"
                />
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

