import type {
  CapturedLinkItem,
  SearchTab,
  TranslateLangCode,
  TranslateTermState,
  TranslatorState,
  XSearchFormState,
} from '../types/console';

export const TRANSLATE_LANGS: Array<{ code: TranslateLangCode; label: string }> = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: '英文' },
  { code: 'ja', label: '日文' },
  { code: 'ko', label: '韩文' },
];

export const TRANSLATE_LANG_LABEL: Record<TranslateLangCode, string> = {
  zh: '中文',
  en: '英文',
  ja: '日文',
  ko: '韩文',
};

export const LANG_FILTER_OPTIONS = [
  { value: 'lang:zh', label: '中文' },
  { value: 'lang:en', label: '英文' },
  { value: 'lang:ja', label: '日文' },
  { value: 'lang:ko', label: '韩文' },
];

export const SEARCH_TAB_LABELS: Record<SearchTab, string> = {
  top: '热门',
  live: '最新',
  media: '媒体',
  list: '列表',
};

export const CAPTURE_LIMIT_PRESETS: Array<{ label: string; value: string }> = [
  { label: '不限数量', value: '' },
  { label: '1-50', value: '1-50' },
  { label: '1-100', value: '1-100' },
  { label: '1-200', value: '1-200' },
  { label: '1-500', value: '1-500' },
];

export function parseCaptureLimitNumber(raw: string | number | undefined | null): number {
  const s = String(raw ?? '').trim();
  if (!s || s === '0') return 0;
  const rangeMatch = s.match(/^\d+\s*-\s*(\d+)$/);
  const num = rangeMatch ? Number(rangeMatch[1]) : Number(s);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

export function normalizeCaptureLimitPreset(raw: string | number | undefined | null): string {
  const n = parseCaptureLimitNumber(raw);
  if (n <= 0) return '';
  if (n === 50 || n === 100 || n === 200 || n === 500) return `1-${n}`;
  return String(raw ?? '').trim();
}

export function createInitialTranslatorState(): TranslatorState {
  return {
    open: false,
    loading: false,
    error: '',
    sourceSummary: '',
    lastSyncedSourceKey: '',
    sourceLang: 'zh',
    sourceLabel: '中文',
    scopeMode: 'include_source',
    multiStrategy: 'per_lang_or',
    selectedLangs: {},
    disabledTerms: {},
    editedTokens: {},
    selectedSynonyms: {},
    appliedForeignTokens: {},
    preservedOperators: [],
    terms: [],
    autoUnlockLangFilter: true,
    langConflictNotice: '',
    lastAppliedFormula: '',
  };
}

export function openExternalSafe(url: string): void {
  const cleaned = (url || '').trim();
  if (!/^https?:\/\//i.test(cleaned)) return;
  const isX = /^https?:\/\/([^/]+\.)?(x|twitter)\.com(\/|$)/i.test(cleaned);
  const anchor = document.createElement('a');
  anchor.href = cleaned;
  anchor.target = isX ? 'gdl_x_reuse' : '_blank';
  if (!isX) {
    anchor.rel = 'noopener noreferrer';
  }
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function normalizeAdjacentHashtags(raw: string): string {
  const s = String(raw || '');
  if (!s || !s.includes('#')) return s;
  let out = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      out += ch;
      continue;
    }
    if (!inQuotes && ch === '#' && i > 0 && !/[\s(]/.test(s[i - 1])) {
      out += ' #';
      continue;
    }
    out += ch;
  }
  return out;
}

export function splitKeywordTokens(raw: string): string[] {
  const trimmed = normalizeAdjacentHashtags((raw || '').trim());
  if (!trimmed) return [];
  const tokens: string[] = [];
  const re = /-?"[^"]*"|[^\s()]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(trimmed)) !== null) {
    const tok = m[0].trim();
    if (!tok) continue;
    const up = tok.toUpperCase();
    if (up === 'OR' || up === 'AND') continue;
    tokens.push(tok);
  }
  return tokens;
}

export function isSearchOperatorToken(tok: string): boolean {
  return /^(?:-?filter:|lang:|from:|to:|min_faves:|min_retweets:|min_replies:|since:|until:)/i.test(tok || '');
}

export function isNegatedKeywordToken(tok: string): boolean {
  const s = String(tok || '').trim();
  return s.startsWith('-') && s.length > 1 && !isSearchOperatorToken(s);
}

export function formatKeywordsAndOperators(terms: string[], ops: string[], useOr: boolean): string {
  const positives = terms.filter((t) => !isNegatedKeywordToken(t));
  const negatives = terms.filter((t) => isNegatedKeywordToken(t));

  let posExpr = '';
  if (positives.length === 1) {
    posExpr = positives[0];
  } else if (positives.length > 1) {
    posExpr = useOr ? `(${positives.join(' OR ')})` : positives.join(' ');
  }
  const termExpr = [posExpr, ...negatives].filter(Boolean).join(' ');
  if (!ops.length) return termExpr;
  return termExpr ? `${termExpr} ${ops.join(' ')}` : ops.join(' ');
}

export function hasNestedBooleanGroups(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  let depth = 0;
  let maxDepth = 0;
  let groupCount = 0;
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === '(') {
      depth += 1;
      groupCount += 1;
      if (depth > maxDepth) maxDepth = depth;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    }
  }
  return maxDepth > 1 || groupCount > 1;
}

export function reformatKeywordTokensByOrMode(rawValue: string, useOr: boolean): string | null {
  if (hasNestedBooleanGroups(rawValue)) return null;
  const allTokens = splitKeywordTokens(rawValue);
  const terms = allTokens.filter((t) => !isSearchOperatorToken(t));
  const ops = allTokens.filter((t) => isSearchOperatorToken(t));
  const positives = terms.filter((t) => !isNegatedKeywordToken(t));
  if (positives.length <= 1) return null;
  return formatKeywordsAndOperators(terms, ops, useOr);
}

export function formatTokenClient(rawText: string, hasHash?: boolean): string {
  const cleaned = String(rawText || '').trim().replace(/\s+/g, ' ').replace(/^"+|"+$/g, '').trim();
  if (!cleaned) return '';
  const isHash = typeof hasHash === 'boolean' ? hasHash : cleaned.charAt(0) === '#';
  if (isHash) {
    let body = cleaned.replace(/^#+/, '').trim();
    body = body.replace(/['’`]/g, '');
    body = body.replace(/[-–—.,!?;:/\\()\[\]{}"“”「」『』【】（）+&~·@#]+/g, ' ');
    const parts = body.split(/\s+/).filter(Boolean);
    const multi = parts.length > 1;
    const joined = parts
      .map((p) => {
        const sanitized = p.replace(/[^\w\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g, '');
        if (!sanitized) return '';
        return multi && /^[a-zA-Z]/.test(sanitized)
          ? sanitized.charAt(0).toUpperCase() + sanitized.slice(1)
          : sanitized;
      })
      .filter(Boolean)
      .join('');
    return joined ? `#${joined}` : '';
  }
  const kw = cleaned.replace(/^#+/, '').replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
  if (!kw) return '';
  return /\s+/.test(kw) ? `"${kw}"` : kw;
}

export function normalizeTokenKey(tok: string): string {
  return String(tok || '')
    .trim()
    .replace(/^"+|"+$/g, '')
    .replace(/^#+/, '')
    .toLowerCase();
}

export function isWordInQuery(query: string, word: string): boolean {
  const target = normalizeTokenKey(word);
  const hashTarget = normalizeTokenKey(formatTokenClient(word, true));
  if (!target && !hashTarget) return false;
  return splitKeywordTokens(query).some((t) => {
    if (isSearchOperatorToken(t)) return false;
    const k = normalizeTokenKey(t);
    return k === target || (Boolean(hashTarget) && k === hashTarget);
  });
}

export interface ToggleKeywordResult {
  nextQuery: string;
  action: 'added' | 'removed' | 'unchanged';
}

export function toggleKeywordInQueryWithMeta(
  currentQuery: string,
  rawWord: string,
  useOr: boolean,
  options?: { withHash?: boolean; wrapOrParens?: boolean },
): ToggleKeywordResult {
  const cleanWord = String(rawWord || '').trim().replace(/^#+/, '').trim();
  if (!cleanWord) return { nextQuery: currentQuery, action: 'unchanged' };
  const withHash = Boolean(options?.withHash);
  const wrapOrParens = options?.wrapOrParens !== false;
  const formattedTok = withHash
    ? formatTokenClient(cleanWord, true) || `#${cleanWord.replace(/\s+/g, '')}`
    : /\s+/.test(cleanWord)
      ? `"${cleanWord}"`
      : cleanWord;
  const targetKey = normalizeTokenKey(formattedTok);
  const rawKey = normalizeTokenKey(cleanWord);
  const hashKey = normalizeTokenKey(formatTokenClient(cleanWord, true));

  if (!hasNestedBooleanGroups(currentQuery)) {
    const allTokens = splitKeywordTokens(currentQuery);
    const terms = allTokens.filter((t) => !isSearchOperatorToken(t));
    const ops = allTokens.filter((t) => isSearchOperatorToken(t));
    const matchesTarget = (t: string) => {
      const k = normalizeTokenKey(t);
      return k === targetKey || k === rawKey || (Boolean(hashKey) && k === hashKey);
    };
    const exists = terms.some(matchesTarget);
    const nextTerms = exists
      ? terms.filter((t) => !matchesTarget(t))
      : [...terms, formattedTok];
    const action = exists ? 'removed' : 'added';

    if (wrapOrParens) {
      return {
        nextQuery: formatKeywordsAndOperators(nextTerms, ops, useOr),
        action,
      };
    }
    const positives = nextTerms.filter((t) => !isNegatedKeywordToken(t));
    const negatives = nextTerms.filter((t) => isNegatedKeywordToken(t));
    const posExpr =
      positives.length === 0
        ? ''
        : positives.length === 1
          ? positives[0]
          : useOr
            ? positives.join(' OR ')
            : positives.join(' ');
    const termExpr = [posExpr, ...negatives].filter(Boolean).join(' ');
    if (!ops.length) return { nextQuery: termExpr, action };
    return {
      nextQuery: termExpr ? `${termExpr} ${ops.join(' ')}` : ops.join(' '),
      action,
    };
  }

  const trimmed = currentQuery.trim();
  if (!trimmed) return { nextQuery: formattedTok, action: 'added' };
  return { nextQuery: `${trimmed} ${formattedTok}`, action: 'added' };
}

export function toggleKeywordInQuery(
  currentQuery: string,
  rawWord: string,
  useOr: boolean,
  options?: { withHash?: boolean; wrapOrParens?: boolean },
): string {
  return toggleKeywordInQueryWithMeta(currentQuery, rawWord, useOr, options).nextQuery;
}

export interface ActiveKeywordFragment {
  rawFragment: string;
  cleanQuery: string;
  start: number;
  end: number;
}

export function extractActiveKeywordFragment(value: string, caretPos?: number | null): ActiveKeywordFragment | null {
  const s = String(value || '');
  const end = typeof caretPos === 'number' && caretPos >= 0 && caretPos <= s.length ? caretPos : s.length;
  const before = s.slice(0, end);
  const match = before.match(/(#?[^\s()#]+)$/);
  if (!match) return null;
  const rawFragment = match[1];
  const cleanQuery = rawFragment.replace(/^#+/, '').trim();
  if (!cleanQuery || isSearchOperatorToken(cleanQuery)) return null;
  const upper = cleanQuery.toUpperCase();
  if (upper === 'OR' || upper === 'AND') return null;
  return {
    rawFragment,
    cleanQuery,
    start: end - rawFragment.length,
    end,
  };
}

export function applyAutocompleteSuggestion(
  value: string,
  frag: ActiveKeywordFragment,
  selectedWord: string,
  useOr: boolean,
  wrapOrParens = true,
): string {
  const cleanWord = String(selectedWord || '').trim().replace(/^#+/, '').trim();
  if (!cleanWord) return value;
  const inserted = formatTokenClient(cleanWord, true) || `#${cleanWord.replace(/\s+/g, '')}`;
  const prefix = value.slice(0, frag.start);
  const suffix = value.slice(frag.end);
  const needsLeadingSpace = prefix.length > 0 && !/[\s(]$/.test(prefix);
  const needsTrailingSpace = suffix.length > 0 && !/^[\s)]/.test(suffix);
  const rawNext = `${prefix}${needsLeadingSpace ? ' ' : ''}${inserted}${needsTrailingSpace ? ' ' : ''}${suffix}`.trim();

  if (!hasNestedBooleanGroups(rawNext)) {
    const allTokens = splitKeywordTokens(rawNext);
    const terms = allTokens.filter((t) => !isSearchOperatorToken(t));
    const ops = allTokens.filter((t) => isSearchOperatorToken(t));
    // Deduplicate case-insensitively while keeping order
    const dedupTerms: string[] = [];
    const seen = new Set<string>();
    for (const t of terms) {
      const k = normalizeTokenKey(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      dedupTerms.push(t);
    }
    if (wrapOrParens) {
      return formatKeywordsAndOperators(dedupTerms, ops, useOr);
    }
    const termExpr =
      dedupTerms.length === 0
        ? ''
        : dedupTerms.length === 1
          ? dedupTerms[0]
          : useOr
            ? dedupTerms.join(' OR ')
            : dedupTerms.join(' ');
    return ops.length ? (termExpr ? `${termExpr} ${ops.join(' ')}` : ops.join(' ')) : termExpr;
  }

  return rawNext;
}

export function getTermSelectionKey(termObj: TranslateTermState | undefined, idx: number): string {
  if (!termObj) return String(idx);
  return String(termObj.source_text || termObj.clean_query || idx).trim().toLowerCase();
}

export function isTermTranslateEnabled(st: TranslatorState, termIdx: number): boolean {
  const termObj = st.terms[termIdx];
  if (!termObj) return true;
  const key = getTermSelectionKey(termObj, termIdx);
  return !st.disabledTerms[key];
}

export function parseSynonymInputList(raw: string): string[] {
  const input = String(raw || '').trim();
  if (!input) return [];
  const unwrapped =
    input.startsWith('(') && input.endsWith(')') ? input.slice(1, -1).trim() : input;
  const segments = unwrapped.split(/(?:[,，;；|\n]+|\s+OR\s+)/i);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const subParts = trimmed.includes('#')
      ? trimmed
          .split(/(?<=.)(?=#)/)
          .map((p) => p.trim())
          .filter(Boolean)
      : [trimmed];
    for (const part of subParts) {
      const cleaned = part.replace(/^"+|"+$/g, '').replace(/\s+/g, ' ').trim();
      const norm = cleaned.replace(/^#+/, '').toLowerCase();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push(cleaned);
    }
  }
  return out;
}

export function collectAppliedForeignTokens(st: TranslatorState): Record<string, boolean> {
  const set: Record<string, boolean> = {};
  for (let i = 0; i < st.terms.length; i++) {
    if (!isTermTranslateEnabled(st, i)) continue;
    const tObj = st.terms[i];
    const srcLang = tObj.source_lang || st.sourceLang || 'zh';
    TRANSLATE_LANGS.forEach((l) => {
      const key = `${i}:${l.code}`;
      const synList = st.selectedSynonyms?.[key] || [];
      synList.forEach((syn) => {
        const sk = normalizeTokenKey(syn);
        if (sk) set[sk] = true;
      });
      const edited = st.editedTokens[key];
      if (edited) {
        parseSynonymInputList(edited).forEach((part) => {
          const ek = normalizeTokenKey(part);
          if (ek) set[ek] = true;
        });
      }
      if (l.code === srcLang) return;
      const tr = tObj.byLang?.[l.code];
      if (tr) {
        [
          tr.keyword_token,
          tr.text,
          tr.token,
          ...(tr.alternatives || []),
          ...(tr.alternative_tokens || []),
        ].forEach((cand) => {
          const k = normalizeTokenKey(cand || '');
          if (k) set[k] = true;
        });
      }
    });
  }
  return set;
}

export function extractTermsAndOperators(
  rawValue: string,
  st: TranslatorState | null,
  selectionRange?: { start: number | null; end: number | null },
): { terms: string[]; operators: string[]; fromSelection: boolean } {
  if (
    !st &&
    selectionRange &&
    typeof selectionRange.start === 'number' &&
    typeof selectionRange.end === 'number' &&
    selectionRange.end > selectionRange.start
  ) {
    const sel = rawValue.slice(selectionRange.start, selectionRange.end).trim();
    if (sel) {
      const selTokens = splitKeywordTokens(sel).filter((t) => !isSearchOperatorToken(t));
      if (selTokens.length) {
        return { terms: selTokens.slice(0, 5), operators: [], fromSelection: true };
      }
    }
  }

  const raw = (rawValue || '').trim();
  if (!raw) return { terms: [], operators: [], fromSelection: false };

  const foreignMap = st?.appliedForeignTokens || {};
  const allTokens = splitKeywordTokens(raw);
  const operators: string[] = [];
  const terms: string[] = [];
  const seen: Record<string, boolean> = {};
  allTokens.forEach((tok) => {
    if (isSearchOperatorToken(tok) || isNegatedKeywordToken(tok)) {
      operators.push(tok);
      return;
    }
    const normKey = tok.replace(/^"+|"+$/g, '').toLowerCase();
    const bareKey = normalizeTokenKey(tok);
    if (st && bareKey && foreignMap[bareKey]) return;
    if (normKey && !seen[normKey]) {
      seen[normKey] = true;
      terms.push(tok);
    }
  });
  return { terms: terms.slice(0, 5), operators, fromSelection: false };
}

export function getTranslatorTokens(
  st: TranslatorState,
  termIdx: number,
  langCode: TranslateLangCode,
): string[] {
  const editKey = `${termIdx}:${langCode}`;
  const termObj = st.terms[termIdx];
  const hasHash = Boolean(termObj?.has_hash);
  const out: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (raw: string) => {
    const tok = formatTokenClient(raw, hasHash);
    const k = normalizeTokenKey(tok);
    if (!tok || !k || seen.has(k)) return;
    seen.add(k);
    out.push(tok);
  };

  if (st.editedTokens[editKey]) {
    parseSynonymInputList(st.editedTokens[editKey]).forEach(pushUnique);
    return out;
  }

  if (!termObj) return out;
  if (langCode === termObj.source_lang) {
    const trSource = termObj.byLang?.[langCode];
    if (trSource && trSource.provider === 'custom' && trSource.ok) {
      pushUnique(trSource.keyword_token || trSource.text || termObj.clean_query);
    } else {
      pushUnique(termObj.source_text || termObj.keyword_token || termObj.clean_query);
    }
  } else {
    const trItem = termObj.byLang?.[langCode];
    if (trItem && trItem.ok) {
      if (hasHash) {
        pushUnique(trItem.keyword_token || trItem.token || trItem.text);
      } else {
        pushUnique(trItem.keyword_token || trItem.text || trItem.token);
      }
    }
  }

  const extraSyns = st.selectedSynonyms?.[editKey] || [];
  extraSyns.forEach(pushUnique);
  return out;
}

export function getTranslatorToken(st: TranslatorState, termIdx: number, langCode: TranslateLangCode): string {
  const toks = getTranslatorTokens(st, termIdx, langCode);
  return toks[0] || '';
}

export function getTranslatorDisplayText(st: TranslatorState, termIdx: number, langCode: TranslateLangCode): string {
  const tokens = getTranslatorTokens(st, termIdx, langCode);
  if (tokens.length > 0) {
    return tokens.map((t) => t.replace(/^"+|"+$/g, '').trim()).join(', ');
  }
  const termObj = st.terms[termIdx];
  if (!termObj) return '';
  const trItem = termObj.byLang?.[langCode];
  if (!trItem || !trItem.ok) return '';
  return String(trItem.text || trItem.keyword_token || trItem.token || '')
    .replace(/^"+|"+$/g, '')
    .trim();
}

export function getAvailableSynonymOptions(
  st: TranslatorState,
  termIdx: number,
  langCode: TranslateLangCode,
): Array<{ raw: string; token: string; active: boolean }> {
  const termObj = st.terms[termIdx];
  if (!termObj) return [];
  const editKey = `${termIdx}:${langCode}`;
  const hasHash = Boolean(termObj.has_hash);
  const trItem = termObj.byLang?.[langCode];
  const primaryTok = getTranslatorTokens(st, termIdx, langCode)[0] || '';
  const primaryKey = normalizeTokenKey(primaryTok);

  const selectedSet = new Set(
    (st.selectedSynonyms?.[editKey] || []).map((s) => normalizeTokenKey(s)),
  );
  if (st.editedTokens[editKey]) {
    parseSynonymInputList(st.editedTokens[editKey])
      .slice(1)
      .forEach((s) => selectedSet.add(normalizeTokenKey(s)));
  }

  const candidates = [
    ...(trItem?.alternatives || []),
    ...(st.selectedSynonyms?.[editKey] || []),
  ];
  const options: Array<{ raw: string; token: string; active: boolean }> = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const cleanRaw = String(cand || '').trim().replace(/^"+|"+$/g, '').trim();
    if (!cleanRaw) continue;
    const tok = formatTokenClient(cleanRaw, hasHash);
    const k = normalizeTokenKey(tok);
    if (!tok || !k || k === primaryKey || seen.has(k)) continue;
    seen.add(k);
    options.push({
      raw: cleanRaw,
      token: tok,
      active: selectedSet.has(k),
    });
  }
  return options;
}

export function getActiveLangsForTerm(st: TranslatorState, termIdx: number): TranslateLangCode[] {
  const termObj = st.terms[termIdx];
  const termSrc = termObj?.source_lang || st.sourceLang || 'zh';
  const scopeMode = st.scopeMode || 'include_source';
  const chosen = TRANSLATE_LANGS.filter((l) => Boolean(st.selectedLangs[l.code])).map((l) => l.code);
  if (scopeMode === 'include_source') {
    const out: TranslateLangCode[] = [termSrc];
    for (const code of chosen) {
      if (!out.includes(code)) out.push(code);
    }
    return out;
  }
  return chosen;
}

export function getActiveFormulaLangs(st: TranslatorState): TranslateLangCode[] {
  const scopeMode = st.scopeMode || 'include_source';
  const chosen = TRANSLATE_LANGS.filter((l) => Boolean(st.selectedLangs[l.code])).map((l) => l.code);
  if (scopeMode === 'foreign_only') {
    return chosen;
  }
  const out: TranslateLangCode[] = [];
  if (st.terms.length > 0) {
    for (let i = 0; i < st.terms.length; i++) {
      if (!isTermTranslateEnabled(st, i)) continue;
      const src = st.terms[i]?.source_lang || st.sourceLang || 'zh';
      if (!out.includes(src)) out.push(src);
    }
  }
  if (!out.length) {
    out.push(st.sourceLang || 'zh');
  }
  for (const code of chosen) {
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

export function buildTranslatedFormula(st: TranslatorState): string {
  if (!st.terms.length) return '';
  const langs = getActiveFormulaLangs(st);
  if (!langs.length) return '';

  const enabledIndices: number[] = [];
  const fixedMap: Record<number, string> = {};
  const fixedTokens: string[] = [];

  for (let ti = 0; ti < st.terms.length; ti++) {
    if (isTermTranslateEnabled(st, ti)) {
      enabledIndices.push(ti);
    } else {
      const tObj = st.terms[ti];
      const fTok = formatTokenClient(tObj.source_text || tObj.clean_query, Boolean(tObj.has_hash));
      fixedMap[ti] = fTok;
      if (fTok) fixedTokens.push(fTok);
    }
  }

  if (!enabledIndices.length) {
    return st.terms
      .map((t) => formatTokenClient(t.source_text || t.clean_query, Boolean(t.has_hash)))
      .filter(Boolean)
      .join(' ');
  }

  if (enabledIndices.length === 1) {
    const targetIdx = enabledIndices[0];
    const termLangs = getActiveLangsForTerm(st, targetIdx);
    if (!termLangs.length) return fixedTokens.join(' ');
    const list: string[] = [];
    const seen: Record<string, boolean> = {};
    termLangs.forEach((lc) => {
      getTranslatorTokens(st, targetIdx, lc).forEach((tok) => {
        const k = String(tok || '').replace(/^"+|"+$/g, '').toLowerCase();
        if (k && !seen[k]) {
          seen[k] = true;
          list.push(tok);
        }
      });
    });
    if (!list.length) return fixedTokens.join(' ');
    const trExpr = list.length === 1 ? list[0] : `(${list.join(' OR ')})`;
    if (!fixedTokens.length) return trExpr;
    const ordered: string[] = [];
    for (let oi = 0; oi < st.terms.length; oi++) {
      if (oi === targetIdx) ordered.push(trExpr);
      else if (fixedMap[oi]) ordered.push(fixedMap[oi]);
    }
    return ordered.length > 1 ? `(${ordered.join(' ')})` : ordered[0] || '';
  }

  if (st.multiStrategy === 'cross_and') {
    const conceptGroups: string[] = [];
    for (let ci = 0; ci < st.terms.length; ci++) {
      if (!isTermTranslateEnabled(st, ci)) {
        if (fixedMap[ci]) conceptGroups.push(fixedMap[ci]);
        continue;
      }
      const termLangs = getActiveLangsForTerm(st, ci);
      const variants: string[] = [];
      const vSeen: Record<string, boolean> = {};
      termLangs.forEach((lc) => {
        getTranslatorTokens(st, ci, lc).forEach((tk) => {
          const vk = String(tk || '').replace(/^"+|"+$/g, '').toLowerCase();
          if (vk && !vSeen[vk]) {
            vSeen[vk] = true;
            variants.push(tk);
          }
        });
      });
      if (variants.length === 1) conceptGroups.push(variants[0]);
      else if (variants.length > 1) conceptGroups.push(`(${variants.join(' OR ')})`);
    }
    if (!conceptGroups.length) return fixedTokens.join(' ');
    if (conceptGroups.length === 1) return conceptGroups[0];
    return `(${conceptGroups.join(' ')})`;
  }

  const langGroups: string[] = [];
  const gSeen: Record<string, boolean> = {};
  const scopeMode = st.scopeMode || 'include_source';
  const distinctSources = new Set(
    enabledIndices.map((eti) => st.terms[eti]?.source_lang || st.sourceLang || 'zh'),
  );
  const chosenLangs = TRANSLATE_LANGS.filter((l) => Boolean(st.selectedLangs[l.code])).map((l) => l.code);

  const pushGroupForLangs = (resolveLangForTerm: (eti: number) => TranslateLangCode) => {
    const partExprs: string[] = [];
    enabledIndices.forEach((eti) => {
      const toks = getTranslatorTokens(st, eti, resolveLangForTerm(eti));
      if (toks.length === 1) partExprs.push(toks[0]);
      else if (toks.length > 1) partExprs.push(`(${toks.join(' OR ')})`);
    });
    if (!partExprs.length) return;
    const sig = partExprs.join(' ').toLowerCase();
    if (!gSeen[sig]) {
      gSeen[sig] = true;
      langGroups.push(partExprs.length > 1 ? `(${partExprs.join(' ')})` : partExprs[0]);
    }
  };

  if (scopeMode === 'include_source' && distinctSources.size > 1) {
    // Mixed-source terms keep a coherent original-language bundle plus one bundle per chosen target language.
    pushGroupForLangs((eti) => st.terms[eti]?.source_lang || st.sourceLang || 'zh');
    chosenLangs.forEach((lc) => pushGroupForLangs(() => lc));
  } else {
    langs.forEach((lc) => pushGroupForLangs(() => lc));
  }

  if (!langGroups.length) return fixedTokens.join(' ');
  let translatedGroup = '';
  if (langGroups.length === 1) {
    const only = langGroups[0];
    translatedGroup = only.startsWith('(') && only.endsWith(')') ? only.slice(1, -1) : only;
  } else {
    translatedGroup = `(${langGroups.join(' OR ')})`;
  }
  if (!fixedTokens.length) return translatedGroup;
  return `(${[translatedGroup, ...fixedTokens].join(' ')})`;
}

export function buildLangQueryExpr(langs: string[]): string {
  const cleaned = langs.map((x) => x.trim()).filter(Boolean);
  if (!cleaned.length) return '';
  if (cleaned.length === 1) return cleaned[0];
  return `(${cleaned.join(' OR ')})`;
}

export function formatLangSummary(langs: string[]): string {
  const labels = langs
    .map((val) => LANG_FILTER_OPTIONS.find((o) => o.value === val)?.label || val)
    .filter(Boolean);
  return labels.length ? labels.join(' + ') : '不限语言';
}

export function buildSearchQueryParts(form: XSearchFormState): string {
  const parts: string[] = [];
  const kw = normalizeAdjacentHashtags(form.keyword.trim());
  const author = form.author.trim().replace(/^@+/, '');
  const lang = buildLangQueryExpr(form.langs);
  const media = form.mediaFilter.trim();
  const sinceVal = form.sinceDate.trim();
  const untilVal = form.untilDate.trim();
  const minFaves = parseInt(form.minFaves.trim(), 10);

  if (kw) parts.push(kw);
  if (author) parts.push(`from:${author}`);
  if (lang) parts.push(lang);
  if (media) parts.push(media);
  if (media === 'filter:images' && form.excludeVideos) {
    parts.push('-filter:videos');
  }
  if (sinceVal && !/\bsince:/i.test(kw)) parts.push(`since:${sinceVal}`);
  if (untilVal && !/\buntil:/i.test(kw)) parts.push(`until:${untilVal}`);
  if (Number.isFinite(minFaves) && minFaves > 0 && !/\bmin_faves:/i.test(kw)) {
    parts.push(`min_faves:${minFaves}`);
  }
  if (form.repliesMode === 'false') parts.push('-filter:replies');
  if (form.retweetsMode === 'false') parts.push('-filter:nativeretweets');
  return parts.join(' ').trim();
}

export function buildSearchUrl(form: XSearchFormState): string {
  const q = buildSearchQueryParts(form);
  if (!q) return '';
  return `https://x.com/search?q=${encodeURIComponent(q)}&f=${form.searchTab}`;
}

export function extractLinksFromText(text: string): CapturedLinkItem[] {
  if (!text) return [];
  const found: CapturedLinkItem[] = [];
  const seen = new Set<string>();
  const seenTweetIds = new Set<string>();

  const tgRegex = /https?:\/\/(?:t\.me|telegram\.me)\/[^\s"'<>]+/gi;
  let match: RegExpExecArray | null;
  while ((match = tgRegex.exec(text)) !== null) {
    const cleanTg = match[0].replace(/[),.;]+$/, '');
    if (!seen.has(cleanTg)) {
      seen.add(cleanTg);
      found.push({
        url: cleanTg,
        platform: 'telegram',
        label: cleanTg.replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, 't.me/'),
      });
    }
  }

  const urlRegex = /https?:\/\/(?:x\.com|twitter\.com)\/[^\s"'<>]+/gi;
  while ((match = urlRegex.exec(text)) !== null) {
    const cleanUrl = match[0].replace(/[),.;]+$/, '');
    if (!seen.has(cleanUrl)) {
      seen.add(cleanUrl);
      found.push({
        url: cleanUrl,
        platform: 'x',
        label: cleanUrl.replace(/^https?:\/\/(x|twitter)\.com\//i, ''),
      });
      const statusMatch = cleanUrl.match(/\/status\/(\d{15,20})/);
      if (statusMatch) seenTweetIds.add(statusMatch[1]);
    }
  }

  const idRegex = /(?:^|[\\\/_\s])(\d{15,20})(?:[._\s]|$)/g;
  while ((match = idRegex.exec(text)) !== null) {
    const tid = match[1];
    if (seenTweetIds.has(tid)) continue;
    const tweetUrl = `https://x.com/i/web/status/${tid}`;
    if (!seen.has(tweetUrl)) {
      seen.add(tweetUrl);
      seenTweetIds.add(tid);
      found.push({ url: tweetUrl, platform: 'x', label: `推文 #${tid}` });
    }
  }
  return found;
}

export function parseTgTagsList(raw: string): string[] {
  let unwrapped = (raw || '').trim();
  if (unwrapped.startsWith('(') && unwrapped.endsWith(')')) {
    unwrapped = unwrapped.slice(1, -1);
  }
  const matches = unwrapped.match(/"[^"]*"|[^\s,，]+/g) || [];
  return matches
    .map((s) => s.replace(/^"+|"+$/g, '').trim())
    .filter((s) => s && s.toUpperCase() !== 'OR' && s.toUpperCase() !== 'AND');
}

export function getAllChatsScopeLabel(typeFilter: 'all' | 'group' | 'channel'): string {
  if (typeFilter === 'group') return '全部群组';
  if (typeFilter === 'channel') return '全部频道';
  return '全部对话';
}

export function extractTweetIdFromText(text?: string): string {
  const s = String(text || '');
  if (!s) return '';
  if (/^\s*tg:/i.test(s)) return '';
  const statusMatch = s.match(/\/status\/(\d{15,20})/);
  if (statusMatch) return statusMatch[1];
  const xPrefixMatch = s.match(/\bx:(\d{15,20})(?:_\d+)?\b/i);
  if (xPrefixMatch) return xPrefixMatch[1];
  const idMatch = s.match(/(?:^|[^0-9])(\d{15,20})(?:[^0-9]|$)/);
  return idMatch ? idMatch[1] : '';
}

export function resolveRecordJumpUrl(opts: {
  url?: string;
  sourceUrl?: string;
  platformId?: string;
  filename?: string;
  tweetId?: string;
  author?: string;
}): string {
  for (const candidate of [opts.sourceUrl, opts.url]) {
    const trimmed = String(candidate || '').trim();
    if (/^https?:\/\/\S+/i.test(trimmed)) return trimmed;
  }
  const cleanTweetId = String(opts.tweetId || '').trim();
  const tid =
    (/^\d{15,20}$/.test(cleanTweetId) ? cleanTweetId : '') ||
    extractTweetIdFromText(opts.platformId) ||
    extractTweetIdFromText(opts.filename);
  if (tid) {
    const cleanAuthor = String(opts.author || '')
      .trim()
      .replace(/^@+/, '')
      .replace(/[^a-zA-Z0-9_]/g, '');
    return cleanAuthor
      ? `https://x.com/${cleanAuthor}/status/${tid}`
      : `https://x.com/i/web/status/${tid}`;
  }
  return '';
}
