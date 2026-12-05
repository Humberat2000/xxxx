import React, { useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ClipboardCopy,
  Eraser,
  ExternalLink,
  Filter,
  History,
  Languages,
  Link2,
  RotateCcw,
  Search,
  Sparkles,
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
  formatLangSummary,
  LANG_FILTER_OPTIONS,
  SEARCH_TAB_LABELS,
} from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator } from './KeywordTranslator';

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
      | { type: 'close' },
  ) => void;
  lexiconWords: string[];
  lexiconEntries: BuiltinLexiconEntry[];
  onAddLexiconWord: (word: string, sourceLang?: 'auto' | TranslateLangCode) => Promise<BuiltinLexiconMutationResult>;
  onUpdateLexiconEntry: (payload: BuiltinLexiconUpdatePayload) => Promise<BuiltinLexiconMutationResult>;
  onDeleteLexiconWord: (word: string) => Promise<BuiltinLexiconMutationResult>;
  recentSearches: RecentSearchEntry[];
  onApplyRecentSearch: (entry: RecentSearchEntry) => void;
  onOpenSearchInX: (url: string) => void;
  onCopySearchUrl: (url: string) => void;
  syncStatusText: string;
  linksForm: XLinksFormState;
  onUpdateLinksForm: (patch: Partial<XLinksFormState>) => void;
  onToggleLinksKeywordOr: (useOr: boolean) => void;
  onToggleLinksLang: (langVal: string) => void;
  onResetLinksFilters: () => void;
  linksTranslator: TranslatorState;
  onToggleLinksTranslator: () => void;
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
  onTranslatorAction,
  lexiconWords,
  lexiconEntries,
  onAddLexiconWord,
  onUpdateLexiconEntry,
  onDeleteLexiconWord,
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
}) => {
  const [showAdvancedSearch, setShowAdvancedSearch] = useState(false);
  const [showLinksFilter, setShowLinksFilter] = useState(false);
  const [searchLexiconOpen, setSearchLexiconOpen] = useState(false);
  const [linksLexiconOpen, setLinksLexiconOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold flex items-center justify-center shrink-0">
            1
          </span>
          <h2 className="text-sm sm:text-base font-bold">选择下载目标与筛选条件</h2>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          <button
            id="tab-search"
            type="button"
            onClick={() => onChangeMode('search')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              mode === 'search'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>按条件搜着下</span>
          </button>
          <button
            id="tab-links"
            type="button"
            onClick={() => onChangeMode('links')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              mode === 'links'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>直接贴链接下</span>
          </button>
        </div>
      </div>

      {mode === 'search' ? (
        <div className="space-y-4">
          {/* Keyword + Translator trigger */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="search-keyword" className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                搜索关键词或 #标签（多个用空格分隔）
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  id="opt-keyword-or"
                  type="checkbox"
                  checked={searchForm.keywordOr}
                  onChange={(e) => onToggleSearchKeywordOr(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                />
                <span>多词满足其一 (OR)</span>
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="search-keyword"
                value={searchForm.keyword}
                onChange={(next) => onUpdateSearchForm({ keyword: next })}
                placeholder="例如：#插画 原创 或打字匹配词库（如：早）"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
                words={lexiconWords}
                useOr={searchForm.keywordOr}
              />
              <button
                id="btn-toggle-search-lexicon"
                type="button"
                onClick={() => setSearchLexiconOpen((v) => !v)}
                aria-expanded={searchLexiconOpen}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                  searchLexiconOpen
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${searchLexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                id="btn-translate-search-kw"
                type="button"
                onClick={onToggleSearchTranslator}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                  searchTranslator.open
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>多语言翻译</span>
              </button>
              {searchForm.keyword && (
                <button
                  id="btn-clear-search-kw"
                  type="button"
                  onClick={() => onUpdateSearchForm({ keyword: '' })}
                  className="inline-flex items-center gap-1 px-2.5 py-2.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
                  title="清空关键词"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>清空</span>
                </button>
              )}
            </div>

            <BuiltinLexiconPanel
              open={searchLexiconOpen}
              onClose={() => setSearchLexiconOpen(false)}
              words={lexiconWords}
              entries={lexiconEntries}
              currentQuery={searchForm.keyword}
              useOr={searchForm.keywordOr}
              onUpdateQuery={(nextQuery) => onUpdateSearchForm({ keyword: nextQuery })}
              onAddWord={onAddLexiconWord}
              onUpdateEntry={onUpdateLexiconEntry}
              onDeleteWord={onDeleteLexiconWord}
            />

            <KeywordTranslator
              translator={searchTranslator}
              currentInput={searchForm.keyword}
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
              onClose={() => onTranslatorAction('search', { type: 'close' })}
            />
          </div>

          {/* Core Filters Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label htmlFor="search-author" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                指定作者用户名 (可选)
              </label>
              <input
                id="search-author"
                type="text"
                value={searchForm.author}
                onChange={(e) => onUpdateSearchForm({ author: e.target.value })}
                placeholder="@username 或 username"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>

            <div>
              <label htmlFor="search-media" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                媒体筛选类型
              </label>
              <select
                id="search-media"
                value={searchForm.mediaFilter}
                onChange={(e) =>
                  onUpdateSearchForm({
                    mediaFilter: e.target.value,
                    excludeVideos: e.target.value === 'filter:images' ? searchForm.excludeVideos : false,
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              >
                <option value="filter:media">包含图片或视频的推文</option>
                <option value="filter:images">仅包含图片的推文</option>
                <option value="filter:videos">仅包含视频的推文</option>
                <option value="">不限制是否含媒体</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                推文语言筛选 ({formatLangSummary(searchForm.langs)})
              </span>
              <div id="search-lang-opt" className="flex flex-wrap items-center gap-1.5">
                {LANG_FILTER_OPTIONS.map((opt) => {
                  const active = searchForm.langs.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onToggleSearchLang(opt.value)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                搜索排序标签页
              </span>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                {(['live', 'top', 'media', 'list'] as SearchTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onUpdateSearchForm({ searchTab: tab })}
                    className={`py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                      searchForm.searchTab === tab
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                    }`}
                  >
                    {SEARCH_TAB_LABELS[tab]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Replies / Retweets Policy + Advanced Search */}
          <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-end gap-3 text-xs text-slate-700 dark:text-slate-300">
              <div>
                <label htmlFor="search-retweets-mode" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  转发推文策略
                </label>
                <select
                  id="search-retweets-mode"
                  value={searchForm.retweetsMode}
                  onChange={(e) =>
                    onUpdateSearchForm({ retweetsMode: e.target.value as RetweetPolicy })
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
                >
                  <option value="false">排除纯转发（推荐）</option>
                  <option value="true">包含转发推文</option>
                  <option value="original">包含转发并提取原推文</option>
                </select>
              </div>

              <div>
                <label htmlFor="search-replies-mode" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  回复推文策略
                </label>
                <select
                  id="search-replies-mode"
                  value={searchForm.repliesMode}
                  onChange={(e) =>
                    onUpdateSearchForm({ repliesMode: e.target.value as ReplyPolicy })
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
                >
                  <option value="false">排除评论区回复（推荐）</option>
                  <option value="true">包含回复推文</option>
                  <option value="self">仅作者自回复</option>
                </select>
              </div>

              {searchForm.mediaFilter === 'filter:images' && (
                <label className="inline-flex items-center gap-1.5 pb-1.5 cursor-pointer select-none">
                  <input
                    id="search-exclude-videos"
                    type="checkbox"
                    checked={searchForm.excludeVideos}
                    onChange={(e) => onUpdateSearchForm({ excludeVideos: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 text-indigo-600"
                  />
                  <span>纯图片帖（同时排除视频帖）</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdvancedSearch((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>{showAdvancedSearch ? '收起时间与点赞筛选' : '时间范围与最低点赞'}</span>
              </button>
              <button
                id="btn-reset-search-filters"
                type="button"
                onClick={onResetSearchFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>重置筛选</span>
              </button>
            </div>
          </div>

          {showAdvancedSearch && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div>
                <label htmlFor="search-since" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  起始日期 (最早)
                </label>
                <input
                  id="search-since"
                  type="date"
                  value={searchForm.sinceDate}
                  onChange={(e) => onUpdateSearchForm({ sinceDate: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label htmlFor="search-until" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  截止日期 (最晚)
                </label>
                <input
                  id="search-until"
                  type="date"
                  value={searchForm.untilDate}
                  onChange={(e) => onUpdateSearchForm({ untilDate: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label htmlFor="search-min-faves" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  最少点赞数过滤
                </label>
                <input
                  id="search-min-faves"
                  type="number"
                  min={0}
                  value={searchForm.minFaves}
                  onChange={(e) => onUpdateSearchForm({ minFaves: e.target.value })}
                  placeholder="例如：100"
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
          )}

          {/* Recent searches */}
          {recentSearches.length > 0 && (
            <div id="recent-searches-bar" className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 mr-1">
                <History className="w-3 h-3" />
                最近搜索:
              </span>
              {recentSearches.map((entry, idx) => (
                <button
                  key={`${entry.query}-${idx}`}
                  type="button"
                  onClick={() => onApplyRecentSearch(entry)}
                  className="px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer truncate max-w-[220px]"
                  title={entry.query}
                >
                  {entry.label || entry.keyword || entry.author || entry.query}
                </button>
              ))}
            </div>
          )}

          {/* Live query & URL preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                <span>实时搜索表达式预览</span>
                {syncStatusText && (
                  <span className="text-[11px] font-normal text-indigo-600 dark:text-indigo-400">
                    ({syncStatusText})
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    id="opt-auto-sync-search"
                    type="checkbox"
                    checked={searchForm.autoSyncSearch}
                    onChange={(e) => onUpdateSearchForm({ autoSyncSearch: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 text-indigo-600"
                  />
                  <span>输入即同步至右侧分屏 X</span>
                </label>

                <button
                  id="btn-open-search-in-x"
                  type="button"
                  disabled={!searchUrlPreview}
                  onClick={() => searchUrlPreview && onOpenSearchInX(searchUrlPreview)}
                  title="优先在右侧 X 拆分视图中直接打开当前搜索"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>在 X 打开</span>
                </button>

                <button
                  id="btn-copy-search-url"
                  type="button"
                  disabled={!searchUrlPreview}
                  onClick={() => searchUrlPreview && onCopySearchUrl(searchUrlPreview)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  <span>复制链接</span>
                </button>
              </div>
            </div>

            <div className="text-xs font-mono text-slate-700 dark:text-slate-300 break-all bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2">
              {searchQueryPreview || '请填写搜索关键词、标签或指定作者以生成检索式...'}
            </div>
          </div>
        </div>
      ) : (
        /* Direct Links mode */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                id="btn-link-single"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: false })}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  !linksForm.batchMode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                单条链接
              </button>
              <button
                id="btn-link-batch"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: true })}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  linksForm.batchMode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                批量粘贴多条 / 导入 TXT
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowLinksFilter((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{showLinksFilter ? '收起链接二次筛选' : '可选：对链接结果追加筛选'}</span>
            </button>
          </div>

          {!linksForm.batchMode ? (
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                id="input-single-url"
                type="url"
                value={linksForm.singleUrl}
                onChange={(e) => onUpdateLinksForm({ singleUrl: e.target.value })}
                placeholder="粘贴推文链接、作者主页、喜欢列表或媒体页，例如 https://x.com/username/media"
                className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
              <button
                id="btn-open-single-in-x"
                type="button"
                disabled={!linksForm.singleUrl.trim()}
                onClick={() => onOpenSearchInX(linksForm.singleUrl.trim())}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>打开链接</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  已识别 <strong className="text-slate-800 dark:text-slate-100">{extractedBatchUrls.length}</strong> 条有效 X 链接（支持换行、空格或混杂文本提取）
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>导入 TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDedupeBatch}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    整理并去重
                  </button>
                </div>
              </div>
              <textarea
                id="input-batch-urls"
                rows={4}
                value={linksForm.batchUrls}
                onChange={(e) => onUpdateLinksForm({ batchUrls: e.target.value })}
                placeholder="每行粘贴一条 X / Twitter 链接，也支持粘贴整段含链接的文本..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>
          )}

          {showLinksFilter && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">下载这些链接时附加正文/媒体二次过滤</span>
                <button
                  id="btn-reset-links-filters"
                  type="button"
                  onClick={onResetLinksFilters}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>重置筛选</span>
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <KeywordSuggestInput
                  id="links-keyword"
                  value={linksForm.keyword}
                  onChange={(next) => onUpdateLinksForm({ keyword: next })}
                  placeholder="只下载正文中包含这些关键词或 #标签的推文..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none"
                  words={lexiconWords}
                  useOr={linksForm.keywordOr}
                />
                <button
                  id="btn-toggle-links-lexicon"
                  type="button"
                  onClick={() => setLinksLexiconOpen((v) => !v)}
                  aria-expanded={linksLexiconOpen}
                  className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer shrink-0 ${
                    linksLexiconOpen
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>词库</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${linksLexiconOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onToggleLinksTranslator}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 cursor-pointer shrink-0"
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>多语言</span>
                </button>
                {linksForm.keyword && (
                  <button
                    id="btn-clear-links-kw"
                    type="button"
                    onClick={() => onUpdateLinksForm({ keyword: '' })}
                    className="inline-flex items-center gap-1 px-2 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
                    title="清空关键词"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>清空</span>
                  </button>
                )}
                <label className="inline-flex items-center gap-1 text-xs cursor-pointer shrink-0">
                  <input
                    id="links-opt-keyword-or"
                    type="checkbox"
                    checked={linksForm.keywordOr}
                    onChange={(e) => onToggleLinksKeywordOr(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>OR</span>
                </label>
              </div>

              <BuiltinLexiconPanel
                open={linksLexiconOpen}
                onClose={() => setLinksLexiconOpen(false)}
                words={lexiconWords}
                entries={lexiconEntries}
                currentQuery={linksForm.keyword}
                useOr={linksForm.keywordOr}
                onUpdateQuery={(nextQuery) => onUpdateLinksForm({ keyword: nextQuery })}
                onAddWord={onAddLexiconWord}
                onUpdateEntry={onUpdateLexiconEntry}
                onDeleteWord={onDeleteLexiconWord}
              />

              <KeywordTranslator
                translator={linksTranslator}
                currentInput={linksForm.keyword}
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
                onClose={() => onTranslatorAction('links', { type: 'close' })}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="links-media" className="block text-[11px] font-medium mb-1">
                    媒体格式过滤
                  </label>
                  <select
                    id="links-media"
                    value={linksForm.mediaFilter}
                    onChange={(e) => onUpdateLinksForm({ mediaFilter: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="">默认不限制媒体格式</option>
                    <option value="filter:images">仅下载图片</option>
                    <option value="filter:videos">仅下载视频</option>
                  </select>
                </div>

                <div>
                  <span className="block text-[11px] font-medium mb-1">推文语言限制</span>
                  <div className="flex flex-wrap gap-1.5">
                    {LANG_FILTER_OPTIONS.map((opt) => {
                      const active = linksForm.langs.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onToggleLinksLang(opt.value)}
                          className={`px-2 py-1 rounded-lg text-[11px] border cursor-pointer ${
                            active
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="links-retweets-mode" className="block text-[11px] font-medium mb-1">
                    转发推文策略
                  </label>
                  <select
                    id="links-retweets-mode"
                    value={linksForm.retweetsMode}
                    onChange={(e) =>
                      onUpdateLinksForm({ retweetsMode: e.target.value as RetweetPolicy })
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="false">排除纯转发（推荐）</option>
                    <option value="true">包含转发推文</option>
                    <option value="original">包含转发并提取原推文</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="links-replies-mode" className="block text-[11px] font-medium mb-1">
                    回复推文策略
                  </label>
                  <select
                    id="links-replies-mode"
                    value={linksForm.repliesMode}
                    onChange={(e) =>
                      onUpdateLinksForm({ repliesMode: e.target.value as ReplyPolicy })
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="false">排除评论区回复（推荐）</option>
                    <option value="true">包含回复推文</option>
                    <option value="self">仅作者自回复</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
