import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ClipboardCopy,
  Eraser,
  ExternalLink,
  Filter,
  Languages,
  Link2,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import type {
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  RecentSearchEntry,
  ReplyPolicy,
  RetweetPolicy,
  SearchTab,
  TranslateLangCode,
  TranslatorState,
  XLinksFormState,
  XMode,
  XSearchFormState,
} from '../types/console';
import {
  buildSearchQueryParts,
  buildSearchUrl,
  extractLinksFromText,
  LANG_FILTER_OPTIONS,
  parseCaptureLimitNumber,
  SEARCH_TAB_LABELS,
} from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { CollapsibleBody } from './CollapsibleBody';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator, type TranslationModelControlProps } from './KeywordTranslator';
import { SelectField } from './SelectField';

interface XWorkspaceProps {
  mode: XMode;
  onChangeMode: (mode: XMode) => void;
  searchForm: XSearchFormState;
  onUpdateSearchForm: (patch: Partial<XSearchFormState>) => void;
  onToggleSearchKeywordOr: (useOr: boolean) => void;
  onToggleSearchLang: (langVal: string) => void;
  onResetSearchFilters: () => void;
  searchTranslator: TranslatorState;
  onToggleSearchTranslator: () => void;
  searchLexiconOpen: boolean;
  onToggleSearchLexicon: () => void;
  onCloseSearchLexicon: () => void;
  onTranslatorAction: (
    target: 'search' | 'links',
    action:
      | { type: 'scope'; value: 'include_source' | 'foreign_only' }
      | { type: 'strategy'; value: 'per_lang_or' | 'cross_and' }
      | { type: 'toggleLang'; lang: TranslateLangCode }
      | { type: 'selectAllForeign' }
      | { type: 'clearLangs' }
      | { type: 'restoreOriginal' }
      | { type: 'editToken'; termIdx: number; lang: TranslateLangCode; value: string }
      | { type: 'revertToken'; termIdx: number; lang: TranslateLangCode }
      | { type: 'toggleSynonym'; termIdx: number; lang: TranslateLangCode; synonym: string }
      | { type: 'toggleTerm'; termIdx: number }
      | { type: 'retry' }
      | { type: 'close' },
  ) => void;
  lexiconWords: string[];
  lexiconEntries: BuiltinLexiconEntry[];
  lexiconCategories: string[];
  onAddLexiconWord: (
    word: string,
    sourceLang?: 'auto' | TranslateLangCode,
    category?: string,
  ) => Promise<BuiltinLexiconMutationResult>;
  onUpdateLexiconEntry: (payload: BuiltinLexiconUpdatePayload) => Promise<BuiltinLexiconMutationResult>;
  onDeleteLexiconWord: (word: string) => Promise<BuiltinLexiconMutationResult>;
  onRecordLexiconClick: (word: string) => void;
  onMoveLexiconWord: (word: string, category: string) => Promise<BuiltinLexiconMutationResult>;
  onReorderLexiconWord: (
    sourceWord: string,
    targetWord: string,
    targetCategory?: string,
  ) => Promise<BuiltinLexiconMutationResult | void>;
  onAddLexiconCategory: (name: string) => Promise<BuiltinLexiconMutationResult>;
  onDeleteLexiconCategory: (name: string) => Promise<BuiltinLexiconMutationResult>;
  onReorderLexiconCategories: (categories: string[]) => Promise<BuiltinLexiconMutationResult>;
  recentSearches: RecentSearchEntry[];
  onApplyRecentSearch: (entry: RecentSearchEntry) => void;
  onOpenSearchInX: (url: string, meta?: { query: string; searchTab: SearchTab }) => void;
  onCopySearchUrl: (url: string) => void;
  syncStatusText: string;
  linksForm: XLinksFormState;
  onUpdateLinksForm: (patch: Partial<XLinksFormState>) => void;
  onToggleLinksKeywordOr: (useOr: boolean) => void;
  onToggleLinksLang: (langVal: string) => void;
  onResetLinksFilters: () => void;
  linksTranslator: TranslatorState;
  onToggleLinksTranslator: () => void;
  linksLexiconOpen: boolean;
  onToggleLinksLexicon: () => void;
  onCloseLinksLexicon: () => void;
  advRange: string;
  aiFilterEnabled: boolean;
  onChangeAdvRange: (val: string) => void;
  translationModelControl?: TranslationModelControlProps;
}

export const XWorkspace: React.FC<XWorkspaceProps> = ({
  mode,
  onChangeMode,
  searchForm,
  onUpdateSearchForm,
  onToggleSearchKeywordOr,
  onToggleSearchLang,
  onResetSearchFilters,
  searchTranslator,
  onToggleSearchTranslator,
  searchLexiconOpen,
  onToggleSearchLexicon,
  onCloseSearchLexicon,
  onTranslatorAction,
  lexiconWords,
  lexiconEntries,
  lexiconCategories,
  onAddLexiconWord,
  onUpdateLexiconEntry,
  onDeleteLexiconWord,
  onRecordLexiconClick,
  onMoveLexiconWord,
  onReorderLexiconWord,
  onAddLexiconCategory,
  onDeleteLexiconCategory,
  onReorderLexiconCategories,
  recentSearches,
  onApplyRecentSearch,
  onOpenSearchInX,
  onCopySearchUrl,
  syncStatusText,
  linksForm,
  onUpdateLinksForm,
  onToggleLinksKeywordOr,
  onToggleLinksLang,
  onResetLinksFilters,
  linksTranslator,
  onToggleLinksTranslator,
  linksLexiconOpen,
  onToggleLinksLexicon,
  onCloseLinksLexicon,
  advRange,
  aiFilterEnabled,
  onChangeAdvRange,
  translationModelControl,
}) => {
  const [showAdvancedSearch, setShowAdvancedSearch] = useState(false);
  const [showLinksFilter, setShowLinksFilter] = useState(false);
  const [limitDraft, setLimitDraft] = useState(() => {
    const n = parseCaptureLimitNumber(advRange);
    return n > 0 ? String(n) : '';
  });
  const prevAdvRangeRef = useRef(advRange);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (prevAdvRangeRef.current === advRange) return;
    prevAdvRangeRef.current = advRange;
    const n = parseCaptureLimitNumber(advRange);
    setLimitDraft(n > 0 ? String(n) : '');
  }, [advRange]);

  const handleLimitChange = (raw: string) => {
    const digitsOnly = raw.replace(/[^\d]/g, '');
    setLimitDraft(digitsOnly);
    const trimmed = digitsOnly.trim();
    if (!trimmed) {
      prevAdvRangeRef.current = '';
      onChangeAdvRange('');
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      const nextRange = `1-${Math.floor(parsed)}`;
      prevAdvRangeRef.current = nextRange;
      onChangeAdvRange(nextRange);
    } else {
      prevAdvRangeRef.current = '';
      onChangeAdvRange('');
    }
  };

  const handleLimitBlur = () => {
    const trimmed = limitDraft.trim();
    if (!trimmed) {
      prevAdvRangeRef.current = '';
      onChangeAdvRange('');
      return;
    }
    const parsed = parseCaptureLimitNumber(trimmed);
    if (parsed > 0) {
      const nextRange = `1-${parsed}`;
      prevAdvRangeRef.current = nextRange;
      onChangeAdvRange(nextRange);
      setLimitDraft(String(parsed));
    } else {
      prevAdvRangeRef.current = '';
      onChangeAdvRange('');
      setLimitDraft('0');
    }
  };

  const searchQueryPreview = buildSearchQueryParts(searchForm);
  const searchUrlPreview = buildSearchUrl(searchForm);
  const extractedBatchUrls = extractLinksFromText(linksForm.batchUrls).filter((i) => i.platform === 'x');

  const handleImportTxt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === 'string' ? reader.result : '';
      const merged = [linksForm.batchUrls.trim(), txt.trim()].filter(Boolean).join('\n');
      onUpdateLinksForm({ batchUrls: merged, batchMode: true });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleDedupeBatch = () => {
    const items = extractLinksFromText(linksForm.batchUrls).filter((i) => i.platform === 'x');
    if (items.length > 0) {
      onUpdateLinksForm({ batchUrls: items.map((i) => i.url).join('\n') });
    }
  };

  return (
    <section
      id="x-workspace-section"
      className="p-5 sm:p-6 lg:p-7 space-y-6"
    >
      {/* Workspace Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--ui-border)]">
        <div className="min-w-0 flex flex-wrap items-center gap-2.5">
          <h2 className="text-xl font-semibold tracking-tight text-[var(--ui-text)] shrink-0">
            X 检索
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 h-9 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]">
            <button
              id="tab-search"
              type="button"
              onClick={() => onChangeMode('search')}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                mode === 'search'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                  : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>条件搜索</span>
            </button>
            <button
              id="tab-links"
              type="button"
              onClick={() => onChangeMode('links')}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                mode === 'links'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                  : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>链接抓取</span>
            </button>
          </div>
        </div>
      </div>

      {mode === 'search' ? (
        <div key="x-mode-search" className="ui-view-switch space-y-5">
          {/* Keyword + Lexicon / Translator */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="search-keyword" className="text-xs font-medium text-[var(--ui-text-secondary)]">
                搜索
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="search-keyword"
                value={searchForm.keyword}
                onChange={(next) => onUpdateSearchForm({ keyword: next })}
                placeholder="关键词 / #标签"
                className="ui-input-base w-full h-9 px-3 rounded-lg text-[13px] placeholder:text-[var(--ui-text-muted)]"
                words={lexiconWords}
                entries={lexiconEntries}
                useOr={searchForm.keywordOr}
              />
              <button
                id="opt-keyword-or"
                type="button"
                aria-pressed={searchForm.keywordOr}
                onClick={() => onToggleSearchKeywordOr(!searchForm.keywordOr)}
                title={searchForm.keywordOr ? '逻辑：OR（切换 AND）' : '逻辑：AND（切换 OR）'}
                className={`ui-btn-tactile inline-flex items-center justify-center h-9 px-3 rounded-lg text-xs font-mono font-semibold border whitespace-nowrap cursor-pointer shrink-0 ${
                  searchForm.keywordOr
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-muted)]'
                }`}
              >
                <span>{searchForm.keywordOr ? 'OR' : 'AND'}</span>
              </button>
              <button
                id="btn-toggle-search-lexicon"
                type="button"
                onClick={onToggleSearchLexicon}
                aria-expanded={searchLexiconOpen}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  searchLexiconOpen
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${searchLexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                id="btn-translate-search-kw"
                type="button"
                onClick={onToggleSearchTranslator}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  searchTranslator.open
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>翻译</span>
              </button>
              {searchForm.keyword && (
                <button
                  id="btn-clear-search-kw"
                  type="button"
                  onClick={() => onUpdateSearchForm({ keyword: '' })}
                  title="清空"
                  aria-label="清空"
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-9 w-9 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <BuiltinLexiconPanel
              open={searchLexiconOpen}
              onClose={onCloseSearchLexicon}
              words={lexiconWords}
              entries={lexiconEntries}
              categories={lexiconCategories}
              currentQuery={searchForm.keyword}
              useOr={searchForm.keywordOr}
              onUpdateQuery={(nextQuery) => onUpdateSearchForm({ keyword: nextQuery })}
              onAddWord={onAddLexiconWord}
              onUpdateEntry={onUpdateLexiconEntry}
              onDeleteWord={onDeleteLexiconWord}
              onRecordClick={onRecordLexiconClick}
              onMoveWord={onMoveLexiconWord}
              onReorderWord={onReorderLexiconWord}
              onAddCategory={onAddLexiconCategory}
              onDeleteCategory={onDeleteLexiconCategory}
              onReorderCategories={onReorderLexiconCategories}
            />

            <KeywordTranslator
              translator={searchTranslator}
              currentInput={searchForm.keyword}
              modelControl={translationModelControl}
              onChangeScope={(value) => onTranslatorAction('search', { type: 'scope', value })}
              onChangeStrategy={(value) => onTranslatorAction('search', { type: 'strategy', value })}
              onToggleLang={(lang) => onTranslatorAction('search', { type: 'toggleLang', lang })}
              onSelectAllForeign={() => onTranslatorAction('search', { type: 'selectAllForeign' })}
              onClearLangs={() => onTranslatorAction('search', { type: 'clearLangs' })}
              onRestoreOriginal={() => onTranslatorAction('search', { type: 'restoreOriginal' })}
              onEditToken={(termIdx, lang, value) =>
                onTranslatorAction('search', { type: 'editToken', termIdx, lang, value })
              }
              onRevertToken={(termIdx, lang) =>
                onTranslatorAction('search', { type: 'revertToken', termIdx, lang })
              }
              onToggleSynonym={(termIdx, lang, synonym) =>
                onTranslatorAction('search', { type: 'toggleSynonym', termIdx, lang, synonym })
              }
              onToggleTermEnabled={(termIdx) => onTranslatorAction('search', { type: 'toggleTerm', termIdx })}
              onRetry={() => onTranslatorAction('search', { type: 'retry' })}
              onClose={() => onTranslatorAction('search', { type: 'close' })}
            />
          </div>

          {/* Core Filters Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div>
              <label htmlFor="search-author" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                指定作者
              </label>
              <input
                id="search-author"
                type="text"
                value={searchForm.author}
                onChange={(e) => onUpdateSearchForm({ author: e.target.value })}
                placeholder="@username"
                className="ui-input-base w-full h-9 px-3 rounded-lg text-[13px] placeholder:text-[var(--ui-text-muted)]"
              />
            </div>

            <div>
              <label htmlFor="search-media" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                媒体筛选
              </label>
              <SelectField
                id="search-media"
                value={searchForm.mediaFilter}
                fullWidth
                textSize="13"
                onChange={(nextVal) =>
                  onUpdateSearchForm({
                    mediaFilter: nextVal,
                    excludeVideos: nextVal === 'filter:images' ? searchForm.excludeVideos : false,
                  })
                }
                options={[
                  { value: 'filter:images', label: '仅图片' },
                  { value: 'filter:videos', label: '仅视频' },
                  { value: 'filter:media', label: '图片和视频' },
                  { value: '', label: '不限制' },
                ]}
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                推文语言
              </span>
              <div id="search-lang-opt" className="grid grid-cols-4 gap-1">
                {LANG_FILTER_OPTIONS.map((opt) => {
                  const active = searchForm.langs.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onToggleSearchLang(opt.value)}
                      className={`ui-btn-tactile h-9 px-1 rounded-lg text-xs font-medium border whitespace-nowrap text-center cursor-pointer ${
                        active
                          ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                          : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                搜索排序
              </span>
              <div className="grid grid-cols-4 gap-0.5 p-0.5 h-9 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]">
                {(['top', 'live', 'media', 'list'] as SearchTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onUpdateSearchForm({ searchTab: tab })}
                    className={`rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer border ${
                      searchForm.searchTab === tab
                        ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                        : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    {SEARCH_TAB_LABELS[tab]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Policies + Capture Limit + Advanced Search */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3.5">
              <div>
                <label htmlFor="search-retweets-mode" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                  转发
                </label>
                <SelectField
                  id="search-retweets-mode"
                  value={searchForm.retweetsMode}
                  textSize="13"
                  onChange={(val) =>
                    onUpdateSearchForm({ retweetsMode: val as RetweetPolicy })
                  }
                  options={[
                    { value: 'false', label: '排除转发' },
                    { value: 'true', label: '包含转发' },
                    { value: 'original', label: '提取原推' },
                  ]}
                />
              </div>

              <div>
                <label htmlFor="search-replies-mode" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                  回复
                </label>
                <SelectField
                  id="search-replies-mode"
                  value={searchForm.repliesMode}
                  textSize="13"
                  onChange={(val) =>
                    onUpdateSearchForm({ repliesMode: val as ReplyPolicy })
                  }
                  options={[
                    { value: 'false', label: '排除回复' },
                    { value: 'true', label: '包含回复' },
                    { value: 'self', label: '仅自回复' },
                  ]}
                />
              </div>

              {!aiFilterEnabled && (
                <div>
                  <label
                    htmlFor="x-search-capture-limit"
                    className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
                  >
                    单次抓图上限
                  </label>
                  <input
                    id="x-search-capture-limit"
                    type="number"
                    min={0}
                    step={1}
                    value={limitDraft}
                    onChange={(e) => handleLimitChange(e.target.value)}
                    onBlur={handleLimitBlur}
                    placeholder="不限（留空或 0）"
                    className="ui-input-base w-36 h-9 px-3 rounded-lg text-[13px] font-mono tabular-nums placeholder:font-sans placeholder:text-xs placeholder:text-[var(--ui-text-muted)]"
                  />
                </div>
              )}

              {searchForm.mediaFilter === 'filter:images' && (
                <label className="inline-flex items-center gap-2 h-9 px-1 text-[13px] text-[var(--ui-text-secondary)] cursor-pointer select-none">
                  <input
                    id="search-exclude-videos"
                    type="checkbox"
                    checked={searchForm.excludeVideos}
                    onChange={(e) => onUpdateSearchForm({ excludeVideos: e.target.checked })}
                    className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                  />
                  <span>纯图</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowAdvancedSearch((v) => !v)}
                aria-expanded={showAdvancedSearch}
                title="高级筛选"
                aria-label="高级筛选"
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer ${
                  showAdvancedSearch
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                <span>高级筛选</span>
              </button>
              <button
                id="btn-reset-search-filters"
                type="button"
                onClick={onResetSearchFilters}
                title="重置"
                aria-label="重置"
                className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-9 w-9 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <CollapsibleBody open={showAdvancedSearch}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-[var(--ui-rail)] border border-[var(--ui-border)]">
              <div>
                <label htmlFor="search-since" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                  起始日期
                </label>
                <input
                  id="search-since"
                  type="date"
                  value={searchForm.sinceDate}
                  onChange={(e) => onUpdateSearchForm({ sinceDate: e.target.value })}
                  className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="search-until" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                  截止日期
                </label>
                <input
                  id="search-until"
                  type="date"
                  value={searchForm.untilDate}
                  onChange={(e) => onUpdateSearchForm({ untilDate: e.target.value })}
                  className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="search-min-faves" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                  最少点赞
                </label>
                <input
                  id="search-min-faves"
                  type="number"
                  min={0}
                  value={searchForm.minFaves}
                  onChange={(e) => onUpdateSearchForm({ minFaves: e.target.value })}
                  placeholder="100"
                  className="ui-input-base w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
            </div>
          </CollapsibleBody>

          {recentSearches.length > 0 && (
            <div id="recent-searches-bar" className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-[var(--ui-text-muted)] mr-1">最近：</span>
              {recentSearches.map((entry, idx) => (
                <button
                  key={`${entry.query}-${idx}`}
                  type="button"
                  onClick={() => onApplyRecentSearch(entry)}
                  className="px-2.5 py-1 rounded-md text-xs border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] hover:bg-[var(--ui-surface-hover)] text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] transition-colors cursor-pointer truncate max-w-[220px]"
                  title={entry.query}
                >
                  {entry.label || entry.keyword || entry.author || entry.query}
                </button>
              ))}
            </div>
          )}

          {/* Hairline-separated Live Query Preview */}
          <div className="border-t border-[var(--ui-border)] pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <span className="text-xs font-medium text-[var(--ui-text-secondary)]">
                  检索式
                </span>
                {syncStatusText && (
                  <span className="text-xs text-[var(--ui-accent-text)]">· {syncStatusText}</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--ui-text-secondary)] cursor-pointer select-none"
                  title="自动同步到分屏 X 搜索栏"
                >
                  <input
                    id="opt-auto-sync-search"
                    type="checkbox"
                    checked={searchForm.autoSyncSearch}
                    onChange={(e) => onUpdateSearchForm({ autoSyncSearch: e.target.checked })}
                    className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox"
                  />
                  <span>自动同步</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <button
                    id="btn-open-search-in-x"
                    type="button"
                    disabled={!searchUrlPreview}
                    title="在 X 打开"
                    aria-label="在 X 打开"
                    onClick={() =>
                      searchUrlPreview &&
                      onOpenSearchInX(searchUrlPreview, {
                        query: searchQueryPreview,
                        searchTab: searchForm.searchTab,
                      })
                    }
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-8 w-8 rounded-lg text-[var(--ui-text-secondary)] disabled:opacity-45 shrink-0 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>

                  <button
                    id="btn-copy-search-url"
                    type="button"
                    disabled={!searchUrlPreview}
                    title="复制链接"
                    aria-label="复制链接"
                    onClick={() => searchUrlPreview && onCopySearchUrl(searchUrlPreview)}
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-8 w-8 rounded-lg text-[var(--ui-text-secondary)] disabled:opacity-45 shrink-0 cursor-pointer"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-lg bg-[var(--ui-rail)] border border-[var(--ui-border)] px-3.5 py-2.5 text-xs font-mono text-[var(--ui-text-secondary)] break-all">
              {searchQueryPreview || '—'}
            </div>
          </div>
        </div>
      ) : (
        /* Direct Links Mode */
        <div key="x-mode-links" className="ui-view-switch space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex p-0.5 h-9 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]">
              <button
                id="btn-link-single"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: false })}
                className={`px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer border ${
                  !linksForm.batchMode
                    ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                    : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                单条链接
              </button>
              <button
                id="btn-link-batch"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: true })}
                className={`px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer border ${
                  linksForm.batchMode
                    ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                    : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                批量链接
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                id="btn-open-single-in-x"
                type="button"
                disabled={!(linksForm.batchMode ? extractedBatchUrls[0]?.url : linksForm.singleUrl.trim())}
                onClick={() => {
                  const targetUrl = linksForm.batchMode
                    ? extractedBatchUrls[0]?.url || ''
                    : linksForm.singleUrl.trim();
                  if (targetUrl) onOpenSearchInX(targetUrl);
                }}
                title="打开链接"
                aria-label="打开链接"
                className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-8 w-8 rounded-lg text-[var(--ui-text-secondary)] disabled:opacity-45 cursor-pointer shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>

              <button
                id="btn-toggle-links-filter"
                type="button"
                aria-expanded={showLinksFilter}
                onClick={() => setShowLinksFilter((v) => !v)}
                title={showLinksFilter ? '收起筛选' : '链接筛选'}
                aria-label="链接筛选"
                className={`ui-btn-tactile inline-flex items-center justify-center h-8 w-8 rounded-lg border cursor-pointer shrink-0 ${
                  showLinksFilter
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {!linksForm.batchMode ? (
            <div className="flex items-center gap-2">
              <input
                id="input-single-url"
                type="url"
                value={linksForm.singleUrl}
                onChange={(e) => onUpdateLinksForm({ singleUrl: e.target.value })}
                placeholder="粘贴 X 链接"
                className="ui-input-base flex-1 h-9 px-3 rounded-lg text-[13px] placeholder:text-[var(--ui-text-muted)]"
              />
              {linksForm.singleUrl && (
                <button
                  type="button"
                  onClick={() => onUpdateLinksForm({ singleUrl: '' })}
                  title="清空链接"
                  aria-label="清空链接"
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-9 w-9 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--ui-text-muted)] tabular-nums">
                  {extractedBatchUrls.length} 条链接
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={handleImportTxt}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-8 px-3 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>导入 TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDedupeBatch}
                    className="ui-btn-tactile ui-btn-secondary h-8 px-3 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    去重
                  </button>
                </div>
              </div>
              <textarea
                id="input-batch-urls"
                rows={4}
                value={linksForm.batchUrls}
                onChange={(e) => onUpdateLinksForm({ batchUrls: e.target.value })}
                placeholder="每行一条 X 链接"
                className="ui-input-base w-full px-3.5 py-2.5 rounded-lg text-xs font-mono placeholder:text-[var(--ui-text-muted)]"
              />
              {linksForm.batchUrls.trim().length > 0 && extractedBatchUrls.length === 0 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/75 dark:bg-amber-950/25 px-3 py-2 text-xs text-amber-900 dark:text-amber-300">
                  <span>未识别到有效的 x.com / twitter.com 链接，请检查输入格式。</span>
                  <button
                    type="button"
                    onClick={() => onUpdateLinksForm({ batchUrls: '' })}
                    className="ui-btn-tactile ui-btn-secondary shrink-0 px-2 py-0.5 rounded cursor-pointer"
                  >
                    清空
                  </button>
                </div>
              )}
            </div>
          )}

          {!aiFilterEnabled && (
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="x-links-capture-limit"
                className="text-xs font-medium text-[var(--ui-text-secondary)] shrink-0"
              >
                单次抓图上限
              </label>
              <input
                id="x-links-capture-limit"
                type="number"
                min={0}
                step={1}
                value={limitDraft}
                onChange={(e) => handleLimitChange(e.target.value)}
                onBlur={handleLimitBlur}
                placeholder="不限（留空或填 0）"
                className="ui-input-base w-40 h-9 px-3 rounded-lg text-xs font-mono tabular-nums placeholder:font-sans placeholder:text-[var(--ui-text-muted)]"
              />
            </div>
          )}

          <CollapsibleBody open={showLinksFilter}>
            <div className="border-t border-[var(--ui-border)] pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--ui-text-secondary)]">链接过滤条件</span>
                <button
                  id="btn-reset-links-filters"
                  type="button"
                  onClick={onResetLinksFilters}
                  title="重置"
                  aria-label="重置"
                  className="inline-flex items-center gap-1 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>重置</span>
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <KeywordSuggestInput
                  id="links-keyword"
                  value={linksForm.keyword}
                  onChange={(next) => onUpdateLinksForm({ keyword: next })}
                  placeholder="关键词 / #标签"
                  className="ui-input-base w-full h-9 px-3 rounded-lg text-xs placeholder:text-[var(--ui-text-muted)]"
                  words={lexiconWords}
                  entries={lexiconEntries}
                  useOr={linksForm.keywordOr}
                />
                <button
                  id="links-opt-keyword-or"
                  type="button"
                  aria-pressed={linksForm.keywordOr}
                  onClick={() => onToggleLinksKeywordOr(!linksForm.keywordOr)}
                  title={linksForm.keywordOr ? '逻辑：OR（切换 AND）' : '逻辑：AND（切换 OR）'}
                  className={`ui-btn-tactile inline-flex items-center justify-center h-9 px-3 rounded-lg text-xs font-mono font-semibold border whitespace-nowrap cursor-pointer shrink-0 ${
                    linksForm.keywordOr
                      ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                      : 'ui-btn-secondary text-[var(--ui-text-muted)]'
                  }`}
                >
                  <span>{linksForm.keywordOr ? 'OR' : 'AND'}</span>
                </button>
                <button
                  id="btn-toggle-links-lexicon"
                  type="button"
                  onClick={onToggleLinksLexicon}
                  aria-expanded={linksLexiconOpen}
                  className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                    linksLexiconOpen
                      ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                      : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>词库</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${linksLexiconOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onToggleLinksTranslator}
                  className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                    linksTranslator.open
                      ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                      : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>翻译</span>
                </button>
                {linksForm.keyword && (
                  <button
                    id="btn-clear-links-kw"
                    type="button"
                    onClick={() => onUpdateLinksForm({ keyword: '' })}
                    title="清空"
                    aria-label="清空"
                    className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center h-9 w-9 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer shrink-0"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <BuiltinLexiconPanel
                open={linksLexiconOpen}
                onClose={onCloseLinksLexicon}
                words={lexiconWords}
                entries={lexiconEntries}
                categories={lexiconCategories}
                currentQuery={linksForm.keyword}
                useOr={linksForm.keywordOr}
                onUpdateQuery={(nextQuery) => onUpdateLinksForm({ keyword: nextQuery })}
                onAddWord={onAddLexiconWord}
                onUpdateEntry={onUpdateLexiconEntry}
                onDeleteWord={onDeleteLexiconWord}
                onRecordClick={onRecordLexiconClick}
                onMoveWord={onMoveLexiconWord}
                onReorderWord={onReorderLexiconWord}
                onAddCategory={onAddLexiconCategory}
                onDeleteCategory={onDeleteLexiconCategory}
                onReorderCategories={onReorderLexiconCategories}
              />

              <KeywordTranslator
                translator={linksTranslator}
                currentInput={linksForm.keyword}
                modelControl={translationModelControl}
                onChangeScope={(value) => onTranslatorAction('links', { type: 'scope', value })}
                onChangeStrategy={(value) => onTranslatorAction('links', { type: 'strategy', value })}
                onToggleLang={(lang) => onTranslatorAction('links', { type: 'toggleLang', lang })}
                onSelectAllForeign={() => onTranslatorAction('links', { type: 'selectAllForeign' })}
                onClearLangs={() => onTranslatorAction('links', { type: 'clearLangs' })}
                onRestoreOriginal={() => onTranslatorAction('links', { type: 'restoreOriginal' })}
                onEditToken={(termIdx, lang, value) =>
                  onTranslatorAction('links', { type: 'editToken', termIdx, lang, value })
                }
                onRevertToken={(termIdx, lang) =>
                  onTranslatorAction('links', { type: 'revertToken', termIdx, lang })
                }
                onToggleSynonym={(termIdx, lang, synonym) =>
                  onTranslatorAction('links', { type: 'toggleSynonym', termIdx, lang, synonym })
                }
                onToggleTermEnabled={(termIdx) => onTranslatorAction('links', { type: 'toggleTerm', termIdx })}
                onRetry={() => onTranslatorAction('links', { type: 'retry' })}
                onClose={() => onTranslatorAction('links', { type: 'close' })}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="links-media" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                    媒体筛选
                  </label>
                  <SelectField
                    id="links-media"
                    value={linksForm.mediaFilter}
                    fullWidth
                    textSize="xs"
                    onChange={(val) => onUpdateLinksForm({ mediaFilter: val })}
                    options={[
                      { value: 'filter:images', label: '仅图片' },
                      { value: 'filter:videos', label: '仅视频' },
                      { value: 'filter:media', label: '图片和视频' },
                      { value: '', label: '不限制' },
                    ]}
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">推文语言</span>
                  <div className="flex flex-wrap gap-1.5">
                    {LANG_FILTER_OPTIONS.map((opt) => {
                      const active = linksForm.langs.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onToggleLinksLang(opt.value)}
                          className={`ui-btn-tactile h-9 px-2.5 rounded-lg text-xs font-medium border cursor-pointer ${
                            active
                              ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                              : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="links-retweets-mode" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                    转发
                  </label>
                  <SelectField
                    id="links-retweets-mode"
                    value={linksForm.retweetsMode}
                    fullWidth
                    textSize="xs"
                    onChange={(val) =>
                      onUpdateLinksForm({ retweetsMode: val as RetweetPolicy })
                    }
                    options={[
                      { value: 'false', label: '排除转发' },
                      { value: 'true', label: '包含转发' },
                      { value: 'original', label: '提取原推' },
                    ]}
                  />
                </div>

                <div>
                  <label htmlFor="links-replies-mode" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                    回复
                  </label>
                  <SelectField
                    id="links-replies-mode"
                    value={linksForm.repliesMode}
                    fullWidth
                    textSize="xs"
                    onChange={(val) =>
                      onUpdateLinksForm({ repliesMode: val as ReplyPolicy })
                    }
                    options={[
                      { value: 'false', label: '排除回复' },
                      { value: 'true', label: '包含回复' },
                      { value: 'self', label: '仅自回复' },
                    ]}
                  />
                </div>
              </div>
            </div>
          </CollapsibleBody>
        </div>
      )}
    </section>
  );
};
