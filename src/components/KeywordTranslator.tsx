import React, { useState } from 'react';
import { Check, Pencil, Plus, RotateCcw, X } from 'lucide-react';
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
  onRetry?: () => void;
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
  onRetry,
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
    <div className="ui-enter mt-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#0B0B0E] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
            翻译
          </span>
          {translator.sourceSummary && (
            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              {translator.sourceSummary}
            </span>
          )}
          {translator.loading && (
            <span className="text-xs text-zinc-600 dark:text-zinc-300 animate-pulse">
              翻译中...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!hasTerms}
            onClick={onSelectAllForeign}
            className="ui-btn-tactile h-7 px-2.5 rounded-md text-xs font-medium bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 hover:text-zinc-950 dark:hover:text-zinc-50 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer"
          >
            全选
          </button>
          <button
            type="button"
            disabled={!canClearLangs}
            onClick={onClearLangs}
            className="ui-btn-tactile h-7 px-2.5 rounded-md text-xs font-medium bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer"
          >
            清空语种
          </button>
          <button
            type="button"
            disabled={!canRestore}
            onClick={onRestoreOriginal}
            className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>还原</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-tactile p-1.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title="收起"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {translator.error && (
        <div className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300 break-all">
          <span className="min-w-0 flex-1">{translator.error}</span>
          {onRetry && hasInput && (
            <button
              type="button"
              disabled={translator.loading}
              onClick={onRetry}
              className="ui-btn-tactile inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-300 dark:border-rose-700 bg-white dark:bg-zinc-900 text-rose-700 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/60 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重试翻译</span>
            </button>
          )}
        </div>
      )}

      {translator.langConflictNotice && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          {translator.langConflictNotice}
        </div>
      )}

      {!hasTerms && !translator.loading && !translator.error && (
        <div className="py-4 text-center space-y-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <p>请在上方输入框填写关键词，或点击「词库」选入标签后再试。</p>
        </div>
      )}

      {hasTerms && (
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="inline-flex items-center gap-0.5 bg-zinc-100/90 dark:bg-[#09090B] p-0.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => onChangeScope('include_source')}
              className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                translator.scopeMode === 'include_source'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              含原词
            </button>
            <button
              type="button"
              onClick={() => onChangeScope('foreign_only')}
              className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                translator.scopeMode === 'foreign_only'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              仅外语
            </button>
          </div>

          {isMulti && (
            <div className="inline-flex items-center gap-0.5 bg-zinc-100/90 dark:bg-[#09090B] p-0.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => onChangeStrategy('per_lang_or')}
                className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  translator.multiStrategy === 'per_lang_or'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                按语种
              </button>
              <button
                type="button"
                onClick={() => onChangeStrategy('cross_and')}
                className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  translator.multiStrategy === 'cross_and'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                按词条
              </button>
            </div>
          )}
        </div>
      )}

      {isMulti && translator.terms.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mr-1">词条：</span>
          {translator.terms.map((tObj, ti) => {
            const enabled = isTermTranslateEnabled(translator, ti);
            const termDisplay = tObj.source_text || tObj.clean_query;
            return (
              <button
                key={`${getTermSelectionKey(tObj, ti)}-${ti}`}
                type="button"
                onClick={() => onToggleTermEnabled(ti)}
                className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                  enabled
                    ? 'bg-blue-600/10 dark:bg-blue-400/15 border-blue-600/35 dark:border-blue-400/40 text-blue-700 dark:text-blue-300'
                    : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:border-zinc-400 dark:hover:border-zinc-600'
                }`}
              >
                <span className="font-mono">{termDisplay}</span>
                <span className="opacity-60">·</span>
                <span>{enabled ? '翻译' : '原词'}</span>
              </button>
            );
          })}
        </div>
      )}

      {!isMulti && translator.terms.length === 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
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
                className={`rounded-lg border p-3 transition-colors ${
                  isSelected
                    ? 'bg-white dark:bg-[#111113] border-zinc-900/40 dark:border-zinc-500/60'
                    : 'bg-white/70 dark:bg-[#111113]/50 border-zinc-200/80 dark:border-zinc-800 opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1.5">
                  <button
                    type="button"
                    disabled={isSrc}
                    onClick={() => !isSrc && onToggleLang(l.code)}
                    className={`flex items-center gap-1.5 text-xs font-semibold ${
                      isSrc ? 'cursor-default text-zinc-700 dark:text-zinc-200' : 'cursor-pointer text-zinc-900 dark:text-zinc-100'
                    }`}
                  >
                    {!isSrc && (
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                          isSelected
                            ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950'
                            : 'border-zinc-300 dark:border-zinc-600'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </span>
                    )}
                    <span>{l.label}</span>
                    {isSrc && <span className="font-normal text-zinc-400 dark:text-zinc-500">· 原词</span>}
                    {isCustom && <span className="font-normal text-emerald-600 dark:text-emerald-400">· 个人</span>}
                  </button>

                  <div className="flex items-center gap-1">
                    {isEdited && (
                      <button
                        type="button"
                        onClick={() => onRevertToken(0, l.code)}
                        className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                        title="恢复默认"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEdit(0, l.code)}
                      className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                      title="编辑译文"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {isEditingHere ? (
                  <div className="flex items-center gap-1.5 mt-1">
                    <input
                      type="text"
                      value={draftValue}
                      onChange={(e) => setDraftValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit();
                        if (e.key === 'Escape') cancelEdit();
                      }}
                      autoFocus
                      className="w-full min-w-0 h-7 px-2 rounded border border-zinc-400 dark:border-zinc-500 bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs font-mono focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                    />
                    <button
                      type="button"
                      onClick={commitEdit}
                      className="ui-btn-tactile px-2 h-7 rounded bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer shrink-0"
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
                        isSrc
                          ? 'cursor-default text-zinc-700 dark:text-zinc-200'
                          : 'cursor-pointer text-zinc-900 dark:text-zinc-100 font-medium'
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
                            className={`ui-btn-tactile inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                              syn.active
                                ? 'bg-blue-600/10 dark:bg-blue-400/15 border-blue-600/35 dark:border-blue-400/40 text-blue-700 dark:text-blue-300'
                                : 'bg-zinc-50 dark:bg-[#09090B] border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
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
              </div>
            );
          })}
        </div>
      )}

      {isMulti && translator.terms.length > 1 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {TRANSLATE_LANGS.map((l) => {
              const allSource = translator.terms.every((t) => (t.source_lang || translator.sourceLang) === l.code);
              const someSource = translator.terms.some((t) => (t.source_lang || translator.sourceLang) === l.code);
              const active = allSource
                ? translator.scopeMode === 'include_source'
                : Boolean(translator.selectedLangs[l.code]);
              return (
                <button
                  key={l.code}
                  type="button"
                  disabled={allSource}
                  onClick={() => !allSource && onToggleLang(l.code)}
                  className={`ui-btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                    allSource
                      ? 'bg-zinc-100 dark:bg-zinc-800/80 border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 cursor-default'
                      : active
                        ? 'bg-blue-600/10 dark:bg-blue-400/15 border-blue-600/35 dark:border-blue-400/40 text-blue-700 dark:text-blue-300 cursor-pointer'
                        : 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600 cursor-pointer'
                  }`}
                >
                  {active && !allSource && <Check className="w-3 h-3" />}
                  <span>{l.label}</span>
                  {allSource ? (
                    <span className="opacity-70">· 原词</span>
                  ) : someSource ? (
                    <span className="opacity-70">· 含原词</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/75 dark:bg-[#0D0D10] text-left text-xs text-zinc-500 dark:text-zinc-400">
                  <th className="px-3 py-2 font-medium">原词条</th>
                  {TRANSLATE_LANGS.map((l) => (
                    <th key={l.code} className="px-3 py-2 font-medium">
                      {l.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {translator.terms.map((tObj, ti) => {
                  const enabled = isTermTranslateEnabled(translator, ti);
                  return (
                    <tr key={ti} className={enabled ? '' : 'opacity-50'}>
                      <td className="px-3 py-2.5 font-mono font-medium text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                        {tObj.source_text || tObj.clean_query}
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
                          <td key={l.code} className="px-3 py-2.5 align-top">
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
                                  autoFocus
                                  className="w-32 px-2 py-1 rounded border border-zinc-400 dark:border-zinc-500 bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 text-xs font-mono focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                                />
                                <button
                                  type="button"
                                  onClick={commitEdit}
                                  className="ui-btn-tactile px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 text-xs font-medium cursor-pointer"
                                >
                                  确定
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-1">
                                  <button
                                    type="button"
                                    disabled={!enabled || isSrc}
                                    onClick={() => enabled && !isSrc && onToggleLang(l.code)}
                                    className={`text-left font-mono break-all ${
                                      !enabled
                                        ? 'text-zinc-400 dark:text-zinc-500 cursor-default'
                                        : active
                                          ? 'text-zinc-950 dark:text-zinc-50 font-semibold cursor-pointer'
                                          : 'text-zinc-500 dark:text-zinc-400 cursor-pointer'
                                    }`}
                                  >
                                    {tok || (translator.loading ? '...' : '—')}
                                  </button>
                                  {enabled && (
                                    <span className="inline-flex items-center gap-0.5 shrink-0">
                                      {isEdited && (
                                        <button
                                          type="button"
                                          onClick={() => onRevertToken(ti, l.code)}
                                          className="p-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                                          title="恢复默认"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => startEdit(ti, l.code)}
                                        className="p-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                                        title="编辑"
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
                                        className={`ui-btn-tactile inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                                          syn.active
                                            ? 'bg-blue-600/10 dark:bg-blue-400/15 border-blue-600/35 dark:border-blue-400/40 text-blue-700 dark:text-blue-300'
                                            : 'bg-zinc-50 dark:bg-[#09090B] border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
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

      {formulaPreview && (
        <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800 flex items-baseline gap-2.5 text-xs">
          <span className="text-zinc-500 dark:text-zinc-400 font-medium shrink-0">已合成</span>
          <span className="font-mono text-zinc-800 dark:text-zinc-200 break-all">{formulaPreview}</span>
        </div>
      )}
    </div>
  );
};
