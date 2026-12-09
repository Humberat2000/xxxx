import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  words: string[];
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
  const optionRefs = useRef<Map<number, HTMLElement>>(new Map());
  const [focused, setFocused] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const [caretPos, setCaretPos] = useState<number | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  useEffect(() => {
    if (highlightIdx < 0) return;
    const el = optionRefs.current.get(highlightIdx);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx]);

  const effectiveEntries = useMemo<BuiltinLexiconEntry[]>(() => {
    if (Array.isArray(entries) && entries.length > 0) return entries;
    return words.map((w) => ({ zh: [w], en: [], ja: [], ko: [] }));
  }, [entries, words]);

  const activeFrag = useMemo(() => {
    if (!focused || suppressed) return null;
    return extractActiveKeywordFragment(value, caretPos);
  }, [value, caretPos, focused, suppressed]);

  const { matchedLang, currentItems, flatSuggestions } = useMemo(() => {
    if (!activeFrag) {
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: [] as SuggestChipItem[],
        flatSuggestions: [] as string[],
      };
    }

    const q = activeFrag.cleanQuery.toLowerCase();
    const qCompact = q.replace(/\s+/g, '');
    if (!q) {
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: [] as SuggestChipItem[],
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
        words: [word],
        lang: 'zh',
        globalIdx: idx,
      }));
      return {
        matchedLang: 'zh' as TranslateLangCode,
        currentItems: chips,
        flatSuggestions: ordered,
      };
    }

    // Foreign language (en / ja / ko): show unified matched words with corresponding Chinese displayed in front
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
    const groupedPrefix: Array<{ groupKey: string; zhHint: string; words: string[] }> = [];
    const groupedContains: Array<{ groupKey: string; zhHint: string; words: string[] }> = [];
    const groupByKey = new Map<string, { groupKey: string; zhHint: string; words: string[] }>();

    for (let mIdx = 0; mIdx < matchedEntries.length; mIdx += 1) {
      const m = matchedEntries[mIdx];
      const zhHint = String(m.entry.zh?.[0] || '').trim();
      const groupKey = zhHint ? `zh:${zhHint.toLowerCase()}` : `entry:${mIdx}`;

      const entryWords: string[] = [];
      for (const w of [...m.prefixWords, ...m.containsWords]) {
        const key = w.toLowerCase();
        if (seenKeys.has(key) || isAlreadyInInput(w)) continue;
        seenKeys.add(key);
        entryWords.push(w);
      }
      if (entryWords.length === 0) continue;

      const existingGroup = groupByKey.get(groupKey);
      if (existingGroup) {
        existingGroup.words.push(...entryWords);
      } else {
        const grp = { groupKey, zhHint, words: entryWords };
        groupByKey.set(groupKey, grp);
        if (m.bestScore === 2) groupedPrefix.push(grp);
        else groupedContains.push(grp);
      }
    }

    const orderedGroups = [...groupedPrefix, ...groupedContains];
    const currChips: SuggestChipItem[] = orderedGroups.map((grp, idx) => ({
      words: grp.words,
      lang: detectedLang,
      zhHint: grp.zhHint || undefined,
      globalIdx: idx,
    }));

    return {
      matchedLang: detectedLang,
      currentItems: currChips,
      flatSuggestions: currChips.map((c) => c.words[0]),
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
    const primaryWord = item.words[0] || '';
    const hasZhPrefix = Boolean(
      item.zhHint &&
        (item.words.length > 1 || item.zhHint.toLowerCase() !== primaryWord.toLowerCase()),
    );

    if (item.words.length > 1) {
      return (
        <div
          key={`${item.lang}:${item.zhHint || primaryWord}`}
          ref={(el) => {
            if (el) optionRefs.current.set(item.globalIdx, el);
            else optionRefs.current.delete(item.globalIdx);
          }}
          role="option"
          aria-selected={highlighted}
          className={`inline-flex flex-wrap items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
            highlighted
              ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950'
              : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-600'
          }`}
        >
          <button
            type="button"
            title={hasZhPrefix ? `${item.zhHint} · 点击填入 ${primaryWord}` : undefined}
            onMouseDown={(e) => {
              e.preventDefault();
              handlePickWord(primaryWord);
            }}
            className={`inline-flex items-center gap-0.5 cursor-pointer ${
              highlighted ? 'text-white dark:text-zinc-950' : 'hover:text-zinc-950 dark:hover:text-white'
            }`}
          >
            <Hash className="w-3 h-3 opacity-60 shrink-0" />
            {hasZhPrefix ? <span>{item.zhHint}</span> : <span>{primaryWord}</span>}
          </button>
          <span
            className={`text-[11px] font-normal ${
              highlighted ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            ·
          </span>
          {item.words.map((w, idx) => (
            <React.Fragment key={w}>
              {idx > 0 && (
                <span
                  className={`text-[11px] font-normal ${
                    highlighted ? 'text-white/60 dark:text-zinc-950/50' : 'text-zinc-300 dark:text-zinc-600'
                  }`}
                >
                  /
                </span>
              )}
              <button
                type="button"
                title={`点击填入 ${w}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handlePickWord(w);
                }}
                className={`text-[11px] font-normal cursor-pointer transition-colors ${
                  highlighted
                    ? 'text-white/90 dark:text-zinc-950/85 hover:underline'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:underline'
                }`}
              >
                {w}
              </button>
            </React.Fragment>
          ))}
        </div>
      );
    }

    return (
      <button
        key={`${item.lang}:${primaryWord}`}
        ref={(el) => {
          if (el) optionRefs.current.set(item.globalIdx, el);
          else optionRefs.current.delete(item.globalIdx);
        }}
        type="button"
        role="option"
        aria-selected={highlighted}
        title={hasZhPrefix ? `${item.zhHint} · 点击填入 ${primaryWord}` : undefined}
        onMouseDown={(e) => {
          e.preventDefault();
          handlePickWord(primaryWord);
        }}
        className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
          highlighted
            ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-950'
            : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-600'
        }`}
      >
        <Hash className="w-3 h-3 opacity-60 shrink-0" />
        {hasZhPrefix ? (
          <>
            <span>{item.zhHint}</span>
            <span
              className={`ml-1 text-[11px] font-normal ${
                highlighted ? 'text-white/75 dark:text-zinc-950/70' : 'text-zinc-400 dark:text-zinc-500'
              }`}
            >
              · {primaryWord}
            </span>
          </>
        ) : (
          <span>{primaryWord}</span>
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
          setSuppressed(false);
          setCaretPos(e.target.selectionStart);
        }}
        onBlur={() => {
          setFocused(false);
          setHighlightIdx(-1);
        }}
        onClick={(e) => {
          setFocused(true);
          setSuppressed(false);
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
          className="ui-pop absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-xl p-3 space-y-2"
        >
          <div className="flex items-center justify-between px-1 text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              {matchedLang === 'zh'
                ? '匹配词库'
                : `匹配词库 · ${TRANSLATE_LANG_LABEL[matchedLang]}`}
            </span>
            <span className="tabular-nums">{flatSuggestions.length} 项</span>
          </div>

          <div className="ui-scroll max-h-60 overflow-y-auto">
            <div className="flex flex-wrap gap-1.5">{currentItems.map(renderChip)}</div>
          </div>
        </div>
      )}
    </div>
  );
};
