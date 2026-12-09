import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Eraser,
  Folder,
  FolderCog,
  Globe,
  Languages,
  Link2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { AiReasoningEffort } from '../../ai_model_params';
import type {
  AiModelParams,
  AiVisionModelCatalogItem,
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  TgDialogFolder,
  TgDialogItem,
  TgFormState,
  TgStatus,
  TranslateLangCode,
  TranslatorState,
} from '../types/console';
import { getAllChatsScopeLabel } from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator } from './KeywordTranslator';
import { ModelParamsPopoverButton } from './ModelParamsControl';
import { SelectField } from './SelectField';
import { ModelCascadingPicker } from './VisionModelCascadingPicker';

interface TelegramWorkspaceProps {
  tgStatus: TgStatus;
  dialogs: TgDialogItem[];
  dialogsLoading?: boolean;
  folders: TgDialogFolder[];
  form: TgFormState;
  onUpdateForm: (patch: Partial<TgFormState>) => void;
  onToggleTagOr: (useOr: boolean) => void;
  translator: TranslatorState;
  onToggleTranslator: () => void;
  lexiconOpen: boolean;
  onToggleLexicon: () => void;
  onCloseLexicon: () => void;
  onTranslatorAction: (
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
  onOpenTgLogin: () => void;
  onRefreshDialogs?: () => void;
  activeModel: string;
  modelParams: AiModelParams;
  modelCatalog?: AiVisionModelCatalogItem[];
  mainModelSaving?: boolean;
  onChangeMainModel?: (nextModel: string, nextEffort: AiReasoningEffort) => Promise<void> | void;
  onOpenModelSettings?: () => void;
  onChangeModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitModelParams: (patch: Partial<AiModelParams>) => void;
  onResetModelParams: () => void;
  outputDir?: string;
  folderMode?: 'flat' | 'author';
  useArchive?: boolean;
  onOpenSaveDrawer?: () => void;
}

export const TelegramWorkspace: React.FC<TelegramWorkspaceProps> = ({
  tgStatus,
  dialogs,
  dialogsLoading = false,
  folders,
  form,
  onUpdateForm,
  onToggleTagOr,
  translator,
  onToggleTranslator,
  lexiconOpen,
  onToggleLexicon,
  onCloseLexicon,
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
  onOpenTgLogin,
  onRefreshDialogs,
  activeModel,
  modelParams,
  modelCatalog = [],
  mainModelSaving = false,
  onChangeMainModel,
  onOpenModelSettings,
  onChangeModelParams,
  onCommitModelParams,
  onResetModelParams,
  outputDir = './downloads',
  folderMode = 'author',
  useArchive = true,
  onOpenSaveDrawer,
}) => {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});

  const dialogMap = useMemo(() => {
    const map = new Map<string, TgDialogItem>();
    dialogs.forEach((d) => map.set(d.id, d));
    return map;
  }, [dialogs]);

  const filteredDialogs = useMemo(() => {
    const q = form.dialogSearch.trim().toLowerCase();
    return dialogs.filter((d) => {
      if (form.typeFilter === 'group' && d.type === 'channel') return false;
      if (form.typeFilter === 'channel' && d.type !== 'channel') return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        (d.username || '').toLowerCase().includes(q) ||
        d.id.includes(q)
      );
    });
  }, [dialogs, form.dialogSearch, form.typeFilter]);

  const folderDialogIdSet = useMemo(() => {
    const s = new Set<string>();
    folders.forEach((f) => f.dialogIds.forEach((id) => s.add(id)));
    return s;
  }, [folders]);

  const uncategorizedDialogs = useMemo(() => {
    if (folders.length === 0) return filteredDialogs;
    return filteredDialogs.filter((d) => !folderDialogIdSet.has(d.id));
  }, [filteredDialogs, folders.length, folderDialogIdSet]);

  const toggleExpandAll = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    folders.forEach((f) => {
      next[f.id] = expand;
    });
    setExpandedFolders(next);
  };

  const isMultiMode = form.dialogScope === 'multi';
  const multiSelectedSet = useMemo(() => new Set(form.selectedDialogIds), [form.selectedDialogIds]);

  const toggleMultiDialog = (id: string) => {
    const exists = form.selectedDialogIds.includes(id);
    const nextIds = exists
      ? form.selectedDialogIds.filter((x) => x !== id)
      : [...form.selectedDialogIds, id];
    onUpdateForm({
      dialogScope: 'multi',
      selectedDialogIds: nextIds,
      selectedDialogId: '',
      selectedFolderId: '',
      selectedDialogTitle: nextIds.length > 0 ? `多选 (${nextIds.length} 个对话)` : '未勾选群组',
    });
  };

  const targetSummaryText =
    form.sourceMode === 'link'
      ? form.chatLink.trim() || '未输入链接'
      : form.dialogScope === 'all_chats'
        ? getAllChatsScopeLabel(form.typeFilter)
        : form.dialogScope === 'folder'
          ? `文件夹：${form.selectedDialogTitle || form.selectedFolderId}（共 ${form.selectedFolderDialogIds.length} 个对话）`
          : form.dialogScope === 'multi'
            ? form.selectedDialogIds.length > 0
              ? `已多选 ${form.selectedDialogIds.length} 个对话`
              : '多选模式（请至少勾选 1 个群组或频道）'
            : form.selectedDialogTitle || form.selectedDialogId || '未选择群组或频道';

  return (
    <section
      id="tg-workspace-section"
      className="p-5 sm:p-6 space-y-5"
    >
      {/* Workspace Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            TG 抓取
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate max-w-xl">
            目标：{targetSummaryText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onChangeMainModel && (
            <ModelCascadingPicker
              mode="main"
              idPrefix="tg-main"
              activeModel={activeModel}
              reasoningEffort={modelParams.grok_reasoning_effort}
              catalog={modelCatalog}
              saving={mainModelSaving}
              onChangeModel={onChangeMainModel}
              onOpenModelSettings={() => onOpenModelSettings?.()}
            />
          )}
          <ModelParamsPopoverButton
            idPrefix="tg"
            scopeLabel="翻译模型"
            model={activeModel}
            value={modelParams}
            onChange={onChangeModelParams}
            onCommit={onCommitModelParams}
            onReset={onResetModelParams}
          />
          <div className="inline-flex p-0.5 rounded-lg bg-zinc-100/90 dark:bg-[#09090B] border border-zinc-200/80 dark:border-zinc-800">
            <button
              id="tg-src-btn-dialog"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'dialog' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                form.sourceMode === 'dialog'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>群组列表</span>
            </button>
            <button
              id="tg-src-btn-link"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'link' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                form.sourceMode === 'link'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>链接抓取</span>
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {form.sourceMode === 'dialog' ? (
          <div key="tg-mode-dialog" className="ui-view-switch space-y-3.5">
            {!tgStatus.isAuthorized ? (
              <div className="rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-zinc-600 dark:text-zinc-300">
                  尚未登录 Telegram 账号，登录后可选择已加入的群组与分组文件夹。
                </p>
                <button
                  type="button"
                  onClick={onOpenTgLogin}
                  className="ui-btn-tactile inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>TG 登录</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="tg-dialog-search"
                      type="text"
                      value={form.dialogSearch}
                      onChange={(e) => onUpdateForm({ dialogSearch: e.target.value })}
                      placeholder="搜索群组名称、@username 或 ID..."
                      className="w-full h-9 pl-8 pr-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
                    />
                  </div>

                  <SelectField
                    id="tg-dialog-type-filter"
                    ariaLabel="对话类型筛选"
                    value={form.typeFilter}
                    textSize="xs"
                    onChange={(val) =>
                      onUpdateForm({ typeFilter: val as TgFormState['typeFilter'] })
                    }
                    options={[
                      { value: 'all', label: '全部类型' },
                      { value: 'group', label: '仅群组 / 超级群' },
                      { value: 'channel', label: '仅频道' },
                    ]}
                  />

                  <button
                    id="tg-toggle-multi-mode"
                    type="button"
                    onClick={() => {
                      if (isMultiMode) {
                        onUpdateForm({
                          dialogScope: 'all_chats',
                          selectedDialogId: '',
                          selectedDialogTitle: getAllChatsScopeLabel(form.typeFilter),
                        });
                      } else {
                        const seedIds =
                          form.selectedDialogIds.length > 0
                            ? form.selectedDialogIds
                            : form.dialogScope === 'single' && form.selectedDialogId
                              ? [form.selectedDialogId]
                              : form.dialogScope === 'folder' && form.selectedFolderDialogIds.length > 0
                                ? [...form.selectedFolderDialogIds]
                                : [];
                        onUpdateForm({
                          dialogScope: 'multi',
                          selectedDialogIds: seedIds,
                          selectedDialogId: '',
                          selectedFolderId: '',
                          selectedDialogTitle: seedIds.length > 0 ? `多选 (${seedIds.length} 个对话)` : '未勾选群组',
                        });
                      }
                    }}
                    className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 ${
                      isMultiMode
                        ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{isMultiMode ? `多选 (${form.selectedDialogIds.length})` : '多选'}</span>
                  </button>

                  {onRefreshDialogs && (
                    <button
                      type="button"
                      disabled={dialogsLoading}
                      onClick={onRefreshDialogs}
                      title="刷新 Telegram 对话列表"
                      className="ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${dialogsLoading ? 'animate-spin' : ''}`} />
                      <span>刷新</span>
                    </button>
                  )}

                  {folders.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleExpandAll(true)}
                        className="ui-btn-tactile h-9 px-3 rounded-lg text-xs border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap cursor-pointer"
                      >
                        展开
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpandAll(false)}
                        className="ui-btn-tactile h-9 px-3 rounded-lg text-xs border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap cursor-pointer"
                      >
                        收起
                      </button>
                    </div>
                  )}
                </div>

                {isMultiMode && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs">
                    <span className="text-zinc-700 dark:text-zinc-200">
                      点击下方任意群组或频道即可勾选/取消，已选中 <strong className="font-mono tabular-nums text-zinc-950 dark:text-white">{form.selectedDialogIds.length}</strong> 个
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const nextIds = Array.from(new Set([...form.selectedDialogIds, ...filteredDialogs.map((d) => d.id)]));
                          onUpdateForm({
                            dialogScope: 'multi',
                            selectedDialogIds: nextIds,
                            selectedDialogTitle: `多选 (${nextIds.length} 个对话)`,
                          });
                        }}
                        className="ui-btn-tactile px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-600 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                      >
                        全选当前筛选 ({filteredDialogs.length})
                      </button>
                      {form.selectedDialogIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateForm({
                              dialogScope: 'multi',
                              selectedDialogIds: [],
                              selectedDialogTitle: '未勾选群组',
                            })
                          }
                          className="ui-btn-tactile px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:text-rose-600 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                        >
                          清空已选
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="ui-scroll max-h-64 overflow-y-auto rounded-lg border border-zinc-200/90 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800/80 bg-white dark:bg-[#09090B]">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateForm({
                        dialogScope: 'all_chats',
                        selectedDialogId: '',
                        selectedDialogTitle: getAllChatsScopeLabel(form.typeFilter),
                        selectedFolderId: '',
                        selectedFolderDialogIds: [],
                      })
                    }
                    className={`w-full text-left px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      form.dialogScope === 'all_chats'
                        ? 'bg-zinc-900/5 dark:bg-zinc-800/80 text-zinc-950 dark:text-zinc-50'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900 text-zinc-700 dark:text-zinc-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                      <span>{getAllChatsScopeLabel(form.typeFilter)}</span>
                    </span>
                    <span className="text-xs opacity-75 tabular-nums">{filteredDialogs.length} 个对话</span>
                  </button>

                  {folders.map((folder) => {
                    const childItems = folder.dialogIds
                      .map((id) => dialogMap.get(id))
                      .filter((d): d is TgDialogItem => {
                        if (!d) return false;
                        if (form.typeFilter === 'group' && d.type === 'channel') return false;
                        if (form.typeFilter === 'channel' && d.type !== 'channel') return false;
                        const q = form.dialogSearch.trim().toLowerCase();
                        if (!q) return true;
                        return d.title.toLowerCase().includes(q) || (d.username || '').toLowerCase().includes(q);
                      });

                    if (form.dialogSearch.trim() && childItems.length === 0) return null;
                    const isExpanded = Boolean(expandedFolders[folder.id] || form.dialogSearch.trim());
                    const isFolderSelected =
                      form.dialogScope === 'folder' && form.selectedFolderId === folder.id;

                    return (
                      <div key={folder.id}>
                        <div
                          className={`flex items-center justify-between gap-2 px-3.5 py-2 text-xs transition-colors ${
                            isFolderSelected ? 'bg-zinc-900/5 dark:bg-zinc-800/70' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isExpanded }))
                            }
                            className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200 cursor-pointer flex-1 text-left"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                            )}
                            <Folder className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                            <span>{folder.title}</span>
                            <span className="text-xs font-normal text-zinc-400 tabular-nums">
                              {childItems.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateForm({
                                dialogScope: 'folder',
                                selectedFolderId: folder.id,
                                selectedFolderDialogIds: childItems.map((c) => c.id),
                                selectedDialogId: '',
                                selectedDialogTitle: folder.title,
                              })
                            }
                            className={`ui-btn-tactile px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                              isFolderSelected
                                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                                : 'border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
                            }`}
                          >
                            选此组
                          </button>
                        </div>

                        {isExpanded && childItems.length > 0 && (
                          <div className="border-t border-zinc-100 dark:border-zinc-800/80 pl-7 pr-2 py-1 space-y-0.5 bg-zinc-50/70 dark:bg-zinc-950/40">
                            {childItems.map((d) => {
                              const active = isMultiMode
                                ? multiSelectedSet.has(d.id)
                                : form.dialogScope === 'single' && form.selectedDialogId === d.id;
                              return (
                                <button
                                  key={d.id}
                                  type="button"
                                  onClick={() => {
                                    if (isMultiMode) {
                                      toggleMultiDialog(d.id);
                                    } else {
                                      onUpdateForm({
                                        dialogScope: 'single',
                                        selectedDialogId: d.id,
                                        selectedDialogTitle: d.title,
                                      });
                                    }
                                  }}
                                  className={`w-full text-left px-3 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'
                                      : 'hover:bg-white dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    {isMultiMode && (
                                      <input
                                        type="checkbox"
                                        readOnly
                                        checked={active}
                                        className="rounded border-zinc-300 accent-zinc-900 dark:accent-zinc-100 pointer-events-none"
                                      />
                                    )}
                                    <span className="truncate font-medium">{d.title}</span>
                                  </span>
                                  <span className="text-xs opacity-75 shrink-0">
                                    {d.type === 'channel' ? '频道' : '群组'}
                                    {d.username ? ` · @${d.username}` : ''}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {uncategorizedDialogs.map((d) => {
                    const active = isMultiMode
                      ? multiSelectedSet.has(d.id)
                      : form.dialogScope === 'single' && form.selectedDialogId === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          if (isMultiMode) {
                            toggleMultiDialog(d.id);
                          } else {
                            onUpdateForm({
                              dialogScope: 'single',
                              selectedDialogId: d.id,
                              selectedDialogTitle: d.title,
                            });
                          }
                        }}
                        className={`w-full text-left px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-zinc-900/5 dark:bg-zinc-800/80 text-zinc-950 dark:text-zinc-50 font-medium'
                            : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50 text-zinc-700 dark:text-zinc-200'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isMultiMode && (
                            <input
                              type="checkbox"
                              readOnly
                              checked={active}
                              className="rounded border-zinc-300 accent-zinc-900 dark:accent-zinc-100 pointer-events-none"
                            />
                          )}
                          <span className="truncate font-medium">{d.title}</span>
                        </span>
                        <span className="text-xs opacity-75 shrink-0">
                          {d.type === 'channel' ? '频道' : '群组'}
                          {d.username ? ` · @${d.username}` : ''}
                        </span>
                      </button>
                    );
                  })}
                  {dialogs.length === 0 ? (
                    <div className="px-4 py-6 text-center space-y-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <p>{dialogsLoading ? '正在同步 Telegram 对话列表...' : '暂未读取到已加入的群组或频道'}</p>
                      {onRefreshDialogs && (
                        <button
                          type="button"
                          disabled={dialogsLoading}
                          onClick={onRefreshDialogs}
                          className="ui-btn-tactile inline-flex items-center gap-1.5 h-7 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer transition-colors"
                        >
                          <RefreshCw className={`w-3 h-3 ${dialogsLoading ? 'animate-spin' : ''}`} />
                          <span>{dialogsLoading ? '刷新中...' : '刷新对话列表'}</span>
                        </button>
                      )}
                    </div>
                  ) : filteredDialogs.length === 0 ? (
                    <div className="px-4 py-6 text-center space-y-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <p>当前搜索或类型筛选下没有匹配的群组/频道</p>
                      <button
                        type="button"
                        onClick={() => onUpdateForm({ dialogSearch: '', typeFilter: 'all' })}
                        className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>重置对话筛选</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div key="tg-mode-link" className="ui-view-switch">
            <label htmlFor="tg-chat-link" className="block text-[13px] font-medium text-zinc-800 dark:text-zinc-200 mb-1.5">
              Telegram 频道 / 群组 / 单条消息链接
            </label>
            <input
              id="tg-chat-link"
              type="text"
              value={form.chatLink}
              onChange={(e) => onUpdateForm({ chatLink: e.target.value })}
              placeholder="例如：https://t.me/channel_name 或 https://t.me/channel_name/1234"
              className="w-full h-10 px-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10 transition-colors"
            />
          </div>
        )}

        {/* Tags + Translator + Media + Limit */}
        <div className="space-y-4">
          <div>
            <div className="mb-2">
              <label htmlFor="tg-tags-input" className="text-[13px] font-medium text-zinc-800 dark:text-zinc-200">
                关键词
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="tg-tags-input"
                value={form.tagsInput}
                onChange={(next) => onUpdateForm({ tagsInput: next })}
                placeholder="关键词或 #标签"
                className="w-full h-10 px-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:focus:ring-zinc-100/10 transition-colors"
                words={lexiconWords}
                entries={lexiconEntries}
                useOr={form.tagOr}
                wrapOrParens={false}
              />
              <button
                id="tg-opt-tag-or"
                type="button"
                aria-pressed={form.tagOr}
                onClick={() => onToggleTagOr(!form.tagOr)}
                title={
                  form.tagOr
                    ? '当前：OR（点击切换 AND）'
                    : '当前：AND（点击切换 OR）'
                }
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  form.tagOr
                    ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    form.tagOr ? 'bg-blue-400 dark:bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-600'
                  }`}
                  aria-hidden="true"
                />
                <span>OR</span>
              </button>
              <button
                id="btn-toggle-tg-lexicon"
                type="button"
                onClick={onToggleLexicon}
                aria-expanded={lexiconOpen}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  lexiconOpen
                    ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${lexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onToggleTranslator}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  translator.open
                    ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950 shadow-xs'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>翻译</span>
              </button>
              {form.tagsInput && (
                <button
                  id="btn-clear-tg-tags"
                  type="button"
                  onClick={() => onUpdateForm({ tagsInput: '' })}
                  title="清空"
                  aria-label="清空"
                  className="ui-btn-tactile inline-flex items-center justify-center w-10 h-10 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <BuiltinLexiconPanel
              open={lexiconOpen}
              onClose={onCloseLexicon}
              words={lexiconWords}
              entries={lexiconEntries}
              categories={lexiconCategories}
              currentQuery={form.tagsInput}
              useOr={form.tagOr}
              wrapOrParens={false}
              onUpdateQuery={(nextQuery) => onUpdateForm({ tagsInput: nextQuery })}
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
              translator={translator}
              currentInput={form.tagsInput}
              onChangeScope={(value) => onTranslatorAction({ type: 'scope', value })}
              onChangeStrategy={(value) => onTranslatorAction({ type: 'strategy', value })}
              onToggleLang={(lang) => onTranslatorAction({ type: 'toggleLang', lang })}
              onSelectAllForeign={() => onTranslatorAction({ type: 'selectAllForeign' })}
              onClearLangs={() => onTranslatorAction({ type: 'clearLangs' })}
              onRestoreOriginal={() => onTranslatorAction({ type: 'restoreOriginal' })}
              onEditToken={(termIdx, lang, value) =>
                onTranslatorAction({ type: 'editToken', termIdx, lang, value })
              }
              onRevertToken={(termIdx, lang) => onTranslatorAction({ type: 'revertToken', termIdx, lang })}
              onToggleSynonym={(termIdx, lang, synonym) =>
                onTranslatorAction({ type: 'toggleSynonym', termIdx, lang, synonym })
              }
              onToggleTermEnabled={(termIdx) => onTranslatorAction({ type: 'toggleTerm', termIdx })}
              onRetry={() => onTranslatorAction({ type: 'retry' })}
              onClose={() => onTranslatorAction({ type: 'close' })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tg-media-type" className="block text-[13px] font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                媒体筛选
              </label>
              <SelectField
                id="tg-media-type"
                value={form.mediaType}
                fullWidth
                textSize="13"
                onChange={(val) => onUpdateForm({ mediaType: val as TgFormState['mediaType'] })}
                options={[
                  { value: 'all', label: '不限制' },
                  { value: 'photos', label: '仅图片' },
                  { value: 'videos', label: '仅视频' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="tg-message-limit" className="block text-[13px] font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                扫描上限
              </label>
              <input
                id="tg-message-limit"
                type="number"
                min={0}
                value={form.messageLimit}
                onChange={(e) => onUpdateForm({ messageLimit: e.target.value })}
                placeholder="例如 200"
                className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-[13px] tabular-nums text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="tg-since-date" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                开始日期
              </label>
              <input
                id="tg-since-date"
                type="date"
                value={form.sinceDate}
                onChange={(e) => onUpdateForm({ sinceDate: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="tg-until-date" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                结束日期
              </label>
              <input
                id="tg-until-date"
                type="date"
                value={form.untilDate}
                onChange={(e) => onUpdateForm({ untilDate: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="tg-min-size-mb" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                最小体积 (MB)
              </label>
              <input
                id="tg-min-size-mb"
                type="number"
                min={0}
                step="0.1"
                value={form.minSizeMb}
                onChange={(e) => onUpdateForm({ minSizeMb: e.target.value })}
                placeholder="不限"
                className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="tg-max-size-mb" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                最大体积 (MB)
              </label>
              <input
                id="tg-max-size-mb"
                type="number"
                min={0}
                step="0.1"
                value={form.maxSizeMb}
                onChange={(e) => onUpdateForm({ maxSizeMb: e.target.value })}
                placeholder="不限"
                className="w-full h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-xs font-mono tabular-nums text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>
          </div>
        </div>

        {/* Hairline-separated Target Summary */}
        <div className="border-t border-zinc-100 dark:border-zinc-800/80 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-zinc-500 dark:text-zinc-400 shrink-0">当前目标</span>
            <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">{targetSummaryText}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(form.sinceDate || form.untilDate) && (
              <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                时间：{form.sinceDate || '...'} ~ {form.untilDate || '...'}
              </span>
            )}
            {(form.minSizeMb || form.maxSizeMb) && (
              <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                体积：{form.minSizeMb || '0'} ~ {form.maxSizeMb || '∞'} MB
              </span>
            )}
            {form.tagsInput.trim() && (
              <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300 truncate max-w-full">
                过滤：{form.tagsInput.trim()}
              </span>
            )}
            {onOpenSaveDrawer && (
              <button
                id="btn-tg-jump-save-drawer"
                type="button"
                onClick={onOpenSaveDrawer}
                className="ui-btn-tactile inline-flex items-center gap-1.5 h-7 px-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] hover:border-zinc-300 dark:hover:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                title="配置保存目录、分目录规则与全局去重"
              >
                <FolderCog className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                <span className="truncate max-w-[240px]">
                  <span className="font-mono">{outputDir || './downloads'}</span> · {folderMode === 'flat' ? '同目录' : '按对话'} · 去重{useArchive ? '开' : '关'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
