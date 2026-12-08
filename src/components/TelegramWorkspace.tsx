import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Eraser,
  Folder,
  Globe,
  Languages,
  Link2,
  MessageSquare,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  AiModelParams,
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

interface TelegramWorkspaceProps {
  tgStatus: TgStatus;
  dialogs: TgDialogItem[];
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
  activeModel: string;
  modelParams: AiModelParams;
  onChangeModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitModelParams: (patch: Partial<AiModelParams>) => void;
  onResetModelParams: () => void;
}

export const TelegramWorkspace: React.FC<TelegramWorkspaceProps> = ({
  tgStatus,
  dialogs,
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
  activeModel,
  modelParams,
  onChangeModelParams,
  onCommitModelParams,
  onResetModelParams,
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
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Telegram 媒体抓取
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-xl">
            当前目标：{targetSummaryText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ModelParamsPopoverButton
            idPrefix="tg"
            model={activeModel}
            value={modelParams}
            onChange={onChangeModelParams}
            onCommit={onCommitModelParams}
            onReset={onResetModelParams}
          />
          <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#0F1116] border border-slate-200/80 dark:border-slate-800">
            <button
              id="tg-src-btn-dialog"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'dialog' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                form.sourceMode === 'dialog'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>已加入群组 / 分组</span>
            </button>
            <button
              id="tg-src-btn-link"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'link' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                form.sourceMode === 'link'
                  ? 'bg-white dark:bg-[#1B1F27] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>直接贴链接</span>
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {form.sourceMode === 'dialog' ? (
          <div className="space-y-3.5">
            {!tgStatus.isAuthorized ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F1116] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-slate-600 dark:text-slate-300">
                  尚未登录 Telegram 账号，登录后可选择已加入的群组与分组文件夹。
                </p>
                <button
                  type="button"
                  onClick={onOpenTgLogin}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>TG 登录</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="tg-dialog-search"
                      type="text"
                      value={form.dialogSearch}
                      onChange={(e) => onUpdateForm({ dialogSearch: e.target.value })}
                      placeholder="搜索群组名称、@username 或 ID..."
                      className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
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
                    className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isMultiMode
                        ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>{isMultiMode ? `多选模式 (${form.selectedDialogIds.length})` : '多选群组'}</span>
                  </button>

                  {folders.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleExpandAll(true)}
                        className="h-9 px-3 rounded-lg text-xs border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        展开分组
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpandAll(false)}
                        className="h-9 px-3 rounded-lg text-xs border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        收起分组
                      </button>
                    </div>
                  )}
                </div>

                {isMultiMode && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-xs">
                    <span className="text-slate-700 dark:text-slate-200">
                      点击下方任意群组或频道即可勾选/取消，已选中 <strong className="font-mono text-blue-600 dark:text-blue-400">{form.selectedDialogIds.length}</strong> 个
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
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#13161C] hover:border-blue-500/50 text-slate-700 dark:text-slate-200 cursor-pointer"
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
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#13161C] hover:text-rose-600 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          清空已选
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="ui-scroll max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#0F1116]">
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
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5" />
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
                          className={`flex items-center justify-between gap-2 px-3.5 py-2 text-xs ${
                            isFolderSelected ? 'bg-blue-50/70 dark:bg-blue-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isExpanded }))
                            }
                            className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200 cursor-pointer flex-1 text-left"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            <Folder className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            <span>{folder.title}</span>
                            <span className="text-xs font-normal text-slate-400 tabular-nums">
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
                            className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                              isFolderSelected
                                ? 'bg-blue-600 dark:bg-blue-500 text-white'
                                : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                            }`}
                          >
                            搜此文件夹
                          </button>
                        </div>

                        {isExpanded && childItems.length > 0 && (
                          <div className="border-t border-slate-100 dark:border-slate-800 pl-7 pr-2 py-1 space-y-0.5 bg-slate-50/70 dark:bg-slate-950/30">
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
                                      ? 'bg-blue-600 dark:bg-blue-500 text-white'
                                      : 'hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    {isMultiMode && (
                                      <input
                                        type="checkbox"
                                        readOnly
                                        checked={active}
                                        className="rounded border-slate-300 accent-blue-600 pointer-events-none"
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
                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/50 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isMultiMode && (
                            <input
                              type="checkbox"
                              readOnly
                              checked={active}
                              className="rounded border-slate-300 accent-blue-600 pointer-events-none"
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
              </div>
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="tg-chat-link" className="block text-[13px] font-medium text-slate-800 dark:text-slate-200 mb-1.5">
              Telegram 频道 / 群组 / 单条消息链接
            </label>
            <input
              id="tg-chat-link"
              type="text"
              value={form.chatLink}
              onChange={(e) => onUpdateForm({ chatLink: e.target.value })}
              placeholder="例如：https://t.me/channel_name 或 https://t.me/channel_name/1234"
              className="w-full h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
            />
          </div>
        )}

        {/* Tags + Translator + Media + Limit */}
        <div className="space-y-4">
          <div>
            <div className="mb-2">
              <label htmlFor="tg-tags-input" className="text-[13px] font-medium text-slate-800 dark:text-slate-200">
                消息标签 / 关键词过滤
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="tg-tags-input"
                value={form.tagsInput}
                onChange={(next) => onUpdateForm({ tagsInput: next })}
                placeholder="输入 #标签或关键词"
                className="w-full h-10 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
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
                    ? '当前：多标签 OR（满足任意一个标签即可；点击切换为 AND）'
                    : '当前：多标签 AND（同时包含所有标签；点击切换为多标签 OR）'
                }
                className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  form.tagOr
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    form.tagOr ? 'bg-white' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                  aria-hidden="true"
                />
                <span>多标签 OR</span>
              </button>
              <button
                id="btn-toggle-tg-lexicon"
                type="button"
                onClick={onToggleLexicon}
                aria-expanded={lexiconOpen}
                className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  lexiconOpen
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${lexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onToggleTranslator}
                className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  translator.open
                    ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white'
                    : 'bg-white dark:bg-[#13161C] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>多语言翻译</span>
              </button>
              {form.tagsInput && (
                <button
                  id="btn-clear-tg-tags"
                  type="button"
                  onClick={() => onUpdateForm({ tagsInput: '' })}
                  className="inline-flex items-center gap-1 h-10 px-3 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>清空</span>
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
              onClose={() => onTranslatorAction({ type: 'close' })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tg-media-type" className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                媒体类型过滤
              </label>
              <SelectField
                id="tg-media-type"
                value={form.mediaType}
                fullWidth
                textSize="13"
                onChange={(val) => onUpdateForm({ mediaType: val as TgFormState['mediaType'] })}
                options={[
                  { value: 'all', label: '图片与视频全部下载' },
                  { value: 'photos', label: '仅下载图片' },
                  { value: 'videos', label: '仅下载视频 / GIF' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="tg-message-limit" className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                单对话最大扫描消息条数
              </label>
              <input
                id="tg-message-limit"
                type="number"
                min={0}
                value={form.messageLimit}
                onChange={(e) => onUpdateForm({ messageLimit: e.target.value })}
                placeholder="例如 200"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-[13px] tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="tg-since-date" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                开始日期 (含)
              </label>
              <input
                id="tg-since-date"
                type="date"
                value={form.sinceDate}
                onChange={(e) => onUpdateForm({ sinceDate: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="tg-until-date" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                结束日期 (含)
              </label>
              <input
                id="tg-until-date"
                type="date"
                value={form.untilDate}
                onChange={(e) => onUpdateForm({ untilDate: e.target.value })}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="tg-min-size-mb" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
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
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="tg-max-size-mb" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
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
                className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1116] text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Hairline-separated Target Summary */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-blue-600 dark:text-blue-400 shrink-0">当前目标</span>
            <span className="truncate font-medium text-slate-900 dark:text-slate-100">{targetSummaryText}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(form.sinceDate || form.untilDate) && (
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                时间：{form.sinceDate || '...'} ~ {form.untilDate || '...'}
              </span>
            )}
            {(form.minSizeMb || form.maxSizeMb) && (
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                体积：{form.minSizeMb || '0'} ~ {form.maxSizeMb || '∞'} MB
              </span>
            )}
            {form.tagsInput.trim() && (
              <span className="font-mono text-xs text-slate-600 dark:text-slate-300 truncate max-w-full">
                过滤：{form.tagsInput.trim()}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
