import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eraser,
  Folder,
  Globe,
  Hash,
  Languages,
  Link2,
  MessageSquare,
  Search,
  Send,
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
import { getAllChatsScopeLabel } from '../utils/xQuery';
import { BuiltinLexiconPanel } from './BuiltinLexiconPanel';
import { KeywordSuggestInput } from './KeywordSuggestInput';
import { KeywordTranslator } from './KeywordTranslator';

interface TelegramWorkspaceProps {
  tgStatus: TgStatus;
  dialogs: TgDialogItem[];
  folders: TgDialogFolder[];
  form: TgFormState;
  onUpdateForm: (patch: Partial<TgFormState>) => void;
  onToggleTagOr: (useOr: boolean) => void;
  translator: TranslatorState;
  onToggleTranslator: () => void;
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
  onAddLexiconWord: (word: string, sourceLang?: 'auto' | TranslateLangCode) => Promise<BuiltinLexiconMutationResult>;
  onUpdateLexiconEntry: (payload: BuiltinLexiconUpdatePayload) => Promise<BuiltinLexiconMutationResult>;
  onDeleteLexiconWord: (word: string) => Promise<BuiltinLexiconMutationResult>;
  onOpenTgLogin: () => void;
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
  onTranslatorAction,
  lexiconWords,
  lexiconEntries,
  onAddLexiconWord,
  onUpdateLexiconEntry,
  onDeleteLexiconWord,
  onOpenTgLogin,
}) => {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [tgLexiconOpen, setTgLexiconOpen] = useState(false);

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

  const targetSummaryText =
    form.sourceMode === 'link'
      ? form.chatLink.trim() || '未输入 Telegram 链接'
      : form.dialogScope === 'all_chats'
        ? getAllChatsScopeLabel(form.typeFilter)
        : form.dialogScope === 'folder'
          ? `文件夹：${form.selectedDialogTitle || form.selectedFolderId}（共 ${form.selectedFolderDialogIds.length} 个对话）`
          : form.selectedDialogTitle || form.selectedDialogId || '未选择群组或频道';

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-sky-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
            1
          </span>
          <h2 className="text-sm sm:text-base font-bold">选择 Telegram 群组、频道或消息链接</h2>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          <button
            id="tg-src-btn-dialog"
            type="button"
            onClick={() => onUpdateForm({ sourceMode: 'dialog' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              form.sourceMode === 'dialog'
                ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>已加入群组 / 分组</span>
          </button>
          <button
            id="tg-src-btn-link"
            type="button"
            onClick={() => onUpdateForm({ sourceMode: 'link' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              form.sourceMode === 'link'
                ? 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>直接贴链接</span>
          </button>
        </div>
      </div>

      {form.sourceMode === 'dialog' ? (
        <div className="space-y-3">
          {!tgStatus.isAuthorized ? (
            <div className="rounded-xl border border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-sky-900 dark:text-sky-200">
                尚未登录 Telegram 账号，请点击上方 <strong className="font-semibold">TG 登录</strong> 后自动同步已加入的群组与分组文件夹。
              </p>
              <button
                type="button"
                onClick={onOpenTgLogin}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>打开登录窗口</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Filter & Expand Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="tg-dialog-search"
                    type="text"
                    value={form.dialogSearch}
                    onChange={(e) => onUpdateForm({ dialogSearch: e.target.value })}
                    placeholder="搜索群组名称、@username 或 ID..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                  />
                </div>

                <select
                  id="tg-dialog-type-filter"
                  value={form.typeFilter}
                  onChange={(e) =>
                    onUpdateForm({ typeFilter: e.target.value as TgFormState['typeFilter'] })
                  }
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
                >
                  <option value="all">全部类型</option>
                  <option value="group">仅群组 / 超级群</option>
                  <option value="channel">仅频道</option>
                </select>

                {folders.length > 0 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => toggleExpandAll(true)}
                      className="px-2.5 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      展开分组
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleExpandAll(false)}
                      className="px-2.5 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      收起分组
                    </button>
                  </div>
                )}
              </div>

              {/* Tree & Dialog List */}
              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2 space-y-1.5">
                {/* Global All Chats Scope */}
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
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    form.dialogScope === 'all_chats'
                      ? 'bg-sky-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-400 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Globe className="w-3.5 h-3.5" />
                    <span>{getAllChatsScopeLabel(form.typeFilter)}</span>
                  </span>
                  <span className="text-[11px] opacity-80">{filteredDialogs.length} 个对话</span>
                </button>

                {/* Custom Folders */}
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
                    <div
                      key={folder.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <div
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 text-xs ${
                          isFolderSelected ? 'bg-sky-50 dark:bg-sky-950/40' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isExpanded }))
                          }
                          className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer flex-1 text-left"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <Folder className="w-3.5 h-3.5 text-sky-500" />
                          <span>{folder.title}</span>
                          <span className="text-[11px] font-normal text-slate-400">
                            ({childItems.length})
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
                          className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                            isFolderSelected
                              ? 'bg-sky-600 text-white'
                              : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100'
                          }`}
                        >
                          搜此文件夹
                        </button>
                      </div>

                      {isExpanded && childItems.length > 0 && (
                        <div className="border-t border-slate-100 dark:border-slate-800 p-1.5 space-y-1 bg-slate-50/40 dark:bg-slate-950/30">
                          {childItems.map((d) => {
                            const active = form.dialogScope === 'single' && form.selectedDialogId === d.id;
                            return (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() =>
                                  onUpdateForm({
                                    dialogScope: 'single',
                                    selectedDialogId: d.id,
                                    selectedDialogTitle: d.title,
                                  })
                                }
                                className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 cursor-pointer ${
                                  active
                                    ? 'bg-sky-600 text-white'
                                    : 'hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                <span className="truncate font-medium">{d.title}</span>
                                <span className="text-[10px] opacity-75 shrink-0">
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

                {/* Uncategorized / Flat dialogs */}
                {uncategorizedDialogs.map((d) => {
                  const active = form.dialogScope === 'single' && form.selectedDialogId === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        onUpdateForm({
                          dialogScope: 'single',
                          selectedDialogId: d.id,
                          selectedDialogTitle: d.title,
                        })
                      }
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'bg-sky-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="truncate font-medium">{d.title}</span>
                      <span className="text-[11px] opacity-75 shrink-0">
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
          <label htmlFor="tg-chat-link" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
            Telegram 频道 / 群组 / 单条消息链接
          </label>
          <input
            id="tg-chat-link"
            type="text"
            value={form.chatLink}
            onChange={(e) => onUpdateForm({ chatLink: e.target.value })}
            placeholder="例如：https://t.me/channel_name 或 https://t.me/channel_name/1234"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
        </div>
      )}

      {/* Tags + Translator + Media + Limit */}
      <div className="space-y-3 pt-1">
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label htmlFor="tg-tags-input" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Hash className="w-3.5 h-3.5 text-sky-500" />
              <span>消息标签 / 关键词过滤（可选，支持 #标签 与普通词）</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                id="tg-opt-tag-or"
                type="checkbox"
                checked={form.tagOr}
                onChange={(e) => onToggleTagOr(e.target.checked)}
                className="rounded border-slate-300 text-sky-600"
              />
              <span>多标签满足其一 (OR)</span>
            </label>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <KeywordSuggestInput
              id="tg-tags-input"
              value={form.tagsInput}
              onChange={(next) => onUpdateForm({ tagsInput: next })}
              placeholder="例如：#壁纸 #4K 或打字匹配词库（如：早）"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/40"
              words={lexiconWords}
              useOr={form.tagOr}
              wrapOrParens={false}
            />
            <button
              id="btn-toggle-tg-lexicon"
              type="button"
              onClick={() => setTgLexiconOpen((v) => !v)}
              aria-expanded={tgLexiconOpen}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                tgLexiconOpen
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>词库</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${tgLexiconOpen ? 'rotate-180' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onToggleTranslator}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                translator.open
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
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
                className="inline-flex items-center gap-1 px-2.5 py-2.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
                title="清空标签"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>清空</span>
              </button>
            )}
          </div>

          <BuiltinLexiconPanel
            open={tgLexiconOpen}
            onClose={() => setTgLexiconOpen(false)}
            words={lexiconWords}
            entries={lexiconEntries}
            currentQuery={form.tagsInput}
            useOr={form.tagOr}
            wrapOrParens={false}
            accent="sky"
            onUpdateQuery={(nextQuery) => onUpdateForm({ tagsInput: nextQuery })}
            onAddWord={onAddLexiconWord}
            onUpdateEntry={onUpdateLexiconEntry}
            onDeleteWord={onDeleteLexiconWord}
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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="tg-media-type" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              媒体类型过滤
            </label>
            <select
              id="tg-media-type"
              value={form.mediaType}
              onChange={(e) => onUpdateForm({ mediaType: e.target.value as TgFormState['mediaType'] })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
            >
              <option value="all">图片与视频全部下载</option>
              <option value="photos">仅下载图片</option>
              <option value="videos">仅下载视频 / GIF</option>
            </select>
          </div>

          <div>
            <label htmlFor="tg-message-limit" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              单对话最大扫描消息条数 (留空或 0 为不限)
            </label>
            <input
              id="tg-message-limit"
              type="number"
              min={0}
              value={form.messageLimit}
              onChange={(e) => onUpdateForm({ messageLimit: e.target.value })}
              placeholder="例如：200"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs"
            />
          </div>
        </div>
      </div>

      {/* Live Summary */}
      <div className="rounded-xl border border-sky-200/70 dark:border-sky-900/60 bg-sky-50/50 dark:bg-sky-950/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Send className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="font-semibold text-sky-900 dark:text-sky-200 shrink-0">目标摘要：</span>
          <span className="truncate text-slate-700 dark:text-slate-300">{targetSummaryText}</span>
        </div>
        {form.tagsInput.trim() && (
          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 truncate max-w-full">
            过滤：{form.tagsInput.trim()}
          </span>
        )}
      </div>
    </section>
  );
};
