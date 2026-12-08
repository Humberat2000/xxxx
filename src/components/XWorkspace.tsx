import React, { useRef, useState } from 'react';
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
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  AiModelParams,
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
  SEARCH_TAB_LABELS,
} from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { CollapsibleBody } from './CollapsibleBody';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator } from './KeywordTranslator';
import { ModelParamsPopoverButton } from './ModelParamsControl';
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
  activeModel: string;
  modelParams: AiModelParams;
  onChangeModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitModelParams: (patch: Partial<AiModelParams>) => void;
  onResetModelParams: () => void;
  aiFilterEnabled?: boolean;
  aiPresetName?: string;
  onToggleAiFilter?: () => void;
  onOpenAiStudio?: () => void;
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
  activeModel,
  modelParams,
  onChangeModelParams,
  onCommitModelParams,
  onResetModelParams,
  aiFilterEnabled = false,
  aiPresetName = '默认预设',
  onToggleAiFilter,
  onOpenAiStudio,
}) => {
  const [showAdvancedSearch, setShowAdvancedSearch] = useState(false);
  const [showLinksFilter, setShowLinksFilter] = useState(false);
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
    <section
      id="x-workspace-section"
      className="p-5 sm:p-6 space-y-5"
    >
      {/* Workspace Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            X 检索与链接抓取
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            配置关键词、筛选规则或推文链接，右侧执行区可随时试跑或开始下载
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick AI Vision Status Bar */}
          {onToggleAiFilter && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0F1116] p-0.5">
              <button
                id="btn-quick-toggle-ai"
                type="button"
                aria-pressed={aiFilterEnabled}
                onClick={onToggleAiFilter}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  aiFilterEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1B1F27]'
                }`}
                title="点击快速开关 AI 视觉识图筛选"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{aiFilterEnabled ? `AI 识图 · ${aiPresetName}` : 'AI 识图 · 已关'}</span>
              </button>
              {onOpenAiStudio && (
                <button
                  id="btn-jump-ai-studio"
                  type="button"
                  onClick={onOpenAiStudio}
                  className="h-7 px-2 rounded-md text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-white dark:hover:bg-[#1B1F27] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  配置预设
                </button>
              )}
            </div>
          )}

          <ModelParamsPopoverButton
            idPrefix="x"
            model={activeModel}
            value={modelParams}
            onChange={onChangeModelParams}
            onCommit={onCommitModelParams}
            onReset={onResetModelParams}
          />

          <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0F1116] border border-slate-200/80 dark:border-slate-800">
            <button
              id="tab-search"
              type="button"
              onClick={() => onChangeMode('search')}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'search'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>按条件搜着下</span>
            </button>
            <button
              id="tab-links"
              type="button"
              onClick={() => onChangeMode('links')}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'links'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>直接贴链接下</span>
            </button>
          </div>
        </div>
      </div>

      {mode === 'search' ? (
        <div key="x-mode-search" className="ui-enter space-y-5">
          {/* Keyword + Lexicon / Translator */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="search-keyword" className="text-[13px] font-medium text-slate-800 dark:text-slate-200">
                搜索关键词或 #标签
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="search-keyword"
                value={searchForm.keyword}
                onChange={(next) => onUpdateSearchForm({ keyword: next })}
                placeholder="输入关键词或 #标签"
                className="w-full h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                words={lexiconWords}
                entries={lexiconEntries}
                useOr={searchForm.keywordOr}
              />
              <button
                id="opt-keyword-or"
                type="button"
                aria-pressed={searchForm.keywordOr}
                onClick={() => onToggleSearchKeywordOr(!searchForm.keywordOr)}
                title={
                  searchForm.keywordOr
                    ? '当前：多词 OR（满足任意一个词即可；点击切换为 AND）'
                    : '当前：多词 AND（同时包含所有词；点击切换为多词 OR）'
                }
                className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  searchForm.keywordOr
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    searchForm.keywordOr ? 'bg-white' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                  aria-hidden="true"
                />
                <span>多词 OR</span>
              </button>
              <button
                id="btn-toggle-search-lexicon"
                type="button"
                onClick={onToggleSearchLexicon}
                aria-expanded={searchLexiconOpen}
                className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  searchLexiconOpen
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${searchLexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                id="btn-translate-search-kw"
                type="button"
                onClick={onToggleSearchTranslator}
                className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  searchTranslator.open
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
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
                  className="inline-flex items-center gap-1 h-10 px-3 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>清空</span>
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

          {/* Core Filters Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div>
              <label htmlFor="search-author" className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                指定作者用户名
              </label>
              <input
                id="search-author"
                type="text"
                value={searchForm.author}
                onChange={(e) => onUpdateSearchForm({ author: e.target.value })}
                placeholder="@username 或 username"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="search-media" className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                媒体筛选类型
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
                  { value: 'filter:media', label: '包含图片或视频的推文' },
                  { value: 'filter:images', label: '仅包含图片的推文' },
                  { value: 'filter:videos', label: '仅包含视频的推文' },
                  { value: '', label: '不限制是否含媒体' },
                ]}
              />
            </div>

            <div>
              <span className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                推文语言筛选
              </span>
              <div id="search-lang-opt" className="grid grid-cols-4 gap-1">
                {LANG_FILTER_OPTIONS.map((opt) => {
                  const active = searchForm.langs.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onToggleSearchLang(opt.value)}
                      className={`h-9 px-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap text-center cursor-pointer ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                          : 'bg-white dark:bg-[#0F1116] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500/50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                搜索排序标签页
              </span>
              <div className="grid grid-cols-4 gap-0.5 p-0.5 h-9 rounded-lg bg-slate-100 dark:bg-[#0F1116] border border-slate-200/80 dark:border-slate-800">
                {(['live', 'top', 'media', 'list'] as SearchTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onUpdateSearchForm({ searchTab: tab })}
                    className={`rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      searchForm.searchTab === tab
                        ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {SEARCH_TAB_LABELS[tab]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Policies + Advanced Search */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label htmlFor="search-retweets-mode" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  转发推文策略
                </label>
                <SelectField
                  id="search-retweets-mode"
                  value={searchForm.retweetsMode}
                  textSize="13"
                  onChange={(val) =>
                    onUpdateSearchForm({ retweetsMode: val as RetweetPolicy })
                  }
                  options={[
                    { value: 'false', label: '排除纯转发' },
                    { value: 'true', label: '包含转发推文' },
                    { value: 'original', label: '包含转发并提取原推文' },
                  ]}
                />
              </div>

              <div>
                <label htmlFor="search-replies-mode" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  回复推文策略
                </label>
                <SelectField
                  id="search-replies-mode"
                  value={searchForm.repliesMode}
                  textSize="13"
                  onChange={(val) =>
                    onUpdateSearchForm({ repliesMode: val as ReplyPolicy })
                  }
                  options={[
                    { value: 'false', label: '排除评论区回复' },
                    { value: 'true', label: '包含回复推文' },
                    { value: 'self', label: '仅作者自回复' },
                  ]}
                />
              </div>

              {searchForm.mediaFilter === 'filter:images' && (
                <label className="inline-flex items-center gap-2 h-9 text-[13px] text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    id="search-exclude-videos"
                    type="checkbox"
                    checked={searchForm.excludeVideos}
                    onChange={(e) => onUpdateSearchForm({ excludeVideos: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 accent-blue-600 dark:accent-blue-500"
                  />
                  <span>纯图片帖</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdvancedSearch((v) => !v)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>{showAdvancedSearch ? '收起时间与点赞' : '时间与点赞筛选'}</span>
              </button>
              <button
                id="btn-reset-search-filters"
                type="button"
                onClick={onResetSearchFilters}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重置</span>
              </button>
            </div>
          </div>

          <CollapsibleBody open={showAdvancedSearch}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-[#0F1116] border border-slate-200/80 dark:border-slate-800">
              <div>
                <label htmlFor="search-since" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  起始日期
                </label>
                <input
                  id="search-since"
                  type="date"
                  value={searchForm.sinceDate}
                  onChange={(e) => onUpdateSearchForm({ sinceDate: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#13161C] text-xs focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="search-until" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  截止日期
                </label>
                <input
                  id="search-until"
                  type="date"
                  value={searchForm.untilDate}
                  onChange={(e) => onUpdateSearchForm({ untilDate: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#13161C] text-xs focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="search-min-faves" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  最少点赞数过滤
                </label>
                <input
                  id="search-min-faves"
                  type="number"
                  min={0}
                  value={searchForm.minFaves}
                  onChange={(e) => onUpdateSearchForm({ minFaves: e.target.value })}
                  placeholder="例如 100"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#13161C] text-xs focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
                />
              </div>
            </div>
          </CollapsibleBody>

          {recentSearches.length > 0 && (
            <div id="recent-searches-bar" className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 mr-1">最近：</span>
              {recentSearches.map((entry, idx) => (
                <button
                  key={`${entry.query}-${idx}`}
                  type="button"
                  onClick={() => onApplyRecentSearch(entry)}
                  className="px-2.5 py-1 rounded-md text-xs bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-600 dark:hover:text-blue-400 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer truncate max-w-[220px]"
                  title={entry.query}
                >
                  {entry.label || entry.keyword || entry.author || entry.query}
                </button>
              ))}
            </div>
          )}

          {/* Hairline-separated Live Query Preview */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <span className="text-[13px] font-medium text-slate-800 dark:text-slate-200">
                  实时搜索表达式
                </span>
                {syncStatusText && (
                  <span className="text-xs text-blue-600 dark:text-blue-400">· {syncStatusText}</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none"
                  title="停止输入/点选标签约 2.2 秒后，自动填入右侧 X 搜索框并切换标签（免刷新防风控）"
                >
                  <input
                    id="opt-auto-sync-search"
                    type="checkbox"
                    checked={searchForm.autoSyncSearch}
                    onChange={(e) => onUpdateSearchForm({ autoSyncSearch: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 accent-blue-600 dark:accent-blue-500"
                  />
                  <span>自动同步至右侧分屏 X</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <button
                    id="btn-open-search-in-x"
                    type="button"
                    disabled={!searchUrlPreview}
                    onClick={() =>
                      searchUrlPreview &&
                      onOpenSearchInX(searchUrlPreview, {
                        query: searchQueryPreview,
                        searchTab: searchForm.searchTab,
                      })
                    }
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-white dark:bg-[#13161C] border border-slate-200 dark:border-slate-700 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>在 X 打开</span>
                  </button>

                  <button
                    id="btn-copy-search-url"
                    type="button"
                    disabled={!searchUrlPreview}
                    onClick={() => searchUrlPreview && onCopySearchUrl(searchUrlPreview)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-white dark:bg-[#13161C] border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>复制链接</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-[#0F1116] border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
              {searchQueryPreview || '输入关键词、#标签或作者后将在此生成搜索表达式'}
            </div>
          </div>
        </div>
      ) : (
        /* Direct Links Mode */
        <div key="x-mode-links" className="ui-enter space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0F1116] border border-slate-200/80 dark:border-slate-800">
              <button
                id="btn-link-single"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: false })}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  !linksForm.batchMode
                    ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                单条链接
              </button>
              <button
                id="btn-link-batch"
                type="button"
                onClick={() => onUpdateLinksForm({ batchMode: true })}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  linksForm.batchMode
                    ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                批量粘贴 / 导入 TXT
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowLinksFilter((v) => !v)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{showLinksFilter ? '收起链接筛选' : '链接筛选'}</span>
            </button>
          </div>

          {!linksForm.batchMode ? (
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                id="input-single-url"
                type="url"
                value={linksForm.singleUrl}
                onChange={(e) => onUpdateLinksForm({ singleUrl: e.target.value })}
                placeholder="粘贴 X 链接"
                className="flex-1 min-w-[200px] h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
              <button
                id="btn-open-single-in-x"
                type="button"
                disabled={!linksForm.singleUrl.trim()}
                onClick={() => onOpenSearchInX(linksForm.singleUrl.trim())}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>打开链接</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  已识别 {extractedBatchUrls.length} 条 X 链接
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
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>导入 TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDedupeBatch}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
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
                placeholder="每行粘贴一条 X 链接"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>
          )}

          <CollapsibleBody open={showLinksFilter}>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-slate-800 dark:text-slate-200">二次筛选</span>
                <button
                  id="btn-reset-links-filters"
                  type="button"
                  onClick={onResetLinksFilters}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>重置筛选</span>
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <KeywordSuggestInput
                  id="links-keyword"
                  value={linksForm.keyword}
                  onChange={(next) => onUpdateLinksForm({ keyword: next })}
                  placeholder="输入关键词或 #标签"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
                  words={lexiconWords}
                  entries={lexiconEntries}
                  useOr={linksForm.keywordOr}
                />
                <button
                  id="links-opt-keyword-or"
                  type="button"
                  aria-pressed={linksForm.keywordOr}
                  onClick={() => onToggleLinksKeywordOr(!linksForm.keywordOr)}
                  title={
                    linksForm.keywordOr
                      ? '当前：多词 OR（满足任意一个词即可；点击切换为 AND）'
                      : '当前：多词 AND（同时包含所有词；点击切换为多词 OR）'
                  }
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                    linksForm.keywordOr
                      ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                      : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      linksForm.keywordOr ? 'bg-white' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                    aria-hidden="true"
                  />
                  <span>多词 OR</span>
                </button>
                <button
                  id="btn-toggle-links-lexicon"
                  type="button"
                  onClick={onToggleLinksLexicon}
                  aria-expanded={linksLexiconOpen}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                    linksLexiconOpen
                      ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                      : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>词库</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-transform ${linksLexiconOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onToggleLinksTranslator}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                    linksTranslator.open
                      ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                      : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>多语言</span>
                </button>
                {linksForm.keyword && (
                  <button
                    id="btn-clear-links-kw"
                    type="button"
                    onClick={() => onUpdateLinksForm({ keyword: '' })}
                    className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>清空</span>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="links-media" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    媒体格式过滤
                  </label>
                  <SelectField
                    id="links-media"
                    value={linksForm.mediaFilter}
                    fullWidth
                    textSize="xs"
                    onChange={(val) => onUpdateLinksForm({ mediaFilter: val })}
                    options={[
                      { value: '', label: '默认不限制媒体格式' },
                      { value: 'filter:images', label: '仅下载图片' },
                      { value: 'filter:videos', label: '仅下载视频' },
                    ]}
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">推文语言限制</span>
                  <div className="flex flex-wrap gap-1.5">
                    {LANG_FILTER_OPTIONS.map((opt) => {
                      const active = linksForm.langs.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onToggleLinksLang(opt.value)}
                          className={`h-9 px-2.5 rounded-lg text-xs border cursor-pointer transition-colors ${
                            active
                              ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                              : 'bg-white dark:bg-[#0F1116] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500/50'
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
                  <label htmlFor="links-retweets-mode" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    转发推文策略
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
                      { value: 'false', label: '排除纯转发' },
                      { value: 'true', label: '包含转发推文' },
                      { value: 'original', label: '包含转发并提取原推文' },
                    ]}
                  />
                </div>

                <div>
                  <label htmlFor="links-replies-mode" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    回复推文策略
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
                      { value: 'false', label: '排除评论区回复' },
                      { value: 'true', label: '包含回复推文' },
                      { value: 'self', label: '仅作者自回复' },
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
