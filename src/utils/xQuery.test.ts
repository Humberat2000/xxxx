import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranslatedFormula,
  createInitialTranslatorState,
  extractTermsAndOperators,
  formatKeywordsAndOperators,
  hasNestedBooleanGroups,
  reformatKeywordTokensByOrMode,
  splitKeywordTokens,
  toggleKeywordInQuery,
  toggleKeywordInQueryWithMeta,
} from './xQuery';

test('hasNestedBooleanGroups ignores parentheses inside quoted phrases', () => {
  assert.equal(hasNestedBooleanGroups('"foo (bar)" baz'), false);
  assert.equal(hasNestedBooleanGroups('(#a OR #b) (#c OR #d)'), true);
  assert.equal(hasNestedBooleanGroups('(#a OR #b)'), false);
});

test('splitKeywordTokens keeps quoted negation phrases intact', () => {
  assert.deepEqual(splitKeywordTokens('黑丝 -"AI art" -spam'), ['黑丝', '-"AI art"', '-spam']);
});

test('formatKeywordsAndOperators keeps negative exclusions outside OR group', () => {
  assert.equal(
    formatKeywordsAndOperators(['#黑丝', '#丝袜', '-AI', '-"bad tag"'], ['lang:ja'], true),
    '(#黑丝 OR #丝袜) -AI -"bad tag" lang:ja',
  );
  assert.equal(reformatKeywordTokensByOrMode('#黑丝 -AI', true), null);
  assert.equal(reformatKeywordTokensByOrMode('#黑丝 #白丝 -AI', true), '(#黑丝 OR #白丝) -AI');
});

test('toggleKeywordInQueryWithMeta reports added on select and removed on deselect', () => {
  const first = toggleKeywordInQueryWithMeta('#黑丝', 'foot worship', true, { withHash: true });
  assert.equal(first.action, 'added');
  assert.equal(first.nextQuery, '(#黑丝 OR #FootWorship)');

  const second = toggleKeywordInQueryWithMeta(first.nextQuery, 'foot worship', true, { withHash: true });
  assert.equal(second.action, 'removed');
  assert.equal(second.nextQuery, '#黑丝');

  // Even when withHash is toggled off, clicking an existing hashtag removes it cleanly
  const third = toggleKeywordInQueryWithMeta(first.nextQuery, 'foot worship', true, { withHash: false });
  assert.equal(third.action, 'removed');
  assert.equal(third.nextQuery, '#黑丝');

  assert.equal(toggleKeywordInQuery('#黑丝', 'foot worship', true, { withHash: true }), '(#黑丝 OR #FootWorship)');
});

test('extractTermsAndOperators preserves negated keywords as operators', () => {
  const res = extractTermsAndOperators('黑丝 -"AI art" lang:ja', null);
  assert.deepEqual(res.terms, ['黑丝']);
  assert.deepEqual(res.operators, ['-"AI art"', 'lang:ja']);
});

test('buildTranslatedFormula handles mixed-source terms in include_source and cross_and modes', () => {
  const st = createInitialTranslatorState();
  st.sourceLang = 'zh';
  st.scopeMode = 'include_source';
  st.multiStrategy = 'per_lang_or';
  st.selectedLangs = { ja: true };
  st.terms = [
    {
      index: 0,
      clean_query: '黑丝',
      source_text: '黑丝',
      keyword_token: '黑丝',
      has_hash: false,
      source_lang: 'zh',
      source_label: '中文',
      byLang: {
        ja: {
          lang: 'ja',
          label: '日语',
          ok: true,
          text: '黒スト',
          token: '黒スト',
          keyword_token: '黒スト',
          alternatives: [],
        },
      },
    },
    {
      index: 1,
      clean_query: 'dog',
      source_text: 'dog',
      keyword_token: 'dog',
      has_hash: false,
      source_lang: 'en',
      source_label: '英文',
      byLang: {
        ja: {
          lang: 'ja',
          label: '日语',
          ok: true,
          text: '犬',
          token: '犬',
          keyword_token: '犬',
          alternatives: [],
        },
      },
    },
  ];

  assert.equal(buildTranslatedFormula(st), '((黑丝 dog) OR (黒スト 犬))');

  st.multiStrategy = 'cross_and';
  assert.equal(buildTranslatedFormula(st), '((黑丝 OR 黒スト) (dog OR 犬))');
});
