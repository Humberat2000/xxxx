import React, { useState } from 'react';
import { Check, Languages, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import type {
  AiModelParams,
  AiReasoningEffort,
  AiVisionModelCatalogItem,
  TranslateLangCode,
  TranslatorState,
} from '../types/console';
import {
  buildTranslatedFormula,
  getAvailableSynonymOptions,
  getTermSelectionKey,
  getTranslatorDisplayText,
  getTranslatorToken,
  isTermTranslateEnabled,
  TRANSLATE_LANGS,
} from '../utils/xQuery';
import { ModelParamsPopoverButton } from './ModelParamsControl';
import { ModelCascadingPicker } from './VisionModelCascadingPicker';

export interface TranslationModelControlProps {
  activeModel: string;
  modelParams: AiModelParams;
  modelCatalog: AiVisionModelCatalogItem[];
  mainModelSaving: boolean;
  onChangeMainModel: (model: string, effort: AiReasoningEffort) => Promise<void> | void;
  onChangeModelParams: (patch: Partial<AiModelParams>) => void;
  onCommitModelParams: (patch: Partial<AiModelParams>) => void;
  onResetModelParams: () => void;
  onOpenModelSettings: () => void;
}

interface KeywordTranslatorProps {
  translator: TranslatorState;
  currentInput?: string;
  modelControl?: TranslationModelControlProps;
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
  modelControl,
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
    <div className="ui-enter mt-3 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-rail)] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="text-[13px] font-semibold text-[var(--ui-text)]">
            翻译
          </span>
          {translator.sourceSummary && (
            <span className="text-xs font-mono text-[var(--ui-text-muted)]">
              {translator.sourceSummary}
            </span>
          )}
          {translator.loading && (
            <span className="text-xs text-[var(--ui-accent-text)] animate-pulse">
              翻译中...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!hasTerms}
            onClick={onSelectAllForeign}
            className="ui-btn-tactile ui-btn-secondary h-7 px-2.5 rounded-md text-xs font-medium border disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            全选
          </button>
          <button
            type="button"
            disabled={!canClearLangs}
            onClick={onClearLangs}
            className="ui-btn-tactile ui-btn-secondary h-7 px-2.5 rounded-md text-xs font-medium border disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            清空语种
          </button>
          <button
            type="button"
            disabled={!canRestore}
            onClick={onRestoreOriginal}
            className="ui-btn-tactile ui-btn-secondary inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium border disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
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

      {(hasTerms || modelControl) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[var(--ui-border)] text-xs">
          {hasTerms ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-0.5 bg-[var(--ui-surface-subtle)] p-0.5 rounded-lg border border-[var(--ui-border)]">
                <button
                  type="button"
                  onClick={() => onChangeScope('include_source')}
                  className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    translator.scopeMode === 'include_source'
                      ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  含原词
                </button>
                <button
                  type="button"
                  onClick={() => onChangeScope('foreign_only')}
                  className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    translator.scopeMode === 'foreign_only'
                      ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                >
                  仅外语
                </button>
              </div>

              {isMulti && (
                <div className="inline-flex items-center gap-0.5 bg-[var(--ui-surface-subtle)] p-0.5 rounded-lg border border-[var(--ui-border)]">
                  <button
                    type="button"
                    onClick={() => onChangeStrategy('per_lang_or')}
                    className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      translator.multiStrategy === 'per_lang_or'
                        ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    按语种
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeStrategy('cross_and')}
                    className={`ui-btn-tactile px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      translator.multiStrategy === 'cross_and'
                        ? 'bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-xs'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    按词条
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div />
          )}

          {modelControl && (
            <div
              id="translator-model-controls"
              className="inline-flex flex-wrap items-center gap-1.5 min-w-0"
            >
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ui-text-muted)] whitespace-nowrap shrink-0">
                <Languages className="w-3.5 h-3.5 text-[var(--ui-text-muted)] shrink-0" />
                <span>翻译模型</span>
              </span>
              <ModelCascadingPicker
                mode="main"
                idPrefix="main"
                compact
                activeModel={modelControl.activeModel}
                reasoningEffort={modelControl.modelParams.grok_reasoning_effort}
                catalog={modelControl.modelCatalog}
                saving={modelControl.mainModelSaving}
                onChangeModel={modelControl.onChangeMainModel}
                onOpenModelSettings={modelControl.onOpenModelSettings}
              />
              <ModelParamsPopoverButton
                idPrefix="main"
                scopeLabel="翻译模型"
                buttonLabel="参数"
                model={modelControl.activeModel}
                value={modelControl.modelParams}
                onChange={modelControl.onChangeModelParams}
                onCommit={modelControl.onCommitModelParams}
                onReset={modelControl.onResetModelParams}
              />
            </div>
          )}
        </div>
      )}

      {!hasTerms && !translator.loading && !translator.error && (
        <div className="py-3 text-center space-y-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <p>请在上方输入框填写关键词，或点击「词库」选入标签后再试。</p>
        </div>
      )}

      {isMulti && translator.terms.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-[var(--ui-text-muted)] mr-1">词条：</span>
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
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                    : 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:border-[var(--ui-border-strong)]'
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
                    ? 'bg-[var(--ui-surface)] border-[var(--ui-accent-border)]'
                    : 'bg-[var(--ui-surface-subtle)] border-[var(--ui-border)] opacity-85'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1.5">
                  <button
                    type="button"
                    disabled={isSrc}
                    onClick={() => !isSrc && onToggleLang(l.code)}
                    className={`flex items-center gap-1.5 text-xs font-semibold ${
                      isSrc ? 'cursor-default text-[var(--ui-text-secondary)]' : 'cursor-pointer text-[var(--ui-text)]'
                    }`}
                  >
                    {!isSrc && (
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                          isSelected
                            ? 'bg-[var(--ui-accent)] border-[var(--ui-accent)] text-white'
                            : 'border-[var(--ui-border-strong)] bg-[var(--ui-surface)]'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </span>
                    )}
                    <span>{l.label}</span>
                    {isSrc && <span className="font-normal text-[var(--ui-text-muted)]">· 原词</span>}
                    {isCustom && <span className="font-normal text-emerald-600 dark:text-emerald-400">· 个人</span>}
                  </button>

                  <div className="flex items-center gap-1">
                    {isEdited && (
                      <button
                        type="button"
                        onClick={() => onRevertToken(0, l.code)}
                        className="p-0.5 rounded text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                        title="恢复默认"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEdit(0, l.code)}
                      className="p-0.5 rounded text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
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
                      className="ui-input-base w-full min-w-0 h-7 px-2 rounded border text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={commitEdit}
                      className="ui-btn-tactile ui-btn-primary px-2 h-7 rounded text-xs font-medium cursor-pointer shrink-0"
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
                          ? 'cursor-default text-[var(--ui-text-secondary)]'
                          : 'cursor-pointer text-[var(--ui-text)] font-medium'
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
                                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                                : 'bg-[var(--ui-surface-subtle)] border-[var(--ui-border)] text-[var(--ui-text-secondary)] hover:border-[var(--ui-border-strong)]'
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
                      ? 'bg-[var(--ui-surface-subtle)] border-[var(--ui-border)] text-[var(--ui-text-muted)] cursor-default'
                      : active
                        ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)] cursor-pointer'
                        : 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text-secondary)] hover:border-[var(--ui-border-strong)] cursor-pointer'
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

          <div className="overflow-x-auto rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--ui-border)] bg-[var(--ui-rail)] text-left text-xs text-[var(--ui-text-muted)]">
                  <th className="px-3 py-2 font-medium">原词条</th>
                  {TRANSLATE_LANGS.map((l) => (
                    <th key={l.code} className="px-3 py-2 font-medium">
                      {l.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ui-border)]">
                {translator.terms.map((tObj, ti) => {
                  const enabled = isTermTranslateEnabled(translator, ti);
                  return (
                    <tr key={ti} className={enabled ? '' : 'opacity-50'}>
                      <td className="px-3 py-2.5 font-mono font-medium text-[var(--ui-text)] whitespace-nowrap">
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
                                  className="ui-input-base w-32 px-2 py-1 rounded border text-xs font-mono"
                                />
                                <button
                                  type="button"
                                  onClick={commitEdit}
                                  className="ui-btn-tactile ui-btn-primary px-2 py-1 rounded text-xs font-medium cursor-pointer"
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
                                              ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent-border)] text-[var(--ui-accent-text)]'
                                              : 'bg-[var(--ui-surface-subtle)] border-[var(--ui-border)] text-[var(--ui-text-secondary)] hover:border-[var(--ui-border-strong)]'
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
          <div className="pt-2 border-t border-[var(--ui-border)] flex items-baseline gap-2.5 text-xs">
            <span className="text-[var(--ui-text-muted)] font-medium shrink-0">已合成</span>
            <span className="font-mono text-[var(--ui-text)] break-all">{formulaPreview}</span>
          </div>
        )}
      </div>
  );
};
