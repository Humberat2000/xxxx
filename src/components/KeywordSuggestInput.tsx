import React, { useMemo, useRef, useState } from 'react';
import { Hash } from 'lucide-react';
import type { BuiltinLexiconEntry, TranslateLangCode } from '../types/console';
import {
  applyAutocompleteSuggestion,
  extractActiveKeywordFragment,
  isSearchOperatorToken,
  normalizeTokenKey,
  splitKeywordTokens,
  TRANSLATE_LANG_LABEL,
} from '../utils/xQuery';

interface KeywordSuggestInputProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  className?: string;
  words: string[];
  entries?: BuiltinLexiconEntry[];
  useOr: boolean;
  wrapOrParens?: boolean;
}

interface SuggestChipItem {
  word: string;
  lang: TranslateLangCode;
  zhHint?: string;
  globalIdx: number;
}

const RE_HANGUL = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const RE_KANA = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/;
const RE_CJK = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const RE_LATIN = /[A-Za-z]/;

function matchQueryScore(candidate: string, q: string, qCompact: string): 0 | 1 | 2 {
  const cl = candidate.trim().toLowerCase();
  if (!cl) return 0;
  const cCompact = cl.replace(/\s+/g, '');
  if (cl.startsWith(q) || (qCompact.length > 0 && cCompact.startsWith(qCompact))) {
    return 2;
  }
  if (cl.includes(q) || (qCompact.length > 0 && cCompact.includes(qCompact))) {
    return 1;
  }
  return 0;
}

export const KeywordSuggestInput: React.FC<KeywordSuggestInputProps> = ({
  id,
  value,
  onChange,
  placeholder,
  className,
  words,
  entries,
  useOr,
  wrapOrParens = true,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const [caretPos, setCaretPos] = useState<number | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  const effectiveEntries = useMemo<BuiltinLexiconEntry[]>(() => {
    if (Array.isArray(entries) && entries.length > 0) return entries;
    return words.map((w) => ({ zh: [w], en: [], ja: [], ko: [] }));
  }, [entries, words]);

  const activeFrag = useMemo(() => {
    if (!focused || suppressed) return null;
    return extractActiveKeywordFragment(value, caretPos);
  }, [value, caretPos, focused, suppressed]);

  const { matchedLang, currentItems, zhItems, flatSuggestions } = useMemo(() => {
    if (!activeFrag) {
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: [] as SuggestChipItem[],
        zhItems: [] as SuggestChipItem[],
        flatSuggestions: [] as string[],
      };
    }

    const q = activeFrag.cleanQuery.toLowerCase();
    const qCompact = q.replace(/\s+/g, '');
    if (!q) {
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: [] as SuggestChipItem[],
        zhItems: [] as SuggestChipItem[],
        flatSuggestions: [] as string[],
      };
    }

    const beforeFrag = value.slice(0, activeFrag.start);
    const afterFrag = value.slice(activeFrag.end);
    const existingKeys = new Set(
      splitKeywordTokens(`${beforeFrag} ${afterFrag}`)
        .filter((t) => !isSearchOperatorToken(t))
        .map((t) => normalizeTokenKey(t)),
    );
    const isAlreadyInInput = (w: string) => {
      const k = normalizeTokenKey(w);
      return existingKeys.has(k) || existingKeys.has(k.replace(/\s+/g, ''));
    };

    // Detect query language across the 4 supported languages
    let detectedLang: TranslateLangCode = 'zh';
    if (RE_HANGUL.test(q)) {
      detectedLang = 'ko';
    } else if (RE_KANA.test(q)) {
      detectedLang = 'ja';
    } else if (RE_CJK.test(q)) {
      const hasZhMatch = effectiveEntries.some((entry) =>
        (entry.zh || []).some((w) => matchQueryScore(String(w || ''), q, qCompact) > 0),
      );
      if (hasZhMatch) {
        detectedLang = 'zh';
      } else {
        const hasJaMatch = effectiveEntries.some((entry) =>
          (entry.ja || []).some((w) => matchQueryScore(String(w || ''), q, qCompact) > 0),
        );
        detectedLang = hasJaMatch ? 'ja' : 'zh';
      }
    } else if (RE_LATIN.test(q)) {
      detectedLang = 'en';
    } else {
      // Digits / symbols only: prefer zh if matched, else en
      const hasZhMatch = effectiveEntries.some((entry) =>
        (entry.zh || []).some((w) => matchQueryScore(String(w || ''), q, qCompact) > 0),
      );
      detectedLang = hasZhMatch ? 'zh' : 'en';
    }

    if (detectedLang === 'zh') {
      const prefix: string[] = [];
      const contains: string[] = [];
      const seen = new Set<string>();
      for (const entry of effectiveEntries) {
        for (const raw of entry.zh || []) {
          const w = String(raw || '').trim();
          if (!w) continue;
          const key = w.toLowerCase();
          if (seen.has(key) || isAlreadyInInput(w)) continue;
          const score = matchQueryScore(w, q, qCompact);
          if (score === 0) continue;
          seen.add(key);
          if (score === 2) prefix.push(w);
          else contains.push(w);
        }
      }
      const ordered = [...prefix, ...contains];
      const chips: SuggestChipItem[] = ordered.map((word, idx) => ({
        word,
        lang: 'zh',
        globalIdx: idx,
      }));
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: chips,
        zhItems: [] as SuggestChipItem[],
        flatSuggestions: ordered,
      };
    }

    // Foreign language (en / ja / ko): show matched words in current language AND corresponding Chinese words
    interface MatchedEntry {
      entry: BuiltinLexiconEntry;
      bestScore: 1 | 2;
      prefixWords: string[];
      containsWords: string[];
    }
    const matchedEntries: MatchedEntry[] = [];
    for (const entry of effectiveEntries) {
      const list = entry[detectedLang] || [];
      const prefixWords: string[] = [];
      const containsWords: string[] = [];
      let bestScore: 0 | 1 | 2 = 0;
      for (const raw of list) {
        const w = String(raw || '').trim();
        if (!w) continue;
        const score = matchQueryScore(w, q, qCompact);
        if (score === 0) continue;
        if (score > bestScore) bestScore = score;
        if (score === 2) prefixWords.push(w);
        else containsWords.push(w);
      }
      if (bestScore > 0) {
        matchedEntries.push({
          entry,
          bestScore: bestScore as 1 | 2,
          prefixWords,
          containsWords,
        });
      }
    }

    // Order entries by best match score (prefix-matched entries first)
    matchedEntries.sort((a, b) => b.bestScore - a.bestScore);

    const seenKeys = new Set<string>();
    const foreignPrefixRaw: Array<{ word: string; zhHint: string }> = [];
    const foreignContainsRaw: Array<{ word: string; zhHint: string }> = [];
    const zhRaw: string[] = [];

    for (const m of matchedEntries) {
      const zhHint = String(m.entry.zh?.[0] || '').trim();
      for (const w of m.prefixWords) {
        const key = w.toLowerCase();
        if (seenKeys.has(key) || isAlreadyInInput(w)) continue;
        seenKeys.add(key);
        foreignPrefixRaw.push({ word: w, zhHint });
      }
      for (const w of m.containsWords) {
        const key = w.toLowerCase();
        if (seenKeys.has(key) || isAlreadyInInput(w)) continue;
        seenKeys.add(key);
        foreignContainsRaw.push({ word: w, zhHint });
      }
    }

    for (const m of matchedEntries) {
      for (const rawZh of m.entry.zh || []) {
        const zw = String(rawZh || '').trim();
        if (!zw) continue;
        const key = zw.toLowerCase();
        if (seenKeys.has(key) || isAlreadyInInput(zw)) continue;
        seenKeys.add(key);
        zhRaw.push(zw);
      }
    }

    const orderedForeign = [...foreignPrefixRaw, ...foreignContainsRaw];
    const currChips: SuggestChipItem[] = orderedForeign.map((item, idx) => ({
      word: item.word,
      lang: detectedLang,
      zhHint: item.zhHint || undefined,
      globalIdx: idx,
    }));
    const zhChips: SuggestChipItem[] = zhRaw.map((word, idx) => ({
      word,
      lang: 'zh',
      globalIdx: currChips.length + idx,
    }));

    return {
      matchedLang: detectedLang,
      currentItems: currChips,
      zhItems: zhChips,
      flatSuggestions: [...orderedForeign.map((i) => i.word), ...zhRaw],
    };
  }, [activeFrag, effectiveEntries, value]);

  const showDropdown = focused && !suppressed && Boolean(activeFrag) && flatSuggestions.length > 0;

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

  const renderChip = (item: SuggestChipItem) => {
    const highlighted = item.globalIdx === highlightIdx;
    return (
      <button
        key={`${item.lang}:${item.word}`}
        type="button"
        role="option"
        aria-selected={highlighted}
        title={item.zhHint && item.zhHint.toLowerCase() !== item.word.toLowerCase() ? `对应中文: ${item.zhHint}` : undefined}
        onMouseDown={(e) => {
          e.preventDefault();
          handlePickWord(item.word);
        }}
        className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
          highlighted
            ? 'bg-[#C96442] dark:bg-[#D97757] border-[#C96442] dark:border-[#D97757] text-white'
            : 'bg-stone-50 dark:bg-stone-900 border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-100 hover:border-[#C96442]/50 hover:text-[#C96442] dark:hover:text-[#D97757]'
        }`}
      >
        <Hash className="w-3 h-3 opacity-60 shrink-0" />
        <span>{item.word}</span>
        {item.zhHint && item.zhHint.toLowerCase() !== item.word.toLowerCase() && (
          <span
            className={`ml-1 text-[11px] font-normal ${
              highlighted ? 'text-white/80' : 'text-stone-400 dark:text-stone-500'
            }`}
          >
            · {item.zhHint}
          </span>
        )}
      </button>
    );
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
            setHighlightIdx((prev) => (prev + 1 >= flatSuggestions.length ? 0 : prev + 1));
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightIdx((prev) => (prev <= 0 ? flatSuggestions.length - 1 : prev - 1));
            return;
          }
          if (e.key === 'Enter' && highlightIdx >= 0 && highlightIdx < flatSuggestions.length) {
            e.preventDefault();
            handlePickWord(flatSuggestions[highlightIdx]);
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
            <span>
              {matchedLang === 'zh'
                ? '匹配词库'
                : `匹配词库 · ${TRANSLATE_LANG_LABEL[matchedLang]} + 中文`}
            </span>
            <span className="tabular-nums">{flatSuggestions.length} 项</span>
          </div>

          <div className="ui-scroll max-h-60 overflow-y-auto space-y-2.5">
            {matchedLang === 'zh' ? (
              <div className="flex flex-wrap gap-1.5">{currentItems.map(renderChip)}</div>
            ) : (
              <>
                {currentItems.length > 0 && (
                  <div className="space-y-1">
                    <div className="px-1 text-[11px] font-medium text-stone-400 dark:text-stone-500">
                      {TRANSLATE_LANG_LABEL[matchedLang]}
                    </div>
                    <div className="flex flex-wrap gap-1.5">{currentItems.map(renderChip)}</div>
                  </div>
                )}
                {zhItems.length > 0 && (
                  <div
                    className={`space-y-1 ${
                      currentItems.length > 0
                        ? 'pt-2 border-t border-stone-100 dark:border-stone-800'
                        : ''
                    }`}
                  >
                    <div className="px-1 text-[11px] font-medium text-stone-400 dark:text-stone-500">
                      中文
                    </div>
                    <div className="flex flex-wrap gap-1.5">{zhItems.map(renderChip)}</div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
