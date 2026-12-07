export type BooleanQueryNode =
  | { type: 'term'; value: string }
  | { type: 'not'; child: BooleanQueryNode }
  | { type: 'and' | 'or'; children: BooleanQueryNode[] };

export interface BooleanToken {
  kind: 'LPAREN' | 'RPAREN' | 'OR' | 'AND' | 'NOT' | 'TERM';
  value: string;
}

export function tokenizeBooleanQuery(rawInput: string | undefined): BooleanToken[] {
  const s = (rawInput || '').trim();
  if (!s) return [];
  const tokens: BooleanToken[] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (/\s/.test(ch) || ch === ',' || ch === '，') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', value: '(' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', value: ')' });
      i += 1;
      continue;
    }
    if (
      ch === '-' &&
      i + 1 < n &&
      !/[\s,，)]/.test(s[i + 1])
    ) {
      // Treat -filter:... / -from:... style X operators as a single token if ever passed,
      // otherwise emit unary NOT prefix before quoted phrase, parenthesized group, or term.
      const rest = s.slice(i + 1);
      if (/^(?:filter:|lang:|from:|to:|min_faves:|min_retweets:|min_replies:|since:|until:)/i.test(rest)) {
        // read as regular TERM below
      } else {
        tokens.push({ kind: 'NOT', value: '-' });
        i += 1;
        continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && s[j] !== '"') j += 1;
      const val = s.slice(i + 1, j).trim();
      if (val) tokens.push({ kind: 'TERM', value: val });
      i = j < n ? j + 1 : n;
      continue;
    }
    let j = i;
    while (
      j < n &&
      !/\s/.test(s[j]) &&
      s[j] !== ',' &&
      s[j] !== '，' &&
      s[j] !== '(' &&
      s[j] !== ')' &&
      s[j] !== '"' &&
      !(j > i && s[j] === '#')
    ) {
      j += 1;
    }
    const word = s.slice(i, j).trim();
    if (word) {
      const up = word.toUpperCase();
      if (word === 'OR' || up === 'OR') tokens.push({ kind: 'OR', value: 'OR' });
      else if (word === 'AND' || up === 'AND') tokens.push({ kind: 'AND', value: 'AND' });
      else if (word === 'NOT') tokens.push({ kind: 'NOT', value: 'NOT' });
      else tokens.push({ kind: 'TERM', value: word });
    }
    i = j;
  }
  return tokens;
}

export function parseBooleanQueryAst(
  rawInput: string | undefined,
  defaultLogic: 'and' | 'or' = 'and',
): BooleanQueryNode | null {
  const tokens = tokenizeBooleanQuery(rawInput);
  if (!tokens.length) return null;
  const hasExplicitOr = tokens.some((t) => t.kind === 'OR');
  const lparenCount = tokens.filter((t) => t.kind === 'LPAREN').length;
  const implicitOp: 'and' | 'or' =
    defaultLogic === 'or' && !hasExplicitOr && lparenCount <= 1 ? 'or' : 'and';
  let pos = 0;

  const makeGroup = (kind: 'and' | 'or', items: Array<BooleanQueryNode | null>): BooleanQueryNode | null => {
    const valid = items.filter((it): it is BooleanQueryNode => Boolean(it));
    if (!valid.length) return null;

    if (kind === 'or') {
      const positives: BooleanQueryNode[] = [];
      const negatives: BooleanQueryNode[] = [];
      for (const it of valid) {
        if (it.type === 'not') negatives.push(it);
        else if (it.type === 'or') positives.push(...it.children);
        else positives.push(it);
      }
      if (negatives.length > 0 && positives.length > 0) {
        const posNode: BooleanQueryNode =
          positives.length === 1 ? positives[0] : { type: 'or', children: positives };
        return { type: 'and', children: [posNode, ...negatives] };
      }
      if (negatives.length > 0 && positives.length === 0) {
        return negatives.length === 1 ? negatives[0] : { type: 'and', children: negatives };
      }
      return positives.length === 1 ? positives[0] : { type: 'or', children: positives };
    }

    const flat: BooleanQueryNode[] = [];
    for (const it of valid) {
      if (it.type === 'and') flat.push(...it.children);
      else flat.push(it);
    }
    if (!flat.length) return null;
    if (flat.length === 1) return flat[0];
    return { type: 'and', children: flat };
  };

  const parsePrimary = (): BooleanQueryNode | null => {
    if (pos >= tokens.length) return null;
    const tok = tokens[pos];
    if (tok.kind === 'NOT') {
      pos += 1;
      const inner = parsePrimary();
      return inner ? { type: 'not', child: inner } : null;
    }
    if (tok.kind === 'LPAREN') {
      pos += 1;
      const inner = parseOr();
      if (pos < tokens.length && tokens[pos].kind === 'RPAREN') pos += 1;
      return inner;
    }
    if (tok.kind === 'TERM') {
      pos += 1;
      return { type: 'term', value: tok.value };
    }
    if (tok.kind === 'RPAREN') return null;
    pos += 1;
    return null;
  };

  const parseAnd = (): BooleanQueryNode | null => {
    const items: Array<BooleanQueryNode | null> = [];
    let explicitAnd = false;
    items.push(parsePrimary());
    while (pos < tokens.length) {
      const k = tokens[pos].kind;
      if (k === 'OR' || k === 'RPAREN') break;
      if (k === 'AND') {
        explicitAnd = true;
        pos += 1;
        items.push(parsePrimary());
        continue;
      }
      const nxt = parsePrimary();
      if (nxt) items.push(nxt);
      else break;
    }
    return makeGroup(explicitAnd ? 'and' : implicitOp, items);
  };

  const parseOr = (): BooleanQueryNode | null => {
    const items: Array<BooleanQueryNode | null> = [];
    items.push(parseAnd());
    while (pos < tokens.length && tokens[pos].kind === 'OR') {
      pos += 1;
      items.push(parseAnd());
    }
    return makeGroup('or', items);
  };

  const top: Array<BooleanQueryNode | null> = [];
  while (pos < tokens.length) {
    if (tokens[pos].kind === 'RPAREN') {
      pos += 1;
      continue;
    }
    const sub = parseOr();
    if (sub) top.push(sub);
    else pos += 1;
  }
  return makeGroup(implicitOp, top);
}

export function compileGalleryDlContentExpr(node: BooleanQueryNode | null): string {
  if (!node) return '';
  if (node.type === 'term') {
    const v = node.value.toLowerCase();
    return v ? `(${JSON.stringify(v)} in (content or '').lower())` : '';
  }
  if (node.type === 'not') {
    const inner = compileGalleryDlContentExpr(node.child);
    return inner ? `(not ${inner})` : '';
  }
  const parts = node.children.map((c) => compileGalleryDlContentExpr(c)).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return `(${parts.join(node.type === 'or' ? ' or ' : ' and ')})`;
}

export function extractTgSearchQueries(node: BooleanQueryNode | null, maxQueries = 8): string[] {
  if (!node) return [];
  const expand = (cur: BooleanQueryNode): string[][] => {
    if (cur.type === 'not') {
      return [];
    }
    if (cur.type === 'term') {
      const v = cur.value.trim();
      return v ? [[v]] : [];
    }
    if (cur.type === 'or') {
      const out: string[][] = [];
      for (const ch of cur.children) out.push(...expand(ch));
      return out;
    }
    const childGroups = cur.children
      .filter((ch) => ch.type !== 'not')
      .map((ch) => expand(ch))
      .filter((g) => g.length > 0);
    if (!childGroups.length) return [];
    let acc: string[][] = [[]];
    let overflowed = false;
    for (const cg of childGroups) {
      if (acc.length * cg.length <= maxQueries) {
        const next: string[][] = [];
        for (const a of acc) {
          for (const b of cg) next.push([...a, ...b]);
        }
        acc = next;
      } else {
        overflowed = true;
        break;
      }
    }
    if (overflowed) {
      let best = childGroups[0];
      for (const cg of childGroups) {
        if (cg.length < best.length) best = cg;
      }
      return best.slice(0, maxQueries);
    }
    return acc;
  };

  const rawGroups = expand(node);
  const queries: string[] = [];
  const seen = new Set<string>();
  for (const grp of rawGroups) {
    const parts: string[] = [];
    for (const t of grp) {
      const cleanT = t.trim();
      if (cleanT && !parts.includes(cleanT)) parts.push(cleanT);
    }
    const q = parts.join(' ').trim();
    if (q && !seen.has(q.toLowerCase())) {
      seen.add(q.toLowerCase());
      queries.push(q);
    }
  }
  return queries;
}

export function evalBooleanQueryAst(text: string, node: BooleanQueryNode | null): boolean {
  if (!node) return true;
  const norm = (text || '').toLowerCase();
  const walk = (cur: BooleanQueryNode): boolean => {
    if (cur.type === 'term') {
      const v = cur.value.toLowerCase();
      return v ? norm.includes(v) : true;
    }
    if (cur.type === 'not') {
      return !walk(cur.child);
    }
    if (cur.type === 'or') return cur.children.some((c) => walk(c));
    return cur.children.every((c) => walk(c));
  };
  return walk(node);
}

export function splitQueryTermsPreserveQuotes(rawInput: string | undefined): string[] {
  const tokens = tokenizeBooleanQuery(rawInput);
  const out: string[] = [];
  let skipNext = false;
  for (const tok of tokens) {
    if (tok.kind === 'NOT') {
      skipNext = true;
      continue;
    }
    if (skipNext) {
      if (tok.kind === 'TERM') {
        skipNext = false;
        continue;
      }
      if (tok.kind === 'LPAREN') {
        // Wait until matching paren closes? Keep simple: reset on non-term
        skipNext = false;
        continue;
      }
      skipNext = false;
    }
    if (tok.kind === 'TERM' && tok.value) {
      out.push(tok.value);
    }
  }
  return out;
}
