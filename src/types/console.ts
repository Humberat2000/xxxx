import type {
  AiFilterErrorPolicy,
  AiFilterPromptPreset,
  AiFilterSettings,
  AiFilterTgTargetMode,
  AiModelParams,
  AiReasoningEffort,
  AiResponseFormatMode,
} from '../../ai_model_params';

export type {
  AiFilterErrorPolicy,
  AiFilterPromptPreset,
  AiFilterSettings,
  AiFilterTgTargetMode,
  AiModelParams,
  AiReasoningEffort,
  AiResponseFormatMode,
};

export type Platform = 'x' | 'telegram';
export type XMode = 'search' | 'links';
export type SearchTab = 'top' | 'live' | 'media' | 'list';
export type TranslateLangCode = 'zh' | 'en' | 'ja' | 'ko';
export type LogLevel = 'cmd' | 'success' | 'skip' | 'simulate' | 'warn' | 'error' | 'info';
export type LogFilterMode = 'all' | 'success' | 'skip' | 'issues';
export type XBrowserMode = 'split_windows' | 'dual_tabs';

export interface XBrowserStatus {
  browser_found: boolean;
  browser_name: string;
  window_open: boolean;
  cdp_alive: boolean;
  mode: XBrowserMode;
  token_synced: boolean;
  last_sync_at: string;
  x_url: string;
}

export interface TgUserInfo {
  id: string;
  username: string;
  firstName: string;
}

export interface TgStatus {
  ok?: boolean;
  stage: 'idle' | 'awaiting_code' | 'awaiting_password' | 'authorized';
  isAuthorized: boolean;
  apiIdConfigured?: boolean;
  apiIdSaved?: number | null;
  hasSavedSession?: boolean;
  phoneMasked: string;
  user: TgUserInfo | null;
  dialogsCount: number;
  lastError: string;
}

export interface TgRecallSummary {
  attempted: number;
  deleted: number;
  failedChats: number;
  skippedOffline: boolean;
}

export interface TgPushRescueSummary {
  enabled: boolean;
  skippedOffline: boolean;
  sentCount: number;
  skippedDupCount: number;
  failedCount: number;
  deletedLocalCount: number;
  targets: Array<{
    chat_id?: string;
    title?: string;
    targetTitle?: string;
    created?: boolean;
    preset_id?: string;
    preset_name?: string;
    sent?: number;
    forwarded?: number;
    uploaded?: number;
    skipped_dup?: number;
    skippedDup?: number;
    failed?: number;
  }>;
  error?: string;
}

export interface TgSessionExportBundle {
  ok?: boolean;
  hasSavedSession?: boolean;
  api_id?: number;
  api_hash?: string;
  phone_number?: string;
  phone_masked?: string;
  user_id?: string;
  username?: string;
  session_string?: string;
}

export interface TgDialogItem {
  id: string;
  title: string;
  username: string;
  type: 'group' | 'supergroup' | 'channel';
  unreadCount?: number;
}

export interface TgDialogFolder {
  id: string;
  title: string;
  emoticon: string;
  dialogIds: string[];
}

export interface AiVisionModelCatalogItem {
  model: string;
  available: boolean;
  bound: boolean;
  group_name?: string;
  key_name?: string;
  reason?: string;
}

export interface HealthData {
  ok: boolean;
  app_id?: string;
  backend?: string;
  exe_found: boolean;
  exe_path: string;
  proxy: string;
  has_proxy: boolean;
  proxy_mode: 'auto' | 'manual';
  proxy_auto_synced: boolean;
  proxy_last_sync_at: string;
  has_token: boolean;
  token_fingerprint?: string;
  has_grok_api_key?: boolean;
  grok_model?: string;
  ai_vision_model?: string;
  ai_vision_reasoning_effort?: AiReasoningEffort;
  ai_vision_model_params?: AiModelParams;
  ai_vision_model_catalog?: AiVisionModelCatalogItem[];
  grok_temperature?: number;
  grok_model_params?: AiModelParams;
  ai_filter_settings?: AiFilterSettings;
  ai_filter_counts?: AiFilterCounts;
  auto_reconcile?: {
    movedToRejected?: number;
    tgSentRemoved?: number;
    tgRecall?: TgRecallSummary | null;
  };
  is_windows?: boolean;
  history_count?: number;
  history_path?: string;
  db_path?: string;
  x_browser?: XBrowserStatus;
  telegram?: TgStatus;
}

export interface AiFilterPresetCounts {
  preset_id: string;
  preset_name: string;
  passed: number;
  rejected: number;
}

export interface AiFilterCounts {
  passed: number;
  rejected: number;
  byPreset?: Record<string, AiFilterPresetCounts>;
}

export interface AiFilterRecord {
  id: number;
  verdict: 'passed' | 'rejected';
  preset_id?: string;
  preset_name?: string;
  x_pair_key: string;
  x_tweet_id: string;
  author: string;
  filename: string;
  media_url: string;
  thumb_url: string;
  orig_url: string;
  source_url: string;
  reason: string;
  model: string;
  created_at: string;
}

export interface AiFilterLiveItem {
  preset_id?: string;
  preset_name?: string;
  x_pair_key: string;
  x_tweet_id: string;
  author: string;
  filename: string;
  media_url: string;
  thumb_url: string;
  orig_url: string;
  source_url: string;
  verdict: 'match' | 'skip' | 'error_skip' | 'error_download';
  reason: string;
  rescued?: boolean;
}

export interface AiFilterLiveStatus {
  enabled: boolean;
  phase: 'collecting' | 'filtering' | 'done';
  model: string;
  preset_id?: string;
  preset_name?: string;
  preset_folder?: string;
  batch_index: number;
  total_batches: number;
  batch_size: number;
  prefetch_size?: number;
  max_images?: number;
  fetch_done?: boolean;
  total_candidates: number;
  queued_images: number;
  processed: number;
  matched: number;
  skipped: number;
  dedup_skipped: number;
  videos_filtered: number;
  errors: number;
  recent_items: AiFilterLiveItem[];
}

export interface AiApiKeySlot {
  id: string;
  name: string;
  api_base: string;
  has_api_key: boolean;
  api_key_masked: string;
  bound_models: string[];
}

export interface AiApiKeySavePayload {
  id: string;
  name: string;
  api_base?: string;
  api_key?: string;
  clear_api_key?: boolean;
  bound_models: string[];
}

export interface AiApiGroup {
  id: string;
  name: string;
  api_base: string;
  keys: AiApiKeySlot[];
}

export interface AiApiGroupSavePayload {
  id: string;
  name: string;
  api_base: string;
  keys: AiApiKeySavePayload[];
}

export interface SettingsData {
  auth_token: string;
  proxy: string;
  proxy_mode: 'auto' | 'manual';
  grok_api_base?: string;
  grok_model?: string;
  ai_vision_model?: string;
  ai_vision_reasoning_effort?: AiReasoningEffort;
  ai_vision_model_params?: AiModelParams;
  grok_use_proxy?: boolean;
  ai_filter_enabled?: boolean;
  ai_filter_batch_size?: number;
  ai_filter_prefetch_size?: number;
  ai_filter_prompt?: string;
  ai_filter_prompt_presets?: AiFilterPromptPreset[];
  ai_filter_active_preset_id?: string;
  default_ai_filter_prompt?: string;
  ai_filter_error_policy?: AiFilterErrorPolicy;
  ai_filter_skip_rejected?: boolean;
  ai_filter_skip_passed?: boolean;
  ai_filter_skip_rejected_preset_ids?: string[];
  ai_filter_skip_passed_preset_ids?: string[];
  ai_filter_max_images?: number;
  ai_filter_tg_push_enabled?: boolean;
  ai_filter_tg_target_mode?: AiFilterTgTargetMode;
  ai_filter_tg_target_chat_id?: string;
  ai_filter_tg_target_title?: string;
  ai_filter_tg_group_template?: string;
  ai_filter_tg_album_batch?: boolean;
  ai_filter_tg_include_source?: boolean;
  ai_filter_tg_delete_local?: boolean;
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
  proxy_auto_synced?: boolean;
  proxy_last_sync_at?: string;
}

export interface TranslationLangItem {
  lang: TranslateLangCode;
  label: string;
  text: string;
  token: string;
  keyword_token: string;
  alternatives: string[];
  alternative_tokens?: string[];
  active_alternatives?: string[];
  active_alternative_tokens?: string[];
  provider?: string;
  error?: string;
  ok: boolean;
}

export interface CustomLexiconEntry {
  id: number;
  source_key: string;
  source_display: string;
  source_lang: string;
  target_lang: TranslateLangCode;
  terms: string[];
  updated_at: string;
}

export interface BuiltinLexiconEntry {
  zh: string[];
  en: string[];
  ja: string[];
  ko: string[];
  category?: string;
  clicks?: number;
}

export interface BuiltinLexiconMutationResult {
  ok: boolean;
  existed?: boolean;
  removed?: number;
  word?: string;
  clicks?: number;
  category?: string;
  name?: string;
  deleted?: string;
  fallbackCategory?: string;
  sourceLang?: TranslateLangCode;
  displayZh?: string;
  entryIndex?: number;
  entry?: BuiltinLexiconEntry;
  warnings?: string[];
  entries: BuiltinLexiconEntry[];
  zhWords: string[];
  categories?: string[];
}

export interface BuiltinLexiconUpdatePayload {
  index?: number;
  originalWord?: string;
  zh: string[];
  en: string[];
  ja: string[];
  ko: string[];
  category?: string;
}

export interface TranslateTermState {
  index: number;
  source_text: string;
  clean_query: string;
  has_hash: boolean;
  source_lang: TranslateLangCode;
  source_label: string;
  keyword_token: string;
  byLang: Partial<Record<TranslateLangCode, TranslationLangItem>>;
}

export interface TranslatorState {
  open: boolean;
  loading: boolean;
  error: string;
  sourceSummary: string;
  lastSyncedSourceKey: string;
  sourceLang: TranslateLangCode;
  sourceLabel: string;
  scopeMode: 'include_source' | 'foreign_only';
  multiStrategy: 'per_lang_or' | 'cross_and';
  selectedLangs: Partial<Record<TranslateLangCode, boolean>>;
  disabledTerms: Record<string, boolean>;
  editedTokens: Record<string, string>;
  selectedSynonyms: Record<string, string[]>;
  appliedForeignTokens: Record<string, boolean>;
  preservedOperators: string[];
  terms: TranslateTermState[];
  autoUnlockLangFilter: boolean;
  langConflictNotice: string;
  lastAppliedFormula: string;
}

export type RetweetPolicy = 'false' | 'true' | 'original';
export type ReplyPolicy = 'false' | 'true' | 'self';

export interface XSearchFormState {
  keyword: string;
  keywordOr: boolean;
  author: string;
  langs: string[];
  mediaFilter: string;
  excludeVideos: boolean;
  repliesMode: ReplyPolicy;
  retweetsMode: RetweetPolicy;
  searchTab: SearchTab;
  sinceDate: string;
  untilDate: string;
  minFaves: string;
  autoSyncSearch: boolean;
}

export interface XLinksFormState {
  batchMode: boolean;
  singleUrl: string;
  batchUrls: string;
  keyword: string;
  keywordOr: boolean;
  langs: string[];
  mediaFilter: string;
  repliesMode: ReplyPolicy;
  retweetsMode: RetweetPolicy;
}

export interface TgFormState {
  sourceMode: 'dialog' | 'link';
  dialogSearch: string;
  typeFilter: 'all' | 'group' | 'channel';
  dialogScope: 'all_chats' | 'folder' | 'single' | 'multi';
  selectedDialogId: string;
  selectedDialogIds: string[];
  selectedDialogTitle: string;
  selectedFolderId: string;
  selectedFolderDialogIds: string[];
  chatLink: string;
  tagsInput: string;
  tagOr: boolean;
  mediaType: 'all' | 'photos' | 'videos';
  messageLimit: string;
  sinceDate: string;
  untilDate: string;
  minSizeMb: string;
  maxSizeMb: string;
}

export interface SaveOptionsState {
  outputDir: string;
  folderMode: 'flat' | 'author';
  captionMode: 'none' | 'txt' | 'json';
  useArchive: boolean;
  skipExistingByName: boolean;
  tgFilenameSelect: string;
  tgFilenameCustom: string;
  advInclude: string;
  advSize: string;
  advQuoted: boolean;
  advConversations: boolean;
  advPinned: boolean;
  advFilterAds: boolean;
  advCustomFilter: string;
  advFilesizeMin: string;
  advFilesizeMax: string;
  advRange: string;
  advFilenameSelect: string;
  advFilenameCustom: string;
  advAbortAfter: string;
  advSleepRequest: string;
  advSleep: string;
  advRateLimit: string;
  advRatelimitStrategy: 'wait' | 'abort';
  advSyncMtime: boolean;
  advWindowsFilenames: boolean;
  advNoSkip: boolean;
  aiFilterEnabled: boolean;
  aiFilterBatchSize: number;
  aiFilterPrefetchSize: number;
  aiFilterPrompt: string;
  aiFilterPromptPresets: AiFilterPromptPreset[];
  aiFilterActivePresetId: string;
  aiFilterErrorPolicy: AiFilterErrorPolicy;
  aiFilterSkipRejected: boolean;
  aiFilterSkipPassed: boolean;
  aiFilterSkipRejectedPresetIds: string[];
  aiFilterSkipPassedPresetIds: string[];
  aiFilterMaxImages: number;
  aiFilterTgPushEnabled: boolean;
  aiFilterTgTargetMode: AiFilterTgTargetMode;
  aiFilterTgTargetChatId: string;
  aiFilterTgTargetTitle: string;
  aiFilterTgGroupTemplate: string;
  aiFilterTgAlbumBatch: boolean;
  aiFilterTgIncludeSource: boolean;
  aiFilterTgDeleteLocal: boolean;
}

export interface LogEntry {
  ts: string;
  level: LogLevel;
  text: string;
}

export interface TaskStats {
  downloaded: number;
  skipped: number;
  errors: number;
}

export interface TaskStatusResponse {
  status: 'idle' | 'running' | 'completed' | 'stopped' | 'error';
  task_id?: number | null;
  task_type: string;
  platform: Platform;
  stats: TaskStats;
  logs: LogEntry[];
  next_offset: number;
  exit_code: number | null;
  artifacts?: DownloadedFileItem[];
  ai_filter?: AiFilterLiveStatus | null;
}

export interface TaskRunRecord {
  id: number;
  platform: string;
  task_type: string;
  status: string;
  command: string;
  target_summary: string;
  output_dir: string;
  downloaded_count: number;
  skipped_count: number;
  error_count: number;
  exit_code: number | null;
  started_at: string;
  finished_at: string;
}

export interface TaskLogDbRow {
  id: number;
  ts: string;
  level: LogLevel | string;
  text: string;
}

export interface HistoryEntry {
  id?: number;
  lineIndex: number;
  filename: string;
  platformId: string;
  url: string;
  timestamp: string;
  raw: string;
}

export interface DownloadedFileItem {
  name: string;
  relPath: string;
  size: number;
  mtimeMs?: number;
  kind: 'image' | 'video' | 'text' | 'json' | 'other';
}

export interface QueuedTaskItem {
  id: string;
  platform: Platform;
  label: string;
  simulate: boolean;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface TgRetryTarget {
  chat_id: string;
  message_id: number;
}

export interface FailedRetryInfo {
  platform: Platform;
  count: number;
  xUrls: string[];
  tgTargets: TgRetryTarget[];
  basePayload: Record<string, unknown>;
}

export interface BackupExportBundle {
  ok?: boolean;
  version: number;
  exported_at: string;
  include_secrets: boolean;
  settings: Record<string, unknown>;
  tg_session?: TgSessionExportBundle | null;
  builtin_lexicon: {
    categories: string[];
    entries: BuiltinLexiconEntry[];
  };
  custom_lexicon: Array<Record<string, unknown>>;
}

export interface BackupImportResult {
  ok: boolean;
  imported: {
    mode: 'merge' | 'overwrite';
    settings?: { proxy_updated?: boolean; models_count?: number; groups_count?: number };
    tg_session?: { imported?: boolean; connected?: boolean; reason?: string; error?: string };
    builtin_lexicon?: { categoriesCount?: number; entriesCount?: number; importedCount?: number };
    custom_lexicon?: { importedCount?: number; totalCount?: number; imported?: number; total?: number };
  };
}

export interface RecentSearchEntry {
  query: string;
  label: string;
  keyword: string;
  keywordOr?: boolean;
  author: string;
  since: string;
  until: string;
  minFaves: string;
  media: string;
  excludeVideos?: boolean;
  repliesMode?: ReplyPolicy;
  retweetsMode?: RetweetPolicy;
  langs: string[];
  tab: SearchTab;
}

export interface CapturedLinkItem {
  url: string;
  platform: Platform;
  label: string;
}
