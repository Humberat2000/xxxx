export type AiReasoningEffort = 'auto' | 'none' | 'minimal' | 'low' | 'medium' | 'high';
export type AiResponseFormatMode = 'json_object' | 'auto';

export interface AiModelParams {
  grok_temperature: number;
  grok_top_p: number | null;
  grok_presence_penalty: number | null;
  grok_frequency_penalty: number | null;
  grok_reasoning_effort: AiReasoningEffort;
  grok_max_tokens: number | null;
  grok_seed: number | null;
  grok_response_format: AiResponseFormatMode;
}

export const DEFAULT_GROK_TEMPERATURE = 0.2;

export const DEFAULT_AI_MODEL_PARAMS: AiModelParams = {
  grok_temperature: DEFAULT_GROK_TEMPERATURE,
  grok_top_p: null,
  grok_presence_penalty: null,
  grok_frequency_penalty: null,
  grok_reasoning_effort: 'auto',
  grok_max_tokens: null,
  grok_seed: null,
  grok_response_format: 'json_object',
};

const REASONING_EFFORT_SET = new Set<AiReasoningEffort>([
  'auto',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
]);

export function normalizeGrokTemperature(rawTemp: unknown, strict = false): number {
  if (
    rawTemp === undefined ||
    rawTemp === null ||
    typeof rawTemp === 'boolean' ||
    (typeof rawTemp === 'string' && !rawTemp.trim())
  ) {
    if (strict) {
      throw new Error('temperature 参数无效');
    }
    return DEFAULT_GROK_TEMPERATURE;
  }
  const num = typeof rawTemp === 'number' ? rawTemp : Number(String(rawTemp).trim());
  if (!Number.isFinite(num)) {
    if (strict) {
      throw new Error('temperature 必须是 0.0 ~ 2.0 之间的数字');
    }
    return DEFAULT_GROK_TEMPERATURE;
  }
  const clamped = Math.min(2, Math.max(0, num));
  return Math.round(clamped * 100) / 100;
}

export function normalizeGrokTopP(rawVal: unknown, strict = false): number | null {
  if (
    rawVal === undefined ||
    rawVal === null ||
    (typeof rawVal === 'string' && !rawVal.trim())
  ) {
    return null;
  }
  if (typeof rawVal === 'boolean') {
    if (strict) throw new Error('top_p 参数无效');
    return null;
  }
  const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
  if (!Number.isFinite(num)) {
    if (strict) throw new Error('top_p 必须是 0.0 ~ 1.0 之间的数字');
    return null;
  }
  const clamped = Math.min(1, Math.max(0, num));
  return Math.round(clamped * 100) / 100;
}

export function normalizeGrokPenalty(
  rawVal: unknown,
  strict = false,
  fieldName = 'penalty',
): number | null {
  if (
    rawVal === undefined ||
    rawVal === null ||
    (typeof rawVal === 'string' && !rawVal.trim())
  ) {
    return null;
  }
  if (typeof rawVal === 'boolean') {
    if (strict) throw new Error(`${fieldName} 参数无效`);
    return null;
  }
  const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
  if (!Number.isFinite(num)) {
    if (strict) throw new Error(`${fieldName} 必须是 -2.0 ~ 2.0 之间的数字`);
    return null;
  }
  const clamped = Math.min(2, Math.max(-2, num));
  return Math.round(clamped * 100) / 100;
}

export function normalizeGrokReasoningEffort(
  rawVal: unknown,
  strict = false,
): AiReasoningEffort {
  if (rawVal === undefined || rawVal === null) return 'auto';
  const s = String(rawVal).trim().toLowerCase() as AiReasoningEffort;
  if (!s) return 'auto';
  if (REASONING_EFFORT_SET.has(s)) return s;
  if (strict) {
    throw new Error('reasoning_effort 必须是 auto、none、minimal、low、medium 或 high');
  }
  return 'auto';
}

export function normalizeGrokMaxTokens(rawVal: unknown, strict = false): number | null {
  if (
    rawVal === undefined ||
    rawVal === null ||
    (typeof rawVal === 'string' && !rawVal.trim())
  ) {
    return null;
  }
  if (typeof rawVal === 'boolean') {
    if (strict) throw new Error('max_tokens 参数无效');
    return null;
  }
  const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
  if (!Number.isFinite(num) || num <= 0) {
    if (strict) throw new Error('max_tokens 必须是大于 0 的整数');
    return null;
  }
  const rounded = Math.round(num);
  return Math.min(65536, Math.max(16, rounded));
}

export function normalizeGrokSeed(rawVal: unknown, strict = false): number | null {
  if (
    rawVal === undefined ||
    rawVal === null ||
    (typeof rawVal === 'string' && !rawVal.trim())
  ) {
    return null;
  }
  if (typeof rawVal === 'boolean') {
    if (strict) throw new Error('seed 参数无效');
    return null;
  }
  const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
  if (!Number.isFinite(num) || num < 0) {
    if (strict) throw new Error('seed 必须是非负整数');
    return null;
  }
  return Math.min(2147483647, Math.max(0, Math.floor(num)));
}

export function normalizeGrokResponseFormat(
  rawVal: unknown,
  strict = false,
): AiResponseFormatMode {
  if (rawVal === undefined || rawVal === null) return 'json_object';
  const s = String(rawVal).trim().toLowerCase();
  if (!s || s === 'json_object' || s === 'json') return 'json_object';
  if (s === 'auto' || s === 'text' || s === 'none' || s === 'off') return 'auto';
  if (strict) {
    throw new Error('response_format 必须是 json_object 或 auto');
  }
  return 'json_object';
}

export function normalizeAiModelParams(
  raw: Partial<AiModelParams> | Partial<Record<string, unknown>> | null | undefined,
  fallback: AiModelParams = DEFAULT_AI_MODEL_PARAMS,
  strict = false,
): AiModelParams {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<string, unknown>>;
  return {
    grok_temperature:
      'grok_temperature' in src
        ? normalizeGrokTemperature(src.grok_temperature, strict)
        : fallback.grok_temperature,
    grok_top_p:
      'grok_top_p' in src ? normalizeGrokTopP(src.grok_top_p, strict) : fallback.grok_top_p,
    grok_presence_penalty:
      'grok_presence_penalty' in src
        ? normalizeGrokPenalty(src.grok_presence_penalty, strict, 'presence_penalty')
        : fallback.grok_presence_penalty,
    grok_frequency_penalty:
      'grok_frequency_penalty' in src
        ? normalizeGrokPenalty(src.grok_frequency_penalty, strict, 'frequency_penalty')
        : fallback.grok_frequency_penalty,
    grok_reasoning_effort:
      'grok_reasoning_effort' in src
        ? normalizeGrokReasoningEffort(src.grok_reasoning_effort, strict)
        : fallback.grok_reasoning_effort,
    grok_max_tokens:
      'grok_max_tokens' in src
        ? normalizeGrokMaxTokens(src.grok_max_tokens, strict)
        : fallback.grok_max_tokens,
    grok_seed: 'grok_seed' in src ? normalizeGrokSeed(src.grok_seed, strict) : fallback.grok_seed,
    grok_response_format:
      'grok_response_format' in src
        ? normalizeGrokResponseFormat(src.grok_response_format, strict)
        : fallback.grok_response_format,
  };
}

export function countCustomizedExtraModelParams(params: Partial<AiModelParams>): number {
  let count = 0;
  if (typeof params.grok_top_p === 'number') count += 1;
  if (typeof params.grok_presence_penalty === 'number') count += 1;
  if (typeof params.grok_frequency_penalty === 'number') count += 1;
  if (params.grok_reasoning_effort && params.grok_reasoning_effort !== 'auto') count += 1;
  if (typeof params.grok_max_tokens === 'number') count += 1;
  if (typeof params.grok_seed === 'number') count += 1;
  if (params.grok_response_format && params.grok_response_format !== 'json_object') count += 1;
  return count;
}

export function buildChatCompletionsPayload(args: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  params: Partial<AiModelParams>;
}): Record<string, unknown> {
  const normalized = normalizeAiModelParams(args.params, DEFAULT_AI_MODEL_PARAMS, false);
  const payload: Record<string, unknown> = {
    model: args.model,
    temperature: normalized.grok_temperature,
    messages: args.messages,
  };
  if (normalized.grok_top_p !== null) {
    payload.top_p = normalized.grok_top_p;
  }
  if (normalized.grok_presence_penalty !== null) {
    payload.presence_penalty = normalized.grok_presence_penalty;
  }
  if (normalized.grok_frequency_penalty !== null) {
    payload.frequency_penalty = normalized.grok_frequency_penalty;
  }
  if (normalized.grok_reasoning_effort !== 'auto') {
    payload.reasoning_effort = normalized.grok_reasoning_effort;
  }
  if (normalized.grok_max_tokens !== null) {
    payload.max_tokens = normalized.grok_max_tokens;
  }
  if (normalized.grok_seed !== null) {
    payload.seed = normalized.grok_seed;
  }
  if (normalized.grok_response_format === 'json_object') {
    payload.response_format = { type: 'json_object' };
  }
  return payload;
}

const FALLBACK_DROP_ORDER = [
  'reasoning_effort',
  'seed',
  'frequency_penalty',
  'presence_penalty',
  'top_p',
  'response_format',
  'max_tokens',
  'max_completion_tokens',
  'temperature',
] as const;

export function buildNextCompatiblePayload(
  currentPayload: Record<string, unknown>,
  status: number,
  rawBody: string,
): { nextPayload: Record<string, unknown>; droppedKeys: string[] } | null {
  if (status !== 400 && status !== 422) return null;
  const low = String(rawBody || '').toLowerCase();
  const next: Record<string, unknown> = { ...currentPayload };
  const dropped: string[] = [];

  const dropKey = (key: string) => {
    if (key in next) {
      delete next[key];
      dropped.push(key);
    }
  };

  if (
    'response_format' in next &&
    (low.includes('response_format') ||
      low.includes('json_object') ||
      low.includes('structured_outputs') ||
      (low.includes('unsupported') && low.includes('format')) ||
      (low.includes('not supported') && low.includes('format')))
  ) {
    dropKey('response_format');
  }

  if (
    'reasoning_effort' in next &&
    (low.includes('reasoning_effort') || low.includes('reasoning'))
  ) {
    dropKey('reasoning_effort');
  }

  if ('seed' in next && /\bseed\b/.test(low)) {
    dropKey('seed');
  }

  if ('frequency_penalty' in next && low.includes('frequency_penalty')) {
    dropKey('frequency_penalty');
  }

  if ('presence_penalty' in next && low.includes('presence_penalty')) {
    dropKey('presence_penalty');
  }

  if (
    'top_p' in next &&
    'temperature' in next &&
    low.includes('temperature') &&
    low.includes('top_p')
  ) {
    // Claude / Anthropic rejects specifying both temperature and top_p simultaneously; drop top_p first
    dropKey('top_p');
  } else if ('top_p' in next && low.includes('top_p')) {
    dropKey('top_p');
  }

  if ('max_tokens' in next && low.includes('max_tokens')) {
    if (low.includes('max_completion_tokens')) {
      next.max_completion_tokens = next.max_tokens;
      delete next.max_tokens;
      dropped.push('max_tokens->max_completion_tokens');
    } else {
      dropKey('max_tokens');
    }
  } else if ('max_completion_tokens' in next && low.includes('max_completion_tokens')) {
    dropKey('max_completion_tokens');
  }

  if (
    'temperature' in next &&
    low.includes('temperature') &&
    !(dropped.length > 0 && dropped.includes('top_p'))
  ) {
    dropKey('temperature');
  }

  if (dropped.length > 0) {
    return { nextPayload: next, droppedKeys: dropped };
  }

  // Generic unsupported-parameter error without explicit field match
  const looksLikeParamError =
    low.includes('unsupported') ||
    low.includes('unrecognized') ||
    low.includes('unknown') ||
    low.includes('invalid parameter') ||
    low.includes('extra_forbidden') ||
    low.includes('not allowed') ||
    low.includes('not supported');

  if (looksLikeParamError) {
    for (const candidate of FALLBACK_DROP_ORDER) {
      if (candidate in next) {
        delete next[candidate];
        return { nextPayload: next, droppedKeys: [candidate] };
      }
    }
  }

  return null;
}
