import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areAiFilterPromptPresetsEqual,
  buildChatCompletionsPayload,
  buildNextCompatiblePayload,
  calculatePromptDiffRatio,
  countCustomizedExtraModelParams,
  countCustomizedModalParams,
  countVisibleModelParams,
  DEFAULT_AI_FILTER_PREFETCH_SIZE,
  DEFAULT_AI_FILTER_PROMPT_PRESETS,
  DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
  DEFAULT_AI_MODEL_PARAMS,
  DEFAULT_AI_MODELS,
  getModelParamProfile,
  isRemovedMediaModel,
  normalizeAiFilterPrefetchSize,
  normalizeAiFilterPromptPresets,
  normalizeAiFilterSettings,
  normalizeAiModelParams,
  normalizeAiTgGroupTemplate,
  normalizeAiTgTargetChatId,
  normalizeAiVisionReasoningEffort,
  renderAiTgGroupTitle,
  sanitizePresetFolderName,
} from './ai_model_params';
import { extractTweetIdFromText, resolveRecordJumpUrl } from './src/utils/xQuery';

test('DEFAULT_AI_MODELS excludes all image and video models and keeps 27 text/reasoning models', () => {
  assert.equal(DEFAULT_AI_MODELS.length, 27);
  for (const m of DEFAULT_AI_MODELS) {
    assert.equal(isRemovedMediaModel(m), false, `unexpected media model in catalog: ${m}`);
  }
  assert.equal(isRemovedMediaModel('gpt-image-2.6-flare'), true);
  assert.equal(isRemovedMediaModel('grok-imagine-image-2.0'), true);
  assert.equal(isRemovedMediaModel('grok-imagine-video-1.5'), true);
});

test('normalizeAiModelParams clamps bounds including xhigh/max, 384K tokens, and json_schema', () => {
  const norm = normalizeAiModelParams({
    grok_temperature: 2.5,
    grok_top_p: 1.4,
    grok_presence_penalty: -3,
    grok_frequency_penalty: 2.8,
    grok_reasoning_effort: 'XHIGH',
    grok_max_tokens: 393216,
    grok_seed: 42.9,
    grok_response_format: 'json_schema',
  });

  assert.equal(norm.grok_temperature, 2);
  assert.equal(norm.grok_top_p, 1);
  assert.equal(norm.grok_presence_penalty, -2);
  assert.equal(norm.grok_frequency_penalty, 2);
  assert.equal(norm.grok_reasoning_effort, 'xhigh');
  assert.equal(norm.grok_max_tokens, 393216);
  assert.equal(norm.grok_seed, 42);
  assert.equal(norm.grok_response_format, 'json_schema');

  const maxEffort = normalizeAiModelParams({ grok_reasoning_effort: 'MAX' });
  assert.equal(maxEffort.grok_reasoning_effort, 'max');
  assert.equal(countCustomizedExtraModelParams(DEFAULT_AI_MODEL_PARAMS, 'grok-4.5'), 0);
  assert.equal(
    countCustomizedExtraModelParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_temperature: 0.7 }, 'grok-4.5'),
    1,
  );
  assert.equal(
    countCustomizedExtraModelParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_temperature: 0.7 }, 'gemini-4-hydrogen'),
    0,
  );
});

test('Anthropic Claude profiles match 4.6, 4.7+/5, opus-5-5, sonnet-5-5, and fable specs', () => {
  const p46Auto = getModelParamProfile('claude-opus-4-6', 'auto', 'json_object');
  assert.deepEqual(p46Auto.reasoningEffort.options, ['none', 'low', 'medium', 'high', 'max']);
  assert.equal(p46Auto.reasoningEffort.effective, 'high');
  assert.equal(p46Auto.reasoningEffort.defaultValue, 'high');
  assert.equal(p46Auto.temperature.visible, false);
  assert.equal(p46Auto.topP.visible, true);
  assert.equal(p46Auto.topP.min, 0.95);
  assert.equal(p46Auto.seed.visible, false);
  assert.equal(p46Auto.presencePenalty.visible, false);
  assert.equal(p46Auto.maxTokens.max, 300000);
  assert.equal(p46Auto.responseFormat.effective, 'json_schema');

  const p46Off = getModelParamProfile('claude-sonnet-4-6', 'none', 'json_object');
  assert.equal(p46Off.temperature.visible, true);
  assert.equal(p46Off.temperature.max, 1);
  assert.equal(p46Off.topP.visible, true);
  assert.equal(p46Off.topP.min, 0);

  const p46Think = getModelParamProfile('claude-opus-4-6', 'high');
  assert.equal(p46Think.temperature.visible, false);
  assert.equal(p46Think.topP.visible, true);
  assert.equal(p46Think.topP.min, 0.95);

  const pOpus55 = getModelParamProfile('claude-opus-5-5', 'none');
  assert.equal(pOpus55.reasoningEffort.defaultValue, 'medium');
  assert.equal(pOpus55.reasoningEffort.options.includes('none'), false);
  assert.equal(pOpus55.reasoningEffort.effective, 'medium');
  assert.equal(pOpus55.temperature.visible, false);

  const pFable = getModelParamProfile('claude-fable-5-1', 'xhigh');
  assert.equal(pFable.maxTokens.max, 128000);
  assert.equal(pFable.reasoningEffort.options.includes('none'), false);

  const claudePayload = buildChatCompletionsPayload({
    model: 'claude-sonnet-5',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_temperature: 0.5,
      grok_top_p: 0.9,
      grok_presence_penalty: 0.4,
      grok_seed: 99,
      grok_response_format: 'json_object',
    },
    targetLangs: ['en', 'ja', 'ko'],
  });
  assert.equal('temperature' in claudePayload, false);
  assert.equal('top_p' in claudePayload, false);
  assert.equal('presence_penalty' in claudePayload, false);
  assert.equal('seed' in claudePayload, false);
  assert.equal((claudePayload.response_format as { type: string }).type, 'json_schema');
});

test('DeepSeek V4.1 Flash swaps temperature vs top_p (0.95~1.0) by thinking state', () => {
  const thinkProfile = getModelParamProfile('deepseek-v4.1-flash', 'high', 'json_schema');
  assert.equal(thinkProfile.temperature.visible, false);
  assert.equal(thinkProfile.topP.visible, true);
  assert.equal(thinkProfile.topP.min, 0.95);
  assert.equal(thinkProfile.maxTokens.max, 393216);
  assert.equal(thinkProfile.responseFormat.effective, 'json_object');
  assert.equal(thinkProfile.seed.visible, false);

  const thinkPayload = buildChatCompletionsPayload({
    model: 'deepseek-v4.1-flash-1017',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_temperature: 0.7,
      grok_top_p: 0.5,
      grok_max_tokens: 200000,
      grok_seed: 12,
      grok_response_format: 'json_schema',
    },
  });
  assert.equal('temperature' in thinkPayload, false);
  assert.equal(thinkPayload.top_p, 0.95);
  assert.equal(thinkPayload.max_tokens, 200000);
  assert.equal('seed' in thinkPayload, false);
  assert.deepEqual(thinkPayload.response_format, { type: 'json_object' });

  const nonThinkPayload = buildChatCompletionsPayload({
    model: 'deepseek-v4.1-flash',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'none',
      grok_temperature: 1.0,
      grok_top_p: 0.98,
    },
  });
  assert.equal(nonThinkPayload.reasoning_effort, 'none');
  assert.equal(nonThinkPayload.temperature, 1);
  assert.equal('top_p' in nonThinkPayload, false);
});

test('Gemini 4 hides sampling/penalties, respects carbon vs hydrogen effort tiers, and keeps 64K + seed', () => {
  const carbon = getModelParamProfile('gemini-4-carbon', 'xhigh');
  assert.deepEqual(carbon.reasoningEffort.options, ['low', 'medium', 'high']);
  assert.equal(carbon.reasoningEffort.effective, 'high');
  assert.equal(carbon.reasoningEffort.defaultValue, 'medium');
  assert.equal(carbon.temperature.visible, false);
  assert.equal(carbon.maxTokens.max, 65536);
  assert.equal(carbon.seed.visible, true);

  const hydro = getModelParamProfile('gemini-4-hydrogen', 'none');
  assert.deepEqual(hydro.reasoningEffort.options, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(hydro.reasoningEffort.effective, 'high');
  assert.equal(hydro.reasoningEffort.defaultValue, 'high');

  const gemPayload = buildChatCompletionsPayload({
    model: 'gemini-4-neon',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'none',
      grok_presence_penalty: 0.5,
      grok_max_tokens: 200000,
      grok_seed: 7,
    },
  });
  assert.equal('temperature' in gemPayload, false);
  assert.equal('presence_penalty' in gemPayload, false);
  assert.equal('reasoning_effort' in gemPayload, false);
  assert.equal(gemPayload.max_tokens, 65536);
  assert.equal(gemPayload.seed, 7);
});

test('OpenAI toggleable vs mandatory groups control sampling visibility and max_completion_tokens', () => {
  const toggleThinking = getModelParamProfile('gpt-6-sol', 'medium');
  assert.equal(toggleThinking.temperature.visible, false);
  assert.equal(toggleThinking.topP.visible, false);
  assert.equal(toggleThinking.presencePenalty.visible, false);
  assert.equal(toggleThinking.seed.visible, false);
  assert.equal(toggleThinking.maxTokens.field, 'max_completion_tokens');

  const toggleOff = getModelParamProfile('gpt-6-sol', 'none');
  assert.equal(toggleOff.temperature.visible, true);
  assert.equal(toggleOff.topP.visible, true);
  assert.equal(toggleOff.presencePenalty.visible, true);
  assert.equal(toggleOff.frequencyPenalty.visible, true);

  const togglePayload = buildChatCompletionsPayload({
    model: 'gpt-6-sol',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'none',
      grok_temperature: 0.4,
      grok_presence_penalty: 0.2,
      grok_max_tokens: 4096,
      grok_seed: 123,
    },
  });
  assert.equal(togglePayload.temperature, 0.4);
  assert.equal(togglePayload.presence_penalty, 0.2);
  assert.equal(togglePayload.max_completion_tokens, 4096);
  assert.equal('max_tokens' in togglePayload, false);
  assert.equal('seed' in togglePayload, false);

  const mandatoryPayload = buildChatCompletionsPayload({
    model: 'gpt-6.2-astra',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'none',
      grok_temperature: 0.4,
      grok_top_p: 0.9,
      grok_max_tokens: 2048,
    },
  });
  assert.equal('reasoning_effort' in mandatoryPayload, false);
  assert.equal('temperature' in mandatoryPayload, false);
  assert.equal('top_p' in mandatoryPayload, false);
  assert.equal(mandatoryPayload.max_completion_tokens, 2048);
});

test('xAI Grok models hide penalties, disallow none effort, and add xhigh on 4.6/4.7', () => {
  const g45 = getModelParamProfile('grok-4.5', 'xhigh');
  assert.deepEqual(g45.reasoningEffort.options, ['low', 'medium', 'high']);
  assert.equal(g45.reasoningEffort.effective, 'high');
  assert.equal(g45.reasoningEffort.defaultValue, 'high');
  assert.equal(g45.temperature.visible, true);
  assert.equal(g45.topP.visible, true);
  assert.equal(g45.presencePenalty.visible, false);
  assert.equal(g45.frequencyPenalty.visible, false);
  assert.equal(g45.seed.visible, true);

  const g47 = getModelParamProfile('grok-4.7', 'xhigh');
  assert.deepEqual(g47.reasoningEffort.options, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(g47.reasoningEffort.effective, 'xhigh');

  const g45Payload = buildChatCompletionsPayload({
    model: 'grok-4.5',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'none',
      grok_presence_penalty: 0.5,
      grok_frequency_penalty: 0.5,
      grok_seed: 77,
    },
  });
  assert.equal(g45Payload.temperature, 0.2);
  assert.equal(g45Payload.seed, 77);
  assert.equal('reasoning_effort' in g45Payload, false);
  assert.equal('presence_penalty' in g45Payload, false);
  assert.equal('frequency_penalty' in g45Payload, false);

  // Explicit default ('high' on grok-4.5) counts as 0 and omits reasoning_effort
  assert.equal(
    countCustomizedExtraModelParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'high' }, 'grok-4.5'),
    0,
  );
  // Explicit non-default ('low' on grok-4.5, 'xhigh' on gemini-4-hydrogen) counts as 1 and sends effort
  assert.equal(
    countCustomizedExtraModelParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'low' }, 'grok-4.5'),
    1,
  );
  const g45Low = buildChatCompletionsPayload({
    model: 'grok-4.5',
    messages: [{ role: 'user', content: 'hi' }],
    params: { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'low' },
  });
  assert.equal(g45Low.reasoning_effort, 'low');

  const gemCarbonDefault = getModelParamProfile('gemini-4-carbon', 'auto');
  assert.equal(gemCarbonDefault.reasoningEffort.effective, 'medium');
  assert.equal(
    countCustomizedExtraModelParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'medium' }, 'gemini-4-carbon'),
    0,
  );
});

test('buildNextCompatiblePayload strips unsupported params and falls back gracefully on 400/422', () => {
  const customPayload = buildChatCompletionsPayload({
    model: 'custom-o-model',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_max_tokens: 512,
      grok_reasoning_effort: 'low',
      grok_seed: 123,
    },
  });
  const step1 = buildNextCompatiblePayload(
    customPayload,
    400,
    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
  );
  assert.ok(step1);
  assert.equal(step1.nextPayload.max_completion_tokens, 512);
  assert.equal('max_tokens' in step1.nextPayload, false);

  const step2 = buildNextCompatiblePayload(
    step1.nextPayload,
    400,
    'Unknown parameter: reasoning_effort',
  );
  assert.ok(step2);
  assert.deepEqual(step2.droppedKeys, ['reasoning_effort']);
  assert.equal('reasoning_effort' in step2.nextPayload, false);
  assert.equal(step2.nextPayload.seed, 123);

  const step3 = buildNextCompatiblePayload(
    step2.nextPayload,
    422,
    'Extra inputs are not permitted / invalid parameter',
  );
  assert.ok(step3);
  assert.deepEqual(step3.droppedKeys, ['seed']);
  assert.equal('seed' in step3.nextPayload, false);
});

test('normalizeAiFilterSettings preserves custom prompt presets and explicit empty deletions', () => {
  const defaulted = normalizeAiFilterSettings({});
  assert.equal(defaulted.ai_filter_prompt_presets.length, DEFAULT_AI_FILTER_PROMPT_PRESETS.length);
  assert.equal(defaulted.ai_filter_prompt_presets[0].id, 'preset-default');
  assert.equal(defaulted.ai_filter_prompt_presets[0].name, '默认预设');
  assert.equal(defaulted.ai_filter_prompt_presets[0].prompt, '');
  assert.equal(defaulted.ai_filter_prompt, '');

  const migratedLegacy = normalizeAiFilterSettings({
    ai_filter_active_preset_id: 'preset-default-foot',
    ai_filter_prompt: '二次元插画/同人图，画面必须突出展示脚部或鞋袜特写：测试旧词',
    ai_filter_prompt_presets: [
      {
        id: 'preset-default-foot',
        name: '默认 · 足部/鞋袜特写',
        prompt: '二次元插画/同人图，画面必须突出展示脚部或鞋袜特写：测试旧词',
        folderName: '默认_足部鞋袜特写',
        skipPassedPresetIds: ['preset-default-foot'],
        skipRejectedPresetIds: ['preset-default-foot'],
      },
    ],
    ai_filter_skip_passed_preset_ids: ['preset-default-foot'],
    ai_filter_skip_rejected_preset_ids: ['preset-default-foot'],
  });
  assert.equal(migratedLegacy.ai_filter_prompt_presets.length, 1);
  assert.equal(migratedLegacy.ai_filter_prompt_presets[0].id, 'preset-default');
  assert.equal(migratedLegacy.ai_filter_prompt_presets[0].prompt, '');
  assert.equal(migratedLegacy.ai_filter_active_preset_id, 'preset-default');
  assert.equal(migratedLegacy.ai_filter_prompt, '');
  assert.deepEqual(migratedLegacy.ai_filter_skip_passed_preset_ids, ['preset-default']);

  const withCustom = normalizeAiFilterSettings(
    {
      ai_filter_prompt_presets: [
        { id: 'p-1', name: '白丝', prompt: '突出白丝过膝袜与脚底特写' },
        { id: 'p-1', name: '重复ID', prompt: '突出高跟鞋与丝袜' },
        { id: 'empty', name: '空内容', prompt: '   ' },
      ],
    },
    defaulted,
  );
  assert.equal(withCustom.ai_filter_prompt_presets.length, 2);
  assert.equal(withCustom.ai_filter_prompt_presets[0].id, 'p-1');
  assert.equal(withCustom.ai_filter_prompt_presets[1].id, 'p-1-2');

  // Partial update without ai_filter_prompt_presets keeps existing presets
  const partialUpdate = normalizeAiFilterSettings({ ai_filter_enabled: true }, withCustom);
  assert.equal(areAiFilterPromptPresetsEqual(partialUpdate.ai_filter_prompt_presets, withCustom.ai_filter_prompt_presets), true);

  // Explicit empty array clears all presets and does not snap back to defaults
  const cleared = normalizeAiFilterSettings({ ai_filter_prompt_presets: [] }, withCustom);
  assert.deepEqual(cleared.ai_filter_prompt_presets, []);
  assert.deepEqual(normalizeAiFilterPromptPresets([]), []);
});

test('calculatePromptDiffRatio distinguishes minor tweaks (<45%) vs major rewrites (>=45%)', () => {
  const base = '二次元插画，突出黑丝过膝袜与高跟鞋特写，排除普通全身站姿立绘。';
  const minorEdit = '二次元插画，突出黑丝过膝袜与高跟鞋特写，最好带脚底特写，排除普通全身站姿立绘。';
  const majorEdit = '赛博朋克城市夜景建筑摄影，霓虹灯雨夜反光与广角仰拍构图，不要任何人物出现。';

  const minor = calculatePromptDiffRatio(base, minorEdit);
  assert.equal(minor.isMajorChange, false);
  assert.equal(minor.suggestedAction, 'update');
  assert.ok(minor.diffRatio < 0.45, `expected minor diff < 0.45, got ${minor.diffRatio}`);

  const major = calculatePromptDiffRatio(base, majorEdit);
  assert.equal(major.isMajorChange, true);
  assert.equal(major.suggestedAction, 'create');
  assert.ok(major.diffRatio >= 0.45, `expected major diff >= 0.45, got ${major.diffRatio}`);
});

test('sanitizePresetFolderName sanitizes invalid characters, reserved names, and collisions', () => {
  assert.equal(sanitizePresetFolderName('黑丝 / 高跟:特写*'), '黑丝 _ 高跟_特写_');
  assert.equal(sanitizePresetFolderName('CON'), '_CON');
  assert.equal(sanitizePresetFolderName('白丝', ['白丝', '白丝_2']), '白丝_3');
});

test('normalizeAiFilterSettings preserves per-preset dedup IDs and active preset folderName', () => {
  const settings = normalizeAiFilterSettings({
    ai_filter_active_preset_id: 'p-a',
    ai_filter_prompt_presets: [
      {
        id: 'p-a',
        name: '预设A',
        prompt: '规则A',
        folderName: '预设A',
        skipPassedPresetIds: ['p-a'],
        skipRejectedPresetIds: ['p-a', 'p-b'],
      },
      {
        id: 'p-b',
        name: '预设B',
        prompt: '规则B',
      },
    ],
    ai_filter_skip_passed_preset_ids: ['p-a'],
    ai_filter_skip_rejected_preset_ids: ['p-a', 'p-b'],
  });
  assert.equal(settings.ai_filter_active_preset_id, 'p-a');
  assert.equal(settings.ai_filter_prompt_presets[0].folderName, '预设A');
  assert.equal(settings.ai_filter_prompt_presets[1].folderName, '预设B');
  assert.deepEqual(settings.ai_filter_skip_passed_preset_ids, ['p-a']);
  assert.deepEqual(settings.ai_filter_skip_rejected_preset_ids, ['p-a', 'p-b']);
});

test('resolveRecordJumpUrl and extractTweetIdFromText synthesize X status links and ignore tg IDs', () => {
  assert.equal(extractTweetIdFromText('1897421583019241472_1.jpg'), '1897421583019241472');
  assert.equal(extractTweetIdFromText('tg:1897421583019241472'), '');
  assert.equal(
    resolveRecordJumpUrl({ platformId: 'x:1897421583019241472_2', filename: 'img.png' }),
    'https://x.com/i/web/status/1897421583019241472',
  );
  assert.equal(
    resolveRecordJumpUrl({ tweetId: '1897421583019241472', author: '@artist_test' }),
    'https://x.com/artist_test/status/1897421583019241472',
  );
  assert.equal(
    resolveRecordJumpUrl({ url: 'https://t.me/channel/123', platformId: 'tg:123' }),
    'https://t.me/channel/123',
  );
});

test('normalizeAiVisionReasoningEffort normalizes tiers and preserves native API effort defaults', () => {
  assert.equal(normalizeAiVisionReasoningEffort('XHIGH'), 'xhigh');
  assert.equal(normalizeAiVisionReasoningEffort(''), 'auto');
  assert.equal(normalizeAiVisionReasoningEffort('invalid_tier'), 'auto');
  assert.throws(() => normalizeAiVisionReasoningEffort('invalid_tier', true));

  const geminiNeon = getModelParamProfile('gemini-4-neon', normalizeAiVisionReasoningEffort('xhigh'));
  assert.deepEqual(geminiNeon.reasoningEffort.options, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(geminiNeon.reasoningEffort.effective, 'xhigh');

  const claudeSonnet = getModelParamProfile('claude-sonnet-5-5', normalizeAiVisionReasoningEffort('auto'));
  assert.deepEqual(claudeSonnet.reasoningEffort.options, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(claudeSonnet.reasoningEffort.effective, 'high');
});

test('countVisibleModelParams reflects generic 8-item baseline and vendor capability differences', () => {
  assert.equal(countVisibleModelParams('', 'auto', 'json_object'), 8);
  assert.equal(getModelParamProfile('', 'auto', 'json_object').familyLabel, '未选模型 · 通用模式');

  // Gemini 4 hides temperature, top_p, presence_penalty, frequency_penalty -> 4 visible
  assert.equal(countVisibleModelParams('gemini-4-hydrogen', 'auto', 'json_object'), 4);

  // Grok 4.5 hides presence_penalty and frequency_penalty -> 6 visible
  assert.equal(countVisibleModelParams('grok-4.5', 'auto', 'json_object'), 6);

  // Claude Opus 4.6 with thinking enabled hides temperature, presence_penalty, frequency_penalty, seed -> 4 visible
  assert.equal(countVisibleModelParams('claude-opus-4-6', 'high', 'json_schema'), 4);
  // Claude Opus 4.6 with thinking none shows temperature + top_p -> 5 visible
  assert.equal(countVisibleModelParams('claude-opus-4-6', 'none', 'json_schema'), 5);
});

test('countCustomizedModalParams excludes grok_reasoning_effort while counting the 7 modal parameters', () => {
  // Changing reasoning_effort alone must not increment the modal badge count (effort lives on the model picker)
  assert.equal(
    countCustomizedModalParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'low' }, 'grok-4.5'),
    0,
  );
  assert.equal(
    countCustomizedModalParams({ ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'xhigh' }, 'gemini-4-hydrogen'),
    0,
  );
  // Changing visible modal params (e.g. temperature, seed, max_tokens) is counted
  assert.equal(
    countCustomizedModalParams(
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'low', grok_temperature: 0.7, grok_seed: 123 },
      'grok-4.5',
    ),
    2,
  );
  // On Gemini 4 where temperature is hidden, only visible customized modal params (seed) are counted
  assert.equal(
    countCustomizedModalParams(
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: 'xhigh', grok_temperature: 0.7, grok_seed: 123 },
      'gemini-4-hydrogen',
    ),
    1,
  );
});

test('normalizeAiFilterSettings normalizes Telegram sync fields and renderAiTgGroupTitle renders templates', () => {
  const defaulted = normalizeAiFilterSettings({});
  assert.equal(defaulted.ai_filter_tg_push_enabled, false);
  assert.equal(defaulted.ai_filter_tg_target_mode, 'auto_preset');
  assert.equal(defaulted.ai_filter_tg_target_chat_id, '');
  assert.equal(defaulted.ai_filter_tg_group_template, DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE);
  assert.equal(defaulted.ai_filter_tg_album_batch, true);
  assert.equal(defaulted.ai_filter_tg_include_source, true);
  assert.equal(defaulted.ai_filter_tg_delete_local, false);

  const custom = normalizeAiFilterSettings({
    ai_filter_tg_push_enabled: true,
    ai_filter_tg_target_mode: 'existing',
    ai_filter_tg_target_chat_id: ' -1001234567890 ',
    ai_filter_tg_target_title: 'Test Group\nTitle',
    ai_filter_tg_group_template: '  {preset} · {tag}  ',
    ai_filter_tg_album_batch: false,
    ai_filter_tg_include_source: false,
    ai_filter_tg_delete_local: true,
  });
  assert.equal(custom.ai_filter_tg_push_enabled, true);
  assert.equal(custom.ai_filter_tg_target_mode, 'existing');
  assert.equal(custom.ai_filter_tg_target_chat_id, '-1001234567890');
  assert.equal(custom.ai_filter_tg_target_title, 'Test Group Title');
  assert.equal(custom.ai_filter_tg_group_template, '{preset} · {tag}');
  assert.equal(custom.ai_filter_tg_album_batch, false);
  assert.equal(custom.ai_filter_tg_include_source, false);
  assert.equal(custom.ai_filter_tg_delete_local, true);

  assert.equal(normalizeAiTgTargetChatId(''), '');
  assert.equal(normalizeAiTgTargetChatId('  me '), 'me');
  assert.equal(normalizeAiTgGroupTemplate(''), DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE);

  assert.equal(renderAiTgGroupTitle('AI精选 · {preset}', '白丝过膝袜'), 'AI精选 · 白丝过膝袜');
  assert.equal(renderAiTgGroupTitle('{预设名} {标签}', '高跟', '#beta'), '高跟 #beta');
  assert.equal(renderAiTgGroupTitle('{preset} · {tag}', '高跟'), '高跟 · 高跟');
  assert.ok(renderAiTgGroupTitle('{preset}', 'A'.repeat(200)).length <= 128);
});

test('normalizeAiFilterPrefetchSize clamps bounds and normalizeAiFilterSettings preserves ai_filter_prefetch_size', () => {
  assert.equal(DEFAULT_AI_FILTER_PREFETCH_SIZE, 100);
  assert.equal(normalizeAiFilterPrefetchSize(undefined), 100);
  assert.equal(normalizeAiFilterPrefetchSize('abc'), 100);
  assert.equal(normalizeAiFilterPrefetchSize(0), 100);
  assert.equal(normalizeAiFilterPrefetchSize(-5), 100);
  assert.equal(normalizeAiFilterPrefetchSize(999), 500);
  assert.equal(normalizeAiFilterPrefetchSize('64'), 64);
  assert.equal(normalizeAiFilterPrefetchSize('64.7'), 65);

  const defaulted = normalizeAiFilterSettings({});
  assert.equal(defaulted.ai_filter_prefetch_size, 100);

  const custom = normalizeAiFilterSettings({ ai_filter_prefetch_size: 40 });
  assert.equal(custom.ai_filter_prefetch_size, 40);

  const partial = normalizeAiFilterSettings({ ai_filter_enabled: true }, custom);
  assert.equal(partial.ai_filter_prefetch_size, 40);
});
