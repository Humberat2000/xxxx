import React from 'react';

interface TemperatureSliderProps {
  id?: string;
  value: number;
  onChange: (next: number) => void;
  onCommit?: (finalValue: number) => void;
  compact?: boolean;
  className?: string;
}

export const TemperatureSlider: React.FC<TemperatureSliderProps> = ({
  id,
  value,
  onChange,
  onCommit,
  compact = true,
  className = '',
}) => {
  const safeVal = Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.2;

  const handleRangeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const parsed = Math.round(parseFloat(e.target.value) * 10) / 10;
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  return (
    <div
      className={`inline-flex items-center gap-2 ${className}`}
      title="控制 AI 翻译生成词汇的发散度（0.0 最稳定严谨，2.0 最多样发散）"
    >
      <label
        htmlFor={id}
        className="text-xs font-mono text-stone-600 dark:text-stone-400 select-none whitespace-nowrap"
      >
        temperature:
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={2}
        step={0.1}
        value={safeVal}
        onChange={handleRangeChange}
        onPointerUp={(e) => {
          const parsed = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
          if (Number.isFinite(parsed)) onCommit?.(parsed);
        }}
        onKeyUp={(e) => {
          const parsed = Math.round(parseFloat((e.target as HTMLInputElement).value) * 10) / 10;
          if (Number.isFinite(parsed)) onCommit?.(parsed);
        }}
        aria-label="temperature"
        className={`${
          compact ? 'w-20 sm:w-24' : 'w-full'
        } h-1.5 rounded-lg appearance-none cursor-pointer bg-stone-200 dark:bg-stone-700 accent-[#C96442] dark:accent-[#D97757]`}
      />
      <span className="min-w-[2.1rem] text-right text-xs font-mono font-medium tabular-nums text-stone-800 dark:text-stone-200">
        {safeVal.toFixed(1)}
      </span>
    </div>
  );
};
