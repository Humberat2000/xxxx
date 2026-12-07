import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatCompletionsPayload,
  buildNextCompatiblePayload,
  countCustomizedExtraModelParams,
  DEFAULT_AI_MODEL_PARAMS,
  normalizeAiModelParams,
} from './ai_model_params';

test('normalizeAiModelParams clamps bounds and preserves defaults', () => {
  const norm = normalizeAiModelParams({
    grok_temperature: 2.5,
    grok_top_p: 1.4,
    grok_presence_penalty: -3,
    grok_frequency_penalty: 2.8,
    grok_reasoning_effort: 'HIGH',
    grok_max_tokens: 4,
    grok_seed: 42.9,
    grok_response_format: 'auto',
  });

  assert.equal(norm.grok_temperature, 2);
  assert.equal(norm.grok_top_p, 1);
  assert.equal(norm.grok_presence_penalty, -2);
  assert.equal(norm.grok_frequency_penalty, 2);
  assert.equal(norm.grok_reasoning_effort, 'high');
  assert.equal(norm.grok_max_tokens, 16);
  assert.equal(norm.grok_seed, 42);
  assert.equal(norm.grok_response_format, 'auto');
  assert.equal(countCustomizedExtraModelParams(norm), 7);
  assert.equal(countCustomizedExtraModelParams(DEFAULT_AI_MODEL_PARAMS), 0);
});

test('buildChatCompletionsPayload omits unset optional parameters by default', () => {
  const payload = buildChatCompletionsPayload({
    model: 'claude-sonnet-5',
    messages: [{ role: 'user', content: 'hi' }],
    params: DEFAULT_AI_MODEL_PARAMS,
  });

  assert.equal(payload.model, 'claude-sonnet-5');
  assert.equal(payload.temperature, 0.2);
  assert.deepEqual(payload.response_format, { type: 'json_object' });
  assert.equal('top_p' in payload, false);
  assert.equal('presence_penalty' in payload, false);
  assert.equal('frequency_penalty' in payload, false);
  assert.equal('reasoning_effort' in payload, false);
  assert.equal('max_tokens' in payload, false);
  assert.equal('seed' in payload, false);
});

test('buildNextCompatiblePayload handles Claude temperature+top_p conflict and OpenAI o-series fallbacks', () => {
  const claudePayload = buildChatCompletionsPayload({
    model: 'claude-sonnet-5',
    messages: [{ role: 'user', content: 'hi' }],
    params: { ...DEFAULT_AI_MODEL_PARAMS, grok_top_p: 0.9 },
  });
  const claudeRetry = buildNextCompatiblePayload(
    claudePayload,
    400,
    '{"error":{"message":"temperature and top_p cannot both be specified for this model"}}',
  );
  assert.ok(claudeRetry);
  assert.deepEqual(claudeRetry.droppedKeys, ['top_p']);
  assert.equal('top_p' in claudeRetry.nextPayload, false);
  assert.equal(claudeRetry.nextPayload.temperature, 0.2);

  const oSeriesPayload = buildChatCompletionsPayload({
    model: 'o3-mini',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_max_tokens: 512,
      grok_reasoning_effort: 'low',
    },
  });
  const step1 = buildNextCompatiblePayload(
    oSeriesPayload,
    400,
    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
  );
  assert.ok(step1);
  assert.equal(step1.nextPayload.max_completion_tokens, 512);
  assert.equal('max_tokens' in step1.nextPayload, false);

  const step2 = buildNextCompatiblePayload(
    step1.nextPayload,
    400,
    "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.",
  );
  assert.ok(step2);
  assert.equal('temperature' in step2.nextPayload, false);
});

test('buildNextCompatiblePayload strips reasoning_effort or generic unsupported params cleanly', () => {
  const payload = buildChatCompletionsPayload({
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'hi' }],
    params: {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: 'low',
      grok_seed: 123,
    },
  });
  const step1 = buildNextCompatiblePayload(
    payload,
    400,
    'Unknown parameter: reasoning_effort',
  );
  assert.ok(step1);
  assert.deepEqual(step1.droppedKeys, ['reasoning_effort']);
  assert.equal('reasoning_effort' in step1.nextPayload, false);
  assert.equal(step1.nextPayload.seed, 123);

  const step2 = buildNextCompatiblePayload(
    step1.nextPayload,
    422,
    'Extra inputs are not permitted / invalid parameter',
  );
  assert.ok(step2);
  assert.deepEqual(step2.droppedKeys, ['seed']);
  assert.equal('seed' in step2.nextPayload, false);
});
