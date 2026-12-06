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
    <div className="relative flex-1 min-w-[200px]">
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
          className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#1C1B19] shadow-xl p-3 space-y-2"
        >
          <div className="flex items-center justify-between px-1 text-xs text-stone-500 dark:text-stone-400">
            <span>匹配词库</span>
            <span className="tabular-nums">{suggestions.length} 项</span>
          </div>
          <div className="ui-scroll max-h-52 overflow-y-auto flex flex-wrap gap-1.5">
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
                  className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    highlighted
                      ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
                      : 'bg-stone-50 dark:bg-stone-900 border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-100 hover:border-[#C96442]/50 hover:text-[#C96442] dark:hover:text-[#D97757]'
                  }`}
                >
                  <Hash className="w-3 h-3 opacity-60 shrink-0" />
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
