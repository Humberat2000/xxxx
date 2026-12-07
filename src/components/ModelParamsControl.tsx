import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  countCustomizedExtraModelParams,
  DEFAULT_GROK_TEMPERATURE,
  getModelParamProfile,
  type AiModelParams,
  type AiReasoningEffort,
  type AiResponseFormatMode,
} from '../../ai_model_params';

interface ModelParamsEditorFieldsProps {
  idPrefix: string;
  model?: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit?: (patch: Partial<AiModelParams>) => void;
}

const RESPONSE_FORMAT_LABELS: Record<AiResponseFormatMode, string> = {
  json_object: '标准 JSON（推荐）',
  json_schema: '严格 JSON（Claude 专用）',
  auto: '纯文本（不限格式）',
};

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

  const getReasoningLabel = (opt: AiReasoningEffort): string => {
    if (opt === 'auto') {
      return 'auto（交由接口默认）';
    }
    if (profile.reasoningEffort.defaultValue === opt) {
      return `${opt}（默认）`;
    }
    return opt;
  };

  return (
    <div className="space-y-3">
      {/* Model Adaptation Context Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-100 dark:border-stone-800 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-stone-700 dark:text-stone-200 truncate">
            {profile.familyLabel}
          </span>
          {model.trim() && (
            <span className="font-mono text-stone-400 dark:text-stone-500 truncate">
              {model.trim()}
            </span>
          )}
        </div>
        {profile.hiddenSummary.length > 0 && (
          <span className="text-stone-400 dark:text-stone-500">
            本模型已自动隐藏：{profile.hiddenSummary.join('、')}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* reasoning_effort (placed first because changing it may dynamically show/hide sampling & penalties) */}
        {profile.reasoningEffort.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-reasoning-effort`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">思考深度</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  reasoning_effort
                </span>
              </label>
              {profile.reasoningEffort.defaultValue && (
                <span className="text-[11px] font-mono text-stone-400 dark:text-stone-500 shrink-0 whitespace-nowrap">
                  默认 {profile.reasoningEffort.defaultValue}
                </span>
              )}
            </div>
            <select
              id={`${idPrefix}-reasoning-effort`}
              value={profile.reasoningEffort.effective}
              onChange={(e) => {
                const nextVal = e.target.value as AiReasoningEffort;
                const stored: AiReasoningEffort =
                  profile.reasoningEffort.defaultValue && nextVal === profile.reasoningEffort.defaultValue
                    ? 'auto'
                    : nextVal;
                onChange({ grok_reasoning_effort: stored });
                onCommit?.({ grok_reasoning_effort: stored });
              }}
              className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs font-mono text-stone-800 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
            >
              {profile.reasoningEffort.options.map((opt) => (
                <option key={opt} value={opt}>
                  {getReasoningLabel(opt)}
                </option>
              ))}
            </select>
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.reasoningEffort.hint}
            </p>
          </div>
        )}

        {/* temperature */}
        {profile.temperature.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-temperature`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">随机度</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  temperature
                </span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-xs font-mono tabular-nums text-stone-700 dark:text-stone-300">
                  {safeTemp.toFixed(1)}
                </span>
                {typeof profile.temperature.softCap === 'number' &&
                  safeTemp > profile.temperature.softCap && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">
                      上限 {profile.temperature.softCap.toFixed(1)}
                    </span>
                  )}
                {tempChanged && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ grok_temperature: DEFAULT_GROK_TEMPERATURE });
                      onCommit?.({ grok_temperature: DEFAULT_GROK_TEMPERATURE });
                    }}
                    className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    title={`恢复默认随机度 ${DEFAULT_GROK_TEMPERATURE.toFixed(1)}`}
                  >
                    重置
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-temperature`}
              type="range"
              min={profile.temperature.min}
              max={profile.temperature.max}
              step={profile.temperature.step}
              value={safeTemp}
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
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.temperature.hint}
            </p>
          </div>
        )}

        {/* top_p */}
        {profile.topP.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-top-p`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">选词范围</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  top_p
                </span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-xs font-mono tabular-nums text-stone-700 dark:text-stone-300">
                  {topPActive ? topPSliderVal.toFixed(2) : '默认'}
                </span>
                {topPActive && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ grok_top_p: null });
                      onCommit?.({ grok_top_p: null });
                    }}
                    className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    title="恢复不限制选词范围"
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-top-p`}
              type="range"
              min={profile.topP.min}
              max={profile.topP.max}
              step={profile.topP.step}
              value={topPSliderVal}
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
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.topP.hint}
            </p>
          </div>
        )}

        {/* presence_penalty */}
        {profile.presencePenalty.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-presence-penalty`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">新词倾向</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  presence_penalty
                </span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-xs font-mono tabular-nums text-stone-700 dark:text-stone-300">
                  {presenceActive ? presenceSliderVal.toFixed(1) : '默认'}
                </span>
                {presenceActive && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ grok_presence_penalty: null });
                      onCommit?.({ grok_presence_penalty: null });
                    }}
                    className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    title="恢复默认新词倾向"
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-presence-penalty`}
              type="range"
              min={profile.presencePenalty.min}
              max={profile.presencePenalty.max}
              step={profile.presencePenalty.step}
              value={presenceSliderVal}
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
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.presencePenalty.hint}
            </p>
          </div>
        )}

        {/* frequency_penalty */}
        {profile.frequencyPenalty.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-frequency-penalty`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">少说重复</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  frequency_penalty
                </span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-xs font-mono tabular-nums text-stone-700 dark:text-stone-300">
                  {frequencyActive ? frequencySliderVal.toFixed(1) : '默认'}
                </span>
                {frequencyActive && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ grok_frequency_penalty: null });
                      onCommit?.({ grok_frequency_penalty: null });
                    }}
                    className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                    title="恢复默认重复度控制"
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <input
              id={`${idPrefix}-frequency-penalty`}
              type="range"
              min={profile.frequencyPenalty.min}
              max={profile.frequencyPenalty.max}
              step={profile.frequencyPenalty.step}
              value={frequencySliderVal}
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
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.frequencyPenalty.hint}
            </p>
          </div>
        )}

        {/* max_tokens */}
        {profile.maxTokens.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-max-tokens`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">最大字数</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  {profile.maxTokens.field}
                </span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-[11px] font-mono text-stone-400 dark:text-stone-500">
                  ≤ {profile.maxTokens.max.toLocaleString()}
                </span>
                {maxTokensDraft && (
                  <button
                    type="button"
                    onClick={() => commitMaxTokens('')}
                    className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
                  >
                    清除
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
              placeholder="留空 = 不限制长度（推荐）"
              className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs font-mono text-stone-800 dark:text-stone-200 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.maxTokens.hint}
            </p>
          </div>
        )}

        {/* seed */}
        {profile.seed.visible && (
          <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-seed`}
                className="inline-flex items-baseline gap-1.5 min-w-0 text-xs font-medium text-stone-800 dark:text-stone-200"
              >
                <span className="shrink-0 whitespace-nowrap">固定种子</span>
                <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500 truncate">
                  seed
                </span>
              </label>
              {seedDraft && (
                <button
                  type="button"
                  onClick={() => commitSeed('')}
                  className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer shrink-0 whitespace-nowrap"
                >
                  清除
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
              placeholder="留空 = 每次随机生成"
              className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs font-mono text-stone-800 dark:text-stone-200 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
            />
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {profile.seed.hint}
            </p>
          </div>
        )}
      </div>

      {/* response_format */}
      {profile.responseFormat.visible && (
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-[170px] flex-1">
            <label
              htmlFor={`${idPrefix}-response-format`}
              className="inline-flex items-baseline gap-1.5 text-xs font-medium text-stone-800 dark:text-stone-200"
            >
              <span className="shrink-0 whitespace-nowrap">返回格式</span>
              <span className="text-[11px] font-mono font-normal text-stone-400 dark:text-stone-500">
                response_format
              </span>
            </label>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
              {profile.responseFormat.hint}
            </p>
          </div>
          <select
            id={`${idPrefix}-response-format`}
            value={profile.responseFormat.effective}
            onChange={(e) => {
              const nextVal = e.target.value as AiResponseFormatMode;
              onChange({ grok_response_format: nextVal });
              onCommit?.({ grok_response_format: nextVal });
            }}
            className="h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-800 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] shrink-0"
          >
            {profile.responseFormat.options.map((opt) => (
              <option key={opt} value={opt}>
                {RESPONSE_FORMAT_LABELS[opt]}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

interface ModelParamsPopoverButtonProps {
  idPrefix: string;
  model?: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit: (patch: Partial<AiModelParams>) => void;
  onReset: () => void;
}

export const ModelParamsPopoverButton: React.FC<ModelParamsPopoverButtonProps> = ({
  idPrefix,
  model = '',
  value,
  onChange,
  onCommit,
  onReset,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const customizedCount = countCustomizedExtraModelParams(value, model);
  const isAllDefault = customizedCount === 0;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        id={`${idPrefix}-model-params-btn`}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={
          model.trim()
            ? `查看或调整「${model.trim()}」支持的推理与输出参数`
            : '展开模型推理参数面板'
        }
        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
          open || customizedCount > 0
            ? 'border-[#C96442]/60 dark:border-[#D97757]/60 bg-[#C96442]/8 dark:bg-[#D97757]/12 text-[#B55535] dark:text-[#F0A88D]'
            : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-[#161513] text-stone-600 dark:text-stone-300 hover:border-stone-300 dark:hover:border-stone-600 hover:text-stone-900 dark:hover:text-stone-100'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
        <span>模型参数</span>
        {customizedCount > 0 && (
          <span className="px-1 py-0.5 rounded bg-[#C96442] dark:bg-[#D97757] text-[10px] leading-none font-mono text-white tabular-nums">
            {customizedCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={`${idPrefix}-model-params-popover`}
          role="dialog"
          aria-label="模型推理参数"
          className="max-sm:fixed max-sm:inset-x-3 max-sm:top-20 sm:absolute sm:right-0 sm:top-full sm:mt-2 z-40 sm:w-[592px] max-h-[75vh] overflow-y-auto ui-scroll rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] shadow-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100 dark:border-stone-800">
            <div className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757] shrink-0" />
              <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 shrink-0">
                模型参数
              </span>
              {model.trim() && (
                <span className="text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
                  {model.trim()}
                </span>
              )}
              {customizedCount > 0 && (
                <span className="text-[11px] font-mono text-[#C96442] dark:text-[#D97757] shrink-0">
                  已调 {customizedCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                id={`${idPrefix}-model-params-reset`}
                type="button"
                disabled={isAllDefault}
                onClick={onReset}
                className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-[#C96442] dark:hover:text-[#D97757] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭模型参数面板"
                className="p-1 rounded-md text-stone-400 hover:text-stone-800 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <ModelParamsEditorFields
            idPrefix={idPrefix}
            model={model}
            value={value}
            onChange={onChange}
            onCommit={onCommit}
          />
        </div>
      )}
    </div>
  );
};
