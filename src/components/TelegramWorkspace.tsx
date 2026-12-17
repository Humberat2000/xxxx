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
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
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
import {
  getAllChatsScopeLabel,
  parseCaptureLimitNumber,
} from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator, type TranslationModelControlProps } from './KeywordTranslator';
import { SelectField } from './SelectField';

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
  aiFilterEnabled: boolean;
  translationModelControl?: TranslationModelControlProps;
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
  aiFilterEnabled,
  translationModelControl,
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
      className="p-5 sm:p-6 lg:p-7 space-y-6"
    >
      {/* Workspace Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--ui-border)]">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight text-[var(--ui-text)]">
            TG 抓取
          </h2>
          <p className="text-xs text-[var(--ui-text-muted)] mt-0.5 truncate max-w-xl">
            目标：{targetSummaryText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex p-0.5 h-9 rounded-lg bg-[var(--ui-surface-subtle)] border border-[var(--ui-border)]">
            <button
              id="tg-src-btn-dialog"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'dialog' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                form.sourceMode === 'dialog'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-2xs'
                  : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>群组列表</span>
            </button>
            <button
              id="tg-src-btn-link"
              type="button"
              onClick={() => onUpdateForm({ sourceMode: 'link' })}
              className={`ui-btn-tactile inline-flex items-center gap-1.5 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                form.sourceMode === 'link'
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

      <div className="space-y-5">
        {form.sourceMode === 'dialog' ? (
          <div key="tg-mode-dialog" className="ui-view-switch space-y-3.5">
            {!tgStatus.isAuthorized ? (
              <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-rail)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-[var(--ui-text-secondary)]">
                  尚未登录 Telegram 账号，登录后可选择已加入的群组与分组文件夹。
                </p>
                <button
                  type="button"
                  onClick={onOpenTgLogin}
                  className="ui-btn-tactile ui-btn-primary inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>TG 登录</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-[var(--ui-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="tg-dialog-search"
                      type="text"
                      value={form.dialogSearch}
                      onChange={(e) => onUpdateForm({ dialogSearch: e.target.value })}
                      placeholder="搜索群组名称、@username 或 ID..."
                      className="ui-input-base w-full h-9 pl-8 pr-3 rounded-lg text-xs placeholder:text-[var(--ui-text-muted)]"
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
                        ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                        : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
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
                      className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs text-[var(--ui-text-secondary)] disabled:opacity-50 whitespace-nowrap cursor-pointer shrink-0"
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
                        className="ui-btn-tactile ui-btn-secondary h-9 px-3 rounded-lg text-xs text-[var(--ui-text-secondary)] whitespace-nowrap cursor-pointer"
                      >
                        展开
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpandAll(false)}
                        className="ui-btn-tactile ui-btn-secondary h-9 px-3 rounded-lg text-xs text-[var(--ui-text-secondary)] whitespace-nowrap cursor-pointer"
                      >
                        收起
                      </button>
                    </div>
                  )}
                </div>

                {isMultiMode && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-rail)] text-xs">
                    <span className="text-[var(--ui-text-secondary)]">
                      点击下方任意群组或频道即可勾选/取消，已选中 <strong className="font-mono tabular-nums text-[var(--ui-text)]">{form.selectedDialogIds.length}</strong> 个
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
                        className="ui-btn-tactile ui-btn-secondary px-2 py-1 rounded text-[var(--ui-text-secondary)] cursor-pointer"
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
                          className="ui-btn-tactile ui-btn-secondary px-2 py-1 rounded hover:text-[var(--ui-danger)] text-[var(--ui-text-secondary)] cursor-pointer"
                        >
                          清空已选
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="ui-scroll max-h-64 overflow-y-auto rounded-lg border border-[var(--ui-border)] divide-y divide-[var(--ui-border)] bg-[var(--ui-surface)]">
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
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                        : 'hover:bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Globe className={`w-3.5 h-3.5 ${form.dialogScope === 'all_chats' ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-text-muted)]'}`} />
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
                            isFolderSelected ? 'bg-[var(--ui-accent-soft)]' : 'hover:bg-[var(--ui-surface-subtle)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isExpanded }))
                            }
                            className="flex items-center gap-2 font-medium text-[var(--ui-text)] cursor-pointer flex-1 text-left"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                            )}
                            <Folder className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                            <span>{folder.title}</span>
                            <span className="text-xs font-normal text-[var(--ui-text-muted)] tabular-nums">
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
                            className={`ui-btn-tactile px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer border ${
                              isFolderSelected
                                ? 'bg-[var(--ui-accent)] border-[var(--ui-accent)] text-white'
                                : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                            }`}
                          >
                            选此组
                          </button>
                        </div>

                        {isExpanded && childItems.length > 0 && (
                          <div className="border-t border-[var(--ui-border)] pl-7 pr-2 py-1 space-y-0.5 bg-[var(--ui-rail)]">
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
                                      ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-medium'
                                      : 'hover:bg-[var(--ui-surface)] text-[var(--ui-text-secondary)]'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    {isMultiMode && (
                                      <input
                                        type="checkbox"
                                        readOnly
                                        checked={active}
                                        className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox pointer-events-none"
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
                            ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-medium'
                            : 'hover:bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isMultiMode && (
                            <input
                              type="checkbox"
                              readOnly
                              checked={active}
                              className="rounded border-[var(--ui-border-strong)] ui-accent-checkbox pointer-events-none"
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
                    <div className="px-4 py-6 text-center space-y-2 text-xs text-[var(--ui-text-muted)]">
                      <p>{dialogsLoading ? '正在同步 Telegram 对话列表...' : '暂未读取到已加入的群组或频道'}</p>
                      {onRefreshDialogs && (
                        <button
                          type="button"
                          disabled={dialogsLoading}
                          onClick={onRefreshDialogs}
                          className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1.5 h-7 px-3 rounded-md disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${dialogsLoading ? 'animate-spin' : ''}`} />
                          <span>{dialogsLoading ? '刷新中...' : '刷新对话列表'}</span>
                        </button>
                      )}
                    </div>
                  ) : filteredDialogs.length === 0 ? (
                    <div className="px-4 py-6 text-center space-y-2 text-xs text-[var(--ui-text-muted)]">
                      <p>当前搜索或类型筛选下没有匹配的群组/频道</p>
                      <button
                        type="button"
                        onClick={() => onUpdateForm({ dialogSearch: '', typeFilter: 'all' })}
                        className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 h-7 px-3 rounded-md cursor-pointer"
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
            <label htmlFor="tg-chat-link" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
              Telegram 频道 / 群组 / 单条消息链接
            </label>
            <input
              id="tg-chat-link"
              type="text"
              value={form.chatLink}
              onChange={(e) => onUpdateForm({ chatLink: e.target.value })}
              placeholder="例如：https://t.me/channel_name 或 https://t.me/channel_name/1234"
              className="ui-input-base w-full h-9 px-3 rounded-lg text-[13px] placeholder:text-[var(--ui-text-muted)]"
            />
          </div>
        )}

        {/* Tags + Translator + Media + Limit */}
        <div className="space-y-4">
          <div>
            <div className="mb-1.5">
              <label htmlFor="tg-tags-input" className="text-xs font-medium text-[var(--ui-text-secondary)]">
                关键词
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <KeywordSuggestInput
                id="tg-tags-input"
                value={form.tagsInput}
                onChange={(next) => onUpdateForm({ tagsInput: next })}
                placeholder="关键词或 #标签"
                className="ui-input-base w-full h-9 px-3 rounded-lg text-[13px] placeholder:text-[var(--ui-text-muted)]"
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
                className={`ui-btn-tactile inline-flex items-center justify-center h-9 px-3 rounded-lg text-xs font-mono font-semibold border whitespace-nowrap cursor-pointer shrink-0 ${
                  form.tagOr
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-muted)]'
                }`}
              >
                <span>{form.tagOr ? 'OR' : 'AND'}</span>
              </button>
              <button
                id="btn-toggle-tg-lexicon"
                type="button"
                onClick={onToggleLexicon}
                aria-expanded={lexiconOpen}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  lexiconOpen
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>词库</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${lexiconOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onToggleTranslator}
                className={`ui-btn-tactile inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border whitespace-nowrap cursor-pointer shrink-0 ${
                  translator.open
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-secondary text-[var(--ui-text-secondary)]'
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
                  className="ui-btn-tactile ui-btn-secondary inline-flex items-center justify-center w-9 h-9 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer shrink-0"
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
              modelControl={translationModelControl}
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

          <div className={`grid grid-cols-1 ${!aiFilterEnabled ? 'sm:grid-cols-2' : ''} gap-4 items-end`}>
            <div>
              <label htmlFor="tg-media-type" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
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

            {!aiFilterEnabled && (
              <div>
                <label
                  htmlFor="tg-capture-limit"
                  className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5"
                >
                  单次抓图上限
                </label>
                <input
                  id="tg-capture-limit"
                  type="number"
                  min={0}
                  step={1}
                  value={form.messageLimit}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/[^\d]/g, '');
                    onUpdateForm({ messageLimit: digitsOnly });
                  }}
                  onBlur={() => {
                    const trimmed = form.messageLimit.trim();
                    if (!trimmed) return;
                    const parsed = parseCaptureLimitNumber(trimmed);
                    onUpdateForm({ messageLimit: parsed > 0 ? String(parsed) : '0' });
                  }}
                  placeholder="不限（留空或填 0）"
                  className="ui-input-base w-full h-9 px-3 rounded-lg text-[13px] font-mono tabular-nums placeholder:font-sans placeholder:text-xs placeholder:text-[var(--ui-text-muted)]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div>
              <label htmlFor="tg-since-date" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                开始日期
              </label>
              <input
                id="tg-since-date"
                type="date"
                value={form.sinceDate}
                onChange={(e) => onUpdateForm({ sinceDate: e.target.value })}
                className="ui-input-base w-full h-9 px-2.5 rounded-lg text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="tg-until-date" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
                结束日期
              </label>
              <input
                id="tg-until-date"
                type="date"
                value={form.untilDate}
                onChange={(e) => onUpdateForm({ untilDate: e.target.value })}
                className="ui-input-base w-full h-9 px-2.5 rounded-lg text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="tg-min-size-mb" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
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
                className="ui-input-base w-full h-9 px-2.5 rounded-lg text-xs font-mono tabular-nums placeholder:text-[var(--ui-text-muted)]"
              />
            </div>

            <div>
              <label htmlFor="tg-max-size-mb" className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1.5">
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
                className="ui-input-base w-full h-9 px-2.5 rounded-lg text-xs font-mono tabular-nums placeholder:text-[var(--ui-text-muted)]"
              />
            </div>
          </div>
        </div>

        {/* Hairline-separated Target Summary */}
        <div className="border-t border-[var(--ui-border)] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-[var(--ui-text-muted)] shrink-0">当前目标</span>
            <span className="truncate font-medium text-[var(--ui-text)]">{targetSummaryText}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(form.sinceDate || form.untilDate) && (
              <span className="font-mono text-xs text-[var(--ui-text-muted)]">
                时间：{form.sinceDate || '...'} ~ {form.untilDate || '...'}
              </span>
            )}
            {(form.minSizeMb || form.maxSizeMb) && (
              <span className="font-mono text-xs text-[var(--ui-text-muted)]">
                体积：{form.minSizeMb || '0'} ~ {form.maxSizeMb || '∞'} MB
              </span>
            )}
            {form.tagsInput.trim() && (
              <span className="font-mono text-xs text-[var(--ui-text-secondary)] truncate max-w-full">
                过滤：{form.tagsInput.trim()}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
