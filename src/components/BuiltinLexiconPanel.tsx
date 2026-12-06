import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  FolderPlus,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  TranslateLangCode,
} from '../types/console';
import { isWordInQuery, toggleKeywordInQuery } from '../utils/xQuery';

type LexiconSortBy = 'default' | 'name' | 'clicks';
type LexiconSortDir = 'asc' | 'desc';

interface BuiltinLexiconPanelProps {
  open: boolean;
  onClose: () => void;
  words: string[];
  entries?: BuiltinLexiconEntry[];
  categories?: string[];
  currentQuery: string;
  useOr: boolean;
  wrapOrParens?: boolean;
  onUpdateQuery: (nextQuery: string) => void;
  onAddWord: (
    word: string,
    sourceLang?: 'auto' | TranslateLangCode,
    category?: string,
  ) => Promise<BuiltinLexiconMutationResult>;
  onUpdateEntry: (payload: BuiltinLexiconUpdatePayload) => Promise<BuiltinLexiconMutationResult>;
  onDeleteWord: (word: string) => Promise<BuiltinLexiconMutationResult>;
  onRecordClick?: (word: string) => void;
  onMoveWord?: (word: string, category: string) => Promise<BuiltinLexiconMutationResult>;
  onAddCategory?: (name: string) => Promise<BuiltinLexiconMutationResult>;
  onDeleteCategory?: (name: string) => Promise<BuiltinLexiconMutationResult>;
  accent?: 'indigo' | 'sky';
}

const SORT_PREFS_STORAGE_KEY = 'gdl_lexicon_sort_prefs';

function loadLexiconPrefs(): { sortBy: LexiconSortBy; sortDir: LexiconSortDir; groupView: boolean } {
  try {
    const raw = localStorage.getItem(SORT_PREFS_STORAGE_KEY);
    if (!raw) return { sortBy: 'default', sortDir: 'desc', groupView: true };
    const parsed = JSON.parse(raw) as Partial<{
      sortBy: LexiconSortBy;
      sortDir: LexiconSortDir;
      groupView: boolean;
    }>;
    const sortBy: LexiconSortBy =
      parsed.sortBy === 'name' || parsed.sortBy === 'clicks' ? parsed.sortBy : 'default';
    const sortDir: LexiconSortDir = parsed.sortDir === 'asc' ? 'asc' : 'desc';
    const groupView = typeof parsed.groupView === 'boolean' ? parsed.groupView : true;
    return { sortBy, sortDir, groupView };
  } catch {
    return { sortBy: 'default', sortDir: 'desc', groupView: true };
  }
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

interface WordItem {
  word: string;
  orderIndex: number;
  category: string;
  clicks: number;
  entry?: BuiltinLexiconEntry;
  entryIndex: number;
}

export const BuiltinLexiconPanel: React.FC<BuiltinLexiconPanelProps> = ({
  open,
  onClose,
  words,
  entries = [],
  categories: propCategories = [],
  currentQuery,
  useOr,
  wrapOrParens = true,
  onUpdateQuery,
  onAddWord,
  onUpdateEntry,
  onDeleteWord,
  onRecordClick,
  onMoveWord,
  onAddCategory,
  onDeleteCategory,
}) => {
  const initialPrefs = useMemo(() => loadLexiconPrefs(), []);
  const [filterText, setFilterText] = useState('');
  const [withHash, setWithHash] = useState(true);
  const [sortBy, setSortBy] = useState<LexiconSortBy>(initialPrefs.sortBy);
  const [sortDir, setSortDir] = useState<LexiconSortDir>(initialPrefs.sortDir);
  const [groupView, setGroupView] = useState<boolean>(initialPrefs.groupView);
  const [activeCategory, setActiveCategory] = useState<string>('all');

  const [addSourceLang, setAddSourceLang] = useState<'auto' | TranslateLangCode>('auto');
  const [addCategory, setAddCategory] = useState<string>('');
  const [newWordInput, setNewWordInput] = useState('');
  const [adding, setAdding] = useState(false);

  const [creatingCat, setCreatingCat] = useState(false);
  const [newCatInput, setNewCatInput] = useState('');
  const [savingCat, setSavingCat] = useState(false);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<string | null>(null);
  const [deletingCat, setDeletingCat] = useState<string>('');

  const [editMode, setEditMode] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deletingWord, setDeletingWord] = useState('');

  const [draggingWord, setDraggingWord] = useState<string | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);

  const [editingTarget, setEditingTarget] = useState<{ index: number; originalWord: string } | null>(null);
  const [editZh, setEditZh] = useState('');
  const [editEn, setEditEn] = useState('');
  const [editJa, setEditJa] = useState('');
  const [editKo, setEditKo] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'info' | 'error';
    text: string;
    quickEditEntry?: { entry: BuiltinLexiconEntry; index: number; word: string };
  } | null>(null);

  const lastTagDeleteEventRef = useRef<Event | null>(null);
  const newCatInputRef = useRef<HTMLInputElement>(null);

  // Persist sorting/grouping prefs
  useEffect(() => {
    try {
      localStorage.setItem(SORT_PREFS_STORAGE_KEY, JSON.stringify({ sortBy, sortDir, groupView }));
    } catch {
      // ignore
    }
  }, [sortBy, sortDir, groupView]);

  // Auto-exit delete mode when clicking anywhere outside tag elements or pressing Escape
  useEffect(() => {
    if (!open || !deleteMode) return;
    let active = true;
    const handleDocClick = (ev: MouseEvent) => {
      if (!active) return;
      if (lastTagDeleteEventRef.current === ev) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-lexicon-tag="true"]')) return;
      if (target?.closest('[data-lexicon-delete-toggle="true"]')) return;
      setDeleteMode(false);
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setDeleteMode(false);
      }
    };
    const timer = window.setTimeout(() => {
      document.addEventListener('click', handleDocClick);
      document.addEventListener('keydown', handleKeyDown);
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('click', handleDocClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, deleteMode]);

  useEffect(() => {
    if (creatingCat) {
      newCatInputRef.current?.focus();
    }
  }, [creatingCat]);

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

  const categories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of propCategories) {
      const c = String(raw || '').trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        list.push(c);
      }
    }
    for (const entry of entries) {
      const c = String(entry.category || '').trim() || '未分类';
      if (!seen.has(c)) {
        seen.add(c);
        list.push(c);
      }
    }
    if (list.length === 0) list.push('未分类');
    return list;
  }, [propCategories, entries]);

  // Keep activeCategory valid when categories change
  useEffect(() => {
    if (activeCategory !== 'all' && !categories.includes(activeCategory)) {
      setActiveCategory('all');
    }
  }, [activeCategory, categories]);

  // Default new word category intelligently
  useEffect(() => {
    if (activeCategory !== 'all' && categories.includes(activeCategory)) {
      setAddCategory(activeCategory);
    } else if (!addCategory || !categories.includes(addCategory)) {
      setAddCategory(categories[0] || '未分类');
    }
  }, [activeCategory, categories, addCategory]);

  const allItems = useMemo<WordItem[]>(() => {
    return words.map((word, orderIndex) => {
      const info = entryInfoByZh.get(word.toLowerCase());
      const entry = info?.entry;
      const category = String(entry?.category || '').trim() || '未分类';
      const clicks = typeof entry?.clicks === 'number' && Number.isFinite(entry.clicks) ? entry.clicks : 0;
      return {
        word,
        orderIndex,
        category,
        clicks,
        entry,
        entryIndex: info?.index ?? -1,
      };
    });
  }, [words, entryInfoByZh]);

  const filteredItems = useMemo(() => {
    const q = filterText.trim().replace(/^#+/, '').toLowerCase();
    const list = q
      ? allItems.filter((item) => {
          if (item.word.toLowerCase().includes(q)) return true;
          if (item.category.toLowerCase().includes(q)) return true;
          if (!item.entry) return false;
          return [
            ...(item.entry.zh || []),
            ...(item.entry.en || []),
            ...(item.entry.ja || []),
            ...(item.entry.ko || []),
          ].some((t) => String(t || '').toLowerCase().includes(q));
        })
      : allItems;

    const sorted = [...list];
    if (sortBy === 'name') {
      sorted.sort((a, b) => {
        const cmp = a.word.localeCompare(b.word, 'zh-Hans-CN', {
          sensitivity: 'base',
          numeric: true,
        });
        return sortDir === 'asc' ? cmp : -cmp;
      });
    } else if (sortBy === 'clicks') {
      sorted.sort((a, b) => {
        if (b.clicks !== a.clicks) {
          return sortDir === 'desc' ? b.clicks - a.clicks : a.clicks - b.clicks;
        }
        return a.orderIndex - b.orderIndex;
      });
    }
    return sorted;
  }, [allItems, filterText, sortBy, sortDir]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of categories) map.set(c, 0);
    for (const item of filteredItems) {
      map.set(item.category, (map.get(item.category) || 0) + 1);
    }
    return map;
  }, [categories, filteredItems]);

  const groupedSections = useMemo(() => {
    const isFiltering = filterText.trim().length > 0;
    const targetCats =
      activeCategory === 'all'
        ? categories
        : categories.filter((c) => c === activeCategory);

    return targetCats
      .map((cat) => ({
        category: cat,
        items: filteredItems.filter((item) => item.category === cat),
      }))
      .filter((sec) => {
        if (activeCategory !== 'all') return true;
        if (isFiltering) return sec.items.length > 0;
        return true;
      });
  }, [activeCategory, categories, filteredItems, filterText]);

  const flatVisibleItems = useMemo(() => {
    if (activeCategory === 'all') return filteredItems;
    return filteredItems.filter((item) => item.category === activeCategory);
  }, [activeCategory, filteredItems]);

  if (!open) return null;

  const openEditorForEntry = (entry: BuiltinLexiconEntry, index: number, word: string) => {
    setEditingTarget({ index, originalWord: word });
    setEditZh((entry.zh || []).join(', '));
    setEditEn((entry.en || []).join(', '));
    setEditJa((entry.ja || []).join(', '));
    setEditKo((entry.ko || []).join(', '));
    setEditCategory(String(entry.category || '').trim() || categories[0] || '未分类');
  };

  const openEditorForWord = (word: string) => {
    const info = entryInfoByZh.get(word.toLowerCase());
    if (info) {
      openEditorForEntry(info.entry, info.index, word);
    } else {
      openEditorForEntry(
        { zh: [word], en: [], ja: [], ko: [], category: categories[0] || '未分类', clicks: 0 },
        -1,
        word,
      );
    }
  };

  const handleSortClick = (nextSort: LexiconSortBy) => {
    if (nextSort === 'default') {
      setSortBy('default');
      return;
    }
    if (sortBy === nextSort) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(nextSort);
      setSortDir(nextSort === 'name' ? 'asc' : 'desc');
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newWordInput.trim().replace(/^#+/, '').trim();
    if (!cleaned || adding) return;
    setAdding(true);
    setFeedback(null);
    try {
      const targetCat = addCategory || (activeCategory !== 'all' ? activeCategory : categories[0]);
      const res = await onAddWord(cleaned, addSourceLang, targetCat);
      setNewWordInput('');
      const displayZh = res.displayZh || res.entry?.zh?.[0] || res.word || cleaned;
      const quickEditEntry =
        res.entry && typeof res.entryIndex === 'number'
          ? { entry: res.entry, index: res.entryIndex, word: displayZh }
          : undefined;

      if (res.existed) {
        setFeedback({
          kind: 'info',
          text: `词条「${res.word}」已存在（#${displayZh} · ${res.entry?.category || '未分类'}）。`,
          quickEditEntry,
        });
      } else {
        const parts: string[] = [];
        if (res.entry?.zh?.length) parts.push(`中文: ${res.entry.zh.join(', ')}`);
        if (res.entry?.en?.length) parts.push(`EN: ${res.entry.en.join(', ')}`);
        if (res.entry?.ja?.length) parts.push(`JA: ${res.entry.ja.join(', ')}`);
        if (res.entry?.ko?.length) parts.push(`KO: ${res.entry.ko.join(', ')}`);
        const warnNote =
          res.warnings && res.warnings.length > 0 ? `（${res.warnings.join('；')}）` : '';
        setFeedback({
          kind: 'success',
          text: `已添加「#${displayZh}」到「${res.entry?.category || targetCat}」→ ${parts.join(' / ')}${warnNote}`,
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
        text: '中文写法至少需要保留 1 个词。',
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
        category: editCategory || undefined,
      });
      const updatedZh = res.displayZh || zhList[0];
      setEditingTarget(null);
      setFeedback({
        kind: 'success',
        text: `已保存「#${updatedZh}」`,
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
      setFeedback({ kind: 'info', text: `已删除「${word}」。` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '删除词汇失败',
      });
    } finally {
      setDeletingWord('');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCatInput.trim();
    if (!name || savingCat || !onAddCategory) return;
    setSavingCat(true);
    setFeedback(null);
    try {
      await onAddCategory(name);
      setNewCatInput('');
      setCreatingCat(false);
      setFeedback({ kind: 'success', text: `已创建大类「${name}」，可将标签拖入其中。` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '创建大类失败',
      });
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategoryClick = async (cat: string, itemCount: number) => {
    if (!onDeleteCategory || deletingCat) return;
    if (categories.length <= 1) {
      setFeedback({ kind: 'error', text: '至少需要保留一个大类' });
      return;
    }
    if (itemCount > 0 && confirmDeleteCat !== cat) {
      setConfirmDeleteCat(cat);
      return;
    }
    setDeletingCat(cat);
    setConfirmDeleteCat(null);
    setFeedback(null);
    try {
      const res = await onDeleteCategory(cat);
      if (activeCategory === cat) setActiveCategory('all');
      setFeedback({
        kind: 'info',
        text:
          itemCount > 0
            ? `已移除大类「${cat}」，其中 ${itemCount} 个词条已移至「${res.fallbackCategory || '未分类'}」。`
            : `已移除空大类「${cat}」。`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '删除大类失败',
      });
    } finally {
      setDeletingCat('');
    }
  };

  const handleDropToCategory = async (e: React.DragEvent, targetCategory: string) => {
    e.preventDefault();
    e.stopPropagation();
    const word = draggingWord || e.dataTransfer.getData('text/plain');
    setDragOverCategory(null);
    setDraggingWord(null);
    if (!word || !onMoveWord) return;
    const item = allItems.find((it) => it.word.toLowerCase() === word.toLowerCase());
    if (item && item.category === targetCategory) return;
    try {
      await onMoveWord(word, targetCategory);
      setFeedback({
        kind: 'success',
        text: `已将「${word}」移至「${targetCategory}」`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '移动分类失败',
      });
    }
  };

  const renderTag = (item: WordItem) => {
    const { word, clicks, entry, category } = item;
    const active = isWordInQuery(currentQuery, word);
    const baseTip = entry
      ? `大类: ${category} · 点击 ${clicks} 次 | 中文: ${(entry.zh || []).join(', ') || '—'} | EN: ${(entry.en || []).join(', ') || '—'} | JA: ${(entry.ja || []).join(', ') || '—'} | KO: ${(entry.ko || []).join(', ') || '—'}`
      : `大类: ${category}`;

    if (deleteMode) {
      const isDel = deletingWord === word;
      return (
        <button
          key={word}
          type="button"
          data-lexicon-tag="true"
          disabled={isDel}
          title={`点击直接删除「${word}」`}
          onClick={(e) => {
            lastTagDeleteEventRef.current = e.nativeEvent;
            void handleDelete(word);
          }}
          className="group relative inline-flex items-center justify-center px-2.5 py-1 rounded-md text-xs font-medium border border-rose-300/90 dark:border-rose-800/80 bg-white dark:bg-[#1C1B19] text-stone-800 dark:text-stone-100 hover:bg-rose-600 hover:border-rose-600 hover:text-white dark:hover:bg-rose-600 dark:hover:border-rose-600 transition-colors cursor-pointer disabled:opacity-50 overflow-hidden"
        >
          <span className="transition-opacity duration-150 group-hover:opacity-15 group-hover:line-through whitespace-nowrap">
            {word}
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-150 text-[11px] font-semibold"
          >
            {isDel ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <>
                <Trash2 className="w-3 h-3" />
                <span>删除</span>
              </>
            )}
          </span>
        </button>
      );
    }

    if (editMode) {
      const isEditingThis =
        editingTarget && editingTarget.originalWord.toLowerCase() === word.toLowerCase();
      return (
        <button
          key={word}
          type="button"
          title={baseTip}
          onClick={() => openEditorForWord(word)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            isEditingThis
              ? 'bg-amber-600 border-amber-600 text-white'
              : 'bg-white dark:bg-[#1C1B19] border-amber-200 dark:border-amber-800/70 text-stone-800 dark:text-stone-100 hover:border-amber-500'
          }`}
        >
          <Pencil className="w-3 h-3 opacity-70 shrink-0" />
          <span>{word}</span>
        </button>
      );
    }

    const isDragging = draggingWord === word;
    const canDrag = Boolean(onMoveWord);
    return (
      <button
        key={word}
        type="button"
        draggable={canDrag}
        onDragStart={(e) => {
          if (!canDrag) return;
          setDraggingWord(word);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', word);
        }}
        onDragEnd={() => {
          setDraggingWord(null);
          setDragOverCategory(null);
        }}
        title={canDrag ? `${baseTip}（按住可拖动到其他大类）` : baseTip}
        onClick={() => {
          onRecordClick?.(word);
          onUpdateQuery(
            toggleKeywordInQuery(currentQuery, word, useOr, {
              withHash,
              wrapOrParens,
            }),
          );
        }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer select-none ${
          isDragging ? 'opacity-45' : ''
        } ${
          active
            ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
            : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:border-[#C96442]/50 hover:text-[#C96442] dark:hover:text-[#D97757]'
        }`}
      >
        {active && <Check className="w-3 h-3 shrink-0" />}
        <span>{withHash ? `#${word}` : word}</span>
        {clicks > 0 && (
          <span
            className={`text-[10px] font-mono tabular-nums ${
              active ? 'text-white/85' : 'text-stone-400 dark:text-stone-500'
            }`}
          >
            {clicks}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="mt-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513]/70 p-4 space-y-3.5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5">
          <span className="text-[13px] font-semibold text-stone-900 dark:text-stone-100">词库</span>
          <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            共 {words.length} 词 · {categories.length} 类
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选"
              className="w-28 sm:w-36 h-8 pl-8 pr-2.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
            />
          </div>

          {/* Sort segmented control */}
          <div
            className="inline-flex items-center p-0.5 h-8 rounded-lg bg-stone-200/70 dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800"
            role="group"
            aria-label="排序方式"
          >
            <button
              type="button"
              onClick={() => handleSortClick('default')}
              className={`inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'default'
                  ? 'bg-white dark:bg-[#262421] text-[#C96442] dark:text-[#D97757] shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              <span>默认</span>
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('name')}
              className={`inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'name'
                  ? 'bg-white dark:bg-[#262421] text-[#C96442] dark:text-[#D97757] shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              <span>名称</span>
              {sortBy === 'name' ? (
                sortDir === 'asc' ? (
                  <ArrowUp className="w-3 h-3" />
                ) : (
                  <ArrowDown className="w-3 h-3" />
                )
              ) : (
                <ArrowUpDown className="w-3 h-3 opacity-45" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('clicks')}
              className={`inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'clicks'
                  ? 'bg-white dark:bg-[#262421] text-[#C96442] dark:text-[#D97757] shadow-xs'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              <span>点击</span>
              {sortBy === 'clicks' ? (
                sortDir === 'desc' ? (
                  <ArrowDown className="w-3 h-3" />
                ) : (
                  <ArrowUp className="w-3 h-3" />
                )
              ) : (
                <ArrowUpDown className="w-3 h-3 opacity-45" />
              )}
            </button>
          </div>

          {activeCategory === 'all' && (
            <button
              type="button"
              onClick={() => setGroupView((v) => !v)}
              title={groupView ? '当前按大类分组，点击切换平铺排序' : '当前平铺显示，点击切换按大类分组'}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {groupView ? <LayoutGrid className="w-3 h-3" /> : <List className="w-3 h-3" />}
              <span>{groupView ? '按大类' : '平铺'}</span>
            </button>
          )}

          <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-300 cursor-pointer select-none px-1 whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={withHash}
              onChange={(e) => setWithHash(e.target.checked)}
              className="rounded border-stone-300 dark:border-stone-600 accent-[#C96442] dark:accent-[#D97757]"
            />
            <span>带 #</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setEditMode((v) => {
                const next = !v;
                if (next) setDeleteMode(false);
                else setEditingTarget(null);
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              editMode
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>{editMode ? '完成修改' : '修改'}</span>
          </button>

          <button
            type="button"
            data-lexicon-delete-toggle="true"
            onClick={() => {
              setDeleteMode((v) => {
                const next = !v;
                if (next) {
                  setEditMode(false);
                  setEditingTarget(null);
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              deleteMode
                ? 'bg-rose-600 border-rose-600 text-white'
                : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800'
            }`}
          >
            <Trash2 className="w-3 h-3" />
            <span>删减</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer shrink-0"
            title="收起词库"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Category Filter Tabs (Drop Targets + Create Category) */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveCategory('all')}
          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeCategory === 'all'
              ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
              : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:border-[#C96442]/50'
          }`}
        >
          <span>全部</span>
          <span className={`font-mono text-[11px] tabular-nums ${activeCategory === 'all' ? 'text-white/85' : 'text-stone-400'}`}>
            {filteredItems.length}
          </span>
        </button>

        {categories.map((cat) => {
          const isSelected = activeCategory === cat;
          const isDropTarget = dragOverCategory === `tab:${cat}`;
          const count = categoryCounts.get(cat) || 0;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              onDragOver={(e) => {
                if (!draggingWord || !onMoveWord) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverCategory !== `tab:${cat}`) {
                  setDragOverCategory(`tab:${cat}`);
                }
              }}
              onDragLeave={() => {
                if (dragOverCategory === `tab:${cat}`) setDragOverCategory(null);
              }}
              onDrop={(e) => void handleDropToCategory(e, cat)}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isDropTarget
                  ? 'bg-[#C96442]/15 dark:bg-[#D97757]/20 border-[#C96442] dark:border-[#D97757] text-[#C96442] dark:text-[#D97757] ring-2 ring-[#C96442]/30'
                  : isSelected
                    ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
                    : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:border-[#C96442]/50'
              }`}
            >
              <span>{cat}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isSelected && !isDropTarget ? 'text-white/85' : 'text-stone-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}

        {onAddCategory && (
          creatingCat ? (
            <form onSubmit={handleCreateCategory} className="inline-flex items-center gap-1">
              <input
                ref={newCatInputRef}
                type="text"
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingCat(false);
                    setNewCatInput('');
                  }
                }}
                placeholder="输入大类名称"
                className="w-28 h-7 px-2 rounded-md border border-[#C96442] dark:border-[#D97757] bg-white dark:bg-[#1C1B19] text-xs focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingCat || !newCatInput.trim()}
                className="inline-flex items-center justify-center h-7 px-2 rounded-md bg-[#C96442] dark:bg-[#D97757] text-white text-xs font-medium disabled:opacity-45 cursor-pointer"
              >
                {savingCat ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingCat(false);
                  setNewCatInput('');
                }}
                className="inline-flex items-center justify-center h-7 px-1.5 rounded-md border border-stone-200 dark:border-stone-700 text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingCat(true)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium border border-dashed border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:border-[#C96442] hover:text-[#C96442] dark:hover:border-[#D97757] dark:hover:text-[#D97757] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3 h-3" />
              <span>新建大类</span>
            </button>
          )
        )}
      </div>

      {/* Streamlined delete-mode prompt */}
      {deleteMode && (
        <div className="rounded-lg px-3 py-1.5 text-xs bg-rose-50/90 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/80 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>悬停并直接点击标签即可删除，点击标签外任意位置自动完成。</span>
        </div>
      )}

      {/* Add new word */}
      <form onSubmit={handleAddSubmit} className="flex flex-wrap items-center gap-2">
        <select
          value={addSourceLang}
          onChange={(e) => setAddSourceLang(e.target.value as 'auto' | TranslateLangCode)}
          className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-700 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
        >
          <option value="auto">自动识别语种</option>
          <option value="zh">中文</option>
          <option value="en">英文</option>
          <option value="ja">日文</option>
          <option value="ko">韩文</option>
        </select>
        <select
          value={addCategory}
          onChange={(e) => setAddCategory(e.target.value)}
          aria-label="新词汇所属大类"
          className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-700 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={newWordInput}
          onChange={(e) => setNewWordInput(e.target.value)}
          placeholder="输入中/英/日/韩词汇"
          className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
        />
        <button
          type="submit"
          disabled={adding || !newWordInput.trim()}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white disabled:opacity-45 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{adding ? '补齐中...' : '添加并补齐四语'}</span>
        </button>
      </form>

      {feedback && (
        <div
          className={`rounded-lg px-3 py-2 text-xs border flex flex-wrap items-center justify-between gap-2 ${
            feedback.kind === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : feedback.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-white dark:bg-[#1C1B19] border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300'
          }`}
        >
          <span className="break-all">{feedback.text}</span>
          {feedback.quickEditEntry && (
            <button
              type="button"
              onClick={() => {
                setEditMode(true);
                setDeleteMode(false);
                openEditorForEntry(
                  feedback.quickEditEntry!.entry,
                  feedback.quickEditEntry!.index,
                  feedback.quickEditEntry!.word,
                );
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-stone-800 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 font-medium hover:bg-stone-50 cursor-pointer shrink-0"
            >
              <Pencil className="w-3 h-3" />
              <span>修改词条</span>
            </button>
          )}
        </div>
      )}

      {editingTarget && (
        <form
          onSubmit={handleSaveEdit}
          className="rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              修改词条：{editingTarget.originalWord}
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-stone-500 dark:text-stone-400">所属大类</label>
              <select
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="h-7 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-[#161513] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">中文</label>
              <input
                type="text"
                value={editZh}
                onChange={(e) => setEditZh(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-[#161513] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">EN</label>
              <input
                type="text"
                value={editEn}
                onChange={(e) => setEditEn(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-[#161513] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">JA</label>
              <input
                type="text"
                value={editJa}
                onChange={(e) => setEditJa(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-[#161513] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">KO</label>
              <input
                type="text"
                value={editKo}
                onChange={(e) => setEditKo(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-[#161513] text-xs focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingTarget(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#C96442] hover:bg-[#B55535] dark:bg-[#D97757] dark:hover:bg-[#E08466] text-white disabled:opacity-50 cursor-pointer"
            >
              {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{savingEdit ? '保存中...' : '保存'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Lexicon Body */}
      {filteredItems.length === 0 && filterText.trim() ? (
        <div className="py-5 text-center text-xs text-stone-500 dark:text-stone-400">
          没有匹配「{filterText}」的词条
        </div>
      ) : activeCategory === 'all' && !groupView ? (
        flatVisibleItems.length === 0 ? (
          <div className="py-5 text-center text-xs text-stone-500 dark:text-stone-400">暂无词条</div>
        ) : (
          <div className="ui-scroll max-h-72 overflow-y-auto pr-1 flex flex-wrap gap-2">
            {flatVisibleItems.map((item) => renderTag(item))}
          </div>
        )
      ) : (
        <div className="ui-scroll max-h-80 overflow-y-auto pr-1 space-y-3">
          {groupedSections.map((sec, secIdx) => {
            const totalInCategory = allItems.filter((it) => it.category === sec.category).length;
            const isSectionDrop = dragOverCategory === `sec:${sec.category}`;
            const isConfirmingDel = confirmDeleteCat === sec.category;
            const isDeletingThisCat = deletingCat === sec.category;
            const fallbackLabel = sec.category !== '未分类' ? '未分类' : '其余大类';

            return (
              <div
                key={sec.category}
                onDragOver={(e) => {
                  if (!draggingWord || !onMoveWord) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverCategory !== `sec:${sec.category}`) {
                    setDragOverCategory(`sec:${sec.category}`);
                  }
                }}
                onDragLeave={(e) => {
                  const related = e.relatedTarget as Node | null;
                  if (related && e.currentTarget.contains(related)) return;
                  if (dragOverCategory === `sec:${sec.category}`) setDragOverCategory(null);
                }}
                onDrop={(e) => void handleDropToCategory(e, sec.category)}
                className={`${
                  secIdx > 0 ? 'border-t border-stone-200/75 dark:border-stone-800 pt-3' : ''
                } rounded-lg transition-colors ${
                  isSectionDrop
                    ? 'bg-[#C96442]/10 dark:bg-[#D97757]/15 ring-1 ring-inset ring-[#C96442]/50 p-2'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      {sec.category}
                    </span>
                    <span className="text-[11px] text-stone-400 dark:text-stone-500 font-mono tabular-nums">
                      {sec.items.length}
                    </span>
                  </div>

                  {onDeleteCategory && categories.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      {isConfirmingDel ? (
                        <div className="inline-flex items-center gap-1.5 text-[11px]">
                          <span className="text-stone-500 dark:text-stone-400">
                            标签将移至{fallbackLabel}
                          </span>
                          <button
                            type="button"
                            disabled={isDeletingThisCat}
                            onClick={() => void handleDeleteCategoryClick(sec.category, totalInCategory)}
                            className="px-2 py-0.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-700 cursor-pointer"
                          >
                            {isDeletingThisCat ? '移除中...' : '确认移除'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCat(null)}
                            className="px-1.5 py-0.5 rounded border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isDeletingThisCat}
                          onClick={() => void handleDeleteCategoryClick(sec.category, totalInCategory)}
                          title={`删除大类「${sec.category}」`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>删减大类</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {sec.items.length === 0 ? (
                  <div className="py-2.5 text-center text-xs text-stone-400 dark:text-stone-500 border border-dashed border-stone-200 dark:border-stone-800 rounded-md">
                    可将标签拖入此大类
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {sec.items.map((item) => renderTag(item))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
