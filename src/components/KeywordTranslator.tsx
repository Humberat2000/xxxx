import React, { useState } from 'react';
import { Check, Languages, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import type { TranslateLangCode, TranslatorState } from '../types/console';
import {
  buildTranslatedFormula,
  getAvailableSynonymOptions,
  getTermSelectionKey,
  getTranslatorDisplayText,
  getTranslatorToken,
  isTermTranslateEnabled,
  TRANSLATE_LANGS,
} from '../utils/xQuery';

interface KeywordTranslatorProps {
  translator: TranslatorState;
  currentInput?: string;
  onChangeScope: (scope: 'include_source' | 'foreign_only') => void;
  onChangeStrategy: (strategy: 'per_lang_or' | 'cross_and') => void;
  onToggleLang: (lang: TranslateLangCode) => void;
  onSelectAllForeign: () => void;
  onClearLangs: () => void;
  onRestoreOriginal: () => void;
  onEditToken: (termIdx: number, lang: TranslateLangCode, newValue: string) => void;
  onRevertToken: (termIdx: number, lang: TranslateLangCode) => void;
  onToggleSynonym: (termIdx: number, lang: TranslateLangCode, synonymRaw: string) => void;
  onToggleTermEnabled: (termIdx: number) => void;
  onClose: () => void;
}

export const KeywordTranslator: React.FC<KeywordTranslatorProps> = ({
  translator,
  currentInput,
  onChangeScope,
  onChangeStrategy,
  onToggleLang,
  onSelectAllForeign,
  onClearLangs,
  onRestoreOriginal,
  onEditToken,
  onRevertToken,
  onToggleSynonym,
  onToggleTermEnabled,
  onClose,
}) => {
  const [editingCell, setEditingCell] = useState<{ termIdx: number; lang: TranslateLangCode } | null>(null);
  const [draftValue, setDraftValue] = useState('');

  if (!translator.open) return null;

  const isMulti = translator.terms.length > 1;
  const hasTerms = translator.terms.length > 0;
  const hasInput = typeof currentInput === 'string' ? currentInput.trim().length > 0 : hasTerms;
  const hasSelectedLangs = Object.values(translator.selectedLangs).some(Boolean);
  const hasEditsOrDisabled =
    Object.keys(translator.editedTokens).length > 0 ||
    Object.values(translator.selectedSynonyms).some((arr) => Array.isArray(arr) && arr.length > 0) ||
    Object.values(translator.disabledTerms).some(Boolean);
  const hasAppliedForeign = Object.keys(translator.appliedForeignTokens).length > 0;
  const canRestore =
    hasTerms &&
    hasInput &&
    (hasSelectedLangs ||
      translator.scopeMode === 'foreign_only' ||
      hasEditsOrDisabled ||
      hasAppliedForeign);
  const canClearLangs = hasTerms && hasSelectedLangs;
  const formulaPreview = hasTerms ? buildTranslatedFormula(translator) : '';

  const startEdit = (termIdx: number, lang: TranslateLangCode) => {
    const current = getTranslatorDisplayText(translator, termIdx, lang);
    setEditingCell({ termIdx, lang });
    setDraftValue(current);
  };

  const commitEdit = () => {
    if (!editingCell) return;
    onEditToken(editingCell.termIdx, editingCell.lang, draftValue);
    setEditingCell(null);
  };

  const cancelEdit = () => {
    setEditingCell(null);
  };

  return (
    <div className="mt-2.5 rounded-2xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 p-3.5 space-y-3">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-800 dark:text-indigo-200">
            <Languages className="w-3.5 h-3.5" />
            <span>多语言一键搜索</span>
          </span>
          {translator.sourceSummary && (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 border border-indigo-200/80 dark:border-indigo-800 text-slate-700 dark:text-slate-300 font-mono">
              {translator.sourceSummary}
            </span>
          )}
          {translator.loading && (
            <span className="text-[11px] text-indigo-600 dark:text-indigo-300 animate-pulse">
              正在获取多语种译文...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!hasTerms}
            onClick={onSelectAllForeign}
            className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 disabled:opacity-45 disabled:cursor-not-allowed text-indigo-700 dark:text-indigo-200 transition-colors cursor-pointer"
          >
            全选外语
          </button>
          <button
            type="button"
            disabled={!canClearLangs}
            onClick={onClearLangs}
            className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
          >
            清空所选
          </button>
          <button
            type="button"
            disabled={!canRestore}
            onClick={onRestoreOriginal}
            title={canRestore ? '移除多余外语展开并恢复为原始搜索词' : '当前无需要恢复的展开词'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>恢复原词</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="收起多语言面板"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {translator.error && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 break-all">
          {translator.error}
        </div>
      )}

      {translator.langConflictNotice && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
          {translator.langConflictNotice}
        </div>
      )}

      {!hasTerms && !translator.loading && !translator.error && (
        <div className="rounded-xl bg-white/75 dark:bg-slate-900/60 border border-indigo-200/70 dark:border-indigo-800/70 px-3 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
          上方输入框暂无关键词或 #标签；输入词汇后将自动生成中/英/日/韩四语检索词。
        </div>
      )}

      {/* Scope & Multi-term strategy controls */}
      <div className="flex flex-wrap items-center gap-3 text-[11px]">
        <div className="inline-flex items-center gap-1 bg-white/80 dark:bg-slate-900/70 p-0.5 rounded-lg border border-indigo-200/80 dark:border-indigo-800">
          <button
            type="button"
            onClick={() => onChangeScope('include_source')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              translator.scopeMode === 'include_source'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            保留原词 + 选中外语
          </button>
          <button
            type="button"
            onClick={() => onChangeScope('foreign_only')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              translator.scopeMode === 'foreign_only'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            只用选中外语
          </button>
        </div>

        {isMulti && (
          <div className="inline-flex items-center gap-1 bg-white/80 dark:bg-slate-900/70 p-0.5 rounded-lg border border-indigo-200/80 dark:border-indigo-800">
            <button
              type="button"
              onClick={() => onChangeStrategy('per_lang_or')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                translator.multiStrategy === 'per_lang_or'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              按语言分组（推荐）
            </button>
            <button
              type="button"
              onClick={() => onChangeStrategy('cross_and')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                translator.multiStrategy === 'cross_and'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              跨语言混搭
            </button>
          </div>
        )}
      </div>

      {/* Multi-term selectable pill bar */}
      {isMulti && translator.terms.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
            选择翻译词条：
          </span>
          {translator.terms.map((tObj, ti) => {
            const enabled = isTermTranslateEnabled(translator, ti);
            const termDisplay = tObj.source_text || tObj.clean_query;
            return (
              <button
                key={`${getTermSelectionKey(tObj, ti)}-${ti}`}
                type="button"
                onClick={() => onToggleTermEnabled(ti)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  enabled
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
                title="点击切换该标签或关键词是否参与多语言翻译"
              >
                <span className="font-mono">{termDisplay}</span>
                <span>·</span>
                <span>{enabled ? '翻译' : '不翻译'}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Single term cards */}
      {!isMulti && translator.terms.length === 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {TRANSLATE_LANGS.map((l) => {
            const tObj = translator.terms[0];
            const isSrc = l.code === (tObj.source_lang || translator.sourceLang);
            const isSelected = isSrc
              ? translator.scopeMode === 'include_source'
              : Boolean(translator.selectedLangs[l.code]);
            const editKey = `0:${l.code}`;
            const trItem = tObj.byLang?.[l.code];
            const isCustom = trItem?.provider === 'custom';
            const isEdited = Boolean(translator.editedTokens[editKey]) || isCustom;
            const tok = getTranslatorToken(translator, 0, l.code);
            const synOptions = getAvailableSynonymOptions(translator, 0, l.code);
            const isEditingHere = editingCell?.termIdx === 0 && editingCell?.lang === l.code;

            return (
              <div
                key={l.code}
                className={`rounded-xl border p-2.5 transition-all ${
                  isSelected
                    ? 'bg-white dark:bg-slate-900 border-indigo-400 dark:border-indigo-500 shadow-xs'
                    : 'bg-white/60 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-85'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <button
                    type="button"
                    disabled={isSrc}
                    onClick={() => !isSrc && onToggleLang(l.code)}
                    className={`flex items-center gap-1.5 text-[11px] font-bold ${
                      isSrc ? 'cursor-default text-slate-700 dark:text-slate-200' : 'cursor-pointer text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {!isSrc && (
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                          isSelected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </span>
                    )}
                    <span>{l.label}</span>
                    {isSrc && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-500">
                        原词
                      </span>
                    )}
                    {isCustom && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        个人
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    {isEdited && (
                      <button
                        type="button"
                        onClick={() => onRevertToken(0, l.code)}
                        className="p-0.5 rounded text-slate-400 hover:text-amber-600 cursor-pointer"
                        title="恢复默认译文并移除个人覆盖"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEdit(0, l.code)}
                      className="p-0.5 rounded text-slate-400 hover:text-indigo-600 cursor-pointer"
                      title="自定义译文 / 同义词（多个用逗号分隔）"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {isEditingHere ? (
                  <div className="flex items-center gap-1 mt-1">
                    <input
                      type="text"
                      value={draftValue}
                      onChange={(e) => setDraftValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit();
                        if (e.key === 'Escape') cancelEdit();
                      }}
                      placeholder="多个同义词用逗号分隔"
                      autoFocus
                      className="w-full min-w-0 px-2 py-1 rounded-md border border-indigo-400 bg-white dark:bg-slate-800 text-xs font-mono focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitEdit}
                      className="px-1.5 py-1 rounded bg-indigo-600 text-white text-[10px] cursor-pointer shrink-0"
                    >
                      确定
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => !isSrc && onToggleLang(l.code)}
                      className={`w-full text-left text-xs font-mono break-all ${
                        isSrc ? 'cursor-default text-slate-700 dark:text-slate-200' : 'cursor-pointer text-indigo-700 dark:text-indigo-300'
                      }`}
                    >
                      {tok || (translator.loading ? '翻译中...' : '—')}
                    </button>

                    {synOptions.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {synOptions.map((syn) => (
                          <button
                            key={syn.token}
                            type="button"
                            onClick={() => onToggleSynonym(0, l.code, syn.raw)}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors cursor-pointer ${
                              syn.active
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                            }`}
                            title={syn.active ? '点击取消该同义词' : '点击加入同义词扩展'}
                          >
                            {syn.active ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                            <span>{syn.token}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Multi-term matrix */}
      {isMulti && translator.terms.length > 1 && (
        <div className="space-y-2">
          {/* Language column toggles */}
          <div className="flex flex-wrap items-center gap-1.5">
            {TRANSLATE_LANGS.map((l) => {
              const allSource = translator.terms.every((t) => (t.source_lang || translator.sourceLang) === l.code);
              const active = allSource
                ? translator.scopeMode === 'include_source'
                : Boolean(translator.selectedLangs[l.code]);
              return (
                <button
                  key={l.code}
                  type="button"
                  disabled={allSource}
                  onClick={() => !allSource && onToggleLang(l.code)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    allSource
                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-default'
                      : active
                        ? 'bg-indigo-600 border-indigo-600 text-white cursor-pointer'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-400 cursor-pointer'
                  }`}
                >
                  {active && !allSource && <Check className="w-3 h-3" />}
                  <span>{l.label}</span>
                  {allSource && <span className="text-[10px] opacity-75">(原词)</span>}
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-xl border border-indigo-200/80 dark:border-indigo-800 bg-white dark:bg-slate-900">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-left text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="px-2.5 py-2 font-semibold">原词条</th>
                  {TRANSLATE_LANGS.map((l) => (
                    <th key={l.code} className="px-2.5 py-2 font-semibold">
                      {l.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {translator.terms.map((tObj, ti) => {
                  const enabled = isTermTranslateEnabled(translator, ti);
                  return (
                    <tr key={ti} className={enabled ? '' : 'opacity-50 bg-slate-50/70 dark:bg-slate-800/20'}>
                      <td className="px-2.5 py-2 font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {tObj.source_text || tObj.clean_query}
                        {!enabled && (
                          <span className="ml-1.5 text-[10px] font-sans text-slate-400">(保持原词)</span>
                        )}
                      </td>
                      {TRANSLATE_LANGS.map((l) => {
                        const tok = getTranslatorToken(translator, ti, l.code);
                        const editKey = `${ti}:${l.code}`;
                        const trItem = tObj.byLang?.[l.code];
                        const isCustom = trItem?.provider === 'custom';
                        const isEdited = Boolean(translator.editedTokens[editKey]) || isCustom;
                        const synOptions = getAvailableSynonymOptions(translator, ti, l.code);
                        const isEditingHere = editingCell?.termIdx === ti && editingCell?.lang === l.code;
                        const isSrc = l.code === (tObj.source_lang || translator.sourceLang);
                        const active = isSrc
                          ? translator.scopeMode === 'include_source'
                          : Boolean(translator.selectedLangs[l.code]);

                        return (
                          <td key={l.code} className="px-2.5 py-2 align-top">
                            {isEditingHere ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={draftValue}
                                  onChange={(e) => setDraftValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitEdit();
                                    if (e.key === 'Escape') cancelEdit();
                                  }}
                                  placeholder="多个用逗号分隔"
                                  autoFocus
                                  className="w-32 px-1.5 py-0.5 rounded border border-indigo-400 bg-white dark:bg-slate-800 text-xs font-mono focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={commitEdit}
                                  className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] cursor-pointer"
                                >
                                  确定
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-1 group">
                                  <button
                                    type="button"
                                    disabled={!enabled || isSrc}
                                    onClick={() => enabled && !isSrc && onToggleLang(l.code)}
                                    className={`text-left font-mono break-all ${
                                      !enabled
                                        ? 'text-slate-400 cursor-default'
                                        : active
                                          ? 'text-indigo-700 dark:text-indigo-300 font-semibold cursor-pointer'
                                          : 'text-slate-500 dark:text-slate-400 cursor-pointer'
                                    }`}
                                  >
                                    {tok || (translator.loading ? '...' : '—')}
                                    {isCustom && (
                                      <span className="ml-1 px-1 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 text-[9px] font-sans text-emerald-700 dark:text-emerald-300">
                                        个人
                                      </span>
                                    )}
                                  </button>
                                  {enabled && (
                                    <span className="inline-flex items-center gap-0.5 shrink-0">
                                      {isEdited && (
                                        <button
                                          type="button"
                                          onClick={() => onRevertToken(ti, l.code)}
                                          className="p-0.5 text-slate-400 hover:text-amber-600 cursor-pointer"
                                          title="恢复默认并移除个人覆盖"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => startEdit(ti, l.code)}
                                        className="p-0.5 text-slate-400 hover:text-indigo-600 cursor-pointer"
                                        title="编辑写法 / 同义词（多个用逗号分隔）"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                    </span>
                                  )}
                                </div>

                                {enabled && synOptions.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {synOptions.map((syn) => (
                                      <button
                                        key={syn.token}
                                        type="button"
                                        onClick={() => onToggleSynonym(ti, l.code, syn.raw)}
                                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors cursor-pointer ${
                                          syn.active
                                            ? 'bg-indigo-600 border-indigo-600 text-white'
                                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                                        }`}
                                      >
                                        {syn.active ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                                        <span>{syn.token}</span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Formula preview */}
      {formulaPreview && (
        <div className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-indigo-200/80 dark:border-indigo-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">已合成词条：</span>
          <span className="font-mono text-indigo-700 dark:text-indigo-300 break-all flex-1">
            {formulaPreview}
          </span>
        </div>
      )}
    </div>
  );
};

