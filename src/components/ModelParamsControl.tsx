import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  countCustomizedModalParams,
  DEFAULT_GROK_TEMPERATURE,
  getModelParamProfile,
  type AiModelParams,
  type AiResponseFormatMode,
} from '../../ai_model_params';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { SelectField } from './SelectField';

interface ModelParamsEditorFieldsProps {
  idPrefix: string;
  model?: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit?: (patch: Partial<AiModelParams>) => void;
}

const RESPONSE_FORMAT_LABELS: Record<AiResponseFormatMode, string> = {
  json_object: '标准 JSON',
  json_schema: '严格 JSON',
  auto: '纯文本',
};

function calcRangePct(value: number, min: number, max: number): string {
  if (max <= min) return '0%';
  const ratio = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return `${(ratio * 100).toFixed(2)}%`;
}

export const ModelParamsEditorFields: React.FC<ModelParamsEditorFieldsProps> = ({
  idPrefix,
  model = '',
  value,
  onChange,
  onCommit,
}) => {
  const profile = getModelParamProfile(
    model,
    value.grok_reasoning_effort,
    value.grok_response_format,
  );

  const clampedMaxDraftVal =
    typeof value.grok_max_tokens === 'number'
      ? Math.min(profile.maxTokens.max, Math.max(profile.maxTokens.min, value.grok_max_tokens))
      : null;

  const [maxTokensDraft, setMaxTokensDraft] = useState<string>(
    clampedMaxDraftVal !== null ? String(clampedMaxDraftVal) : '',
  );
  const [seedDraft, setSeedDraft] = useState<string>(
    typeof value.grok_seed === 'number' ? String(value.grok_seed) : '',
  );

  useEffect(() => {
    const nextVal =
      typeof value.grok_max_tokens === 'number'
        ? Math.min(profile.maxTokens.max, Math.max(profile.maxTokens.min, value.grok_max_tokens))
        : null;
    setMaxTokensDraft(nextVal !== null ? String(nextVal) : '');
  }, [value.grok_max_tokens, profile.maxTokens.max, profile.maxTokens.min]);

  useEffect(() => {
    setSeedDraft(typeof value.grok_seed === 'number' ? String(value.grok_seed) : '');
  }, [value.grok_seed]);

  const rawTemp = Number.isFinite(value.grok_temperature)
    ? value.grok_temperature
    : DEFAULT_GROK_TEMPERATURE;
  const safeTemp = Math.min(profile.temperature.max, Math.max(profile.temperature.min, rawTemp));
  const tempChanged = Math.abs(safeTemp - DEFAULT_GROK_TEMPERATURE) > 1e-6;

  const topPActive = typeof value.grok_top_p === 'number';
  const topPSliderVal = topPActive
    ? Math.min(profile.topP.max, Math.max(profile.topP.min, Number(value.grok_top_p)))
    : profile.topP.defaultSlider;

  const presenceActive = typeof value.grok_presence_penalty === 'number';
  const presenceSliderVal = presenceActive ? Number(value.grok_presence_penalty) : 0.0;

  const frequencyActive = typeof value.grok_frequency_penalty === 'number';
  const frequencySliderVal = frequencyActive ? Number(value.grok_frequency_penalty) : 0.0;

  const commitMaxTokens = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange({ grok_max_tokens: null });
      onCommit?.({ grok_max_tokens: null });
      setMaxTokensDraft('');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setMaxTokensDraft(clampedMaxDraftVal !== null ? String(clampedMaxDraftVal) : '');
      return;
    }
    const clamped = Math.min(profile.maxTokens.max, Math.max(profile.maxTokens.min, Math.round(parsed)));
    setMaxTokensDraft(String(clamped));
    onChange({ grok_max_tokens: clamped });
    onCommit?.({ grok_max_tokens: clamped });
  };

  const commitSeed = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange({ grok_seed: null });
      onCommit?.({ grok_seed: null });
      setSeedDraft('');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setSeedDraft(typeof value.grok_seed === 'number' ? String(value.grok_seed) : '');
      return;
    }
    const clamped = Math.min(2147483647, Math.max(0, Math.floor(parsed)));
    setSeedDraft(String(clamped));
    onChange({ grok_seed: clamped });
    onCommit?.({ grok_seed: clamped });
  };

  const hasAnySlider =
    profile.temperature.visible ||
    profile.topP.visible ||
    profile.presencePenalty.visible ||
    profile.frequencyPenalty.visible;

  return (
    <div className="space-y-5">
      {/* Sampling & Penalty Sliders (2-Column Responsive Grid) */}
      {hasAnySlider && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
          {/* temperature */}
          {profile.temperature.visible && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-temperature`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">温度</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    temperature
                  </span>
                </label>
                <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                  {tempChanged && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ grok_temperature: DEFAULT_GROK_TEMPERATURE });
                        onCommit?.({ grok_temperature: DEFAULT_GROK_TEMPERATURE });
                      }}
                      className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                    >
                      重置
                    </button>
                  )}
                  <span className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 min-w-[2.2rem] text-right">
                    {safeTemp.toFixed(1)}
                  </span>
                </div>
              </div>
              <input
                id={`${idPrefix}-temperature`}
                type="range"
                min={profile.temperature.min}
                max={profile.temperature.max}
                step={profile.temperature.step}
                value={safeTemp}
                style={
                  {
                    '--range-pct': calcRangePct(safeTemp, profile.temperature.min, profile.temperature.max),
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const v = Math.round(parseFloat(e.target.value) * 10) / 10;
                  if (Number.isFinite(v)) {
                    onChange({
                      grok_temperature: Math.min(profile.temperature.max, Math.max(profile.temperature.min, v)),
                    });
                  }
                }}
                onPointerUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) {
                    onCommit?.({
                      grok_temperature: Math.min(profile.temperature.max, Math.max(profile.temperature.min, v)),
                    });
                  }
                }}
                onKeyUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) {
                    onCommit?.({
                      grok_temperature: Math.min(profile.temperature.max, Math.max(profile.temperature.min, v)),
                    });
                  }
                }}
                className="ui-range"
              />
            </div>
          )}

          {/* top_p */}
          {profile.topP.visible && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-top-p`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">Top P</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    top_p
                  </span>
                </label>
                <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                  {topPActive && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ grok_top_p: null });
                        onCommit?.({ grok_top_p: null });
                      }}
                      className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                    >
                      重置
                    </button>
                  )}
                  <span className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 min-w-[2.4rem] text-right">
                    {topPActive ? topPSliderVal.toFixed(2) : '默认'}
                  </span>
                </div>
              </div>
              <input
                id={`${idPrefix}-top-p`}
                type="range"
                min={profile.topP.min}
                max={profile.topP.max}
                step={profile.topP.step}
                value={topPSliderVal}
                style={
                  {
                    '--range-pct': calcRangePct(topPSliderVal, profile.topP.min, profile.topP.max),
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const v = Math.round(parseFloat(e.target.value) * 100) / 100;
                  if (Number.isFinite(v)) {
                    onChange({ grok_top_p: Math.min(profile.topP.max, Math.max(profile.topP.min, v)) });
                  }
                }}
                onPointerUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 100) / 100;
                  if (Number.isFinite(v)) {
                    onCommit?.({ grok_top_p: Math.min(profile.topP.max, Math.max(profile.topP.min, v)) });
                  }
                }}
                onKeyUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 100) / 100;
                  if (Number.isFinite(v)) {
                    onCommit?.({ grok_top_p: Math.min(profile.topP.max, Math.max(profile.topP.min, v)) });
                  }
                }}
                className="ui-range"
              />
            </div>
          )}

          {/* presence_penalty */}
          {profile.presencePenalty.visible && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-presence-penalty`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">话题惩罚</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    presence_penalty
                  </span>
                </label>
                <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                  {presenceActive && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ grok_presence_penalty: null });
                        onCommit?.({ grok_presence_penalty: null });
                      }}
                      className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                    >
                      重置
                    </button>
                  )}
                  <span className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 min-w-[2.4rem] text-right">
                    {presenceActive ? presenceSliderVal.toFixed(1) : '默认'}
                  </span>
                </div>
              </div>
              <input
                id={`${idPrefix}-presence-penalty`}
                type="range"
                min={profile.presencePenalty.min}
                max={profile.presencePenalty.max}
                step={profile.presencePenalty.step}
                value={presenceSliderVal}
                style={
                  {
                    '--range-pct': calcRangePct(
                      presenceSliderVal,
                      profile.presencePenalty.min,
                      profile.presencePenalty.max,
                    ),
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const v = Math.round(parseFloat(e.target.value) * 10) / 10;
                  if (Number.isFinite(v)) onChange({ grok_presence_penalty: v });
                }}
                onPointerUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) onCommit?.({ grok_presence_penalty: v });
                }}
                onKeyUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) onCommit?.({ grok_presence_penalty: v });
                }}
                className="ui-range"
              />
            </div>
          )}

          {/* frequency_penalty */}
          {profile.frequencyPenalty.visible && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-frequency-penalty`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">重复惩罚</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    frequency_penalty
                  </span>
                </label>
                <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                  {frequencyActive && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange({ grok_frequency_penalty: null });
                        onCommit?.({ grok_frequency_penalty: null });
                      }}
                      className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                    >
                      重置
                    </button>
                  )}
                  <span className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 min-w-[2.4rem] text-right">
                    {frequencyActive ? frequencySliderVal.toFixed(1) : '默认'}
                  </span>
                </div>
              </div>
              <input
                id={`${idPrefix}-frequency-penalty`}
                type="range"
                min={profile.frequencyPenalty.min}
                max={profile.frequencyPenalty.max}
                step={profile.frequencyPenalty.step}
                value={frequencySliderVal}
                style={
                  {
                    '--range-pct': calcRangePct(
                      frequencySliderVal,
                      profile.frequencyPenalty.min,
                      profile.frequencyPenalty.max,
                    ),
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const v = Math.round(parseFloat(e.target.value) * 10) / 10;
                  if (Number.isFinite(v)) onChange({ grok_frequency_penalty: v });
                }}
                onPointerUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) onCommit?.({ grok_frequency_penalty: v });
                }}
                onKeyUp={(e) => {
                  const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
                  if (Number.isFinite(v)) onCommit?.({ grok_frequency_penalty: v });
                }}
                className="ui-range"
              />
            </div>
          )}
        </div>
      )}

      {/* max_tokens + seed */}
      {(profile.maxTokens.visible || profile.seed.visible) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {profile.maxTokens.visible && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-max-tokens`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">输出上限</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    {profile.maxTokens.field}
                  </span>
                </label>
                <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                  <span className="text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                    ≤ {profile.maxTokens.max.toLocaleString()}
                  </span>
                  {maxTokensDraft && (
                    <button
                      type="button"
                      onClick={() => commitMaxTokens('')}
                      className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      重置
                    </button>
                  )}
                </div>
              </div>
              <input
                id={`${idPrefix}-max-tokens`}
                type="number"
                min={profile.maxTokens.min}
                max={profile.maxTokens.max}
                step={16}
                value={maxTokensDraft}
                onChange={(e) => setMaxTokensDraft(e.target.value)}
                onBlur={(e) => commitMaxTokens(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitMaxTokens((e.target as HTMLInputElement).value);
                  }
                }}
                placeholder="默认不限"
                className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>
          )}

          {profile.seed.visible && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-seed`}
                  className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <span className="shrink-0 whitespace-nowrap">随机种子</span>
                  <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500 truncate">
                    seed
                  </span>
                </label>
                {seedDraft && (
                  <button
                    type="button"
                    onClick={() => commitSeed('')}
                    className="text-[11px] text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    重置
                  </button>
                )}
              </div>
              <input
                id={`${idPrefix}-seed`}
                type="number"
                min={0}
                max={2147483647}
                step={1}
                value={seedDraft}
                onChange={(e) => setSeedDraft(e.target.value)}
                onBlur={(e) => commitSeed(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitSeed((e.target as HTMLInputElement).value);
                  }
                }}
                placeholder="随机"
                className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B] text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 dark:focus:border-zinc-400 transition-colors"
              />
            </div>
          )}
        </div>
      )}

      {/* response_format */}
      {profile.responseFormat.visible && (
        <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
          <label
            htmlFor={`${idPrefix}-response-format`}
            className="inline-flex items-baseline gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200"
          >
            <span className="shrink-0 whitespace-nowrap">响应格式</span>
            <span className="text-[11px] font-mono font-normal text-zinc-400 dark:text-zinc-500">
              response_format
            </span>
          </label>
          <div className="w-44 shrink-0">
            <SelectField
              id={`${idPrefix}-response-format`}
              value={profile.responseFormat.effective}
              fullWidth
              tone="soft"
              textSize="xs"
              onChange={(val) => {
                const nextVal = val as AiResponseFormatMode;
                onChange({ grok_response_format: nextVal });
                onCommit?.({ grok_response_format: nextVal });
              }}
              options={profile.responseFormat.options.map((opt) => ({
                value: opt,
                label: RESPONSE_FORMAT_LABELS[opt],
              }))}
            />
          </div>
        </div>
      )}
    </div>
  );
};

interface ModelParamsPopoverButtonProps {
  idPrefix: string;
  model?: string;
  scopeLabel?: string;
  buttonLabel?: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit: (patch: Partial<AiModelParams>) => void;
  onReset: () => void;
}

export const ModelParamsPopoverButton: React.FC<ModelParamsPopoverButtonProps> = ({
  idPrefix,
  model = '',
  scopeLabel,
  buttonLabel = '模型参数',
  value,
  onChange,
  onCommit,
  onReset,
}) => {
  const [open, setOpen] = useState(false);
  const { mounted, exiting } = useAnimatedPresence(open, 170);

  const customizedCount = countCustomizedModalParams(value, model);
  const isAllDefault = customizedCount === 0;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        id={`${idPrefix}-model-params-btn`}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={scopeLabel ? `${scopeLabel}参数` : '模型参数'}
        className={`ui-btn-tactile inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer shrink-0 ${
          open || customizedCount > 0
            ? 'border-zinc-900 dark:border-zinc-200 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 shadow-xs'
            : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700 hover:text-zinc-950 dark:hover:text-zinc-100'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
        <span>{buttonLabel}</span>
        {customizedCount > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-white/20 dark:bg-zinc-900/15 text-[10px] leading-none font-mono tabular-nums">
            {customizedCount}
          </span>
        )}
      </button>

      {mounted &&
        createPortal(
          <div
            className={`${
              exiting ? 'ui-modal-backdrop-exit' : 'ui-modal-backdrop'
            } fixed inset-0 z-50 bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpen(false);
            }}
          >
            <div
              id={`${idPrefix}-model-params-popover`}
              role="dialog"
              aria-modal="true"
              aria-label="模型参数"
              className={`${
                exiting ? 'ui-pop-exit' : 'ui-pop'
              } w-full max-w-2xl max-h-[88vh] rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-2xl flex flex-col overflow-hidden`}
            >
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center shrink-0">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-800 dark:text-zinc-200" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 shrink-0">
                      {scopeLabel ? `${scopeLabel} · 参数` : '模型参数'}
                    </h3>
                    {model.trim() && (
                      <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
                        {model.trim()}
                      </span>
                    )}
                    {customizedCount > 0 && (
                      <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400 shrink-0 tabular-nums">
                        · {customizedCount} 项
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    id={`${idPrefix}-model-params-reset`}
                    type="button"
                    disabled={isAllDefault}
                    onClick={onReset}
                    className="ui-btn-tactile inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>恢复默认</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="关闭"
                    className="ui-btn-tactile p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="flex-1 min-h-0 overflow-y-auto ui-scroll px-6 py-5">
                <ModelParamsEditorFields
                  idPrefix={idPrefix}
                  model={model}
                  value={value}
                  onChange={onChange}
                  onCommit={onCommit}
                />
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-3.5 border-t border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/70 dark:bg-[#0D0D10] flex items-center justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="ui-btn-tactile h-9 px-4 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-950 cursor-pointer shrink-0 shadow-xs"
                >
                  完成
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
