import React, { useMemo, useState } from 'react';
import { BookOpen, Check, Loader2, Pencil, Plus, Save, Search, Trash2, X } from 'lucide-react';
import type {
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  TranslateLangCode,
} from '../types/console';
import { isWordInQuery, toggleKeywordInQuery } from '../utils/xQuery';

interface BuiltinLexiconPanelProps {
  open: boolean;
  onClose: () => void;
  words: string[];
  entries?: BuiltinLexiconEntry[];
  currentQuery: string;
  useOr: boolean;
  wrapOrParens?: boolean;
  onUpdateQuery: (nextQuery: string) => void;
  onAddWord: (word: string, sourceLang?: 'auto' | TranslateLangCode) => Promise<BuiltinLexiconMutationResult>;
  onUpdateEntry: (payload: BuiltinLexiconUpdatePayload) => Promise<BuiltinLexiconMutationResult>;
  onDeleteWord: (word: string) => Promise<BuiltinLexiconMutationResult>;
  accent?: 'indigo' | 'sky';
}

function parseSynonymInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，\r\n]+/)) {
    const cleaned = part.trim().replace(/^#+/, '').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export const BuiltinLexiconPanel: React.FC<BuiltinLexiconPanelProps> = ({
  open,
  onClose,
  words,
  entries = [],
  currentQuery,
  useOr,
  wrapOrParens = true,
  onUpdateQuery,
  onAddWord,
  onUpdateEntry,
  onDeleteWord,
  accent = 'indigo',
}) => {
  const [filterText, setFilterText] = useState('');
  const [withHash, setWithHash] = useState(true);
  const [addSourceLang, setAddSourceLang] = useState<'auto' | TranslateLangCode>('auto');
  const [newWordInput, setNewWordInput] = useState('');
  const [adding, setAdding] = useState(false);

  const [editMode, setEditMode] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [deletingWord, setDeletingWord] = useState('');

  const [editingTarget, setEditingTarget] = useState<{ index: number; originalWord: string } | null>(null);
  const [editZh, setEditZh] = useState('');
  const [editEn, setEditEn] = useState('');
  const [editJa, setEditJa] = useState('');
  const [editKo, setEditKo] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'info' | 'error';
    text: string;
    quickEditEntry?: { entry: BuiltinLexiconEntry; index: number; word: string };
  } | null>(null);

  const entryInfoByZh = useMemo(() => {
    const map = new Map<string, { entry: BuiltinLexiconEntry; index: number }>();
    entries.forEach((entry, index) => {
      for (const z of entry.zh || []) {
        const k = String(z || '').trim().toLowerCase();
        if (k && !map.has(k)) map.set(k, { entry, index });
      }
    });
    return map;
  }, [entries]);

  const visibleWords = useMemo(() => {
    const q = filterText.trim().replace(/^#+/, '').toLowerCase();
    if (!q) return words;
    return words.filter((w) => {
      if (w.toLowerCase().includes(q)) return true;
      const info = entryInfoByZh.get(w.toLowerCase());
      if (!info) return false;
      const { entry } = info;
      return [...(entry.zh || []), ...(entry.en || []), ...(entry.ja || []), ...(entry.ko || [])].some((t) =>
        String(t || '').toLowerCase().includes(q),
      );
    });
  }, [words, filterText, entryInfoByZh]);

  if (!open) return null;

  const borderClass =
    accent === 'sky'
      ? 'border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/25'
      : 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/25';
  const titleClass =
    accent === 'sky'
      ? 'text-sky-800 dark:text-sky-200'
      : 'text-emerald-800 dark:text-emerald-200';
  const activeChipClass =
    accent === 'sky'
      ? 'bg-sky-600 border-sky-600 text-white'
      : 'bg-indigo-600 border-indigo-600 text-white';

  const openEditorForEntry = (entry: BuiltinLexiconEntry, index: number, word: string) => {
    setEditingTarget({ index, originalWord: word });
    setEditZh((entry.zh || []).join(', '));
    setEditEn((entry.en || []).join(', '));
    setEditJa((entry.ja || []).join(', '));
    setEditKo((entry.ko || []).join(', '));
  };

  const openEditorForWord = (word: string) => {
    const info = entryInfoByZh.get(word.toLowerCase());
    if (info) {
      openEditorForEntry(info.entry, info.index, word);
    } else {
      openEditorForEntry({ zh: [word], en: [], ja: [], ko: [] }, -1, word);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newWordInput.trim().replace(/^#+/, '').trim();
    if (!cleaned || adding) return;
    setAdding(true);
    setFeedback(null);
    try {
      const res = await onAddWord(cleaned, addSourceLang);
      setNewWordInput('');
      const displayZh = res.displayZh || res.entry?.zh?.[0] || res.word;
      const quickEditEntry =
        res.entry && typeof res.entryIndex === 'number'
          ? { entry: res.entry, index: res.entryIndex, word: displayZh }
          : undefined;

      if (res.existed) {
        setFeedback({
          kind: 'info',
          text: `词条「${res.word}」已在内置词库中（词库中文展示：#${displayZh}）。`,
          quickEditEntry,
        });
      } else {
        const parts: string[] = [];
        if (res.entry?.zh?.length) parts.push(`中文: ${res.entry.zh.join(', ')}`);
        if (res.entry?.en?.length) parts.push(`EN: ${res.entry.en.join(', ')}`);
        if (res.entry?.ja?.length) parts.push(`JA: ${res.entry.ja.join(', ')}`);
        if (res.entry?.ko?.length) parts.push(`KO: ${res.entry.ko.join(', ')}`);
        const warnNote =
          res.warnings && res.warnings.length > 0
            ? `（提示：${res.warnings.join('；')}）`
            : '';
        setFeedback({
          kind: 'success',
          text: `已写入内置词库，词库显示「#${displayZh}」→ ${parts.join(' / ')}${warnNote}`,
          quickEditEntry,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '添加词汇失败',
      });
    } finally {
      setAdding(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTarget || savingEdit) return;
    const zhList = parseSynonymInput(editZh);
    if (zhList.length === 0) {
      setFeedback({
        kind: 'error',
        text: '中文写法至少需要保留 1 个词，以便在词库列表中展示。',
      });
      return;
    }
    const enList = parseSynonymInput(editEn);
    const jaList = parseSynonymInput(editJa);
    const koList = parseSynonymInput(editKo);

    setSavingEdit(true);
    setFeedback(null);
    try {
      const res = await onUpdateEntry({
        index: editingTarget.index >= 0 ? editingTarget.index : undefined,
        originalWord: editingTarget.originalWord,
        zh: zhList,
        en: enList,
        ja: jaList,
        ko: koList,
      });
      const updatedZh = res.displayZh || zhList[0];
      setEditingTarget(null);
      setFeedback({
        kind: 'success',
        text: `已保存「#${updatedZh}」的多语词条：中文[${zhList.join(', ')}] / EN[${enList.join(', ') || '—'}] / JA[${jaList.join(', ') || '—'}] / KO[${koList.join(', ') || '—'}]`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '保存词条修改失败',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (word: string) => {
    if (deletingWord) return;
    setDeletingWord(word);
    setFeedback(null);
    try {
      await onDeleteWord(word);
      if (editingTarget && editingTarget.originalWord.toLowerCase() === word.toLowerCase()) {
        setEditingTarget(null);
      }
      setFeedback({ kind: 'info', text: `已从内置词库删除「${word}」。` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '删除词汇失败',
      });
    } finally {
      setDeletingWord('');
    }
  };

  return (
    <div className={`mt-2.5 rounded-2xl border p-3.5 space-y-2.5 ${borderClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${titleClass}`}>
            <BookOpen className="w-3.5 h-3.5" />
            <span>词库</span>
          </span>
          <span className="text-[11px] text-slate-600 dark:text-slate-300">
            共 {words.length} 个中文展示词（
            {manageMode
              ? '点击右侧 × 删除'
              : editMode
                ? '点击任意词条修改四语写法'
                : '点击加入或移出搜索框'}
            ）
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选（中/英/日/韩）"
              className="w-32 sm:w-40 pl-7 pr-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={withHash}
              onChange={(e) => setWithHash(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            <span>默认带 #</span>
          </label>
          <button
            type="button"
            onClick={() => {
              setEditMode((v) => {
                const next = !v;
                if (next) setManageMode(false);
                else setEditingTarget(null);
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
              editMode
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400 hover:text-amber-600'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>{editMode ? '完成修改' : '修改词条'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setManageMode((v) => {
                const next = !v;
                if (next) {
                  setEditMode(false);
                  setEditingTarget(null);
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
              manageMode
                ? 'bg-rose-600 border-rose-600 text-white'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600'
            }`}
          >
            <Trash2 className="w-3 h-3" />
            <span>{manageMode ? '完成删减' : '删减词条'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="收起词库"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Add new word in ANY of the 4 languages & auto-complete the other 3 */}
      <form onSubmit={handleAddSubmit} className="flex flex-wrap items-center gap-2">
        <select
          value={addSourceLang}
          onChange={(e) => setAddSourceLang(e.target.value as 'auto' | TranslateLangCode)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          title="输入词汇语种（默认自动识别，中日汉字混合词可手动指定日文或中文）"
        >
          <option value="auto">自动识别语种</option>
          <option value="zh">中文</option>
          <option value="en">英文</option>
          <option value="ja">日文</option>
          <option value="ko">韩文</option>
        </select>
        <input
          type="text"
          value={newWordInput}
          onChange={(e) => setNewWordInput(e.target.value)}
          placeholder="输入中文、英文、日文或韩文词汇（自动补齐其余三语，词库仅显示中文）"
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        />
        <button
          type="submit"
          disabled={adding || !newWordInput.trim()}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors cursor-pointer shrink-0"
        >
          {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{adding ? '正在补齐...' : '添加并补齐四语'}</span>
        </button>
      </form>

      {feedback && (
        <div
          className={`rounded-lg px-2.5 py-1.5 text-[11px] border flex flex-wrap items-center justify-between gap-2 ${
            feedback.kind === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : feedback.kind === 'success'
                ? 'bg-emerald-100/80 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-white/80 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
          }`}
        >
          <span className="break-all">{feedback.text}</span>
          {feedback.quickEditEntry && (
            <button
              type="button"
              onClick={() => {
                setEditMode(true);
                setManageMode(false);
                openEditorForEntry(
                  feedback.quickEditEntry!.entry,
                  feedback.quickEditEntry!.index,
                  feedback.quickEditEntry!.word,
                );
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 font-medium hover:bg-amber-50 dark:hover:bg-amber-950/50 cursor-pointer shrink-0"
            >
              <Pencil className="w-3 h-3" />
              <span>修改此词条</span>
            </button>
          )}
        </div>
      )}

      {/* Inline 4-language entry editor */}
      {editingTarget && (
        <form
          onSubmit={handleSaveEdit}
          className="rounded-xl border border-amber-300 dark:border-amber-700/80 bg-white dark:bg-slate-900 p-3 space-y-2.5 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
              <Pencil className="w-3.5 h-3.5" />
              <span>修改词条：「{editingTarget.originalWord}」</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              多个同义词或写法请用逗号（, / ，）分隔，第 1 个为主展示词
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                中文写法（词库显示，至少保留 1 个）
              </label>
              <input
                type="text"
                value={editZh}
                onChange={(e) => setEditZh(e.target.value)}
                placeholder="例如：黑丝, 黑丝袜"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                英文写法 (EN)
              </label>
              <input
                type="text"
                value={editEn}
                onChange={(e) => setEditEn(e.target.value)}
                placeholder="例如：black pantyhose, black tights"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                日文写法 (JA)
              </label>
              <input
                type="text"
                value={editJa}
                onChange={(e) => setEditJa(e.target.value)}
                placeholder="例如：黒スト, 黒タイツ"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                韩文写法 (KO)
              </label>
              <input
                type="text"
                value={editKo}
                onChange={(e) => setEditKo(e.target.value)}
                placeholder="例如：검스, 검정 스타킹"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setEditingTarget(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white cursor-pointer"
            >
              {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{savingEdit ? '保存中...' : '保存修改'}</span>
            </button>
          </div>
        </form>
      )}

      {visibleWords.length === 0 ? (
        <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
          {filterText ? `没有匹配「${filterText}」的词条` : '词库暂无词条，可在上方添加'}
        </div>
      ) : (
        <div className="max-h-60 overflow-y-auto pr-1 flex flex-wrap gap-1.5">
          {visibleWords.map((word) => {
            const active = isWordInQuery(currentQuery, word);
            const info = entryInfoByZh.get(word.toLowerCase());
            const entry = info?.entry;
            const tip = entry
              ? `中文: ${(entry.zh || []).join(', ') || '—'} | EN: ${(entry.en || []).join(', ') || '—'} | JA: ${(entry.ja || []).join(', ') || '—'} | KO: ${(entry.ko || []).join(', ') || '—'}`
              : '';

            if (manageMode) {
              const isDel = deletingWord === word;
              return (
                <div
                  key={word}
                  title={tip}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-lg text-xs font-medium border bg-white dark:bg-slate-900 border-rose-200 dark:border-rose-800/80 text-slate-800 dark:text-slate-100"
                >
                  <span>{word}</span>
                  <button
                    type="button"
                    disabled={isDel}
                    onClick={() => handleDelete(word)}
                    className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 cursor-pointer disabled:opacity-50"
                    title={`从内置词库删除「${word}」`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            }

            if (editMode) {
              const isEditingThis =
                editingTarget && editingTarget.originalWord.toLowerCase() === word.toLowerCase();
              return (
                <button
                  key={word}
                  type="button"
                  title={tip}
                  onClick={() => openEditorForWord(word)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    isEditingThis
                      ? 'bg-amber-600 border-amber-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-800/80 text-slate-800 dark:text-slate-100 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300'
                  }`}
                >
                  <Pencil className="w-3 h-3 opacity-75 shrink-0" />
                  <span>{word}</span>
                </button>
              );
            }

            return (
              <button
                key={word}
                type="button"
                title={tip}
                onClick={() =>
                  onUpdateQuery(
                    toggleKeywordInQuery(currentQuery, word, useOr, {
                      withHash,
                      wrapOrParens,
                    }),
                  )
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? activeChipClass
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-300'
                }`}
              >
                {active && <Check className="w-3 h-3 shrink-0" />}
                <span>{withHash ? `#${word}` : word}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
