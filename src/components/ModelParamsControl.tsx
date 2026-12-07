import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  countCustomizedExtraModelParams,
  DEFAULT_AI_MODEL_PARAMS,
  type AiModelParams,
  type AiReasoningEffort,
  type AiResponseFormatMode,
} from '../../ai_model_params';

interface ModelParamsEditorFieldsProps {
  idPrefix: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit?: (patch: Partial<AiModelParams>) => void;
}

const REASONING_OPTIONS: Array<{ value: AiReasoningEffort; label: string }> = [
  { value: 'auto', label: '自动（不传）' },
  { value: 'none', label: 'none（关闭推理）' },
  { value: 'minimal', label: 'minimal（极简）' },
  { value: 'low', label: 'low（轻量）' },
  { value: 'medium', label: 'medium（均衡）' },
  { value: 'high', label: 'high（深度）' },
];

const RESPONSE_FORMAT_OPTIONS: Array<{ value: AiResponseFormatMode; label: string }> = [
  { value: 'json_object', label: '强制 JSON（推荐）' },
  { value: 'auto', label: '自动（不传）' },
];

export const ModelParamsEditorFields: React.FC<ModelParamsEditorFieldsProps> = ({
  idPrefix,
  value,
  onChange,
  onCommit,
}) => {
  const [maxTokensDraft, setMaxTokensDraft] = useState<string>(
    typeof value.grok_max_tokens === 'number' ? String(value.grok_max_tokens) : '',
  );
  const [seedDraft, setSeedDraft] = useState<string>(
    typeof value.grok_seed === 'number' ? String(value.grok_seed) : '',
  );

  useEffect(() => {
    setMaxTokensDraft(typeof value.grok_max_tokens === 'number' ? String(value.grok_max_tokens) : '');
  }, [value.grok_max_tokens]);

  useEffect(() => {
    setSeedDraft(typeof value.grok_seed === 'number' ? String(value.grok_seed) : '');
  }, [value.grok_seed]);

  const topPActive = typeof value.grok_top_p === 'number';
  const topPSliderVal = topPActive ? Number(value.grok_top_p) : 1.0;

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
      setMaxTokensDraft(typeof value.grok_max_tokens === 'number' ? String(value.grok_max_tokens) : '');
      return;
    }
    const clamped = Math.min(65536, Math.max(16, Math.round(parsed)));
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

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* top_p */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-top-p`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              top_p
            </label>
            <div className="flex items-center gap-1.5">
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
                  title="恢复不传 top_p"
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <input
            id={`${idPrefix}-top-p`}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={topPSliderVal}
            onChange={(e) => {
              const v = Math.round(parseFloat(e.target.value) * 100) / 100;
              if (Number.isFinite(v)) onChange({ grok_top_p: v });
            }}
            onPointerUp={(e) => {
              const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 100) / 100;
              if (Number.isFinite(v)) onCommit?.({ grok_top_p: v });
            }}
            onKeyUp={(e) => {
              const v = Math.round(parseFloat((e.target as HTMLInputElement).value) * 100) / 100;
              if (Number.isFinite(v)) onCommit?.({ grok_top_p: v });
            }}
            className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]"
          />
          <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
            核采样概率 (0~1)，通常与 temperature 二选一微调。
          </p>
        </div>

        {/* reasoning_effort */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-reasoning-effort`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              reasoning_effort
            </label>
          </div>
          <select
            id={`${idPrefix}-reasoning-effort`}
            value={value.grok_reasoning_effort}
            onChange={(e) => {
              const nextVal = e.target.value as AiReasoningEffort;
              onChange({ grok_reasoning_effort: nextVal });
              onCommit?.({ grok_reasoning_effort: nextVal });
            }}
            className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-800 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
          >
            {REASONING_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
            思考深度，仅推理模型支持；不支持时自动忽略。
          </p>
        </div>

        {/* presence_penalty */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-presence-penalty`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              presence_penalty
            </label>
            <div className="flex items-center gap-1.5">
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
                  title="恢复不传 presence_penalty"
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <input
            id={`${idPrefix}-presence-penalty`}
            type="range"
            min={-2}
            max={2}
            step={0.1}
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
            存在惩罚 (-2~2)，提高更鼓励输出未出现过的新词。
          </p>
        </div>

        {/* frequency_penalty */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-frequency-penalty`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              frequency_penalty
            </label>
            <div className="flex items-center gap-1.5">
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
                  title="恢复不传 frequency_penalty"
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <input
            id={`${idPrefix}-frequency-penalty`}
            type="range"
            min={-2}
            max={2}
            step={0.1}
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
            频率惩罚 (-2~2)，提高可减少重复译词输出。
          </p>
        </div>

        {/* max_tokens */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-max-tokens`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              max_tokens
            </label>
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
          <input
            id={`${idPrefix}-max-tokens`}
            type="number"
            min={16}
            max={65536}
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
            placeholder="默认（不传上限）"
            className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs font-mono text-stone-800 dark:text-stone-200 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
          />
          <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
            单次最大输出长度 (16~65536)；o 系列会自动转 max_completion_tokens。
          </p>
        </div>

        {/* seed */}
        <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-seed`}
              className="text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
            >
              seed
            </label>
            {seedDraft && (
              <button
                type="button"
                onClick={() => commitSeed('')}
                className="text-[11px] text-stone-400 hover:text-[#C96442] dark:hover:text-[#D97757] cursor-pointer"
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
            placeholder="默认（随机）"
            className="w-full h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs font-mono text-stone-800 dark:text-stone-200 placeholder:text-stone-400 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757]"
          />
          <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
            固定随机种子以提升多次翻译的一致性（部分后端不生效）。
          </p>
        </div>
      </div>

      {/* response_format */}
      <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#161513] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <label
            htmlFor={`${idPrefix}-response-format`}
            className="block text-xs font-mono font-medium text-stone-700 dark:text-stone-300"
          >
            response_format
          </label>
          <p className="text-[11px] text-stone-500 dark:text-stone-400">
            强制模型按 JSON 对象返回，遇到不支持的网关会自动剥离重试。
          </p>
        </div>
        <select
          id={`${idPrefix}-response-format`}
          value={value.grok_response_format}
          onChange={(e) => {
            const nextVal = e.target.value as AiResponseFormatMode;
            onChange({ grok_response_format: nextVal });
            onCommit?.({ grok_response_format: nextVal });
          }}
          className="h-8 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] text-xs text-stone-800 dark:text-stone-200 focus:outline-none focus:border-[#C96442] dark:focus:border-[#D97757] shrink-0"
        >
          {RESPONSE_FORMAT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <p className="text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
        兼容说明：标为“默认 / 自动”的参数不会写入请求体；不同厂商支持度不同（例如 Claude 不允许同时传 temperature 与 top_p），若上游返回 400/422 拒收，后台会自动剥离冲突参数并重试。
      </p>
    </div>
  );
};

interface ModelParamsPopoverButtonProps {
  idPrefix: string;
  value: AiModelParams;
  onChange: (patch: Partial<AiModelParams>) => void;
  onCommit: (patch: Partial<AiModelParams>) => void;
  onReset: () => void;
}

export const ModelParamsPopoverButton: React.FC<ModelParamsPopoverButtonProps> = ({
  idPrefix,
  value,
  onChange,
  onCommit,
  onReset,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const customizedCount = countCustomizedExtraModelParams(value);
  const isAllDefault =
    customizedCount === 0 && value.grok_temperature === DEFAULT_AI_MODEL_PARAMS.grok_temperature;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        id={`${idPrefix}-model-params-btn`}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="展开高级模型推理参数（top_p / 惩罚系数 / reasoning_effort / max_tokens / seed / response_format）"
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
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
          className="absolute right-0 top-full mt-2 z-40 w-[min(92vw,460px)] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] shadow-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100 dark:border-stone-800">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#C96442] dark:text-[#D97757]" />
              <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                模型推理参数
              </span>
              {customizedCount > 0 && (
                <span className="text-[11px] font-mono text-[#C96442] dark:text-[#D97757]">
                  已调 {customizedCount} 项
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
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
            value={value}
            onChange={onChange}
            onCommit={onCommit}
          />
        </div>
      )}
    </div>
  );
};
