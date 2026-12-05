import React, { useCallback, useEffect, useState } from 'react';
import { BookMarked, Check, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { consoleApi, formatApiError } from '../../api/client';
import type { CustomLexiconEntry, TranslateLangCode } from '../../types/console';
import { parseSynonymInputList, TRANSLATE_LANGS, TRANSLATE_LANG_LABEL } from '../../utils/xQuery';

interface CustomLexiconModalProps {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export const CustomLexiconModal: React.FC<CustomLexiconModalProps> = ({ open, onClose, onChanged }) => {
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<CustomLexiconEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [armedClearAll, setArmedClearAll] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const [newSource, setNewSource] = useState('');
  const [newLang, setNewLang] = useState<TranslateLangCode>('en');
  const [newTerms, setNewTerms] = useState('');
  const [saving, setSaving] = useState(false);

  const loadEntries = useCallback(
    async (q = search) => {
      setLoading(true);
      setError('');
      try {
        const res = await consoleApi.getCustomLexicon(q.trim());
        setEntries(res.entries || []);
        setTotal(res.total || 0);
      } catch (err) {
        setError(formatApiError(err, '读取个人词库失败'));
      } finally {
        setLoading(false);
      }
    },
    [search],
  );

  useEffect(() => {
    if (!open) return;
    setArmedClearAll(false);
    setEditingId(null);
    loadEntries('');
  }, [open, loadEntries]);

  if (!open) return null;

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSynonymInputList(newTerms);
    if (!newSource.trim() || parsed.length === 0) {
      setError('请填写原词条与至少一个译词/同义词');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await consoleApi.saveCustomLexicon({
        source_text: newSource.trim(),
        target_lang: newLang,
        terms: parsed,
      });
      setNewSource('');
      setNewTerms('');
      await loadEntries(search);
      onChanged();
    } catch (err) {
      setError(formatApiError(err, '保存个人词条失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (entry: CustomLexiconEntry) => {
    const parsed = parseSynonymInputList(editDraft);
    if (parsed.length === 0) {
      setError('译词内容不能为空');
      return;
    }
    setError('');
    try {
      await consoleApi.saveCustomLexicon({
        source_text: entry.source_display || entry.source_key,
        source_lang: entry.source_lang,
        target_lang: entry.target_lang,
        terms: parsed,
      });
      setEditingId(null);
      await loadEntries(search);
      onChanged();
    } catch (err) {
      setError(formatApiError(err, '更新词条失败'));
    }
  };

  const handleDeleteEntry = async (entry: CustomLexiconEntry) => {
    setError('');
    try {
      await consoleApi.deleteCustomLexicon({ id: entry.id });
      await loadEntries(search);
      onChanged();
    } catch (err) {
      setError(formatApiError(err, '删除词条失败'));
    }
  };

  const handleClearAll = async () => {
    if (!armedClearAll) {
      setArmedClearAll(true);
      return;
    }
    setError('');
    try {
      await consoleApi.deleteCustomLexicon({ clearAll: true });
      setArmedClearAll(false);
      await loadEntries('');
      onChanged();
    } catch (err) {
      setError(formatApiError(err, '清空个人词库失败'));
    }
  };

  return (
    <div
      id="custom-lexicon-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[85vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <BookMarked className="w-4 h-4 text-indigo-500" />
            <span>个人词库管理 (共 {total} 条)</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add new custom rule */}
        <form
          onSubmit={handleAddEntry}
          className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex flex-wrap items-center gap-2 text-xs shrink-0"
        >
          <input
            id="lexicon-new-source"
            type="text"
            value={newSource}
            onChange={(e) => setNewSource(e.target.value)}
            placeholder="原词或 #标签（如：#黑丝）"
            className="w-40 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <select
            id="lexicon-new-lang"
            value={newLang}
            onChange={(e) => setNewLang(e.target.value as TranslateLangCode)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {TRANSLATE_LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <input
            id="lexicon-new-terms"
            type="text"
            value={newTerms}
            onChange={(e) => setNewTerms(e.target.value)}
            placeholder="译词/同义词，多个用逗号分隔（如：black pantyhose, nylons）"
            className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <button
            id="btn-lexicon-add"
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-medium bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>添加</span>
          </button>
        </form>

        {/* Search & actions bar */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="lexicon-search-input"
                type="text"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  loadEntries(val);
                }}
                placeholder="筛选原词或译词..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70"
              />
            </div>
            <button
              type="button"
              onClick={() => loadEntries(search)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          <button
            id="btn-lexicon-clear-all"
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
            <span>{armedClearAll ? '再次点击确认清空' : '清空个人词库'}</span>
          </button>
        </div>

        {error && (
          <div className="px-5 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 border-b border-rose-200 dark:border-rose-800">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {loading && entries.length === 0 ? (
            <div className="py-12 text-center text-slate-400">正在加载个人词库...</div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              {search ? '没有匹配的个人词条。' : '暂无个人词库记录，在翻译卡片点 ✎ 修改译词后会自动保存到这里。'}
            </div>
          ) : (
            entries.map((entry) => {
              const isEditing = editingId === entry.id;
              return (
                <div
                  key={entry.id}
                  className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                        {entry.source_display || entry.source_key}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                        {TRANSLATE_LANG_LABEL[entry.target_lang] || entry.target_lang}
                      </span>
                      <span className="text-[10px] text-slate-400">{entry.updated_at}</span>
                    </div>

                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveEdit(entry);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          className="flex-1 px-2 py-1 rounded border border-indigo-400 bg-white dark:bg-slate-800 font-mono text-xs focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(entry)}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-indigo-600 text-white text-[11px] cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>保存</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {entry.terms.map((t, ti) => (
                          <span
                            key={`${entry.id}-${ti}`}
                            className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(entry.id);
                          setEditDraft(entry.terms.join(', '));
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-indigo-600 hover:border-indigo-300 cursor-pointer"
                        title="编辑同义词"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteEntry(entry)}
                      className="px-2.5 py-1 rounded-lg text-[11px] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
