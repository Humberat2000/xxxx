import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  FolderPlus,
  GripVertical,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  TranslateLangCode,
} from '../types/console';
import { isWordInQuery, toggleKeywordInQueryWithMeta, TRANSLATE_LANG_LABEL } from '../utils/xQuery';
import { SelectField } from './SelectField';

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
  onReorderWord?: (
    sourceWord: string,
    targetWord: string,
    targetCategory?: string,
  ) => Promise<BuiltinLexiconMutationResult | void>;
  onAddCategory?: (name: string) => Promise<BuiltinLexiconMutationResult>;
  onDeleteCategory?: (name: string) => Promise<BuiltinLexiconMutationResult>;
  onReorderCategories?: (categories: string[]) => Promise<BuiltinLexiconMutationResult>;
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
  aliases: string[];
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
  onReorderWord,
  onAddCategory,
  onDeleteCategory,
  onReorderCategories,
}) => {
  const initialPrefs = useMemo(() => loadLexiconPrefs(), []);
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
  const [dragOverWord, setDragOverWord] = useState<string | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);
  const [draggingCategory, setDraggingCategory] = useState<string | null>(null);
  const [dragOverCatTarget, setDragOverCatTarget] = useState<string | null>(null);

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
  const listScrollRef = useRef<HTMLDivElement>(null);
  const lastAutoScrolledMatchKeyRef = useRef<string>('');
  const draggingWordRef = useRef<string | null>(null);
  const draggingCategoryRef = useRef<string | null>(null);
  const dragRafRef = useRef<number | null>(null);

  const clearAllDragState = React.useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    draggingWordRef.current = null;
    draggingCategoryRef.current = null;
    setDraggingWord(null);
    setDragOverWord(null);
    setDragOverCategory(null);
    setDraggingCategory(null);
    setDragOverCatTarget(null);
  }, []);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || editMode || deleteMode) {
      clearAllDragState();
    }
  }, [open, editMode, deleteMode, clearAllDragState]);

  const hasActiveDragState = Boolean(
    draggingWord || dragOverWord || dragOverCategory || draggingCategory || dragOverCatTarget,
  );

  useEffect(() => {
    if (!hasActiveDragState) return;
    const handleClear = () => clearAllDragState();
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        clearAllDragState();
      }
    };
    const handleMouseMove = (ev: MouseEvent) => {
      // Outside an active native drag (when mouse buttons are released), clear any leftover hover ring
      if (ev.buttons === 0) {
        clearAllDragState();
      }
    };
    window.addEventListener('dragend', handleClear, true);
    window.addEventListener('drop', handleClear, true);
    window.addEventListener('blur', handleClear);
    window.addEventListener('pointerdown', handleClear, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener('dragend', handleClear, true);
      window.removeEventListener('drop', handleClear, true);
      window.removeEventListener('blur', handleClear);
      window.removeEventListener('pointerdown', handleClear, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, [hasActiveDragState, clearAllDragState]);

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

  const duplicateMatch = useMemo(() => {
    const cleaned = newWordInput
      .trim()
      .replace(/^#+/, '')
      .replace(/^"+|"+$/g, '')
      .trim();
    if (!cleaned) return null;
    const exactKey = cleaned.toLowerCase();
    const compactKey = exactKey.replace(/\s+/g, '');
    if (!compactKey) return null;

    const langs: TranslateLangCode[] = ['zh', 'en', 'ja', 'ko'];
    const findMatch = (useCompact: boolean) => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        for (const lang of langs) {
          for (const raw of entry[lang] || []) {
            const text = String(raw || '').trim();
            if (!text) continue;
            const norm = text.replace(/^#+/, '').trim().toLowerCase();
            const matched = useCompact
              ? norm.replace(/\s+/g, '') === compactKey
              : norm === exactKey;
            if (matched) {
              const zhList = (entry.zh || []).map((z) => String(z || '').trim()).filter(Boolean);
              const displayZh = zhList[0] || text;
              const zhKeys = new Set(zhList.map((z) => z.toLowerCase()));
              const category = String(entry.category || '').trim() || '未分类';
              return {
                entry,
                index: i,
                matchedLang: lang,
                matchedText: text,
                displayZh,
                zhKeys,
                category,
              };
            }
          }
        }
      }
      return null;
    };

    return findMatch(false) || findMatch(true);
  }, [newWordInput, entries]);

  const scrollToMatchedChineseWord = (targetZh: string) => {
    const container = listScrollRef.current;
    if (!container || !targetZh) return false;
    const targetLower = targetZh.trim().toLowerCase();
    const buttons = container.querySelectorAll<HTMLElement>('[data-lexicon-zh-key]');
    let targetEl: HTMLElement | null = null;
    for (let i = 0; i < buttons.length; i++) {
      if (buttons[i].dataset.lexiconZhKey === targetLower) {
        targetEl = buttons[i];
        break;
      }
    }
    if (!targetEl) return false;
    const cRect = container.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    const offsetTop = tRect.top - cRect.top + container.scrollTop;
    const nextTop = Math.max(0, offsetTop - container.clientHeight / 2 + tRect.height / 2);
    container.scrollTo({ top: nextTop, behavior: 'smooth' });
    return true;
  };

  useEffect(() => {
    if (!open || !duplicateMatch) {
      lastAutoScrolledMatchKeyRef.current = '';
      return;
    }
    if (activeCategory !== 'all' && activeCategory !== duplicateMatch.category) {
      setActiveCategory('all');
      return;
    }
    const matchKey = `${duplicateMatch.index}:${duplicateMatch.displayZh.toLowerCase()}:${activeCategory}:${groupView}`;
    if (lastAutoScrolledMatchKeyRef.current === matchKey) return;

    const rafId = window.requestAnimationFrame(() => {
      if (scrollToMatchedChineseWord(duplicateMatch.displayZh)) {
        lastAutoScrolledMatchKeyRef.current = matchKey;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, duplicateMatch, activeCategory, groupView]);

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

  // Default new word category when active filter changes or current category is removed
  useEffect(() => {
    if (activeCategory !== 'all' && categories.includes(activeCategory)) {
      setAddCategory(activeCategory);
    } else {
      setAddCategory((prev) => (prev && categories.includes(prev) ? prev : categories[0] || '未分类'));
    }
  }, [activeCategory, categories]);

  const allItems = useMemo<WordItem[]>(() => {
    if (entries.length > 0) {
      const seenPrimary = new Set<string>();
      const out: WordItem[] = [];
      entries.forEach((entry, entryIndex) => {
        const zhList = (entry.zh || []).map((z) => String(z || '').trim()).filter(Boolean);
        const fallbackList = [
          ...zhList,
          ...(entry.en || []).map((x) => String(x || '').trim()).filter(Boolean),
          ...(entry.ja || []).map((x) => String(x || '').trim()).filter(Boolean),
          ...(entry.ko || []).map((x) => String(x || '').trim()).filter(Boolean),
        ];
        const primary = zhList[0] || fallbackList[0] || '';
        if (!primary) return;
        const k = primary.toLowerCase();
        if (seenPrimary.has(k)) return;
        seenPrimary.add(k);
        const category = String(entry.category || '').trim() || '未分类';
        const clicks = typeof entry.clicks === 'number' && Number.isFinite(entry.clicks) ? entry.clicks : 0;
        const aliases = zhList.length > 0 ? zhList : [primary];
        out.push({
          word: primary,
          aliases,
          orderIndex: out.length,
          category,
          clicks,
          entry,
          entryIndex,
        });
      });
      return out;
    }

    return words.map((word, orderIndex) => {
      const info = entryInfoByZh.get(word.toLowerCase());
      const entry = info?.entry;
      const category = String(entry?.category || '').trim() || '未分类';
      const clicks = typeof entry?.clicks === 'number' && Number.isFinite(entry.clicks) ? entry.clicks : 0;
      return {
        word,
        aliases: [word],
        orderIndex,
        category,
        clicks,
        entry,
        entryIndex: info?.index ?? -1,
      };
    });
  }, [entries, words, entryInfoByZh]);

  const sortedItems = useMemo(() => {
    const sorted = [...allItems];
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
  }, [allItems, sortBy, sortDir]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of categories) map.set(c, 0);
    for (const item of sortedItems) {
      map.set(item.category, (map.get(item.category) || 0) + 1);
    }
    return map;
  }, [categories, sortedItems]);

  const groupedSections = useMemo(() => {
    const targetCats =
      activeCategory === 'all'
        ? categories
        : categories.filter((c) => c === activeCategory);

    return targetCats.map((cat) => ({
      category: cat,
      items: sortedItems.filter((item) => item.category === cat),
    }));
  }, [activeCategory, categories, sortedItems]);

  const flatVisibleItems = useMemo(() => {
    if (activeCategory === 'all') return sortedItems;
    return sortedItems.filter((item) => item.category === activeCategory);
  }, [activeCategory, sortedItems]);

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

  const getWordCategory = (word: string | null | undefined): string => {
    if (!word) return '';
    const norm = word.trim().toLowerCase();
    return allItems.find((it) => it.word.toLowerCase() === norm)?.category || '';
  };

  const handleDropToCategory = async (e: React.DragEvent, targetCategory: string) => {
    e.preventDefault();
    e.stopPropagation();
    const word =
      draggingWordRef.current ||
      draggingWord ||
      e.dataTransfer.getData('application/x-lexicon-word');
    clearAllDragState();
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

  const handleReorderWordDrop = async (
    sourceWord: string,
    targetWord: string,
    targetCategory?: string,
  ) => {
    clearAllDragState();
    if (!onReorderWord || !sourceWord || sourceWord.toLowerCase() === targetWord.toLowerCase()) {
      return;
    }
    if (sortBy !== 'default') {
      setSortBy('default');
    }
    try {
      await onReorderWord(sourceWord, targetWord, targetCategory);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '标签排序保存失败',
      });
    }
  };

  const handleReorderCategoryDrop = async (sourceCategory: string, targetCategory: string) => {
    clearAllDragState();
    if (!onReorderCategories || !sourceCategory || sourceCategory === targetCategory) return;
    const fromIdx = categories.indexOf(sourceCategory);
    const toIdx = categories.indexOf(targetCategory);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const nextOrder = [...categories];
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved);
    try {
      await onReorderCategories(nextOrder);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '大类排序保存失败',
      });
    }
  };

  const canReorderCategories = Boolean(onReorderCategories && categories.length > 1);

  const renderTag = (item: WordItem) => {
    const { word, aliases, clicks, entry, category } = item;
    const matchedAlias = aliases.find((a) => isWordInQuery(currentQuery, a)) || '';
    const active = Boolean(matchedAlias);
    const wordLower = word.toLowerCase();
    const isDuplicateHighlight = Boolean(
      duplicateMatch &&
        (duplicateMatch.zhKeys.has(wordLower) || (entry && entry === duplicateMatch.entry)),
    );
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
          data-lexicon-zh-key={wordLower}
          disabled={isDel}
          title={`点击直接删除「${word}」`}
          onClick={(e) => {
            lastTagDeleteEventRef.current = e.nativeEvent;
            void handleDelete(word);
          }}
          className={`ui-btn-tactile group relative inline-flex items-center justify-center px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 overflow-hidden ${
            isDuplicateHighlight
              ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/60 text-amber-950 dark:text-amber-100 ring-2 ring-amber-400/80'
              : 'border-rose-300/90 dark:border-rose-800/80 bg-white dark:bg-[#111113] text-zinc-800 dark:text-zinc-100'
          } hover:bg-rose-600 hover:border-rose-600 hover:text-white dark:hover:bg-rose-600 dark:hover:border-rose-600`}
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
          data-lexicon-zh-key={wordLower}
          title={baseTip}
          onClick={() => openEditorForWord(word)}
          className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            isEditingThis
              ? 'bg-amber-600 border-amber-600 text-white'
              : isDuplicateHighlight
                ? 'bg-amber-100 dark:bg-amber-900/60 border-amber-500 text-amber-950 dark:text-amber-50 ring-2 ring-amber-400/80'
                : 'bg-white dark:bg-[#111113] border-amber-200 dark:border-amber-800/70 text-zinc-800 dark:text-zinc-100 hover:border-amber-500'
          }`}
        >
          <Pencil className="w-3 h-3 opacity-70 shrink-0" />
          <span>{word}</span>
        </button>
      );
    }

    const isDragging = draggingWord === word;
    const isWordDropOver = dragOverWord === word;
    const canDrag = Boolean(onMoveWord || onReorderWord);
    const triggerTagToggle = () => {
      const targetToken = matchedAlias || word;
      const { nextQuery, action } = toggleKeywordInQueryWithMeta(
        currentQuery,
        targetToken,
        useOr,
        {
          withHash,
          wrapOrParens,
        },
      );
      if (!active && action === 'added') {
        onRecordClick?.(word);
      }
      onUpdateQuery(nextQuery);
    };

    return (
      <div
        key={word}
        role="button"
        tabIndex={0}
        aria-pressed={active}
        data-lexicon-zh-key={wordLower}
        draggable={canDrag}
        onDragStart={(e) => {
          if (!canDrag) return;
          e.stopPropagation();
          draggingCategoryRef.current = null;
          draggingWordRef.current = word;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-lexicon-word', word);
          e.dataTransfer.setData('text/plain', word);
          if (dragRafRef.current !== null) window.cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = window.requestAnimationFrame(() => {
            dragRafRef.current = null;
            setDraggingCategory(null);
            setDragOverCatTarget(null);
            setDragOverWord(null);
            setDraggingWord(word);
          });
        }}
        onDragEnd={() => {
          clearAllDragState();
        }}
        onDragOver={(e) => {
          const activeCat = draggingCategoryRef.current || draggingCategory;
          if (activeCat || e.dataTransfer.types.includes('application/x-lexicon-category')) {
            return;
          }
          const activeWord = draggingWordRef.current || draggingWord;
          if (!onReorderWord || !activeWord || activeWord.toLowerCase() === word.toLowerCase()) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          if (dragOverCategory !== null) setDragOverCategory(null);
          if (dragOverWord !== word) setDragOverWord(word);
        }}
        onDragLeave={(e) => {
          const related = e.relatedTarget as Node | null;
          if (related && e.currentTarget.contains(related)) return;
          if (dragOverWord === word) setDragOverWord(null);
        }}
        onDrop={(e) => {
          const srcCat =
            draggingCategoryRef.current ||
            draggingCategory ||
            e.dataTransfer.getData('application/x-lexicon-category');
          if (srcCat) {
            clearAllDragState();
            return;
          }
          const srcWord =
            draggingWordRef.current ||
            draggingWord ||
            e.dataTransfer.getData('application/x-lexicon-word');
          if (!srcWord || !onReorderWord) {
            clearAllDragState();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          void handleReorderWordDrop(srcWord, word, item.category);
        }}
        title={canDrag ? `${baseTip}（按住可拖动排序或移入其他大类）` : baseTip}
        onClick={triggerTagToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerTagToggle();
          }
        }}
        className={`ui-btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-all cursor-pointer select-none ${
          isDragging ? 'opacity-45' : ''
        } ${
          isWordDropOver
            ? 'ring-2 ring-zinc-900 dark:ring-zinc-100 border-zinc-900 dark:border-zinc-100'
            : ''
        } ${
          isDuplicateHighlight
            ? active
              ? 'bg-zinc-900 dark:bg-zinc-100 border-amber-400 text-white dark:text-zinc-950 ring-2 ring-amber-400 ring-offset-1 dark:ring-offset-[#0D0D10] shadow-sm'
              : 'bg-amber-100 dark:bg-amber-900/60 border-amber-500 dark:border-amber-400 text-amber-950 dark:text-amber-50 ring-2 ring-amber-400/85 dark:ring-amber-400/75 shadow-sm'
            : active
              ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
              : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-zinc-400 dark:hover:border-zinc-600 hover:text-zinc-950 dark:hover:text-zinc-50'
        }`}
      >
        <span>{withHash ? `#${word}` : word}</span>
        {isDuplicateHighlight && (
          <span
            className={`text-[10px] font-semibold px-1 py-px rounded ${
              active
                ? 'bg-white/20 dark:bg-zinc-950/15 text-white dark:text-zinc-950'
                : 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
            }`}
          >
            重复
          </span>
        )}
        {clicks > 0 && (
          <span
            className={`text-[10px] font-mono tabular-nums ${
              active ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            {clicks}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="ui-enter mt-3 rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] p-4 space-y-3.5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5">
          <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">词库</span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            共 {allItems.length} 词 · {categories.length} 类
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sort segmented control */}
          <div
            className="inline-flex items-center p-0.5 h-8 rounded-lg bg-zinc-100/90 dark:bg-[#09090B] border border-zinc-200/80 dark:border-zinc-800"
            role="group"
            aria-label="排序方式"
          >
            <button
              type="button"
              onClick={() => handleSortClick('default')}
              className={`ui-btn-tactile inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'default'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <span>默认</span>
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('name')}
              className={`ui-btn-tactile inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'name'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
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
              className={`ui-btn-tactile inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortBy === 'clicks'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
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
              className="ui-btn-tactile inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {groupView ? <LayoutGrid className="w-3 h-3" /> : <List className="w-3 h-3" />}
              <span>{groupView ? '按大类' : '平铺'}</span>
            </button>
          )}

          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer select-none px-1 whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={withHash}
              onChange={(e) => setWithHash(e.target.checked)}
              className="rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100"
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
            className={`ui-btn-tactile inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              editMode
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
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
            className={`ui-btn-tactile inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              deleteMode
                ? 'bg-rose-600 border-rose-600 text-white'
                : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            <Trash2 className="w-3 h-3" />
            <span>删减</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="ui-btn-tactile p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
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
          className={`ui-btn-tactile inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeCategory === 'all'
              ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
              : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
          }`}
        >
          <span>全部</span>
          <span className={`font-mono text-[11px] tabular-nums ${activeCategory === 'all' ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'}`}>
            {sortedItems.length}
          </span>
        </button>

        {categories.map((cat) => {
          const isSelected = activeCategory === cat;
          const isWordDropTarget = dragOverCategory === `tab:${cat}`;
          const isCatDropTarget = dragOverCatTarget === `tab:${cat}`;
          const isDraggingThisCat = draggingCategory === cat;
          const count = categoryCounts.get(cat) || 0;
          return (
            <div
              key={cat}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              draggable={canReorderCategories}
              title={canReorderCategories ? `点击查看「${cat}」，按住可拖动排序` : cat}
              onClick={() => setActiveCategory(cat)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveCategory(cat);
                }
              }}
              onDragStart={(e) => {
                if (!canReorderCategories) return;
                e.stopPropagation();
                draggingWordRef.current = null;
                draggingCategoryRef.current = cat;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-lexicon-category', cat);
                if (dragRafRef.current !== null) window.cancelAnimationFrame(dragRafRef.current);
                dragRafRef.current = window.requestAnimationFrame(() => {
                  dragRafRef.current = null;
                  setDraggingWord(null);
                  setDragOverCategory(null);
                  setDraggingCategory(cat);
                });
              }}
              onDragEnd={() => {
                clearAllDragState();
              }}
              onDragOver={(e) => {
                const activeCat = draggingCategoryRef.current || draggingCategory;
                const activeWord = draggingWordRef.current || draggingWord;
                const hasCatType =
                  Boolean(activeCat) ||
                  (!activeWord && e.dataTransfer.types.includes('application/x-lexicon-category'));
                if (hasCatType) {
                  if (!canReorderCategories || activeCat === cat) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverCatTarget !== `tab:${cat}`) {
                    setDragOverCatTarget(`tab:${cat}`);
                  }
                  return;
                }
                const hasWordType =
                  Boolean(activeWord) ||
                  e.dataTransfer.types.includes('application/x-lexicon-word');
                if (!hasWordType || !onMoveWord || getWordCategory(activeWord) === cat) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverCategory !== `tab:${cat}`) {
                  setDragOverCategory(`tab:${cat}`);
                }
              }}
              onDragLeave={(e) => {
                const related = e.relatedTarget as Node | null;
                if (related && e.currentTarget.contains(related)) return;
                if (dragOverCategory === `tab:${cat}`) setDragOverCategory(null);
                if (dragOverCatTarget === `tab:${cat}`) setDragOverCatTarget(null);
              }}
              onDrop={(e) => {
                const srcCat =
                  draggingCategoryRef.current ||
                  draggingCategory ||
                  e.dataTransfer.getData('application/x-lexicon-category');
                if (srcCat) {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleReorderCategoryDrop(srcCat, cat);
                  return;
                }
                void handleDropToCategory(e, cat);
              }}
              className={`ui-btn-tactile group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none ${
                isDraggingThisCat ? 'opacity-45' : ''
              } ${
                isCatDropTarget
                  ? 'bg-zinc-900/10 dark:bg-zinc-100/15 border-zinc-900 dark:border-zinc-100 text-zinc-950 dark:text-zinc-50 ring-2 ring-zinc-900/30 dark:ring-zinc-100/30'
                  : isWordDropTarget
                    ? 'bg-zinc-900/10 dark:bg-zinc-100/15 border-zinc-900 dark:border-zinc-100 text-zinc-950 dark:text-zinc-50 ring-2 ring-zinc-900/20 dark:ring-zinc-100/20'
                    : isSelected
                      ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                      : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
              }`}
            >
              {canReorderCategories && (
                <GripVertical className={`w-3 h-3 -ml-0.5 shrink-0 ${isSelected && !isWordDropTarget && !isCatDropTarget ? 'opacity-65' : 'opacity-35 group-hover:opacity-75'}`} />
              )}
              <span>{cat}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isSelected && !isWordDropTarget && !isCatDropTarget ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                {count}
              </span>
            </div>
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
                className="w-28 h-7 px-2 rounded-md border border-zinc-400 dark:border-zinc-500 bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
              />
              <button
                type="submit"
                disabled={savingCat || !newCatInput.trim()}
                className="ui-btn-tactile inline-flex items-center justify-center h-7 px-2 rounded-md bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium disabled:opacity-45 cursor-pointer"
              >
                {savingCat ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingCat(false);
                  setNewCatInput('');
                }}
                className="ui-btn-tactile inline-flex items-center justify-center h-7 px-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingCat(true)}
              className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:border-zinc-500 hover:text-zinc-900 dark:hover:border-zinc-500 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
        <SelectField
          ariaLabel="添加词汇语种"
          value={addSourceLang}
          onChange={(val) => setAddSourceLang(val as 'auto' | TranslateLangCode)}
          tone="card"
          textSize="xs"
          options={[
            { value: 'auto', label: '自动识别语种' },
            { value: 'zh', label: '中文' },
            { value: 'en', label: '英文' },
            { value: 'ja', label: '日文' },
            { value: 'ko', label: '韩文' },
          ]}
        />
        <SelectField
          ariaLabel="新词汇所属大类"
          value={addCategory}
          onChange={setAddCategory}
          tone="card"
          textSize="xs"
          options={categories.map((cat) => ({ value: cat, label: cat }))}
        />
        <input
          type="text"
          value={newWordInput}
          onChange={(e) => setNewWordInput(e.target.value)}
          placeholder="输入中/英/日/韩词汇"
          className={`flex-1 min-w-[180px] h-9 px-3 rounded-lg border bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 text-xs focus:outline-none ${
            duplicateMatch
              ? 'border-amber-500 dark:border-amber-400 focus:border-amber-500'
              : 'border-zinc-200 dark:border-zinc-800 focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10'
          }`}
        />
        <button
          type="submit"
          disabled={adding || !newWordInput.trim()}
          className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 disabled:opacity-45 transition-colors cursor-pointer shrink-0 whitespace-nowrap shadow-xs"
        >
          {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{adding ? '补齐中...' : '添加并补齐四语'}</span>
        </button>
      </form>

      {duplicateMatch && (
        <div className="rounded-lg px-3 py-2 text-xs border bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700/80 text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="break-all">
              词库中已存在重复词汇（{TRANSLATE_LANG_LABEL[duplicateMatch.matchedLang]}：
              <strong>{duplicateMatch.matchedText}</strong>），对应中文词条为「
              <strong>#{duplicateMatch.displayZh}</strong>」（{duplicateMatch.category}），已在下方高亮定位。
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollToMatchedChineseWord(duplicateMatch.displayZh)}
              className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100 font-medium hover:bg-amber-100/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              定位
            </button>
            <button
              type="button"
              onClick={() => {
                setEditMode(true);
                setDeleteMode(false);
                openEditorForEntry(
                  duplicateMatch.entry,
                  duplicateMatch.index,
                  duplicateMatch.displayZh,
                );
              }}
              className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100 font-medium hover:bg-amber-100/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
              <span>修改词条</span>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-lg px-3 py-2 text-xs border flex flex-wrap items-center justify-between gap-2 ${
            feedback.kind === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : feedback.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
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
              className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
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
          className="ui-enter rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              修改词条：{editingTarget.originalWord}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="lexicon-edit-category" className="text-xs text-zinc-500 dark:text-zinc-400">
                所属大类
              </label>
              <SelectField
                id="lexicon-edit-category"
                ariaLabel="所属大类"
                value={editCategory}
                onChange={setEditCategory}
                size="sm"
                tone="soft"
                textSize="xs"
                options={categories.map((cat) => ({ value: cat, label: cat }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">中文</label>
              <input
                type="text"
                value={editZh}
                onChange={(e) => setEditZh(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">EN</label>
              <input
                type="text"
                value={editEn}
                onChange={(e) => setEditEn(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">JA</label>
              <input
                type="text"
                value={editJa}
                onChange={(e) => setEditJa(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">KO</label>
              <input
                type="text"
                value={editKo}
                onChange={(e) => setEditKo(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingTarget(null)}
              className="ui-btn-tactile px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="ui-btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 disabled:opacity-50 cursor-pointer shadow-xs"
            >
              {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{savingEdit ? '保存中...' : '保存'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Lexicon Body */}
      {activeCategory === 'all' && !groupView ? (
        flatVisibleItems.length === 0 ? (
          <div className="py-5 text-center text-xs text-zinc-500 dark:text-zinc-400">暂无词条</div>
        ) : (
          <div ref={listScrollRef} className="ui-scroll max-h-72 overflow-y-auto pr-1 flex flex-wrap gap-2">
            {flatVisibleItems.map((item) => renderTag(item))}
          </div>
        )
      ) : (
        <div ref={listScrollRef} className="ui-scroll max-h-80 overflow-y-auto pr-1 space-y-3">
          {groupedSections.map((sec, secIdx) => {
            const totalInCategory = allItems.filter((it) => it.category === sec.category).length;
            const isSectionDrop = dragOverCategory === `sec:${sec.category}`;
            const isSectionCatDrop = dragOverCatTarget === `sec:${sec.category}`;
            const isDraggingThisSec = draggingCategory === sec.category;
            const canReorderSection = canReorderCategories && activeCategory === 'all';
            const isConfirmingDel = confirmDeleteCat === sec.category;
            const isDeletingThisCat = deletingCat === sec.category;
            const fallbackLabel = sec.category !== '未分类' ? '未分类' : '其余大类';

            return (
              <div
                key={sec.category}
                onDragOver={(e) => {
                  const activeCat = draggingCategoryRef.current || draggingCategory;
                  const activeWord = draggingWordRef.current || draggingWord;
                  const hasCatType =
                    Boolean(activeCat) ||
                    (!activeWord && e.dataTransfer.types.includes('application/x-lexicon-category'));
                  if (hasCatType) {
                    if (!canReorderSection || activeCat === sec.category) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverCatTarget !== `sec:${sec.category}`) {
                      setDragOverCatTarget(`sec:${sec.category}`);
                    }
                    return;
                  }
                  const hasWordType =
                    Boolean(activeWord) ||
                    e.dataTransfer.types.includes('application/x-lexicon-word');
                  if (!hasWordType || !onMoveWord || getWordCategory(activeWord) === sec.category) return;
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
                  if (dragOverCatTarget === `sec:${sec.category}`) setDragOverCatTarget(null);
                }}
                onDrop={(e) => {
                  const srcCat =
                    draggingCategoryRef.current ||
                    draggingCategory ||
                    e.dataTransfer.getData('application/x-lexicon-category');
                  if (srcCat) {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleReorderCategoryDrop(srcCat, sec.category);
                    return;
                  }
                  void handleDropToCategory(e, sec.category);
                }}
                className={`${
                  secIdx > 0 ? 'border-t border-zinc-200/80 dark:border-zinc-800 pt-3' : ''
                } rounded-lg p-1.5 transition-colors ${isDraggingThisSec ? 'opacity-45' : ''} ${
                  isSectionDrop || isSectionCatDrop
                    ? 'bg-zinc-900/5 dark:bg-zinc-100/10 ring-1 ring-inset ring-zinc-900/30 dark:ring-zinc-100/30'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div
                    draggable={canReorderSection}
                    title={canReorderSection ? `按住拖动以调整「${sec.category}」分组顺序` : undefined}
                    onDragStart={(e) => {
                      if (!canReorderSection) return;
                      e.stopPropagation();
                      draggingWordRef.current = null;
                      draggingCategoryRef.current = sec.category;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('application/x-lexicon-category', sec.category);
                      if (dragRafRef.current !== null) window.cancelAnimationFrame(dragRafRef.current);
                      dragRafRef.current = window.requestAnimationFrame(() => {
                        dragRafRef.current = null;
                        setDraggingWord(null);
                        setDragOverCategory(null);
                        setDraggingCategory(sec.category);
                      });
                    }}
                    onDragEnd={() => {
                      clearAllDragState();
                    }}
                    className={`flex items-center gap-1.5 ${
                      canReorderSection
                        ? 'cursor-grab active:cursor-grabbing select-none rounded px-1.5 -ml-1.5 py-0.5 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70 transition-colors'
                        : ''
                    }`}
                  >
                    {canReorderSection && (
                      <GripVertical className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {sec.category}
                    </span>
                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500 font-mono tabular-nums">
                      {sec.items.length}
                    </span>
                  </div>

                  {onDeleteCategory && categories.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      {isConfirmingDel ? (
                        <div className="inline-flex items-center gap-1.5 text-[11px]">
                          <span className="text-zinc-500 dark:text-zinc-400">
                            标签将移至{fallbackLabel}
                          </span>
                          <button
                            type="button"
                            disabled={isDeletingThisCat}
                            onClick={() => void handleDeleteCategoryClick(sec.category, totalInCategory)}
                            className="ui-btn-tactile px-2 py-0.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-700 cursor-pointer"
                          >
                            {isDeletingThisCat ? '移除中...' : '确认移除'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCat(null)}
                            className="ui-btn-tactile px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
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
                          className="ui-btn-tactile inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>删减大类</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {sec.items.length === 0 ? (
                  <div className="py-2.5 text-center text-xs text-zinc-400 dark:text-zinc-500 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-md">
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
