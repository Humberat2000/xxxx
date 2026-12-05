from typing import Any, Dict, List, Optional, Tuple


def tokenize_boolean_query(raw_input: Optional[str]) -> List[Tuple[str, str]]:
    s = (raw_input or "").strip()
    if not s:
        return []
    tokens: List[Tuple[str, str]] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch.isspace() or ch in (",", "，"):
            i += 1
            continue
        if ch == "(":
            tokens.append(("LPAREN", "("))
            i += 1
            continue
        if ch == ")":
            tokens.append(("RPAREN", ")"))
            i += 1
            continue
        if ch == '"':
            j = i + 1
            while j < n and s[j] != '"':
                j += 1
            val = s[i + 1 : j].strip()
            if val:
                tokens.append(("TERM", val))
            i = j + 1 if j < n else n
            continue
        j = i
        while (
            j < n
            and (not s[j].isspace())
            and s[j] not in (",", "，", "(", ")", '"')
            and not (j > i and s[j] == "#")
        ):
            j += 1
        word = s[i:j].strip()
        if word:
            up = word.upper()
            if up == "OR":
                tokens.append(("OR", "OR"))
            elif up == "AND":
                tokens.append(("AND", "AND"))
            else:
                tokens.append(("TERM", word))
        i = j
    return tokens


def parse_boolean_query_ast(raw_input: Optional[str], default_logic: str = "and") -> Optional[Dict[str, Any]]:
    tokens = tokenize_boolean_query(raw_input)
    if not tokens:
        return None
    has_explicit_or = any(k == "OR" for k, _ in tokens)
    lparen_count = sum(1 for k, _ in tokens if k == "LPAREN")
    implicit_op = "or" if (default_logic == "or" and not has_explicit_or and lparen_count <= 1) else "and"
    pos = 0
    n = len(tokens)

    def make_group(kind: str, items: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        flat: List[Dict[str, Any]] = []
        for it in items:
            if not it:
                continue
            if it["type"] == kind:
                flat.extend(it["children"])
            else:
                flat.append(it)
        if not flat:
            return None
        if len(flat) == 1:
            return flat[0]
        return {"type": kind, "children": flat}

    def pos_inc():
        nonlocal pos
        pos += 1

    def parse_expr() -> Optional[Dict[str, Any]]:
        return parse_or()

    def parse_or() -> Optional[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        first = parse_and()
        if first:
            items.append(first)
        while pos < n and tokens[pos][0] == "OR":
            pos_inc()
            nxt = parse_and()
            if nxt:
                items.append(nxt)
        return make_group("or", items)

    def parse_and() -> Optional[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        explicit_and = False
        first = parse_primary()
        if first:
            items.append(first)
        while pos < n:
            tok_kind = tokens[pos][0]
            if tok_kind in ("OR", "RPAREN"):
                break
            if tok_kind == "AND":
                explicit_and = True
                pos_inc()
                nxt = parse_primary()
                if nxt:
                    items.append(nxt)
                continue
            nxt = parse_primary()
            if nxt:
                items.append(nxt)
            else:
                break
        group_kind = "and" if explicit_and else implicit_op
        return make_group(group_kind, items)

    def parse_primary() -> Optional[Dict[str, Any]]:
        nonlocal pos
        if pos >= n:
            return None
        kind, val = tokens[pos]
        if kind == "LPAREN":
            pos += 1
            inner = parse_expr()
            if pos < n and tokens[pos][0] == "RPAREN":
                pos += 1
            return inner
        if kind == "TERM":
            pos += 1
            return {"type": "term", "value": val}
        if kind == "RPAREN":
            return None
        pos += 1
        return None

    top_parts: List[Dict[str, Any]] = []
    while pos < n:
        if tokens[pos][0] == "RPAREN":
            pos += 1
            continue
        sub = parse_expr()
        if sub:
            top_parts.append(sub)
        else:
            pos += 1
    return make_group(implicit_op, top_parts)


def compile_gallery_dl_content_expr(node: Optional[Dict[str, Any]]) -> str:
    if not node:
        return ""
    ntype = node.get("type")
    if ntype == "term":
        val = str(node.get("value") or "").lower()
        return f"({repr(val)} in (content or '').lower())" if val else ""
    children = [compile_gallery_dl_content_expr(c) for c in (node.get("children") or [])]
    children = [c for c in children if c]
    if not children:
        return ""
    if len(children) == 1:
        return children[0]
    joiner = " or " if ntype == "or" else " and "
    return f"({joiner.join(children)})"


def extract_tg_search_queries(node: Optional[Dict[str, Any]], max_queries: int = 8) -> List[str]:
    if not node:
        return []

    def expand(cur: Dict[str, Any]) -> List[List[str]]:
        ctype = cur.get("type")
        if ctype == "term":
            v = str(cur.get("value") or "").strip()
            return [[v]] if v else []
        children = cur.get("children") or []
        if ctype == "or":
            out: List[List[str]] = []
            for ch in children:
                out.extend(expand(ch))
            return out
        child_groups = [expand(ch) for ch in children]
        child_groups = [cg for cg in child_groups if cg]
        if not child_groups:
            return []
        acc: List[List[str]] = [[]]
        overflowed = False
        for cg in child_groups:
            if len(acc) * len(cg) <= max_queries:
                acc = [a + b for a in acc for b in cg]
            else:
                overflowed = True
                break
        if overflowed:
            best = min(child_groups, key=len)
            if len(best) <= max_queries:
                return best
            return best[:max_queries]
        return acc

    raw_groups = expand(node)
    queries: List[str] = []
    seen = set()
    for grp in raw_groups:
        parts = []
        for t in grp:
            clean_t = t.strip()
            if clean_t and clean_t not in parts:
                parts.append(clean_t)
        q = " ".join(parts).strip()
        if q and q.lower() not in seen:
            seen.add(q.lower())
            queries.append(q)
    return queries


def eval_boolean_query_ast(text: str, node: Optional[Dict[str, Any]]) -> bool:
    if not node:
        return True
    norm = (text or "").lower()
    if not norm:
        return False

    def walk(cur: Dict[str, Any]) -> bool:
        ctype = cur.get("type")
        if ctype == "term":
            v = str(cur.get("value") or "").lower()
            return (v in norm) if v else True
        children = cur.get("children") or []
        if not children:
            return True
        if ctype == "or":
            return any(walk(c) for c in children)
        return all(walk(c) for c in children)

    return walk(node)


def split_query_terms_preserve_quotes(raw_input: Optional[str]) -> List[str]:
    tokens = tokenize_boolean_query(raw_input)
    return [val for kind, val in tokens if kind == "TERM" and val]


def parse_tg_tags(raw_input: Optional[str]) -> List[str]:
    return split_query_terms_preserve_quotes(raw_input)


def matches_tg_tags(text: str, tags: List[str], logic: str) -> bool:
    if not tags:
        return True
    norm = (text or "").lower()
    if not norm:
        return False
    if logic == "or":
        return any(t.lower() in norm for t in tags)
    return all(t.lower() in norm for t in tags)
