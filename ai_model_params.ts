export type AiReasoningEffort =
  | 'auto'
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type AiResponseFormatMode = 'json_object' | 'json_schema' | 'auto';

export type ModelVendorGroup =
  | 'anthropic'
  | 'deepseek'
  | 'google'
  | 'openai'
  | 'xai'
  | 'other';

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

export const DEFAULT_AI_MODELS: string[] = [
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-opus-4-6',
  'claude-opus-4-7',
  'claude-opus-4-8',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-sonnet-4-6',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
  'deepseek-v4.1-flash',
  'deepseek-v4.1-flash-1017',
  'gemini-4-carbon',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6.2-astra',
  'gpt-6.2-sol',
  'grok-4.5',
  'grok-4.6',
  'grok-4.7',
];

export const MAX_GLOBAL_TOKENS = 393216;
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
  'xhigh',
  'max',
]);

export function isRemovedMediaModel(modelName: string): boolean {
  const low = String(modelName || '').trim().toLowerCase();
  if (!low) return false;
  return /^(?:gpt-image(?:$|-)|dall-e(?:$|-)|grok-imagine(?:$|-)|sora(?:$|-)|veo(?:$|-)|imagen(?:$|-))/.test(
    low,
  );
}

export interface ModelParamProfile {
  model: string;
  vendor: ModelVendorGroup;
  familyLabel: string;
  temperature: {
    visible: boolean;
    min: number;
    max: number;
    step: number;
    recommended: number;
    softCap?: number;
    hint: string;
  };
  topP: {
    visible: boolean;
    min: number;
    max: number;
    step: number;
    defaultSlider: number;
    softCap?: number;
    hint: string;
  };
  presencePenalty: {
    visible: boolean;
    min: number;
    max: number;
    step: number;
    hint: string;
  };
  frequencyPenalty: {
    visible: boolean;
    min: number;
    max: number;
    step: number;
    hint: string;
  };
  reasoningEffort: {
    visible: boolean;
    options: AiReasoningEffort[];
    effective: AiReasoningEffort;
    defaultValue: AiReasoningEffort | null;
    canDisable: boolean;
    hint: string;
  };
  maxTokens: {
    visible: boolean;
    min: number;
    max: number;
    field: 'max_tokens' | 'max_completion_tokens';
    hint: string;
  };
  seed: {
    visible: boolean;
    hint: string;
  };
  responseFormat: {
    visible: boolean;
    options: AiResponseFormatMode[];
    effective: AiResponseFormatMode;
    hint: string;
  };
  hiddenSummary: string[];
}

function resolveEffectiveEffort(
  rawEffort: AiReasoningEffort | undefined,
  allowed: AiReasoningEffort[],
  defaultEffort: AiReasoningEffort | null = null,
): AiReasoningEffort {
  const requested = rawEffort && REASONING_EFFORT_SET.has(rawEffort) ? rawEffort : 'auto';
  if (requested === 'auto') {
    return defaultEffort ?? (allowed.includes('auto') ? 'auto' : allowed[0] || 'auto');
  }
  if (allowed.includes(requested)) return requested;

  // Cross-vendor compatibility fallback mapping per guide
  if (requested === 'minimal') {
    if (allowed.includes('low')) return 'low';
  }
  if (requested === 'xhigh') {
    if (allowed.includes('high')) return 'high';
  }
  if (requested === 'max') {
    if (allowed.includes('xhigh')) return 'xhigh';
    if (allowed.includes('high')) return 'high';
  }
  if (requested === 'medium') {
    if (allowed.includes('high')) return 'high';
    if (allowed.includes('low')) return 'low';
  }
  if (requested === 'none') {
    return defaultEffort ?? (allowed.includes('auto') ? 'auto' : allowed[0] || 'auto');
  }
  return defaultEffort ?? (allowed.includes('auto') ? 'auto' : allowed[0] || 'auto');
}

function resolveEffectiveResponseFormat(
  rawFormat: AiResponseFormatMode | undefined,
  allowed: AiResponseFormatMode[],
): AiResponseFormatMode {
  const req = rawFormat || 'json_object';
  if (allowed.includes(req)) return req;
  if (req === 'json_object' && allowed.includes('json_schema')) return 'json_schema';
  if (req === 'json_schema' && allowed.includes('json_object')) return 'json_object';
  return allowed[0] || 'auto';
}

export function getModelParamProfile(
  modelName: string,
  reasoningEffort: AiReasoningEffort = 'auto',
  responseFormat: AiResponseFormatMode = 'json_object',
): ModelParamProfile {
  const rawModel = String(modelName || '').trim();
  const low = rawModel.toLowerCase();

  // 1. Anthropic Claude series (11 models)
  if (low.startsWith('claude-') || low.includes('anthropic')) {
    const is46 = low === 'claude-opus-4-6' || low === 'claude-sonnet-4-6';
    const isOpus55 = low === 'claude-opus-5-5';
    const isSonnet55 = low === 'claude-sonnet-5-5';
    const isFable = low.startsWith('claude-fable');
    const isOpus5 = low === 'claude-opus-5';

    let reasoningOptions: AiReasoningEffort[];
    let defaultEffort: AiReasoningEffort = 'high';
    let canDisable = true;
    let reasoningHint = '';

    if (is46) {
      reasoningOptions = ['none', 'low', 'medium', 'high', 'max'];
      canDisable = true;
      reasoningHint = '原生分级：none（关闭思考）/ low / medium / high（默认）/ max（不支持 xhigh）。';
    } else if (isOpus55) {
      reasoningOptions = ['low', 'medium', 'high', 'xhigh', 'max'];
      defaultEffort = 'medium';
      canDisable = false;
      reasoningHint = '原生分级：low / medium（默认）/ high / xhigh / max（不可关闭思考）。';
    } else if (isSonnet55) {
      reasoningOptions = ['low', 'medium', 'high', 'xhigh', 'max'];
      canDisable = false;
      reasoningHint = '原生分级：low / medium / high（默认）/ xhigh / max（不可关闭思考）。';
    } else if (isFable) {
      reasoningOptions = ['low', 'medium', 'high', 'xhigh', 'max'];
      canDisable = false;
      reasoningHint = '原生分级：low / medium / high（默认）/ xhigh / max（强制思考）。';
    } else if (isOpus5) {
      reasoningOptions = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
      canDisable = true;
      reasoningHint = '原生分级：none（关闭思考）/ low / medium / high（默认）/ xhigh / max。';
    } else {
      // claude-opus-4-7, claude-opus-4-8, claude-sonnet-5, or other custom claude
      reasoningOptions = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
      canDisable = true;
      reasoningHint = '原生分级：none（关闭思考）/ low / medium / high（默认）/ xhigh / max。';
    }

    const effectiveEffort = resolveEffectiveEffort(reasoningEffort, reasoningOptions, defaultEffort);
    const is46ExplicitOff = is46 && effectiveEffort === 'none';
    const is46Thinking = is46 && ['low', 'medium', 'high', 'max'].includes(effectiveEffort);

    const maxTok = isFable ? 128000 : 300000;
    const maxTokHint = isFable
      ? '限制单次最多输出多少内容（约 1 单位 ≈ 0.7 个汉字），上限 128,000，含思考过程。'
      : '限制单次最多输出长度（普通请求上限 128,000，批处理可达 300,000，含思考过程）；一般留空即可。';

    const rfOptions: AiResponseFormatMode[] = ['json_schema', 'auto'];
    const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

    const hiddenSummary: string[] = [];
    if (!is46ExplicitOff) hiddenSummary.push('随机度');
    if (!is46) hiddenSummary.push('选词范围');
    hiddenSummary.push('新词倾向', '防重复', '固定种子');

    return {
      model: rawModel,
      vendor: 'anthropic',
      familyLabel: is46 ? 'Claude 4.6' : isFable ? 'Claude Fable 5' : 'Claude 4.7+/5',
      temperature: {
        visible: is46ExplicitOff,
        min: 0,
        max: 1,
        step: 0.1,
        recommended: 0.2,
        hint: '控制发挥自由度（0~1，越低越稳重精准，翻译推荐 0.2）；仅 Claude 4.6 选 none 时可调。',
      },
      topP: {
        visible: is46,
        min: is46Thinking ? 0.95 : 0,
        max: 1,
        step: is46Thinking ? 0.01 : 0.05,
        defaultSlider: 1,
        hint: is46Thinking
          ? '思考模式下限制从最稳妥的候选词里挑选（仅限 0.95~1.0，默认即可）。'
          : '关闭思考时限制选词范围（0~1，越低越保守；一般保持默认）。',
      },
      presencePenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Claude 系列不支持新词倾向调节。',
      },
      frequencyPenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Claude 系列不支持防重复调节。',
      },
      reasoningEffort: {
        visible: true,
        options: reasoningOptions,
        effective: effectiveEffort,
        defaultValue: defaultEffort,
        canDisable,
        hint: reasoningHint,
      },
      maxTokens: {
        visible: true,
        min: 16,
        max: maxTok,
        field: 'max_tokens',
        hint: maxTokHint,
      },
      seed: {
        visible: false,
        hint: 'Claude 系列不支持固定随机种子。',
      },
      responseFormat: {
        visible: true,
        options: rfOptions,
        effective: effectiveRf,
        hint: '要求 AI 按固定结构返回，方便软件自动解析入库；Claude 仅支持「严格结构化 JSON」或不限制。',
      },
      hiddenSummary,
    };
  }

  // 2. DeepSeek V4.1 Flash series
  if (low.startsWith('deepseek-v4.1-flash')) {
    const reasoningOptions: AiReasoningEffort[] = ['none', 'low', 'high', 'max'];
    const defaultEffort: AiReasoningEffort = 'high';
    const effectiveEffort = resolveEffectiveEffort(reasoningEffort, reasoningOptions, defaultEffort);
    const thinkingActive = effectiveEffort !== 'none';
    const rfOptions: AiResponseFormatMode[] = ['json_object', 'auto'];
    const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

    return {
      model: rawModel,
      vendor: 'deepseek',
      familyLabel: 'DeepSeek V4.1 Flash',
      temperature: {
        visible: !thinkingActive,
        min: 0,
        max: 2,
        step: 0.1,
        recommended: 1.0,
        hint: '控制发挥自由度（0~2，越低越稳重，推荐 0.2~1.0）；仅在设为 none（不思考）时生效。',
      },
      topP: {
        visible: thinkingActive,
        min: 0.95,
        max: 1.0,
        step: 0.01,
        defaultSlider: 1.0,
        hint: '思考模式下控制选词保守度（有效范围 0.95~1.0，越接近 1 越丰富，填低会自动按 0.95 处理）。',
      },
      presencePenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'DeepSeek V4.1 Flash 已取消新词倾向调节。',
      },
      frequencyPenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'DeepSeek V4.1 Flash 已取消防重复调节。',
      },
      reasoningEffort: {
        visible: true,
        options: reasoningOptions,
        effective: effectiveEffort,
        defaultValue: defaultEffort,
        canDisable: true,
        hint: '原生分级：none（关闭思考）/ low / high（默认）/ max；选 none 可开启随机度调节。',
      },
      maxTokens: {
        visible: true,
        min: 16,
        max: 393216,
        field: 'max_tokens',
        hint: '限制单次最多输出长度（上限 393,216）；留空时系统会按思考状态自动分配充足额度。',
      },
      seed: {
        visible: false,
        hint: 'DeepSeek 系列不支持固定随机种子。',
      },
      responseFormat: {
        visible: true,
        options: rfOptions,
        effective: effectiveRf,
        hint: '要求 AI 按固定格式输出，方便软件自动解析；选「标准 JSON 格式」即可。',
      },
      hiddenSummary: [
        thinkingActive ? '随机度(仅不思考时可用)' : '选词范围(仅思考时可用)',
        '新词倾向',
        '防重复',
        '固定种子',
      ],
    };
  }

  // 3. Google Gemini 4 series
  if (low.startsWith('gemini-4')) {
    const isCarbon = low === 'gemini-4-carbon';
    const reasoningOptions: AiReasoningEffort[] = isCarbon
      ? ['low', 'medium', 'high']
      : ['low', 'medium', 'high', 'xhigh'];
    const defaultEffort: AiReasoningEffort = isCarbon ? 'medium' : 'high';
    const effectiveEffort = resolveEffectiveEffort(reasoningEffort, reasoningOptions, defaultEffort);
    const rfOptions: AiResponseFormatMode[] = ['json_object', 'json_schema', 'auto'];
    const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

    return {
      model: rawModel,
      vendor: 'google',
      familyLabel: isCarbon ? 'Gemini 4 Carbon' : 'Gemini 4',
      temperature: {
        visible: false,
        min: 0,
        max: 2,
        step: 0.1,
        recommended: 1.0,
        hint: 'Gemini 4 系列已停用随机度调节。',
      },
      topP: {
        visible: false,
        min: 0,
        max: 1,
        step: 0.05,
        defaultSlider: 1,
        hint: 'Gemini 4 系列已停用选词范围调节。',
      },
      presencePenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Gemini 4 系列不支持新词倾向调节。',
      },
      frequencyPenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Gemini 4 系列不支持防重复调节。',
      },
      reasoningEffort: {
        visible: true,
        options: reasoningOptions,
        effective: effectiveEffort,
        defaultValue: defaultEffort,
        canDisable: false,
        hint: isCarbon
          ? '原生分级（不可关闭）：low / medium（默认）/ high。'
          : '原生分级（不可关闭）：low / medium / high（默认）/ xhigh。',
      },
      maxTokens: {
        visible: true,
        min: 16,
        max: 65536,
        field: 'max_tokens',
        hint: '限制单次最多输出长度（上限 65,536，含思考过程）；一般留空由系统自动控制即可。',
      },
      seed: {
        visible: true,
        hint: '填入任意整数（如 42），能让相同词条每次翻译的结果尽量保持一致；留空则每次随机。',
      },
      responseFormat: {
        visible: true,
        options: rfOptions,
        effective: effectiveRf,
        hint: '要求 AI 按规定 JSON 格式返回，方便软件自动拆词；选「标准 JSON 格式」即可。',
      },
      hiddenSummary: ['随机度', '选词范围', '新词倾向', '防重复'],
    };
  }

  // 4. OpenAI GPT 5.6 / 6.x series
  const isOpenAiToggleable =
    low === 'gpt-5.6-sol' ||
    low === 'gpt-5.6-terra' ||
    low === 'gpt-6-sol' ||
    low === 'gpt-6.1-terra';
  const isOpenAiMandatory =
    low === 'gpt-6-astra' ||
    low === 'gpt-6.1-sol' ||
    low === 'gpt-6.2-astra' ||
    low === 'gpt-6.2-sol';

  if (isOpenAiToggleable || isOpenAiMandatory) {
    const reasoningOptions: AiReasoningEffort[] = isOpenAiToggleable
      ? ['none', 'low', 'medium', 'high', 'xhigh', 'max']
      : ['low', 'medium', 'high', 'xhigh', 'max'];
    const defaultEffort: AiReasoningEffort = 'medium';
    const effectiveEffort = resolveEffectiveEffort(reasoningEffort, reasoningOptions, defaultEffort);
    const samplingEnabled = isOpenAiToggleable && effectiveEffort === 'none';
    const rfOptions: AiResponseFormatMode[] = ['json_object', 'json_schema', 'auto'];
    const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

    const hiddenSummary: string[] = [];
    if (!samplingEnabled) {
      hiddenSummary.push('随机度', '选词范围', '新词倾向', '防重复');
    }
    hiddenSummary.push('固定种子(官方已停用)');

    return {
      model: rawModel,
      vendor: 'openai',
      familyLabel: isOpenAiToggleable ? 'OpenAI GPT · 可关思考' : 'OpenAI GPT · 强制思考',
      temperature: {
        visible: samplingEnabled,
        min: 0,
        max: 2,
        step: 0.1,
        recommended: 0.2,
        hint: '控制发挥自由度（越低越稳重，翻译推荐 0.2）；只有把思考深度设为 none 时才能调节。',
      },
      topP: {
        visible: samplingEnabled,
        min: 0,
        max: 1,
        step: 0.05,
        defaultSlider: 1,
        hint: '限制选词候选范围（越低越保守，默认 1.0）；只有设为 none 时才能调节。',
      },
      presencePenalty: {
        visible: samplingEnabled,
        min: -2,
        max: 2,
        step: 0.1,
        hint: '数值越高越鼓励给出不同风格的译词（-2~2，默认 0）；仅设为 none 时可调。',
      },
      frequencyPenalty: {
        visible: samplingEnabled,
        min: -2,
        max: 2,
        step: 0.1,
        hint: '数值越高越能减少重复输出同一个词（-2~2，默认 0）；仅设为 none 时可调。',
      },
      reasoningEffort: {
        visible: true,
        options: reasoningOptions,
        effective: effectiveEffort,
        defaultValue: defaultEffort,
        canDisable: isOpenAiToggleable,
        hint: isOpenAiToggleable
          ? '原生分级：none / low / medium（默认）/ high / xhigh / max；选 none 后可调采样参数。'
          : '原生分级（不可关闭）：low / medium（默认）/ high / xhigh / max。',
      },
      maxTokens: {
        visible: true,
        min: 16,
        max: 128000,
        field: 'max_completion_tokens',
        hint: '限制单次最多输出长度（上限 128,000，含思考过程）；一般留空由系统自动控制即可。',
      },
      seed: {
        visible: false,
        hint: 'OpenAI 新模型已停用固定随机种子。',
      },
      responseFormat: {
        visible: true,
        options: rfOptions,
        effective: effectiveRf,
        hint: '要求 AI 按规定 JSON 格式返回，方便软件自动解析入库；选「标准 JSON 格式」即可。',
      },
      hiddenSummary,
    };
  }

  // 5. xAI / SpaceXSI Grok series
  if (low === 'grok-4.5' || low === 'grok-4.6' || low === 'grok-4.7' || low.startsWith('grok-4')) {
    const is45 = low === 'grok-4.5';
    const reasoningOptions: AiReasoningEffort[] = is45
      ? ['low', 'medium', 'high']
      : ['low', 'medium', 'high', 'xhigh'];
    const defaultEffort: AiReasoningEffort = 'high';
    const effectiveEffort = resolveEffectiveEffort(reasoningEffort, reasoningOptions, defaultEffort);
    const rfOptions: AiResponseFormatMode[] = ['json_object', 'json_schema', 'auto'];
    const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

    return {
      model: rawModel,
      vendor: 'xai',
      familyLabel: is45 ? 'xAI Grok 4.5' : 'xAI Grok 4.6/4.7',
      temperature: {
        visible: true,
        min: 0,
        max: 2,
        step: 0.1,
        recommended: 0.7,
        softCap: 1.0,
        hint: '控制发挥自由度：越低越严谨稳定（翻译推荐 0.2~0.7）；调到 1.0 以上会按 1.0 封顶。',
      },
      topP: {
        visible: true,
        min: 0,
        max: 1,
        step: 0.05,
        defaultSlider: 0.95,
        softCap: 0.95,
        hint: '控制选词保守程度（0~1，默认及推荐 0.95）：越低越只选最稳妥的常见词。',
      },
      presencePenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Grok 4.5~4.7 不支持新词倾向调节。',
      },
      frequencyPenalty: {
        visible: false,
        min: -2,
        max: 2,
        step: 0.1,
        hint: 'Grok 4.5~4.7 不支持防重复调节。',
      },
      reasoningEffort: {
        visible: true,
        options: reasoningOptions,
        effective: effectiveEffort,
        defaultValue: defaultEffort,
        canDisable: false,
        hint: is45
          ? '原生分级（不可关闭）：low / medium / high（默认）。'
          : '原生分级（不可关闭）：low / medium / high（默认）/ xhigh。',
      },
      maxTokens: {
        visible: true,
        min: 16,
        max: 128000,
        field: 'max_tokens',
        hint: '限制单次最多输出的译文长度（默认上限 128,000，不含思考过程）；一般留空即可。',
      },
      seed: {
        visible: true,
        hint: '填入任意整数（如 42），能让相同词条每次翻译结果更一致；留空则每次随机。',
      },
      responseFormat: {
        visible: true,
        options: rfOptions,
        effective: effectiveRf,
        hint: '要求 AI 按规定 JSON 格式返回，方便软件自动解析入库；选「标准 JSON 格式」即可。',
      },
      hiddenSummary: ['新词倾向', '防重复'],
    };
  }

  // 6. Generic fallback for custom / legacy user models
  const isLegacyOSeries = /^o(?:1|3|4)(?:$|-)/i.test(low);
  const fallbackReasoningOptions: AiReasoningEffort[] = [
    'auto',
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ];
  const effectiveEffort = resolveEffectiveEffort(reasoningEffort, fallbackReasoningOptions);
  const rfOptions: AiResponseFormatMode[] = ['json_object', 'json_schema', 'auto'];
  const effectiveRf = resolveEffectiveResponseFormat(responseFormat, rfOptions);

  return {
    model: rawModel,
    vendor: low.startsWith('deepseek')
      ? 'deepseek'
      : low.startsWith('gemini')
        ? 'google'
        : low.startsWith('gpt') || isLegacyOSeries
          ? 'openai'
          : low.startsWith('grok')
            ? 'xai'
            : 'other',
    familyLabel: rawModel ? '自定义模型 · 通用模式' : '未选模型 · 通用模式',
    temperature: {
      visible: true,
      min: 0,
      max: 2,
      step: 0.1,
      recommended: DEFAULT_GROK_TEMPERATURE,
      hint: '控制发挥自由度（0~2）：数值越低翻译越稳重精准（推荐 0.2），过高容易胡乱发挥。',
    },
    topP: {
      visible: true,
      min: 0,
      max: 1,
      step: 0.05,
      defaultSlider: 1,
      hint: '控制选词范围（0~1）：越低越只选最稳妥的词；一般保持默认，与随机度二选一微调。',
    },
    presencePenalty: {
      visible: true,
      min: -2,
      max: 2,
      step: 0.1,
      hint: '控制新词倾向（-2~2）：调高更鼓励给出不同风格的译词，一般保持默认即可。',
    },
    frequencyPenalty: {
      visible: true,
      min: -2,
      max: 2,
      step: 0.1,
      hint: '控制重复度（-2~2）：调高能减少重复输出同一个词，一般保持默认即可。',
    },
    reasoningEffort: {
      visible: true,
      options: fallbackReasoningOptions,
      effective: effectiveEffort,
      defaultValue: null,
      canDisable: true,
      hint: '控制 AI 回答前先想多久；若当前接口不支持思考档位，后台会自动跳过重试。',
    },
    maxTokens: {
      visible: true,
      min: 16,
      max: 128000,
      field: isLegacyOSeries ? 'max_completion_tokens' : 'max_tokens',
      hint: '限制单次最多输出多少内容（16~128,000）；一般留空不限制即可。',
    },
    seed: {
      visible: true,
      hint: '填入任意整数（如 42）可让相同输入每次输出更一致；留空则每次随机生成。',
    },
    responseFormat: {
      visible: true,
      options: rfOptions,
      effective: effectiveRf,
      hint: '要求 AI 按固定 JSON 格式输出以便软件解析；若中转站不支持会自动降级兼容。',
    },
    hiddenSummary: [],
  };
}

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
    throw new Error(
      'reasoning_effort 必须是 auto、none、minimal、low、medium、high、xhigh 或 max',
    );
  }
  return 'auto';
}

export function normalizeAiVisionReasoningEffort(
  rawVal: unknown,
  strict = false,
): AiReasoningEffort {
  return normalizeGrokReasoningEffort(rawVal, strict);
}

export function normalizeGrokMaxTokens(
  rawVal: unknown,
  strict = false,
  maxCap = MAX_GLOBAL_TOKENS,
): number | null {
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
  return Math.min(maxCap, Math.max(16, rounded));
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
  if (s === 'json_schema' || s === 'schema') return 'json_schema';
  if (s === 'auto' || s === 'text' || s === 'none' || s === 'off') return 'auto';
  if (strict) {
    throw new Error('response_format 必须是 json_object、json_schema 或 auto');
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

export function countVisibleModelParams(
  modelName = '',
  reasoningEffort: AiReasoningEffort = 'auto',
  responseFormat: AiResponseFormatMode = 'json_object',
): number {
  const profile = getModelParamProfile(modelName, reasoningEffort, responseFormat);
  let count = 0;
  if (profile.reasoningEffort.visible) count += 1;
  if (profile.temperature.visible) count += 1;
  if (profile.topP.visible) count += 1;
  if (profile.presencePenalty.visible) count += 1;
  if (profile.frequencyPenalty.visible) count += 1;
  if (profile.maxTokens.visible) count += 1;
  if (profile.seed.visible) count += 1;
  if (profile.responseFormat.visible) count += 1;
  return count;
}

export function countCustomizedExtraModelParams(
  params: Partial<AiModelParams>,
  modelName = '',
): number {
  const profile = getModelParamProfile(
    modelName,
    params.grok_reasoning_effort || 'auto',
    params.grok_response_format || 'json_object',
  );
  let count = 0;
  if (
    profile.temperature.visible &&
    typeof params.grok_temperature === 'number' &&
    Number.isFinite(params.grok_temperature)
  ) {
    const safeTemp = Math.min(profile.temperature.max, Math.max(profile.temperature.min, params.grok_temperature));
    if (Math.abs(safeTemp - DEFAULT_GROK_TEMPERATURE) > 1e-6) count += 1;
  }
  if (profile.topP.visible && typeof params.grok_top_p === 'number') count += 1;
  if (profile.presencePenalty.visible && typeof params.grok_presence_penalty === 'number') count += 1;
  if (profile.frequencyPenalty.visible && typeof params.grok_frequency_penalty === 'number') count += 1;
  const isReasoningCustomized = profile.reasoningEffort.defaultValue
    ? profile.reasoningEffort.effective !== profile.reasoningEffort.defaultValue
    : profile.reasoningEffort.effective !== 'auto';
  if (profile.reasoningEffort.visible && isReasoningCustomized) count += 1;
  if (profile.maxTokens.visible && typeof params.grok_max_tokens === 'number') count += 1;
  if (profile.seed.visible && typeof params.grok_seed === 'number') count += 1;
  if (profile.responseFormat.visible && profile.responseFormat.effective === 'auto') count += 1;
  return count;
}

export function countCustomizedModalParams(
  params: Partial<AiModelParams>,
  modelName = '',
): number {
  const profile = getModelParamProfile(
    modelName,
    params.grok_reasoning_effort || 'auto',
    params.grok_response_format || 'json_object',
  );
  let count = 0;
  if (
    profile.temperature.visible &&
    typeof params.grok_temperature === 'number' &&
    Number.isFinite(params.grok_temperature)
  ) {
    const safeTemp = Math.min(profile.temperature.max, Math.max(profile.temperature.min, params.grok_temperature));
    if (Math.abs(safeTemp - DEFAULT_GROK_TEMPERATURE) > 1e-6) count += 1;
  }
  if (profile.topP.visible && typeof params.grok_top_p === 'number') count += 1;
  if (profile.presencePenalty.visible && typeof params.grok_presence_penalty === 'number') count += 1;
  if (profile.frequencyPenalty.visible && typeof params.grok_frequency_penalty === 'number') count += 1;
  if (profile.maxTokens.visible && typeof params.grok_max_tokens === 'number') count += 1;
  if (profile.seed.visible && typeof params.grok_seed === 'number') count += 1;
  if (profile.responseFormat.visible && profile.responseFormat.effective === 'auto') count += 1;
  return count;
}

export function buildLexiconJsonSchemaResponseFormat(targetLangs?: string[]): Record<string, unknown> {
  const langs =
    Array.isArray(targetLangs) && targetLangs.length > 0
      ? targetLangs.map((x) => String(x).trim()).filter(Boolean)
      : ['zh', 'en', 'ja', 'ko'];
  const properties: Record<string, unknown> = {};
  for (const lang of langs) {
    properties[lang] = {
      type: 'array',
      items: { type: 'string' },
    };
  }
  return {
    type: 'json_schema',
    json_schema: {
      name: 'lexicon_translations',
      strict: true,
      schema: {
        type: 'object',
        properties,
        required: langs,
        additionalProperties: false,
      },
    },
  };
}

export function buildChatCompletionsPayload(args: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  params: Partial<AiModelParams>;
  targetLangs?: string[];
}): Record<string, unknown> {
  const normalized = normalizeAiModelParams(args.params, DEFAULT_AI_MODEL_PARAMS, false);
  const profile = getModelParamProfile(
    args.model,
    normalized.grok_reasoning_effort,
    normalized.grok_response_format,
  );

  const payload: Record<string, unknown> = {
    model: args.model,
    messages: args.messages,
  };

  if (profile.temperature.visible) {
    const tempVal = Math.min(profile.temperature.max, Math.max(profile.temperature.min, normalized.grok_temperature));
    // Claude 4.6 rejects both temperature & top_p specified simultaneously; omit temperature if user explicitly set top_p
    if (!(profile.vendor === 'anthropic' && profile.topP.visible && normalized.grok_top_p !== null)) {
      payload.temperature = Math.round(tempVal * 100) / 100;
    }
  }

  if (profile.topP.visible && normalized.grok_top_p !== null) {
    const topPVal = Math.min(profile.topP.max, Math.max(profile.topP.min, normalized.grok_top_p));
    payload.top_p = Math.round(topPVal * 100) / 100;
  }

  if (profile.presencePenalty.visible && normalized.grok_presence_penalty !== null) {
    payload.presence_penalty = normalized.grok_presence_penalty;
  }

  if (profile.frequencyPenalty.visible && normalized.grok_frequency_penalty !== null) {
    payload.frequency_penalty = normalized.grok_frequency_penalty;
  }

  const isDefaultReasoning =
    normalized.grok_reasoning_effort === 'auto' ||
    (profile.reasoningEffort.defaultValue !== null &&
      profile.reasoningEffort.effective === profile.reasoningEffort.defaultValue);
  if (
    profile.reasoningEffort.visible &&
    profile.reasoningEffort.effective !== 'auto' &&
    !isDefaultReasoning
  ) {
    payload.reasoning_effort = profile.reasoningEffort.effective;
  }

  if (profile.maxTokens.visible && normalized.grok_max_tokens !== null) {
    const cappedMax = Math.min(profile.maxTokens.max, Math.max(profile.maxTokens.min, normalized.grok_max_tokens));
    payload[profile.maxTokens.field] = cappedMax;
  }

  if (profile.seed.visible && normalized.grok_seed !== null) {
    payload.seed = normalized.grok_seed;
  }

  if (profile.responseFormat.visible) {
    if (profile.responseFormat.effective === 'json_schema') {
      payload.response_format = buildLexiconJsonSchemaResponseFormat(args.targetLangs);
    } else if (profile.responseFormat.effective === 'json_object') {
      payload.response_format = { type: 'json_object' };
    }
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
      low.includes('json_schema') ||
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

export type AiFilterErrorPolicy = 'skip' | 'download';
export type AiFilterTgTargetMode = 'auto_preset' | 'existing';

export const DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE = 'AI精选 · {preset}';

export const LEGACY_ARCHIVE_PRESET_ID = 'preset-legacy-archive';
export const LEGACY_ARCHIVE_PRESET_NAME = '历史默认预设';
export const PROMPT_MAJOR_CHANGE_THRESHOLD = 0.45;

export interface AiFilterPromptPreset {
  id: string;
  name: string;
  prompt: string;
  folderName: string;
  skipPassedPresetIds: string[];
  skipRejectedPresetIds: string[];
}

export interface AiFilterSettings {
  ai_filter_enabled: boolean;
  ai_filter_batch_size: number;
  ai_filter_prefetch_size: number;
  ai_filter_prompt: string;
  ai_filter_prompt_presets: AiFilterPromptPreset[];
  ai_filter_active_preset_id: string;
  ai_filter_error_policy: AiFilterErrorPolicy;
  ai_filter_skip_rejected: boolean;
  ai_filter_skip_passed: boolean;
  ai_filter_skip_rejected_preset_ids: string[];
  ai_filter_skip_passed_preset_ids: string[];
  ai_filter_max_images: number;
  ai_filter_tg_push_enabled: boolean;
  ai_filter_tg_target_mode: AiFilterTgTargetMode;
  ai_filter_tg_target_chat_id: string;
  ai_filter_tg_target_title: string;
  ai_filter_tg_group_template: string;
  ai_filter_tg_album_batch: boolean;
  ai_filter_tg_include_source: boolean;
  ai_filter_tg_delete_local: boolean;
}

const WINDOWS_RESERVED_FOLDER_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export function sanitizePresetFolderName(
  rawName: string,
  existingFolderNames?: Iterable<string>,
  fallback = 'ai_preset',
): string {
  const cleanOnce = (val: string) =>
    String(val || '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\.{2,}/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[.\s_]+|[.\s]+$/g, '');

  let base = cleanOnce(rawName) || cleanOnce(fallback) || 'ai_preset';
  if (WINDOWS_RESERVED_FOLDER_NAMES.has(base.toUpperCase())) {
    base = `_${base}`;
  }
  base = base.slice(0, 48).replace(/[.\s]+$/g, '') || 'ai_preset';

  const used = new Set<string>();
  if (existingFolderNames) {
    for (const item of existingFolderNames) {
      const s = String(item || '').trim().toLowerCase();
      if (s) used.add(s);
    }
  }
  if (!used.has(base.toLowerCase())) {
    return base;
  }
  let idx = 2;
  while (idx < 1000) {
    const suffix = `_${idx}`;
    const candidate = `${base.slice(0, Math.max(1, 48 - suffix.length))}${suffix}`;
    if (!used.has(candidate.toLowerCase())) {
      return candidate;
    }
    idx += 1;
  }
  return `${base.slice(0, 40)}_${Date.now() % 100000}`;
}

export interface PromptDiffAssessment {
  diffRatio: number;
  diffPct: number;
  similarity: number;
  isMajorChange: boolean;
  suggestedAction: 'create' | 'update';
}

function normalizePromptForDiff(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function calculatePromptDiffRatio(oldPrompt: string, newPrompt: string): PromptDiffAssessment {
  const a = normalizePromptForDiff(oldPrompt);
  const b = normalizePromptForDiff(newPrompt);
  if (a === b) {
    return {
      diffRatio: 0,
      diffPct: 0,
      similarity: 1,
      isMajorChange: false,
      suggestedAction: 'update',
    };
  }
  if (!a || !b) {
    return {
      diffRatio: 1,
      diffPct: 100,
      similarity: 0,
      isMajorChange: true,
      suggestedAction: 'create',
    };
  }

  const buildGrams = (text: string, n: number): { map: Map<string, number>; total: number } => {
    const map = new Map<string, number>();
    if (text.length <= n) {
      map.set(text, 1);
      return { map, total: 1 };
    }
    const total = text.length - n + 1;
    for (let i = 0; i < total; i += 1) {
      const gram = text.slice(i, i + n);
      map.set(gram, (map.get(gram) || 0) + 1);
    }
    return { map, total };
  };

  const n = Math.min(a.length, b.length) < 2 ? 1 : 2;
  const gA = buildGrams(a, n);
  const gB = buildGrams(b, n);
  let overlap = 0;
  for (const [gram, cntA] of gA.map.entries()) {
    const cntB = gB.map.get(gram) || 0;
    if (cntB > 0) overlap += Math.min(cntA, cntB);
  }
  const similarity = Math.max(0, Math.min(1, (2 * overlap) / (gA.total + gB.total)));
  const diffRatio = Math.max(0, Math.min(1, 1 - similarity));
  const diffPct = Math.round(diffRatio * 100);
  const isMajorChange = diffRatio >= PROMPT_MAJOR_CHANGE_THRESHOLD;
  return {
    diffRatio: Math.round(diffRatio * 1000) / 1000,
    diffPct,
    similarity: Math.round(similarity * 1000) / 1000,
    isMajorChange,
    suggestedAction: isMajorChange ? 'create' : 'update',
  };
}

export function normalizePresetIdList(raw: unknown, fallback: string[] = []): string[] {
  const src = Array.isArray(raw) ? raw : fallback;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of src) {
    const clean = String(item ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 64) break;
  }
  return out;
}

export const DEFAULT_AI_FILTER_PRESET_ID = 'preset-default';
export const DEFAULT_AI_FILTER_PROMPT = '';

export const DEFAULT_AI_FILTER_PROMPT_PRESETS: AiFilterPromptPreset[] = [
  {
    id: DEFAULT_AI_FILTER_PRESET_ID,
    name: '默认预设',
    prompt: '',
    folderName: '默认预设',
    skipPassedPresetIds: [DEFAULT_AI_FILTER_PRESET_ID],
    skipRejectedPresetIds: [DEFAULT_AI_FILTER_PRESET_ID],
  },
];

export const DEFAULT_AI_FILTER_BATCH_SIZE = 5;
export const DEFAULT_AI_FILTER_PREFETCH_SIZE = 100;
export const DEFAULT_AI_FILTER_MAX_IMAGES = 100;

export const DEFAULT_AI_FILTER_SETTINGS: AiFilterSettings = {
  ai_filter_enabled: false,
  ai_filter_batch_size: DEFAULT_AI_FILTER_BATCH_SIZE,
  ai_filter_prefetch_size: DEFAULT_AI_FILTER_PREFETCH_SIZE,
  ai_filter_prompt: DEFAULT_AI_FILTER_PROMPT,
  ai_filter_prompt_presets: DEFAULT_AI_FILTER_PROMPT_PRESETS.map((item) => ({
    ...item,
    skipPassedPresetIds: [...item.skipPassedPresetIds],
    skipRejectedPresetIds: [...item.skipRejectedPresetIds],
  })),
  ai_filter_active_preset_id: DEFAULT_AI_FILTER_PRESET_ID,
  ai_filter_error_policy: 'skip',
  ai_filter_skip_rejected: true,
  ai_filter_skip_passed: true,
  ai_filter_skip_rejected_preset_ids: [DEFAULT_AI_FILTER_PRESET_ID],
  ai_filter_skip_passed_preset_ids: [DEFAULT_AI_FILTER_PRESET_ID],
  ai_filter_max_images: DEFAULT_AI_FILTER_MAX_IMAGES,
  ai_filter_tg_push_enabled: false,
  ai_filter_tg_target_mode: 'auto_preset',
  ai_filter_tg_target_chat_id: '',
  ai_filter_tg_target_title: '',
  ai_filter_tg_group_template: DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
  ai_filter_tg_album_batch: true,
  ai_filter_tg_include_source: true,
  ai_filter_tg_delete_local: false,
};

export function normalizeAiTgTargetChatId(raw: unknown): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return '';
  if (clean.toLowerCase() === 'me') return 'me';
  const m = clean.match(/^-?\d{1,32}$/);
  return m ? m[0] : '';
}

export function normalizeAiTgGroupTemplate(raw: unknown): string {
  const clean = String(raw ?? '')
    .replace(/[\r\n\t\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return clean || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE;
}

export function renderAiTgGroupTitle(
  template: string | undefined | null,
  presetName?: string | null,
  fallbackTag?: string | null,
): string {
  const cleanPreset = String(presetName ?? '').replace(/[\r\n\x00-\x1f]/g, ' ').trim() || '默认预设';
  const cleanTag = String(fallbackTag ?? '').replace(/[\r\n\x00-\x1f]/g, ' ').trim() || cleanPreset;
  const tpl = normalizeAiTgGroupTemplate(template);
  let rendered = tpl
    .replace(/\{(?:preset|预设名)\}/gi, cleanPreset)
    .replace(/\{(?:tag|标签)\}/gi, cleanTag)
    .replace(/\s+/g, ' ')
    .trim();
  if (!rendered) {
    rendered = `AI精选 · ${cleanPreset}`;
  }
  return rendered.slice(0, 128).trim() || `AI精选 · ${cleanPreset}`.slice(0, 128);
}

export function normalizeAiFilterBatchSize(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_AI_FILTER_BATCH_SIZE;
  return Math.min(100, Math.max(1, Math.round(n)));
}

export function normalizeAiFilterPrefetchSize(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_AI_FILTER_PREFETCH_SIZE;
  return Math.min(500, Math.max(1, Math.round(n)));
}

export function normalizeAiFilterMaxImages(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_AI_FILTER_MAX_IMAGES;
  return Math.min(100000, Math.max(1, Math.round(n)));
}

export function normalizeAiFilterPromptPresets(
  raw: unknown,
  fallback: AiFilterPromptPreset[] = DEFAULT_AI_FILTER_PROMPT_PRESETS,
): AiFilterPromptPreset[] {
  const sourceList = Array.isArray(raw) ? raw : fallback;
  const out: AiFilterPromptPreset[] = [];
  const seenIds = new Set<string>();
  const usedFolders = new Set<string>();
  for (const item of sourceList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = String(obj.id ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const rawName = String(obj.name ?? '').trim().slice(0, 40);
    const rawPromptItem = String(obj.prompt ?? '')
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, 4000);
    const isUntouchedLegacyFoot =
      rawId === 'preset-default-foot' && rawName === '默认 · 足部/鞋袜特写';
    const prompt = isUntouchedLegacyFoot ? '' : rawPromptItem;
    const allowBlankPrompt = isUntouchedLegacyFoot || rawId === DEFAULT_AI_FILTER_PRESET_ID;
    if (!prompt && !allowBlankPrompt) continue;

    const name = isUntouchedLegacyFoot ? '默认预设' : rawName || `预设 ${out.length + 1}`;
    let id = isUntouchedLegacyFoot ? DEFAULT_AI_FILTER_PRESET_ID : rawId || `preset-${out.length + 1}`;
    while (seenIds.has(id)) {
      id = `${id}-${out.length + 1}`;
    }
    seenIds.add(id);

    const rawFolder = isUntouchedLegacyFoot
      ? '默认预设'
      : String(obj.folderName ?? obj.folder_name ?? '').trim();
    const folderName = sanitizePresetFolderName(rawFolder || name, usedFolders, id);
    usedFolders.add(folderName.toLowerCase());

    const rawSkipPassed = obj.skipPassedPresetIds ?? obj.skip_passed_preset_ids;
    const rawSkipRejected = obj.skipRejectedPresetIds ?? obj.skip_rejected_preset_ids;
    const remapLegacyIds = (ids: string[]) =>
      isUntouchedLegacyFoot
        ? Array.from(new Set(ids.map((x) => (x === 'preset-default-foot' ? id : x))))
        : ids;
    const skipPassedPresetIds = Array.isArray(rawSkipPassed)
      ? remapLegacyIds(normalizePresetIdList(rawSkipPassed))
      : [id];
    const skipRejectedPresetIds = Array.isArray(rawSkipRejected)
      ? remapLegacyIds(normalizePresetIdList(rawSkipRejected))
      : [id];

    out.push({
      id,
      name,
      prompt,
      folderName,
      skipPassedPresetIds,
      skipRejectedPresetIds,
    });
    if (out.length >= 50) break;
  }
  return out;
}

export function areAiFilterPromptPresetsEqual(
  a: AiFilterPromptPreset[] | undefined,
  b: AiFilterPromptPreset[] | undefined,
): boolean {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  const sameArr = (x?: string[], y?: string[]) => {
    const ax = Array.isArray(x) ? x : [];
    const ay = Array.isArray(y) ? y : [];
    return ax.length === ay.length && ax.every((v, idx) => v === ay[idx]);
  };
  for (let i = 0; i < listA.length; i += 1) {
    if (
      listA[i].id !== listB[i].id ||
      listA[i].name !== listB[i].name ||
      listA[i].prompt !== listB[i].prompt ||
      listA[i].folderName !== listB[i].folderName ||
      !sameArr(listA[i].skipPassedPresetIds, listB[i].skipPassedPresetIds) ||
      !sameArr(listA[i].skipRejectedPresetIds, listB[i].skipRejectedPresetIds)
    ) {
      return false;
    }
  }
  return true;
}

export function normalizeAiFilterSettings(
  raw: Partial<AiFilterSettings> | Partial<Record<string, unknown>> | null | undefined,
  fallback: AiFilterSettings = DEFAULT_AI_FILTER_SETTINGS,
): AiFilterSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<string, unknown>>;
  const rawPolicy = String(
    'ai_filter_error_policy' in src ? src.ai_filter_error_policy : fallback.ai_filter_error_policy,
  )
    .trim()
    .toLowerCase();
  const fallbackPresets = Array.isArray(fallback.ai_filter_prompt_presets)
    ? fallback.ai_filter_prompt_presets
    : DEFAULT_AI_FILTER_PROMPT_PRESETS;
  const presets =
    'ai_filter_prompt_presets' in src && Array.isArray(src.ai_filter_prompt_presets)
      ? normalizeAiFilterPromptPresets(src.ai_filter_prompt_presets, fallbackPresets)
      : normalizeAiFilterPromptPresets(fallbackPresets, DEFAULT_AI_FILTER_PROMPT_PRESETS);

  const rawPrompt =
    'ai_filter_prompt' in src
      ? String(src.ai_filter_prompt ?? '').replace(/\r\n/g, '\n').trim()
      : fallback.ai_filter_prompt;
  let promptVal = (rawPrompt || DEFAULT_AI_FILTER_PROMPT).slice(0, 4000);

  const rawActiveIdRaw = String(
    'ai_filter_active_preset_id' in src
      ? src.ai_filter_active_preset_id ?? ''
      : fallback.ai_filter_active_preset_id ?? '',
  )
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const migratedFromLegacyFoot =
    rawActiveIdRaw === 'preset-default-foot' &&
    !presets.some((p) => p.id === 'preset-default-foot') &&
    presets.some((p) => p.id === DEFAULT_AI_FILTER_PRESET_ID);
  const rawActiveId = migratedFromLegacyFoot ? DEFAULT_AI_FILTER_PRESET_ID : rawActiveIdRaw;

  let activePreset = presets.find((p) => p.id === rawActiveId);
  if (!activePreset && presets.length > 0) {
    activePreset =
      presets.find((p) => p.prompt === promptVal) ||
      presets.find((p) => p.id === fallback.ai_filter_active_preset_id) ||
      presets[0];
  }
  const activePresetId = activePreset ? activePreset.id : '';
  if (
    activePreset &&
    activePreset.id === DEFAULT_AI_FILTER_PRESET_ID &&
    !activePreset.prompt &&
    promptVal.startsWith('二次元插画/同人图，画面必须突出展示脚部或鞋袜特写')
  ) {
    promptVal = '';
  }

  const skipRejected =
    'ai_filter_skip_rejected' in src
      ? Boolean(src.ai_filter_skip_rejected)
      : fallback.ai_filter_skip_rejected;
  const skipPassed =
    'ai_filter_skip_passed' in src
      ? Boolean(src.ai_filter_skip_passed)
      : fallback.ai_filter_skip_passed;

  const defaultRejectedIds =
    activePreset?.skipRejectedPresetIds ??
    (Array.isArray(fallback.ai_filter_skip_rejected_preset_ids)
      ? fallback.ai_filter_skip_rejected_preset_ids
      : activePresetId
        ? [activePresetId]
        : []);
  const defaultPassedIds =
    activePreset?.skipPassedPresetIds ??
    (Array.isArray(fallback.ai_filter_skip_passed_preset_ids)
      ? fallback.ai_filter_skip_passed_preset_ids
      : activePresetId
        ? [activePresetId]
        : []);

  const remapActiveLegacy = (ids: string[]) =>
    migratedFromLegacyFoot
      ? Array.from(new Set(ids.map((x) => (x === 'preset-default-foot' ? DEFAULT_AI_FILTER_PRESET_ID : x))))
      : ids;

  let skipRejectedPresetIds =
    'ai_filter_skip_rejected_preset_ids' in src && Array.isArray(src.ai_filter_skip_rejected_preset_ids)
      ? remapActiveLegacy(normalizePresetIdList(src.ai_filter_skip_rejected_preset_ids))
      : normalizePresetIdList(defaultRejectedIds);
  if (skipRejected && skipRejectedPresetIds.length === 0 && activePresetId && !('ai_filter_skip_rejected_preset_ids' in src)) {
    skipRejectedPresetIds = [activePresetId];
  }

  let skipPassedPresetIds =
    'ai_filter_skip_passed_preset_ids' in src && Array.isArray(src.ai_filter_skip_passed_preset_ids)
      ? remapActiveLegacy(normalizePresetIdList(src.ai_filter_skip_passed_preset_ids))
      : normalizePresetIdList(defaultPassedIds);
  if (skipPassed && skipPassedPresetIds.length === 0 && activePresetId && !('ai_filter_skip_passed_preset_ids' in src)) {
    skipPassedPresetIds = [activePresetId];
  }

  const rawTgMode = String(
    'ai_filter_tg_target_mode' in src ? src.ai_filter_tg_target_mode : fallback.ai_filter_tg_target_mode,
  )
    .trim()
    .toLowerCase();
  const tgTargetMode: AiFilterTgTargetMode = rawTgMode === 'existing' ? 'existing' : 'auto_preset';
  const tgTargetChatId =
    'ai_filter_tg_target_chat_id' in src
      ? normalizeAiTgTargetChatId(src.ai_filter_tg_target_chat_id)
      : normalizeAiTgTargetChatId(fallback.ai_filter_tg_target_chat_id);
  const tgTargetTitle = String(
    'ai_filter_tg_target_title' in src
      ? src.ai_filter_tg_target_title ?? ''
      : fallback.ai_filter_tg_target_title ?? '',
  )
    .replace(/[\r\n\x00-\x1f]/g, ' ')
    .trim()
    .slice(0, 128);
  const tgGroupTemplate =
    'ai_filter_tg_group_template' in src
      ? normalizeAiTgGroupTemplate(src.ai_filter_tg_group_template)
      : normalizeAiTgGroupTemplate(fallback.ai_filter_tg_group_template);

  return {
    ai_filter_enabled:
      'ai_filter_enabled' in src ? Boolean(src.ai_filter_enabled) : fallback.ai_filter_enabled,
    ai_filter_batch_size:
      'ai_filter_batch_size' in src
        ? normalizeAiFilterBatchSize(src.ai_filter_batch_size)
        : normalizeAiFilterBatchSize(fallback.ai_filter_batch_size),
    ai_filter_prefetch_size:
      'ai_filter_prefetch_size' in src
        ? normalizeAiFilterPrefetchSize(src.ai_filter_prefetch_size)
        : normalizeAiFilterPrefetchSize(fallback.ai_filter_prefetch_size),
    ai_filter_prompt: promptVal,
    ai_filter_prompt_presets: presets,
    ai_filter_active_preset_id: activePresetId,
    ai_filter_error_policy: rawPolicy === 'download' ? 'download' : 'skip',
    ai_filter_skip_rejected: skipRejected,
    ai_filter_skip_passed: skipPassed,
    ai_filter_skip_rejected_preset_ids: skipRejectedPresetIds,
    ai_filter_skip_passed_preset_ids: skipPassedPresetIds,
    ai_filter_max_images:
      'ai_filter_max_images' in src
        ? normalizeAiFilterMaxImages(src.ai_filter_max_images)
        : normalizeAiFilterMaxImages(fallback.ai_filter_max_images),
    ai_filter_tg_push_enabled:
      'ai_filter_tg_push_enabled' in src
        ? Boolean(src.ai_filter_tg_push_enabled)
        : Boolean(fallback.ai_filter_tg_push_enabled),
    ai_filter_tg_target_mode: tgTargetMode,
    ai_filter_tg_target_chat_id: tgTargetChatId,
    ai_filter_tg_target_title: tgTargetTitle,
    ai_filter_tg_group_template: tgGroupTemplate,
    ai_filter_tg_album_batch:
      'ai_filter_tg_album_batch' in src
        ? Boolean(src.ai_filter_tg_album_batch)
        : Boolean(fallback.ai_filter_tg_album_batch ?? true),
    ai_filter_tg_include_source:
      'ai_filter_tg_include_source' in src
        ? Boolean(src.ai_filter_tg_include_source)
        : Boolean(fallback.ai_filter_tg_include_source ?? true),
    ai_filter_tg_delete_local:
      'ai_filter_tg_delete_local' in src
        ? Boolean(src.ai_filter_tg_delete_local)
        : Boolean(fallback.ai_filter_tg_delete_local),
  };
}


