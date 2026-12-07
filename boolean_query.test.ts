import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileGalleryDlContentExpr,
  evalBooleanQueryAst,
  extractTgSearchQueries,
  parseBooleanQueryAst,
  splitQueryTermsPreserveQuotes,
} from './boolean_query.ts';

test('implicit OR vs cross_and parenthesized groups', () => {
  const simpleOr = parseBooleanQueryAst('黑丝 高跟', 'or');
  assert.ok(simpleOr);
  assert.equal(evalBooleanQueryAst('今天穿黑丝', simpleOr), true);
  assert.equal(evalBooleanQueryAst('只有普通照片', simpleOr), false);

  const crossAnd = parseBooleanQueryAst('((#黑丝 OR #blackpantyhose) (#高跟 OR #heels))', 'or');
  assert.ok(crossAnd);
  assert.equal(evalBooleanQueryAst('喜欢 #blackpantyhose 和 #heels', crossAnd), true);
  assert.equal(evalBooleanQueryAst('只有 #blackpantyhose', crossAnd), false);
});

test('explicit OR inside multi-term groups compiles cleanly', () => {
  const ast = parseBooleanQueryAst('((#黑丝 #高跟) OR (#blackpantyhose #heels))', 'and');
  assert.ok(ast);
  assert.equal(evalBooleanQueryAst('#黑丝 和 #高跟', ast), true);
  assert.equal(evalBooleanQueryAst('#黑丝 #heels', ast), false);
  const expr = compileGalleryDlContentExpr(ast);
  assert.equal(
    expr,
    '(("#黑丝" in (content or \'\').lower()) and ("#高跟" in (content or \'\').lower())) or (("#blackpantyhose" in (content or \'\').lower()) and ("#heels" in (content or \'\').lower()))'
      .length > 0
      ? `((("#黑丝" in (content or '').lower()) and ("#高跟" in (content or '').lower())) or (("#blackpantyhose" in (content or '').lower()) and ("#heels" in (content or '').lower())))`
      : '',
  );
});

test('unary negation (-) excludes unwanted terms even in OR mode', () => {
  const ast = parseBooleanQueryAst('黑丝 白丝 -男同 -"广告 推广"', 'or');
  assert.ok(ast);
  assert.equal(evalBooleanQueryAst('黑丝 展示', ast), true);
  assert.equal(evalBooleanQueryAst('黑丝 男同', ast), false);
  assert.equal(evalBooleanQueryAst('白丝 广告 推广', ast), false);
  assert.equal(evalBooleanQueryAst('只有普通内容', ast), false);

  const expr = compileGalleryDlContentExpr(ast);
  assert.match(expr, /not \("男同" in/);
  assert.match(expr, /not \("广告 推广" in/);

  const tgQueries = extractTgSearchQueries(ast);
  assert.deepEqual(tgQueries, ['黑丝', '白丝']);

  const posTerms = splitQueryTermsPreserveQuotes('黑丝 -男同 "doggy style"');
  assert.deepEqual(posTerms, ['黑丝', 'doggy style']);
});

test('only negated term works cleanly without throwing', () => {
  const ast = parseBooleanQueryAst('-spoiler', 'or');
  assert.ok(ast);
  assert.equal(evalBooleanQueryAst('', ast), true);
  assert.equal(evalBooleanQueryAst('safe photo', ast), true);
  assert.equal(evalBooleanQueryAst('contains spoiler here', ast), false);
});
