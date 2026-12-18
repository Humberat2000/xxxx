import type {
  AiApiGroup,
  AiApiGroupSavePayload,
  AiApiKeySavePayload,
  AiApiKeySlot,
  AiFilterCounts,
  AiFilterRecord,
  AiFilterSettings,
  AiModelParams,
  AiReasoningEffort,
  AiResponseFormatMode,
  AiVisionModelCatalogItem,
  BackupExportBundle,
  BackupImportResult,
  BuiltinLexiconEntry,
  BuiltinLexiconMutationResult,
  BuiltinLexiconUpdatePayload,
  CustomLexiconEntry,
  DownloadedFileItem,
  HealthData,
  HistoryEntry,
  SettingsData,
  TaskLogDbRow,
  TaskRunRecord,
  TaskStatusResponse,
  TgDialogFolder,
  TgDialogItem,
  TgPushRescueSummary,
  TgRecallSummary,
  TgSessionExportBundle,
  TgStatus,
  TranslateLangCode,
  TranslationLangItem,
} from '../types/console';

export class ApiClientError extends Error {
  code?: string;
  status?: number;
  contentType?: string;
  snippet?: string;

  constructor(message: string, opts?: { code?: string; status?: number; contentType?: string; snippet?: string }) {
    super(message);
    this.name = 'ApiClientError';
    this.code = opts?.code;
    this.status = opts?.status;
    this.contentType = opts?.contentType;
    this.snippet = opts?.snippet;
  }
}

export function formatApiError(err: unknown, actionLabel = ''): string {
  const prefix = actionLabel ? `${actionLabel}：` : '';
  if (!err) return `${prefix}未知错误`;
  const anyErr = err as Partial<ApiClientError> & { message?: string; name?: string };
  const msg = anyErr.message || String(err);

  if (msg === 'BACKEND_UNAVAILABLE' || anyErr.code === 'BACKEND_UNAVAILABLE') {
    if (anyErr.status && anyErr.status >= 500) {
      return `${prefix}本地服务返回异常 (HTTP ${anyErr.status})${anyErr.snippet ? `：${anyErr.snippet}` : '，请查看终端中的错误输出。'}`;
    }
    if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
      return `${prefix}当前直接以本地文件打开，无法连接下载服务，请通过控制台服务地址访问。`;
    }
    return `${prefix}未连接到控制台后端服务，请确认服务正在运行或稍后重试。`;
  }

  if (
    anyErr.name === 'TypeError' ||
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('Load failed')
  ) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${prefix}无法连接到控制台服务 (${origin})，请确认服务正在运行中。`;
  }

  if (
    anyErr.name === 'AbortError' ||
    msg.includes('This operation was aborted') ||
    msg.includes('请求超时（超过45秒未响应）')
  ) {
    return `${prefix}请求超时（超过45秒未响应），请检查网络或稍后重试`;
  }

  return `${prefix}${msg}`;
}

export async function apiJson<T = unknown>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    let rawText = '';
    try {
      rawText = (await res.text()).replace(/\s+/g, ' ').trim();
    } catch {
      // ignore
    }
    const snippet = rawText && rawText.charAt(0) !== '<' ? rawText.slice(0, 160) : '';
    throw new ApiClientError('BACKEND_UNAVAILABLE', {
      code: 'BACKEND_UNAVAILABLE',
      status: res.status,
      contentType,
      snippet,
    });
  }
  const data = (await res.json()) as T & { detail?: string };
  if (!res.ok) {
    throw new ApiClientError(data.detail || `请求失败 (HTTP ${res.status})`, { status: res.status });
  }
  return data;
}

export const consoleApi = {
  getHealth: () => apiJson<HealthData>('/api/health'),
  getSettings: () => apiJson<SettingsData>('/api/settings'),
  saveSettings: (payload: {
    auth_token: string;
    proxy: string;
    proxy_mode: 'auto' | 'manual';
    grok_api_base?: string;
    grok_api_key?: string;
    clear_grok_api_key?: boolean;
    grok_model?: string;
    ai_vision_model?: string;
    ai_vision_reasoning_effort?: AiReasoningEffort;
    ai_vision_model_params?: Partial<AiModelParams>;
    grok_use_proxy?: boolean;
    grok_temperature?: number;
    grok_top_p?: number | null;
    grok_presence_penalty?: number | null;
    grok_frequency_penalty?: number | null;
    grok_reasoning_effort?: AiReasoningEffort;
    grok_max_tokens?: number | null;
    grok_seed?: number | null;
    grok_response_format?: AiResponseFormatMode;
    grok_system_prompt?: string;
    ai_models?: string[];
    ai_api_keys?: AiApiKeySavePayload[];
    ai_api_groups?: AiApiGroupSavePayload[];
  }) =>
    apiJson<{
      ok: boolean;
      has_token: boolean;
      has_proxy: boolean;
      proxy: string;
      proxy_mode: 'auto' | 'manual';
      grok_api_base?: string;
      grok_model?: string;
      ai_vision_model?: string;
      ai_vision_reasoning_effort?: AiReasoningEffort;
      ai_vision_model_params?: AiModelParams;
      grok_use_proxy?: boolean;
      grok_temperature?: number;
      grok_top_p?: number | null;
      grok_presence_penalty?: number | null;
      grok_frequency_penalty?: number | null;
      grok_reasoning_effort?: AiReasoningEffort;
      grok_max_tokens?: number | null;
      grok_seed?: number | null;
      grok_response_format?: AiResponseFormatMode;
      grok_system_prompt?: string;
      default_grok_system_prompt?: string;
      grok_system_prompt_customized?: boolean;
      has_grok_api_key?: boolean;
      grok_api_key_masked?: string;
      ai_models?: string[];
      ai_api_keys?: AiApiKeySlot[];
      ai_api_groups?: AiApiGroup[];
    }>('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  saveGrokTemperature: (temperature: number) =>
    apiJson<{ ok: boolean; grok_temperature: number; model_params?: AiModelParams }>('/api/settings/temperature', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grok_temperature: temperature }),
    }),
  saveModelParams: (params: Partial<AiModelParams> & { grok_model?: string }) =>
    apiJson<{
      ok: boolean;
      grok_model?: string;
      grok_temperature: number;
      model_params: AiModelParams;
      ai_vision_model_catalog?: AiVisionModelCatalogItem[];
    }>('/api/settings/model-params', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),
  saveAiVisionSettings: (payload: {
    ai_vision_model?: string;
    ai_vision_reasoning_effort?: AiReasoningEffort;
    ai_vision_model_params?: Partial<AiModelParams>;
  }) =>
    apiJson<{
      ok: boolean;
      ai_vision_model: string;
      ai_vision_reasoning_effort: AiReasoningEffort;
      ai_vision_model_params?: AiModelParams;
      ai_vision_model_catalog?: AiVisionModelCatalogItem[];
    }>('/api/settings/ai-vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  saveAiFilterSettings: (params: Partial<AiFilterSettings>) =>
    apiJson<{
      ok: boolean;
      ai_filter_settings: AiFilterSettings;
      ai_filter_counts?: AiFilterCounts;
    }>('/api/settings/ai-filter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),
  ensureAiFilterPresetFolder: (payload: {
    output_dir: string;
    folder_name: string;
    old_folder_name?: string;
    preset_id?: string;
    preset_name?: string;
  }) =>
    apiJson<{
      ok: boolean;
      folder_name: string;
      path: string;
      created?: boolean;
      renamed_from?: string;
      warning?: string;
    }>('/api/ai-filter/presets/ensure-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getAiFilterRecords: (
    verdict: 'all' | 'passed' | 'rejected' = 'all',
    q = '',
    presetId = '',
    outputDir = '',
  ) => {
    const params = new URLSearchParams();
    params.set('verdict', verdict);
    if (q) params.set('q', q);
    if (presetId && presetId !== 'all') params.set('preset_id', presetId);
    if (outputDir) params.set('output_dir', outputDir);
    return apiJson<{ ok: boolean; counts: AiFilterCounts; records: AiFilterRecord[] }>(
      `/api/ai-filter/records?${params.toString()}`,
    );
  },
  deleteAiFilterRecords: (payload: {
    id?: number;
    verdict?: 'passed' | 'rejected';
    presetId?: string;
    clearAll?: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      removed: number;
      tgSentRemoved?: number;
      tgRecall?: TgRecallSummary;
      counts: AiFilterCounts;
    }>('/api/ai-filter/records/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  rejectAiFilterRecord: (payload: {
    id: number;
    output_dir?: string;
    preset_folder?: string;
    reason?: string;
  }) =>
    apiJson<{
      ok: boolean;
      moved: number;
      alreadyRejected?: boolean;
      deletedFile?: boolean;
      historyRemoved?: number;
      historyTotal: number;
      tgSentRemoved?: number;
      tgRecall?: TgRecallSummary;
      counts: AiFilterCounts;
    }>('/api/ai-filter/records/reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  rescueAiFilterItems: (payload: {
    items: Array<{
      preset_id?: string;
      preset_name?: string;
      preset_folder?: string;
      x_pair_key: string;
      x_tweet_id: string;
      author?: string;
      filename?: string;
      orig_url?: string;
      media_url?: string;
      source_url?: string;
      reason?: string;
    }>;
    output_dir: string;
    folder_mode: 'flat' | 'author';
    use_archive: boolean;
    windows_filenames: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      saved?: Array<{
        preset_id?: string;
        x_pair_key: string;
        filename: string;
        relPath?: string;
        size?: number;
      }>;
      failed?: Array<{ x_pair_key?: string; key?: string; error?: string }>;
      savedCount?: number;
      downloaded?: number;
      details?: Array<{ key: string; ok: boolean; filename?: string; error?: string }>;
      tgPush?: TgPushRescueSummary | null;
      counts: AiFilterCounts;
    }>('/api/ai-filter/rescue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  probeSystemProxy: (apply = true) =>
    apiJson<{ enabled: boolean; proxy: string; detail: string; applied?: boolean }>(
      `/api/system-proxy${apply ? '?apply=1' : ''}`,
    ),
  testProxy: (payload: { proxy: string; auth_token: string; grok_api_base?: string; grok_use_proxy?: boolean }) =>
    apiJson<{
      ok: boolean;
      proxy?: string;
      x_reachable?: boolean;
      translate_reachable?: boolean;
      latency_ms?: number;
      token_status?: string;
      token_valid?: boolean | null;
      token_screen_name?: string;
      detail?: string;
      summary?: string;
    }>('/api/test-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  translateTerms: (terms: string[], targets: TranslateLangCode[]) =>
    apiJson<{
      ok: boolean;
      source_lang: TranslateLangCode;
      source_label: string;
      terms: Array<{
        index: number;
        source_text: string;
        clean_query: string;
        has_hash: boolean;
        source_lang: TranslateLangCode;
        source_label: string;
        keyword_token: string;
        translations: TranslationLangItem[];
      }>;
      warnings?: string[];
    }>('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ terms, targets }),
    }),
  getCustomLexicon: (q = '') =>
    apiJson<{ ok: boolean; total: number; entries: CustomLexiconEntry[] }>(
      `/api/lexicon/custom${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  saveCustomLexicon: (payload: {
    source_text: string;
    source_lang?: string;
    target_lang: TranslateLangCode;
    terms: string[];
  }) =>
    apiJson<{ ok: boolean; entry: CustomLexiconEntry }>('/api/lexicon/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteCustomLexicon: (payload: {
    id?: number;
    source_text?: string;
    source_key?: string;
    target_lang?: string;
    clearAll?: boolean;
  }) =>
    apiJson<{ ok: boolean; removed: number; total: number }>('/api/lexicon/custom/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getBuiltinLexicon: () =>
    apiJson<{
      ok: boolean;
      entries: BuiltinLexiconEntry[];
      zhWords: string[];
      categories?: string[];
      totalEntries: number;
      totalZhWords: number;
    }>('/api/lexicon/builtin'),
  addBuiltinLexiconWord: (
    word: string,
    sourceLang: 'auto' | TranslateLangCode = 'auto',
    category?: string,
  ) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, sourceLang, category }),
    }),
  updateBuiltinLexiconEntry: (payload: BuiltinLexiconUpdatePayload) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteBuiltinLexiconWord: (word: string) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word }),
    }),
  recordBuiltinLexiconClick: (word: string) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word }),
    }),
  moveBuiltinLexiconWord: (word: string, category: string) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, category }),
    }),
  reorderBuiltinLexiconWords: (payload: {
    sourceWord: string;
    targetWord: string;
    targetCategory?: string;
  }) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  addBuiltinLexiconCategory: (name: string) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/categories/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  deleteBuiltinLexiconCategory: (name: string) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/categories/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  reorderBuiltinLexiconCategories: (categories: string[]) =>
    apiJson<BuiltinLexiconMutationResult>('/api/lexicon/builtin/categories/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categories }),
    }),
  setXBrowserMode: (mode: 'split_windows' | 'dual_tabs') =>
    apiJson('/api/x-browser/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    }),
  launchXBrowser: (payload: { mode: 'split_windows' | 'dual_tabs'; x_url: string; console_url: string }) =>
    apiJson<{ ok: boolean; message?: string }>('/api/x-browser/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  navigateXBrowser: (url: string) =>
    apiJson<{ ok: boolean; fallback?: boolean; url?: string }>('/api/x-browser/navigate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  syncTokenXBrowser: () => apiJson<{ ok: boolean; synced: boolean; detail: string }>('/api/x-browser/sync-token', { method: 'POST' }),
  pushExtensionToken: (auth_token: string) =>
    apiJson<{
      ok: boolean;
      synced: boolean;
      changed?: boolean;
      has_token?: boolean;
      token_fingerprint?: string;
      last_sync_at?: string;
      detail?: string;
    }>('/api/x-browser/extension-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_token }),
    }),
  runXTask: (payload: Record<string, unknown>) =>
    apiJson<{ ok: boolean; task_type: string; command: string }>('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateCore: () => apiJson<{ ok: boolean; task_type: string; command: string }>('/api/update-core', { method: 'POST' }),
  stopTask: () => apiJson<{ ok: boolean; stopped: boolean }>('/api/stop', { method: 'POST' }),
  getStatus: (offset = 0) => apiJson<TaskStatusResponse>(`/api/status?offset=${offset}`),
  getTasks: (limit = 30) => apiJson<{ ok: boolean; tasks: TaskRunRecord[] }>(`/api/tasks?limit=${limit}`),
  getTaskLogs: (taskId: number, limit = 500) =>
    apiJson<{ ok: boolean; task_id: number; logs: TaskLogDbRow[] }>(`/api/tasks/${taskId}/logs?limit=${limit}`),
  tgSendCode: (payload: { api_id: number; api_hash: string; phone_number: string }) =>
    apiJson<{ ok: boolean; stage: string; phoneMasked?: string }>('/api/tg/auth/send-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  tgVerifyCode: (code: string) =>
    apiJson<{
      ok: boolean;
      needsPassword?: boolean;
      user?: TgStatus['user'];
      dialogs?: TgDialogItem[];
      folders?: TgDialogFolder[];
    }>('/api/tg/auth/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    }),
  tgVerifyPassword: (password: string) =>
    apiJson<{ ok: boolean; user?: TgStatus['user']; dialogs?: TgDialogItem[]; folders?: TgDialogFolder[] }>(
      '/api/tg/auth/verify-password',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      },
    ),
  tgLoginWithSession: (payload: {
    session_string: string;
    api_id?: number;
    api_hash?: string;
  }) =>
    apiJson<{
      ok: boolean;
      stage?: string;
      user?: TgStatus['user'];
      dialogs?: TgDialogItem[];
      folders?: TgDialogFolder[];
    }>('/api/tg/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  tgExportSession: () => apiJson<TgSessionExportBundle>('/api/tg/auth/export-session'),
  tgRestoreSession: () =>
    apiJson<
      TgStatus & {
        ok: boolean;
        dialogs?: TgDialogItem[];
        folders?: TgDialogFolder[];
      }
    >('/api/tg/auth/restore', { method: 'POST' }),
  tgLogout: () => apiJson<{ ok: boolean; status: TgStatus }>('/api/tg/auth/logout', { method: 'POST' }),
  getTgDialogs: (refresh = false) =>
    apiJson<{ ok: boolean; authorized: boolean; dialogs: TgDialogItem[]; folders: TgDialogFolder[] }>(
      `/api/tg/dialogs${refresh ? '?refresh=1' : ''}`,
    ),
  runTgTask: (payload: Record<string, unknown>) =>
    apiJson<{ ok: boolean; task_type: string; command: string }>('/api/tg/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  pushAiItemsToTg: (payload: {
    record_ids: number[];
    target_mode?: 'auto_preset' | 'existing';
    target_chat_id?: string;
    target_title?: string;
    group_template?: string;
    album_batch?: boolean;
    include_source?: boolean;
    output_dir?: string;
  }) =>
    apiJson<{
      ok: boolean;
      sentCount: number;
      skippedDupCount: number;
      failedCount: number;
      targets: Array<{
        chat_id: string;
        title: string;
        created: boolean;
        preset_id: string;
        preset_name: string;
        sent: number;
        forwarded: number;
        uploaded: number;
        skipped_dup?: number;
        skippedDup?: number;
        failed: number;
      }>;
      failed: Array<{ id?: number; key?: string; error?: string }>;
    }>('/api/tg/push-ai-items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  pickFolder: (initialDir: string) =>
    apiJson<{ ok: boolean; cancelled?: boolean; unsupported?: boolean; path?: string; detail?: string }>(
      '/api/pick-folder',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial_dir: initialDir }),
      },
    ),
  openFolder: (dirPath: string) =>
    apiJson<{ ok: boolean; path?: string; opened?: boolean; message?: string }>('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: dirPath }),
    }),
  listDownloads: (dir: string) =>
    apiJson<{
      ok: boolean;
      root?: string;
      dir?: string;
      files: DownloadedFileItem[];
      folders?: string[];
      totalCount?: number;
    }>(`/api/downloads/list?dir=${encodeURIComponent(dir)}`),
  previewDownloadFile: (relPath: string, dir: string) =>
    apiJson<{ ok: boolean; name: string; size: number; truncated: boolean; content: string }>(
      `/api/downloads/preview?path=${encodeURIComponent(relPath)}&dir=${encodeURIComponent(dir)}`,
    ),
  revealDownloadFile: (relPath: string, dir: string) =>
    apiJson<{ ok: boolean; opened?: boolean; message?: string }>('/api/downloads/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, dir }),
    }),
  deleteDownloadFile: (relPath: string, dir: string) =>
    apiJson<{
      ok: boolean;
      deleted: string;
      message?: string;
      historyTotal?: number;
      aiMovedToRejected?: number;
      tgSentRemoved?: number;
      tgRecall?: TgRecallSummary;
      counts?: AiFilterCounts;
    }>('/api/downloads/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, dir }),
    }),
  batchDeleteDownloads: (paths: string[], dir: string) =>
    apiJson<{
      ok: boolean;
      deleted: string[];
      failed: Array<{ path: string; reason: string }>;
      deletedCount: number;
      historyTotal?: number;
      aiMovedToRejected?: number;
      tgSentRemoved?: number;
      tgRecall?: TgRecallSummary;
      counts?: AiFilterCounts;
    }>('/api/downloads/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, dir }),
    }),
  exportBackup: (includeSecrets = false) =>
    apiJson<BackupExportBundle>(`/api/backup/export?include_secrets=${includeSecrets ? '1' : '0'}`),
  importBackup: (payload: {
    bundle: Record<string, unknown>;
    mode: 'merge' | 'overwrite';
    import_settings?: boolean;
    import_lexicon?: boolean;
  }) =>
    apiJson<BackupImportResult>('/api/backup/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getHistory: (q = '') =>
    apiJson<{ ok: boolean; total: number; path: string; db_path?: string; entries: HistoryEntry[] }>(
      `/api/history${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  deleteHistory: (payload: { id?: number; lineIndex?: number; raw?: string; clearAll?: boolean }) =>
    apiJson<{
      ok: boolean;
      removed: number;
      total: number;
      tgSentRemoved?: number;
      tgRecall?: TgRecallSummary;
    }>('/api/history/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  openHistoryFile: () =>
    apiJson<{ ok: boolean; opened: boolean; path: string; message: string }>('/api/history/open', { method: 'POST' }),
};

export function getMediaThumbnailUrl(opts: {
  dir?: string;
  filename?: string;
  author?: string;
  presetFolder?: string;
  xPairKey?: string;
  xTweetId?: string;
  platformId?: string;
  thumbUrl?: string;
  origUrl?: string;
  mediaUrl?: string;
}): string {
  const params = new URLSearchParams();
  if (opts.dir) params.set('dir', opts.dir);
  if (opts.filename) params.set('filename', opts.filename);
  if (opts.author) params.set('author', opts.author);
  if (opts.presetFolder) params.set('preset_folder', opts.presetFolder);
  if (opts.xPairKey) params.set('x_pair_key', opts.xPairKey);
  if (opts.xTweetId) params.set('x_tweet_id', opts.xTweetId);
  if (opts.platformId) params.set('platform_id', opts.platformId);
  if (opts.thumbUrl) params.set('thumb_url', opts.thumbUrl);
  if (opts.origUrl) params.set('orig_url', opts.origUrl);
  if (opts.mediaUrl) params.set('media_url', opts.mediaUrl);
  const qs = params.toString();
  return qs ? `/api/media/thumbnail?${qs}` : '';
}

