import React, { useMemo, useRef, useState } from 'react';
import { Hash } from 'lucide-react';
import {
  applyAutocompleteSuggestion,
  extractActiveKeywordFragment,
  isSearchOperatorToken,
  normalizeTokenKey,
  splitKeywordTokens,
} from '../utils/xQuery';

interface KeywordSuggestInputProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  className?: string;
  words: string[];
  useOr: boolean;
  wrapOrParens?: boolean;
}

export const KeywordSuggestInput: React.FC<KeywordSuggestInputProps> = ({
  id,
  value,
  onChange,
  placeholder,
  className,
  words,
  useOr,
  wrapOrParens = true,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const [caretPos, setCaretPos] = useState<number | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  const activeFrag = useMemo(() => {
    if (!focused || suppressed) return null;
    return extractActiveKeywordFragment(value, caretPos);
  }, [value, caretPos, focused, suppressed]);

  const suggestions = useMemo(() => {
    if (!activeFrag) return [];
    const q = activeFrag.cleanQuery.toLowerCase();
    if (!q) return [];

    // Exclude words already completed elsewhere in the input
    const beforeFrag = value.slice(0, activeFrag.start);
    const afterFrag = value.slice(activeFrag.end);
    const existingKeys = new Set(
      splitKeywordTokens(`${beforeFrag} ${afterFrag}`)
        .filter((t) => !isSearchOperatorToken(t))
        .map((t) => normalizeTokenKey(t)),
    );

    const prefixMatches: string[] = [];
    const containsMatches: string[] = [];
    for (const w of words) {
      const wl = w.toLowerCase();
      if (existingKeys.has(wl)) continue;
      if (wl.startsWith(q)) prefixMatches.push(w);
      else if (wl.includes(q)) containsMatches.push(w);
    }
    return [...prefixMatches, ...containsMatches];
  }, [activeFrag, words, value]);

  const showDropdown = focused && !suppressed && Boolean(activeFrag) && suggestions.length > 0;

  const handlePickWord = (word: string) => {
    if (!activeFrag) return;
    const nextValue = applyAutocompleteSuggestion(value, activeFrag, word, useOr, wrapOrParens);
    setSuppressed(true);
    setHighlightIdx(-1);
    onChange(nextValue);
    window.requestAnimationFrame(() => {
      const inp = inputRef.current;
      if (inp) {
        const endPos = nextValue.length;
        inp.setSelectionRange(endPos, endPos);
        setCaretPos(endPos);
      }
    });
  };

  return (
    <div className="relative flex-1 min-w-[180px]">
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        onChange={(e) => {
          setSuppressed(false);
          setHighlightIdx(-1);
          setCaretPos(e.target.selectionStart);
          onChange(e.target.value);
        }}
        onFocus={(e) => {
          setFocused(true);
          setCaretPos(e.target.selectionStart);
        }}
        onBlur={() => {
          setFocused(false);
          setHighlightIdx(-1);
        }}
        onClick={(e) => {
          setCaretPos(e.currentTarget.selectionStart);
        }}
        onKeyUp={(e) => {
          if (e.key !== 'Escape' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') {
            setCaretPos(e.currentTarget.selectionStart);
          }
        }}
        onKeyDown={(e) => {
          if (!showDropdown) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            setSuppressed(true);
            setHighlightIdx(-1);
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightIdx((prev) => (prev + 1 >= suggestions.length ? 0 : prev + 1));
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
            return;
          }
          if (e.key === 'Enter' && highlightIdx >= 0 && highlightIdx < suggestions.length) {
            e.preventDefault();
            handlePickWord(suggestions[highlightIdx]);
          }
        }}
        placeholder={placeholder}
        autoComplete="off"
        className={className}
      />

      {showDropdown && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 space-y-1.5"
        >
          <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              匹配词库（点击添加默认带 <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">#</span> 号）
            </span>
            <span>共 {suggestions.length} 个</span>
          </div>
          <div className="max-h-52 overflow-y-auto flex flex-wrap gap-1.5">
            {suggestions.map((word, idx) => {
              const highlighted = idx === highlightIdx;
              return (
                <button
                  key={word}
                  type="button"
                  role="option"
                  aria-selected={highlighted}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePickWord(word);
                  }}
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    highlighted
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300'
                  }`}
                >
                  <Hash className="w-3 h-3 opacity-75 shrink-0" />
                  <span>{word}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
