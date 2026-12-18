import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  areAiFilterPromptPresetsEqual,
  calculatePromptDiffRatio,
  DEFAULT_AI_FILTER_SETTINGS,
  DEFAULT_AI_MODEL_PARAMS,
  normalizeAiFilterSettings,
  normalizeAiModelParams,
  sanitizePresetFolderName,
  type AiFilterPromptPreset,
  type AiFilterSettings,
  type AiModelParams,
  type AiReasoningEffort,
} from '../ai_model_params';
import translationLexiconSeed from '../translation_lexicon.json';
import { consoleApi, formatApiError } from './api/client';
import { AiVisionFilterPanel, type PromptEditCommitMode } from './components/AiVisionFilterPanel';
import { ExecutionMonitorStep } from './components/ExecutionMonitorStep';
import { Header, type WorkspaceTab } from './components/Header';
import { DownloadsModal } from './components/modals/DownloadsModal';
import { HistoryLedgerModal, type HistoryLedgerTab } from './components/modals/HistoryLedgerModal';
import { SettingsModal, type SettingsTab } from './components/modals/SettingsModal';
import { TgAuthModal } from './components/modals/TgAuthModal';
import { SaveOptionsDrawer } from './components/SaveOptionsStep';
import { TelegramWorkspace } from './components/TelegramWorkspace';
import { WorkbenchSidebar } from './components/WorkbenchSidebar';
import { WorkflowToastBanner, type WorkflowToastItem } from './components/WorkflowToastBanner';
import { XWorkspace } from './components/XWorkspace';
import type {
  AiFilterCounts,
  AiFilterLiveItem,
  BuiltinLexiconEntry,
  BuiltinLexiconUpdatePayload,
  FailedRetryInfo,
  HealthData,
  LogEntry,
  LogFilterMode,
  Platform,
  QueuedTaskItem,
  RecentSearchEntry,
  SaveOptionsState,
  SearchTab,
  TaskRunRecord,
  TaskStatusResponse,
  TgDialogFolder,
  TgDialogItem,
  TgFormState,
  TgRetryTarget,
  TgStatus,
  TranslateLangCode,
  TranslateTermState,
  TranslatorState,
  XBrowserMode,
  XLinksFormState,
  XMode,
  XSearchFormState,
} from './types/console';
import {
  buildSearchQueryParts,
  buildSearchUrl,
  buildTranslatedFormula,
  collectAppliedForeignTokens,
  createInitialTranslatorState,
  extractLinksFromText,
  extractTermsAndOperators,
  formatKeywordsAndOperators,
  formatTokenClient,
  getAllChatsScopeLabel,
  getTermSelectionKey,
  isSearchOperatorToken,
  normalizeAdjacentHashtags,
  normalizeTokenKey,
  openExternalSafe,
  parseCaptureLimitNumber,
  parseSynonymInputList,
  parseTgTagsList,
  reformatKeywordTokensByOrMode,
  splitKeywordTokens,
  TRANSLATE_LANGS,
} from './utils/xQuery';

type TranslatorTarget = 'search' | 'links' | 'tg';

const STORAGE_KEYS = {
  theme: 'gdl_ui_theme',
  platform: 'gdl_active_platform',
  browserMode: 'gdl_x_browser_mode',
  recentSearches: 'gdl_recent_searches',
  prefs: 'gdl_non_secret_prefs',
  workspaceTab: 'gdl_workspace_tab',
};

function extractZhWordsFromEntries(entries: BuiltinLexiconEntry[]): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const entry of entries) {
    for (const raw of entry.zh || []) {
      const w = String(raw || '').trim();
      if (!w) continue;
      const k = w.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      words.push(w);
    }
  }
  return words;
}

const INITIAL_LEXICON_ENTRIES = translationLexiconSeed as BuiltinLexiconEntry[];
const INITIAL_LEXICON_ZH_WORDS = extractZhWordsFromEntries(INITIAL_LEXICON_ENTRIES);
const DEFAULT_LEXICON_CATEGORIES = [
  '丝袜鞋履',
  '足控原味',
  '制服穿搭',
  '主奴调教',
  '人物角色',
  '特征玩法',
];

function mergeLexiconCategories(
  entries: BuiltinLexiconEntry[],
  serverCategories?: string[],
): string[] {
  const base =
    Array.isArray(serverCategories) && serverCategories.length > 0
      ? serverCategories
      : DEFAULT_LEXICON_CATEGORIES;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of base) {
    const c = String(raw || '').trim();
    if (c && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  for (const entry of entries) {
    const c = String(entry.category || '').trim();
    if (c && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

const INITIAL_HEALTH: HealthData = {
  ok: true,
  exe_found: false,
  exe_path: '',
  proxy: '',
  has_proxy: false,
  proxy_mode: 'auto',
  proxy_auto_synced: false,
  proxy_last_sync_at: '',
  has_token: false,
  ai_vision_model: '',
  ai_vision_reasoning_effort: 'auto',
  ai_vision_model_params: DEFAULT_AI_MODEL_PARAMS,
  grok_temperature: 0.2,
};

const INITIAL_TG_STATUS: TgStatus = {
  stage: 'idle',
  isAuthorized: false,
  phoneMasked: '',
  user: null,
  dialogsCount: 0,
  lastError: '',
};

const INITIAL_X_SEARCH: XSearchFormState = {
  keyword: '',
  keywordOr: false,
  author: '',
  langs: [],
  mediaFilter: 'filter:media',
  excludeVideos: false,
  repliesMode: 'false',
  retweetsMode: 'false',
  searchTab: 'top',
  sinceDate: '',
  untilDate: '',
  minFaves: '',
  autoSyncSearch: false,
};

const INITIAL_X_LINKS: XLinksFormState = {
  batchMode: false,
  singleUrl: '',
  batchUrls: '',
  keyword: '',
  keywordOr: false,
  langs: [],
  mediaFilter: '',
  repliesMode: 'false',
  retweetsMode: 'false',
};

const INITIAL_TG_FORM: TgFormState = {
  sourceMode: 'dialog',
  dialogSearch: '',
  typeFilter: 'all',
  dialogScope: 'all_chats',
  selectedDialogId: '',
  selectedDialogIds: [],
  selectedDialogTitle: getAllChatsScopeLabel('all'),
  selectedFolderId: '',
  selectedFolderDialogIds: [],
  chatLink: '',
  tagsInput: '',
  tagOr: true,
  mediaType: 'all',
  messageLimit: '200',
  sinceDate: '',
  untilDate: '',
  minSizeMb: '',
  maxSizeMb: '',
};

const INITIAL_SAVE_OPTS: SaveOptionsState = {
  outputDir: './downloads',
  folderMode: 'author',
  captionMode: 'txt',
  useArchive: true,
  skipExistingByName: true,
  tgFilenameSelect: '{msg_id}_{file_name}',
  tgFilenameCustom: '{msg_id}_{file_name}',
  advInclude: 'default',
  advSize: 'orig,4096x4096,large,medium,small',
  advQuoted: false,
  advConversations: false,
  advPinned: false,
  advFilterAds: true,
  advCustomFilter: '',
  advFilesizeMin: '',
  advFilesizeMax: '',
  advRange: '',
  advFilenameSelect: '{tweet_id}_{num}.{extension}',
  advFilenameCustom: '{tweet_id}_{num}.{extension}',
  advAbortAfter: '0',
  advSleepRequest: '',
  advSleep: '',
  advRateLimit: '',
  advRatelimitStrategy: 'wait',
  advSyncMtime: true,
  advWindowsFilenames: true,
  advNoSkip: false,
  aiFilterEnabled: DEFAULT_AI_FILTER_SETTINGS.ai_filter_enabled,
  aiFilterBatchSize: DEFAULT_AI_FILTER_SETTINGS.ai_filter_batch_size,
  aiFilterPrefetchSize: DEFAULT_AI_FILTER_SETTINGS.ai_filter_prefetch_size,
  aiFilterPrompt: DEFAULT_AI_FILTER_SETTINGS.ai_filter_prompt,
  aiFilterPromptPresets: DEFAULT_AI_FILTER_SETTINGS.ai_filter_prompt_presets,
  aiFilterActivePresetId: DEFAULT_AI_FILTER_SETTINGS.ai_filter_active_preset_id || 'preset-default',
  aiFilterErrorPolicy: DEFAULT_AI_FILTER_SETTINGS.ai_filter_error_policy,
  aiFilterSkipRejected: DEFAULT_AI_FILTER_SETTINGS.ai_filter_skip_rejected,
  aiFilterSkipPassed: DEFAULT_AI_FILTER_SETTINGS.ai_filter_skip_passed,
  aiFilterSkipRejectedPresetIds: DEFAULT_AI_FILTER_SETTINGS.ai_filter_skip_rejected_preset_ids || ['preset-default'],
  aiFilterSkipPassedPresetIds: DEFAULT_AI_FILTER_SETTINGS.ai_filter_skip_passed_preset_ids || ['preset-default'],
  aiFilterMaxImages: DEFAULT_AI_FILTER_SETTINGS.ai_filter_max_images,
  aiFilterTgPushEnabled: Boolean(DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_push_enabled),
  aiFilterTgTargetMode: DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_target_mode || 'auto_preset',
  aiFilterTgTargetChatId: DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_target_chat_id || 'me',
  aiFilterTgTargetTitle: DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_target_title || '',
  aiFilterTgGroupTemplate: DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_group_template || '{preset}',
  aiFilterTgAlbumBatch: Boolean(DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_album_batch ?? true),
  aiFilterTgIncludeSource: Boolean(DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_include_source ?? true),
  aiFilterTgDeleteLocal: Boolean(DEFAULT_AI_FILTER_SETTINGS.ai_filter_tg_delete_local),
};

const INITIAL_TASK_STATUS: TaskStatusResponse = {
  status: 'idle',
  task_id: null,
  task_type: 'idle',
  platform: 'x',
  stats: { downloaded: 0, skipped: 0, errors: 0 },
  logs: [],
  next_offset: 0,
  exit_code: null,
};

function nowHms(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

function isContextInvalidatedPayload(data: { errorCode?: string; error?: string } | null | undefined): boolean {
  if (!data) return false;
  if (data.errorCode === 'CONTEXT_INVALIDATED') return true;
  const msg = String(data.error || '').toLowerCase();
  return msg.includes('context invalidated') || msg.includes('receiving end does not exist');
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function extractFailedRetryFromLogs(
  entries: LogEntry[],
  platform: Platform,
  basePayload: Record<string, unknown>,
): FailedRetryInfo | null {
  if (!entries.length) return null;
  if (platform === 'telegram') {
    const tgTargets: TgRetryTarget[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (entry.level !== 'error') continue;
      const m = entry.text.match(/消息\s*#(\d+)[^\n]*?\[chat:([^\]]+)\]/);
      if (m) {
        const messageId = Number(m[1]);
        const chatId = m[2].trim();
        if (Number.isInteger(messageId) && messageId > 0 && chatId) {
          const k = `${chatId}:${messageId}`;
          if (!seen.has(k)) {
            seen.add(k);
            tgTargets.push({ chat_id: chatId, message_id: messageId });
          }
        }
      }
    }
    if (tgTargets.length === 0) return null;
    return {
      platform: 'telegram',
      count: tgTargets.length,
      xUrls: [],
      tgTargets,
      basePayload,
    };
  }

  const xUrls: string[] = [];
  const seenUrls = new Set<string>();
  let lastTargetUrl = '';
  for (const entry of entries) {
    if (entry.level === 'cmd' || /^\s*执行命令[:：]/.test(entry.text)) {
      continue;
    }
    const targetMatch = entry.text.match(/(?:正在解析目标|目标):\s*(https?:\/\/(?:x|twitter)\.com\/[^\s"'<>]+)/i);
    if (targetMatch) {
      const parsedTarget = targetMatch[1].replace(/[),.;]+$/, '');
      if (!/^https?:\/\/(?:x|twitter)\.com\/search(?:[/?#]|$)/i.test(parsedTarget)) {
        lastTargetUrl = parsedTarget;
      }
    }
    if (entry.level === 'error' || entry.level === 'warn') {
      const urlMatches = entry.text.match(/https?:\/\/(?:x|twitter)\.com\/[^\s"'<>]+/gi) || [];
      let matchedOnLine = false;
      for (const rawU of urlMatches) {
        const cleanU = rawU.replace(/[),.;]+$/, '');
        if (/^https?:\/\/(?:x|twitter)\.com\/search(?:[/?#]|$)/i.test(cleanU)) {
          continue;
        }
        if (cleanU && !seenUrls.has(cleanU)) {
          seenUrls.add(cleanU);
          xUrls.push(cleanU);
          matchedOnLine = true;
        }
      }
      if (!matchedOnLine && entry.level === 'error' && lastTargetUrl && !seenUrls.has(lastTargetUrl)) {
        seenUrls.add(lastTargetUrl);
        xUrls.push(lastTargetUrl);
      }
    }
  }
  if (xUrls.length === 0) return null;
  return {
    platform: 'x',
    count: xUrls.length,
    xUrls,
    tgTargets: [],
    basePayload,
  };
}

export function App() {
  // Theme & Platform
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.theme) === 'dark';
    } catch {
      return false;
    }
  });
  const [activePlatform, setActivePlatform] = useState<Platform>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.platform) === 'telegram' ? 'telegram' : 'x';
    } catch {
      return 'x';
    }
  });
  const [xMode, setXMode] = useState<XMode>('search');
  const [xBrowserMode, setXBrowserMode] = useState<XBrowserMode>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.browserMode) === 'split_windows' ? 'split_windows' : 'dual_tabs';
    } catch {
      return 'dual_tabs';
    }
  });
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.workspaceTab) === 'ai' ? 'ai' : 'target';
    } catch {
      return 'target';
    }
  });

  // Backend & Extension Status
  const [backendAvailable, setBackendAvailable] = useState(true);
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [extensionReady, setExtensionReady] = useState(false);
  const [extensionBridgeInfo, setExtensionBridgeInfo] = useState<{
    hasXTab: boolean;
    sameWindow: boolean;
    inSplitView: boolean;
    needsReload: boolean;
  }>({ hasXTab: false, sameWindow: false, inSplitView: false, needsReload: false });
  const [health, setHealth] = useState<HealthData>(INITIAL_HEALTH);
  const [tgStatus, setTgStatus] = useState<TgStatus>(INITIAL_TG_STATUS);
  const [tgDialogs, setTgDialogs] = useState<TgDialogItem[]>([]);
  const [tgDialogsLoading, setTgDialogsLoading] = useState(false);
  const [tgFolders, setTgFolders] = useState<TgDialogFolder[]>([]);
  const lastAutoSyncedTgKeyRef = useRef<string>('');
  const tgDialogsSyncInFlightRef = useRef<boolean>(false);
  const [historyCount, setHistoryCount] = useState(0);
  const [lexiconEntries, setLexiconEntries] = useState<BuiltinLexiconEntry[]>(INITIAL_LEXICON_ENTRIES);
  const [lexiconWords, setLexiconWords] = useState<string[]>(INITIAL_LEXICON_ZH_WORDS);
  const [lexiconCategories, setLexiconCategories] = useState<string[]>(() =>
    mergeLexiconCategories(INITIAL_LEXICON_ENTRIES),
  );
  const [modelParams, setModelParams] = useState<AiModelParams>(DEFAULT_AI_MODEL_PARAMS);
  const modelParamsRef = useRef<AiModelParams>(DEFAULT_AI_MODEL_PARAMS);
  modelParamsRef.current = modelParams;
  const tempSaveTimerRef = useRef<number | null>(null);
  const tempPendingRef = useRef<boolean>(false);
  const [aiVisionModelParams, setAiVisionModelParams] = useState<AiModelParams>(DEFAULT_AI_MODEL_PARAMS);
  const aiVisionParamsRef = useRef<AiModelParams>(DEFAULT_AI_MODEL_PARAMS);
  aiVisionParamsRef.current = aiVisionModelParams;
  const aiVisionSaveTimerRef = useRef<number | null>(null);
  const aiVisionPendingRef = useRef<boolean>(false);

  const [aiFilterCounts, setAiFilterCounts] = useState<AiFilterCounts>({ passed: 0, rejected: 0, byPreset: {} });
  const [aiPromptCommitMode, setAiPromptCommitMode] = useState<PromptEditCommitMode>('auto');
  const aiFilterSaveTimerRef = useRef<number | null>(null);
  const aiFilterPendingRef = useRef<boolean>(false);

  // Forms (with safe localStorage restoration)
  const [searchForm, setSearchForm] = useState<XSearchFormState>(() => {
    const saved = loadJsonStorage<Partial<XSearchFormState>>(STORAGE_KEYS.prefs, {});
    return {
      ...INITIAL_X_SEARCH,
      autoSyncSearch: Boolean(saved.autoSyncSearch),
    };
  });
  const [linksForm, setLinksForm] = useState<XLinksFormState>(INITIAL_X_LINKS);
  const [tgForm, setTgForm] = useState<TgFormState>(INITIAL_TG_FORM);
  const [saveOpts, setSaveOpts] = useState<SaveOptionsState>(() => {
    const saved = loadJsonStorage<Partial<SaveOptionsState>>(STORAGE_KEYS.prefs, {});
    const aiSaved = normalizeAiFilterSettings(
      {
        ai_filter_enabled: saved.aiFilterEnabled,
        ai_filter_batch_size: saved.aiFilterBatchSize,
        ai_filter_prefetch_size: saved.aiFilterPrefetchSize,
        ai_filter_prompt: saved.aiFilterPrompt,
        ai_filter_prompt_presets: saved.aiFilterPromptPresets,
        ai_filter_active_preset_id: saved.aiFilterActivePresetId,
        ai_filter_error_policy: saved.aiFilterErrorPolicy,
        ai_filter_skip_rejected: saved.aiFilterSkipRejected,
        ai_filter_skip_passed: saved.aiFilterSkipPassed,
        ai_filter_skip_rejected_preset_ids: saved.aiFilterSkipRejectedPresetIds,
        ai_filter_skip_passed_preset_ids: saved.aiFilterSkipPassedPresetIds,
        ai_filter_max_images: saved.aiFilterMaxImages,
        ai_filter_tg_push_enabled: saved.aiFilterTgPushEnabled,
        ai_filter_tg_target_mode: saved.aiFilterTgTargetMode,
        ai_filter_tg_target_chat_id: saved.aiFilterTgTargetChatId,
        ai_filter_tg_target_title: saved.aiFilterTgTargetTitle,
        ai_filter_tg_group_template: saved.aiFilterTgGroupTemplate,
        ai_filter_tg_album_batch: saved.aiFilterTgAlbumBatch,
        ai_filter_tg_include_source: saved.aiFilterTgIncludeSource,
        ai_filter_tg_delete_local: saved.aiFilterTgDeleteLocal,
      },
      DEFAULT_AI_FILTER_SETTINGS,
    );
    return {
      ...INITIAL_SAVE_OPTS,
      outputDir: typeof saved.outputDir === 'string' && saved.outputDir ? saved.outputDir : INITIAL_SAVE_OPTS.outputDir,
      folderMode: saved.folderMode === 'flat' ? 'flat' : 'author',
      captionMode:
        saved.captionMode === 'none' || saved.captionMode === 'json' || saved.captionMode === 'txt'
          ? saved.captionMode
          : 'txt',
      useArchive: typeof saved.useArchive === 'boolean' ? saved.useArchive : true,
      skipExistingByName: typeof saved.skipExistingByName === 'boolean' ? saved.skipExistingByName : true,
      aiFilterEnabled: aiSaved.ai_filter_enabled,
      aiFilterBatchSize: aiSaved.ai_filter_batch_size,
      aiFilterPrefetchSize: aiSaved.ai_filter_prefetch_size,
      aiFilterPrompt: aiSaved.ai_filter_prompt,
      aiFilterPromptPresets: aiSaved.ai_filter_prompt_presets,
      aiFilterActivePresetId: aiSaved.ai_filter_active_preset_id || '',
      aiFilterErrorPolicy: aiSaved.ai_filter_error_policy,
      aiFilterSkipRejected: aiSaved.ai_filter_skip_rejected,
      aiFilterSkipPassed: aiSaved.ai_filter_skip_passed,
      aiFilterSkipRejectedPresetIds: aiSaved.ai_filter_skip_rejected_preset_ids || [],
      aiFilterSkipPassedPresetIds: aiSaved.ai_filter_skip_passed_preset_ids || [],
      aiFilterMaxImages: aiSaved.ai_filter_max_images,
      aiFilterTgPushEnabled: Boolean(aiSaved.ai_filter_tg_push_enabled),
      aiFilterTgTargetMode: aiSaved.ai_filter_tg_target_mode || 'auto_preset',
      aiFilterTgTargetChatId: aiSaved.ai_filter_tg_target_chat_id || 'me',
      aiFilterTgTargetTitle: aiSaved.ai_filter_tg_target_title || '',
      aiFilterTgGroupTemplate: aiSaved.ai_filter_tg_group_template || '{preset}',
      aiFilterTgAlbumBatch: Boolean(aiSaved.ai_filter_tg_album_batch ?? true),
      aiFilterTgIncludeSource: Boolean(aiSaved.ai_filter_tg_include_source ?? true),
      aiFilterTgDeleteLocal: Boolean(aiSaved.ai_filter_tg_delete_local),
    };
  });
  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>(() =>
    loadJsonStorage<RecentSearchEntry[]>(STORAGE_KEYS.recentSearches, []),
  );

  // Translators & Lexicon panels (mutually exclusive per target)
  const [lexiconPanels, setLexiconPanels] = useState<Record<TranslatorTarget, boolean>>({
    search: false,
    links: false,
    tg: false,
  });
  const [translators, setTranslators] = useState<Record<TranslatorTarget, TranslatorState>>({
    search: createInitialTranslatorState(),
    links: createInitialTranslatorState(),
    tg: createInitialTranslatorState(),
  });
  const translatorsRef = useRef(translators);
  translatorsRef.current = translators;

  const translateTimerRef = useRef<Record<TranslatorTarget, number | null>>({
    search: null,
    links: null,
    tg: null,
  });
  const translateReqEpochRef = useRef<Record<TranslatorTarget, number>>({
    search: 0,
    links: 0,
    tg: 0,
  });
  const lexiconSnapshotRef = useRef<{ entries: BuiltinLexiconEntry[]; words: string[] }>({
    entries: INITIAL_LEXICON_ENTRIES,
    words: INITIAL_LEXICON_ZH_WORDS,
  });
  lexiconSnapshotRef.current = { entries: lexiconEntries, words: lexiconWords };
  const autoSyncTimerRef = useRef<number | null>(null);
  const lastSyncedXSigRef = useRef<string>('');
  const extensionReadyRef = useRef<boolean>(false);
  extensionReadyRef.current = extensionReady;
  const [syncStatusText, setSyncStatusText] = useState('');

  // Task Monitor & Logs
  const [taskStatus, setTaskStatus] = useState<TaskStatusResponse>(INITIAL_TASK_STATUS);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilterMode>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [recentTasks, setRecentTasks] = useState<TaskRunRecord[]>([]);
  const [recentTasksLoading, setRecentTasksLoading] = useState(false);

  // Multi-task Queue & Retry Failed Items
  const [taskQueue, setTaskQueue] = useState<QueuedTaskItem[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [failedRetryInfo, setFailedRetryInfo] = useState<FailedRetryInfo | null>(null);

  const taskQueueRef = useRef<QueuedTaskItem[]>([]);
  taskQueueRef.current = taskQueue;
  const queuePausedRef = useRef(false);
  queuePausedRef.current = queuePaused;
  const manualStopRef = useRef(false);
  const activeTaskMetaRef = useRef<{ platform: Platform; basePayload: Record<string, unknown> } | null>(null);
  const allLogsRef = useRef<LogEntry[]>([]);
  allLogsRef.current = logs;

  const pollOffsetRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const pollEpochRef = useRef(0);
  const statusTimerRef = useRef<number | null>(null);
  const startStatusPollingRef = useRef<() => void>(() => {});
  const healthRef = useRef(health);
  healthRef.current = health;
  const lastSyncedBridgeTokenFpRef = useRef('');

  // Modals & Drawers
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('general');
  const [mainModelSaving, setMainModelSaving] = useState(false);
  const [visionModelSaving, setVisionModelSaving] = useState(false);
  const [tgAuthOpen, setTgAuthOpen] = useState(false);
  const [downloadsModalOpen, setDownloadsModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyModalTab, setHistoryModalTab] = useState<HistoryLedgerTab>('history');
  const [historyModalPresetId, setHistoryModalPresetId] = useState<string>('all');
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [rescuingKeys, setRescuingKeys] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<WorkflowToastItem | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastNotifiedTaskEndRef = useRef<string>('');
  const lastFocusHealthRefreshRef = useRef<number>(0);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((opts: Omit<WorkflowToastItem, 'id'> & { durationMs?: number }) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const { durationMs, ...item } = opts;
    setToast({ ...item, id });
    const autoHide =
      typeof durationMs === 'number'
        ? durationMs
        : item.tone === 'error' || item.actionLabel
          ? 6500
          : 3800;
    if (autoHide > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((cur) => (cur?.id === id ? null : cur));
      }, autoHide);
    }
  }, []);

  const appendUiLog = useCallback((text: string, level: LogEntry['level'] = 'info') => {
    setLogs((prev) => [...prev, { ts: nowHms(), level, text }]);
  }, []);

  // Theme sync
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  // Platform persistence
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.platform, activePlatform);
    } catch {
      // ignore
    }
  }, [activePlatform]);

  // Workspace tab persistence
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.workspaceTab, workspaceTab);
    } catch {
      // ignore
    }
  }, [workspaceTab]);

  // Non-secret prefs persistence
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.prefs,
        JSON.stringify({
          outputDir: saveOpts.outputDir,
          folderMode: saveOpts.folderMode,
          captionMode: saveOpts.captionMode,
          useArchive: saveOpts.useArchive,
          skipExistingByName: saveOpts.skipExistingByName,
          autoSyncSearch: searchForm.autoSyncSearch,
          aiFilterEnabled: saveOpts.aiFilterEnabled,
          aiFilterBatchSize: saveOpts.aiFilterBatchSize,
          aiFilterPrompt: saveOpts.aiFilterPrompt,
          aiFilterPromptPresets: saveOpts.aiFilterPromptPresets,
          aiFilterActivePresetId: saveOpts.aiFilterActivePresetId,
          aiFilterErrorPolicy: saveOpts.aiFilterErrorPolicy,
          aiFilterSkipRejected: saveOpts.aiFilterSkipRejected,
          aiFilterSkipPassed: saveOpts.aiFilterSkipPassed,
          aiFilterSkipRejectedPresetIds: saveOpts.aiFilterSkipRejectedPresetIds,
          aiFilterSkipPassedPresetIds: saveOpts.aiFilterSkipPassedPresetIds,
          aiFilterMaxImages: saveOpts.aiFilterMaxImages,
          aiFilterTgPushEnabled: saveOpts.aiFilterTgPushEnabled,
          aiFilterTgTargetMode: saveOpts.aiFilterTgTargetMode,
          aiFilterTgTargetChatId: saveOpts.aiFilterTgTargetChatId,
          aiFilterTgTargetTitle: saveOpts.aiFilterTgTargetTitle,
          aiFilterTgGroupTemplate: saveOpts.aiFilterTgGroupTemplate,
          aiFilterTgAlbumBatch: saveOpts.aiFilterTgAlbumBatch,
          aiFilterTgIncludeSource: saveOpts.aiFilterTgIncludeSource,
          aiFilterTgDeleteLocal: saveOpts.aiFilterTgDeleteLocal,
        }),
      );
    } catch {
      // ignore
    }
  }, [
    saveOpts.outputDir,
    saveOpts.folderMode,
    saveOpts.captionMode,
    saveOpts.useArchive,
    saveOpts.skipExistingByName,
    saveOpts.aiFilterEnabled,
    saveOpts.aiFilterBatchSize,
    saveOpts.aiFilterPrompt,
    saveOpts.aiFilterPromptPresets,
    saveOpts.aiFilterActivePresetId,
    saveOpts.aiFilterErrorPolicy,
    saveOpts.aiFilterSkipRejected,
    saveOpts.aiFilterSkipPassed,
    saveOpts.aiFilterSkipRejectedPresetIds,
    saveOpts.aiFilterSkipPassedPresetIds,
    saveOpts.aiFilterMaxImages,
    saveOpts.aiFilterTgPushEnabled,
    saveOpts.aiFilterTgTargetMode,
    saveOpts.aiFilterTgTargetChatId,
    saveOpts.aiFilterTgTargetTitle,
    saveOpts.aiFilterTgGroupTemplate,
    saveOpts.aiFilterTgAlbumBatch,
    saveOpts.aiFilterTgIncludeSource,
    saveOpts.aiFilterTgDeleteLocal,
    searchForm.autoSyncSearch,
  ]);

  // Keyboard Escape handler
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (downloadsModalOpen) setDownloadsModalOpen(false);
      else if (historyModalOpen) setHistoryModalOpen(false);
      else if (tgAuthOpen) setTgAuthOpen(false);
      else if (settingsModalOpen) setSettingsModalOpen(false);
      else if (saveDrawerOpen) setSaveDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [downloadsModalOpen, historyModalOpen, tgAuthOpen, settingsModalOpen, saveDrawerOpen]);

  // Refresh Recent Tasks from SQLite
  const refreshRecentTasks = useCallback(async () => {
    setRecentTasksLoading(true);
    try {
      const res = await consoleApi.getTasks(30);
      setRecentTasks(res.tasks || []);
    } catch {
      // ignore when backend offline
    } finally {
      setRecentTasksLoading(false);
    }
  }, []);

  // Refresh Telegram dialogs
  const refreshTgDialogs = useCallback(
    async (force = false) => {
      if (tgDialogsSyncInFlightRef.current && !force) return;
      tgDialogsSyncInFlightRef.current = true;
      setTgDialogsLoading(true);
      try {
        const res = await consoleApi.getTgDialogs(force);
        if (res.authorized) {
          setTgDialogs(res.dialogs || []);
          setTgFolders(res.folders || []);
        } else {
          setTgDialogs([]);
          setTgFolders([]);
        }
      } catch (err) {
        const msg = formatApiError(err, '刷新 Telegram 对话失败');
        appendUiLog(msg, 'warn');
        if (force) {
          showToast({
            tone: 'warning',
            title: 'Telegram 对话刷新失败',
            message: msg,
            actionLabel: '重试',
            onAction: () => {
              void refreshTgDialogs(true);
            },
          });
        }
      } finally {
        tgDialogsSyncInFlightRef.current = false;
        setTgDialogsLoading(false);
      }
    },
    [appendUiLog, showToast],
  );

  // Health Poll
  const refreshHealth = useCallback(async () => {
    try {
      const data = await consoleApi.getHealth();
      setBackendAvailable(true);
      setHealthLoaded(true);
      setHealth(data);
      if (!tempPendingRef.current) {
        if (data.grok_model_params && typeof data.grok_model_params === 'object') {
          setModelParams(normalizeAiModelParams(data.grok_model_params, DEFAULT_AI_MODEL_PARAMS, false));
        } else if (typeof data.grok_temperature === 'number' && Number.isFinite(data.grok_temperature)) {
          setModelParams((prev) => ({ ...prev, grok_temperature: data.grok_temperature! }));
        }
      }
      if (!aiVisionPendingRef.current && data.ai_vision_model_params && typeof data.ai_vision_model_params === 'object') {
        const syncedVision = normalizeAiModelParams(data.ai_vision_model_params, DEFAULT_AI_MODEL_PARAMS, false);
        aiVisionParamsRef.current = syncedVision;
        setAiVisionModelParams(syncedVision);
      }
      if (typeof data.history_count === 'number') {
        setHistoryCount(data.history_count);
      }
      if (data.ai_filter_counts && typeof data.ai_filter_counts === 'object') {
        setAiFilterCounts({
          passed: Number(data.ai_filter_counts.passed || 0),
          rejected: Number(data.ai_filter_counts.rejected || 0),
          byPreset: data.ai_filter_counts.byPreset || {},
        });
      }
      if (data.auto_reconcile && Number(data.auto_reconcile.movedToRejected || 0) > 0) {
        const moved = Number(data.auto_reconcile.movedToRejected || 0);
        const recalled = Number(data.auto_reconcile.tgRecall?.deleted || 0);
        const tgOffline = Boolean(
          data.auto_reconcile.tgRecall?.skippedOffline &&
            (data.auto_reconcile.tgRecall?.attempted || data.auto_reconcile.tgSentRemoved),
        );
        const extra =
          recalled > 0
            ? `，并撤回 ${recalled} 条 TG 群消息`
            : tgOffline
              ? '（已清理 TG 去重，未登录跳过撤回）'
              : data.auto_reconcile.tgSentRemoved
                ? '（已清理 TG 发送去重）'
                : '';
        appendUiLog(`检测到本地图片已删除：已自动将 ${moved} 条 AI 通过记录移入淘汰${extra}`, 'info');
      }
      if (!aiFilterPendingRef.current && data.ai_filter_settings && typeof data.ai_filter_settings === 'object') {
        const syncedAi = normalizeAiFilterSettings(data.ai_filter_settings, DEFAULT_AI_FILTER_SETTINGS);
        const sameIds = (a?: string[], b?: string[]) => {
          const ax = Array.isArray(a) ? a : [];
          const ay = Array.isArray(b) ? b : [];
          return ax.length === ay.length && ax.every((v, i) => v === ay[i]);
        };
        setSaveOpts((prev) => {
          if (
            prev.aiFilterEnabled === syncedAi.ai_filter_enabled &&
            prev.aiFilterBatchSize === syncedAi.ai_filter_batch_size &&
            prev.aiFilterPrefetchSize === syncedAi.ai_filter_prefetch_size &&
            prev.aiFilterPrompt === syncedAi.ai_filter_prompt &&
            areAiFilterPromptPresetsEqual(prev.aiFilterPromptPresets, syncedAi.ai_filter_prompt_presets) &&
            prev.aiFilterActivePresetId === (syncedAi.ai_filter_active_preset_id || '') &&
            prev.aiFilterErrorPolicy === syncedAi.ai_filter_error_policy &&
            prev.aiFilterSkipRejected === syncedAi.ai_filter_skip_rejected &&
            prev.aiFilterSkipPassed === syncedAi.ai_filter_skip_passed &&
            sameIds(prev.aiFilterSkipRejectedPresetIds, syncedAi.ai_filter_skip_rejected_preset_ids) &&
            sameIds(prev.aiFilterSkipPassedPresetIds, syncedAi.ai_filter_skip_passed_preset_ids) &&
            prev.aiFilterMaxImages === syncedAi.ai_filter_max_images &&
            prev.aiFilterTgPushEnabled === Boolean(syncedAi.ai_filter_tg_push_enabled) &&
            prev.aiFilterTgTargetMode === (syncedAi.ai_filter_tg_target_mode || 'auto_preset') &&
            prev.aiFilterTgTargetChatId === (syncedAi.ai_filter_tg_target_chat_id || 'me') &&
            prev.aiFilterTgTargetTitle === (syncedAi.ai_filter_tg_target_title || '') &&
            prev.aiFilterTgGroupTemplate === (syncedAi.ai_filter_tg_group_template || '{preset}') &&
            prev.aiFilterTgAlbumBatch === Boolean(syncedAi.ai_filter_tg_album_batch ?? true) &&
            prev.aiFilterTgIncludeSource === Boolean(syncedAi.ai_filter_tg_include_source ?? true) &&
            prev.aiFilterTgDeleteLocal === Boolean(syncedAi.ai_filter_tg_delete_local)
          ) {
            return prev;
          }
          return {
            ...prev,
            aiFilterEnabled: syncedAi.ai_filter_enabled,
            aiFilterBatchSize: syncedAi.ai_filter_batch_size,
            aiFilterPrefetchSize: syncedAi.ai_filter_prefetch_size,
            aiFilterPrompt: syncedAi.ai_filter_prompt,
            aiFilterPromptPresets: syncedAi.ai_filter_prompt_presets,
            aiFilterActivePresetId: syncedAi.ai_filter_active_preset_id || '',
            aiFilterErrorPolicy: syncedAi.ai_filter_error_policy,
            aiFilterSkipRejected: syncedAi.ai_filter_skip_rejected,
            aiFilterSkipPassed: syncedAi.ai_filter_skip_passed,
            aiFilterSkipRejectedPresetIds: syncedAi.ai_filter_skip_rejected_preset_ids || [],
            aiFilterSkipPassedPresetIds: syncedAi.ai_filter_skip_passed_preset_ids || [],
            aiFilterMaxImages: syncedAi.ai_filter_max_images,
            aiFilterTgPushEnabled: Boolean(syncedAi.ai_filter_tg_push_enabled),
            aiFilterTgTargetMode: syncedAi.ai_filter_tg_target_mode || 'auto_preset',
            aiFilterTgTargetChatId: syncedAi.ai_filter_tg_target_chat_id || 'me',
            aiFilterTgTargetTitle: syncedAi.ai_filter_tg_target_title || '',
            aiFilterTgGroupTemplate: syncedAi.ai_filter_tg_group_template || '{preset}',
            aiFilterTgAlbumBatch: Boolean(syncedAi.ai_filter_tg_album_batch ?? true),
            aiFilterTgIncludeSource: Boolean(syncedAi.ai_filter_tg_include_source ?? true),
            aiFilterTgDeleteLocal: Boolean(syncedAi.ai_filter_tg_delete_local),
          };
        });
      }
      if (data.telegram) {
        setTgStatus(data.telegram);
        if (data.telegram.isAuthorized) {
          const syncKey = `${data.telegram.user?.id || data.telegram.phoneMasked || ''}|${data.telegram.dialogsCount}`;
          if (
            !tgDialogsSyncInFlightRef.current &&
            (lastAutoSyncedTgKeyRef.current !== syncKey || (data.telegram.dialogsCount > 0 && tgDialogs.length === 0))
          ) {
            lastAutoSyncedTgKeyRef.current = syncKey;
            void refreshTgDialogs(false);
          }
        } else {
          lastAutoSyncedTgKeyRef.current = '';
        }
      }
    } catch {
      setBackendAvailable(false);
      setHealthLoaded(true);
    }
  }, [tgDialogs.length, refreshTgDialogs, appendUiLog]);

  const persistAiFilterSettings = useCallback(
    async (next: AiFilterSettings) => {
      if (aiFilterSaveTimerRef.current !== null) {
        window.clearTimeout(aiFilterSaveTimerRef.current);
        aiFilterSaveTimerRef.current = null;
      }
      aiFilterPendingRef.current = true;
      try {
        const res = await consoleApi.saveAiFilterSettings(next);
        if (res.ai_filter_counts) {
          setAiFilterCounts(res.ai_filter_counts);
        }
      } catch (err) {
        appendUiLog(formatApiError(err, '保存 AI 识图筛选设置失败'), 'warn');
      } finally {
        aiFilterPendingRef.current = false;
      }
    },
    [appendUiLog],
  );

  const handleUpdateSaveOpts = useCallback(
    (patch: Partial<SaveOptionsState>) => {
      const hasAiField =
        'aiFilterEnabled' in patch ||
        'aiFilterBatchSize' in patch ||
        'aiFilterPrefetchSize' in patch ||
        'aiFilterPrompt' in patch ||
        'aiFilterPromptPresets' in patch ||
        'aiFilterActivePresetId' in patch ||
        'aiFilterErrorPolicy' in patch ||
        'aiFilterSkipRejected' in patch ||
        'aiFilterSkipPassed' in patch ||
        'aiFilterSkipRejectedPresetIds' in patch ||
        'aiFilterSkipPassedPresetIds' in patch ||
        'aiFilterMaxImages' in patch ||
        'aiFilterTgPushEnabled' in patch ||
        'aiFilterTgTargetMode' in patch ||
        'aiFilterTgTargetChatId' in patch ||
        'aiFilterTgTargetTitle' in patch ||
        'aiFilterTgGroupTemplate' in patch ||
        'aiFilterTgAlbumBatch' in patch ||
        'aiFilterTgIncludeSource' in patch ||
        'aiFilterTgDeleteLocal' in patch;

      setSaveOpts((prev) => {
        const next = { ...prev, ...patch };
        if (hasAiField) {
          aiFilterPendingRef.current = true;
          const payload = normalizeAiFilterSettings(
            {
              ai_filter_enabled: next.aiFilterEnabled,
              ai_filter_batch_size: next.aiFilterBatchSize,
              ai_filter_prefetch_size: next.aiFilterPrefetchSize,
              ai_filter_prompt: next.aiFilterPrompt,
              ai_filter_prompt_presets: next.aiFilterPromptPresets,
              ai_filter_active_preset_id: next.aiFilterActivePresetId,
              ai_filter_error_policy: next.aiFilterErrorPolicy,
              ai_filter_skip_rejected: next.aiFilterSkipRejected,
              ai_filter_skip_passed: next.aiFilterSkipPassed,
              ai_filter_skip_rejected_preset_ids: next.aiFilterSkipRejectedPresetIds,
              ai_filter_skip_passed_preset_ids: next.aiFilterSkipPassedPresetIds,
              ai_filter_max_images: next.aiFilterMaxImages,
              ai_filter_tg_push_enabled: next.aiFilterTgPushEnabled,
              ai_filter_tg_target_mode: next.aiFilterTgTargetMode,
              ai_filter_tg_target_chat_id: next.aiFilterTgTargetChatId,
              ai_filter_tg_target_title: next.aiFilterTgTargetTitle,
              ai_filter_tg_group_template: next.aiFilterTgGroupTemplate,
              ai_filter_tg_album_batch: next.aiFilterTgAlbumBatch,
              ai_filter_tg_include_source: next.aiFilterTgIncludeSource,
              ai_filter_tg_delete_local: next.aiFilterTgDeleteLocal,
            },
            DEFAULT_AI_FILTER_SETTINGS,
          );
          if (aiFilterSaveTimerRef.current !== null) {
            window.clearTimeout(aiFilterSaveTimerRef.current);
          }
          aiFilterSaveTimerRef.current = window.setTimeout(() => {
            void persistAiFilterSettings(payload);
          }, 350);
        }
        return next;
      });
    },
    [persistAiFilterSettings],
  );

  const handleEnsurePresetFolder = useCallback(
    async (opts: {
      folderName: string;
      oldFolderName?: string;
      presetId?: string;
      presetName?: string;
    }) => {
      try {
        const res = await consoleApi.ensureAiFilterPresetFolder({
          output_dir: saveOpts.outputDir.trim() || './downloads',
          folder_name: opts.folderName,
          old_folder_name: opts.oldFolderName,
          preset_id: opts.presetId,
          preset_name: opts.presetName,
        });
        if (res.warning) {
          appendUiLog(res.warning, 'warn');
        }
      } catch (err) {
        appendUiLog(formatApiError(err, '创建预设保存子目录失败'), 'warn');
      }
    },
    [saveOpts.outputDir, appendUiLog],
  );

  const handleRescueAiItems = useCallback(
    async (items: AiFilterLiveItem[]) => {
      if (!items.length) return;
      const keys = items.map((it) => it.x_pair_key).filter(Boolean);
      const presetsList = Array.isArray(saveOpts.aiFilterPromptPresets) ? saveOpts.aiFilterPromptPresets : [];
      const activePresetObj =
        presetsList.find((p) => p.id === saveOpts.aiFilterActivePresetId) || presetsList[0];
      setRescuingKeys((prev) => {
        const next = { ...prev };
        for (const k of keys) next[k] = true;
        return next;
      });
      try {
        const res = await consoleApi.rescueAiFilterItems({
          items: items.map((it) => {
            const matchedPreset =
              presetsList.find((p) => p.id === (it.preset_id || saveOpts.aiFilterActivePresetId)) ||
              activePresetObj;
            return {
              preset_id: it.preset_id || matchedPreset?.id || saveOpts.aiFilterActivePresetId,
              preset_name: it.preset_name || matchedPreset?.name || '',
              preset_folder: matchedPreset?.folderName || '',
              x_pair_key: it.x_pair_key,
              x_tweet_id: it.x_tweet_id,
              author: it.author,
              filename: it.filename,
              orig_url: it.orig_url || it.media_url,
              media_url: it.media_url,
              source_url: it.source_url,
              reason: it.reason,
            };
          }),
          output_dir: saveOpts.outputDir.trim() || './downloads',
          folder_mode: saveOpts.folderMode,
          use_archive: saveOpts.useArchive,
          windows_filenames: saveOpts.advWindowsFilenames,
        });
        if (res.counts) {
          setAiFilterCounts(res.counts);
        }
        const okSet = new Set<string>([
          ...(res.saved || []).map((s) => s.x_pair_key),
          ...(res.details || []).filter((d) => d.ok).map((d) => d.key),
        ]);
        const savedTotal = res.savedCount ?? res.downloaded ?? okSet.size;
        const failedTotal = Array.isArray(res.failed)
          ? res.failed.length
          : typeof res.failed === 'number'
            ? res.failed
            : 0;
        if (savedTotal > 0 || okSet.size > 0) {
          setTaskStatus((prev) => {
            if (!prev.ai_filter) return prev;
            return {
              ...prev,
              ai_filter: {
                ...prev.ai_filter,
                recent_items: prev.ai_filter.recent_items.map((it) =>
                  okSet.has(it.x_pair_key) ? { ...it, rescued: true } : it,
                ),
              },
            };
          });
          const tgPushParts: string[] = [];
          if (res.tgPush?.enabled) {
            if (res.tgPush.skippedOffline) {
              tgPushParts.push('TG 未登录已跳过同步推送');
            } else {
              if (res.tgPush.sentCount > 0) tgPushParts.push(`已同步推送 TG ${res.tgPush.sentCount} 张`);
              if (res.tgPush.skippedDupCount > 0) tgPushParts.push(`跳过 TG 重复 ${res.tgPush.skippedDupCount} 张`);
              if (res.tgPush.failedCount > 0) tgPushParts.push(`TG 推送失败 ${res.tgPush.failedCount} 张`);
              if (res.tgPush.deletedLocalCount > 0) tgPushParts.push(`已清理本地原图 ${res.tgPush.deletedLocalCount} 张`);
              if (tgPushParts.length === 0 && res.tgPush.error) tgPushParts.push(`TG 同步推送失败：${res.tgPush.error}`);
            }
          }
          const tgSuffix = tgPushParts.length > 0 ? `，${tgPushParts.join('、')}` : '';
          const rescueMsg = `AI 识图错杀补下载完成：成功 ${savedTotal} 张${failedTotal ? `，失败 ${failedTotal} 张` : ''}${tgSuffix}`;
          appendUiLog(`${rescueMsg}。`, 'success');
          showToast({
            tone: 'success',
            message: rescueMsg,
            actionLabel: '查看已下载',
            onAction: () => setDownloadsModalOpen(true),
          });
          if ((res.tgPush?.sentCount || 0) > 0) {
            void refreshTgDialogs(false);
          }
          refreshHealth();
        } else {
          const errMsg =
            (Array.isArray(res.failed) ? res.failed[0]?.error : undefined) ||
            res.details?.[0]?.error ||
            '请检查网络或代理';
          appendUiLog(`补下载未完成：${errMsg}`, 'warn');
          showToast({
            tone: 'warning',
            title: '补下载未完成',
            message: errMsg,
          });
        }
      } catch (err) {
        const msg = formatApiError(err, '补下载原图失败');
        appendUiLog(msg, 'error');
        showToast({
          tone: 'error',
          title: '补下载原图失败',
          message: msg,
        });
      } finally {
        setRescuingKeys((prev) => {
          const next = { ...prev };
          for (const k of keys) delete next[k];
          return next;
        });
      }
    },
    [
      saveOpts.outputDir,
      saveOpts.folderMode,
      saveOpts.useArchive,
      saveOpts.advWindowsFilenames,
      saveOpts.aiFilterActivePresetId,
      saveOpts.aiFilterPromptPresets,
      appendUiLog,
      refreshHealth,
      refreshTgDialogs,
      showToast,
    ],
  );

  const persistModelParams = useCallback(
    async (nextParams: AiModelParams) => {
      if (tempSaveTimerRef.current !== null) {
        window.clearTimeout(tempSaveTimerRef.current);
        tempSaveTimerRef.current = null;
      }
      tempPendingRef.current = true;
      try {
        const res = await consoleApi.saveModelParams(nextParams);
        if (res.model_params && typeof res.model_params === 'object') {
          const synced = normalizeAiModelParams(res.model_params, nextParams, false);
          modelParamsRef.current = synced;
          setModelParams(synced);
        }
      } catch (err) {
        appendUiLog(formatApiError(err, '保存翻译模型参数失败'), 'warn');
      } finally {
        tempPendingRef.current = false;
      }
    },
    [appendUiLog],
  );

  const handleChangeModelParams = useCallback(
    (patch: Partial<AiModelParams>) => {
      const next = normalizeAiModelParams(
        { ...modelParamsRef.current, ...patch },
        modelParamsRef.current,
        false,
      );
      modelParamsRef.current = next;
      setModelParams(next);
      tempPendingRef.current = true;
      if (tempSaveTimerRef.current !== null) {
        window.clearTimeout(tempSaveTimerRef.current);
      }
      tempSaveTimerRef.current = window.setTimeout(() => {
        void persistModelParams(modelParamsRef.current);
      }, 220);
    },
    [persistModelParams],
  );

  const handleCommitModelParams = useCallback(
    (patch: Partial<AiModelParams>) => {
      const next = normalizeAiModelParams(
        { ...modelParamsRef.current, ...patch },
        modelParamsRef.current,
        false,
      );
      modelParamsRef.current = next;
      setModelParams(next);
      void persistModelParams(next);
    },
    [persistModelParams],
  );

  const handleResetModelParams = useCallback(() => {
    const reset: AiModelParams = {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: modelParamsRef.current.grok_reasoning_effort,
    };
    modelParamsRef.current = reset;
    setModelParams(reset);
    void persistModelParams(reset);
  }, [persistModelParams]);

  const handleSaveMainModelConfig = useCallback(
    async (nextModel: string, nextEffort: AiReasoningEffort) => {
      const cleanModel = nextModel.trim();
      setMainModelSaving(true);
      const nextParams = normalizeAiModelParams(
        { ...modelParamsRef.current, grok_reasoning_effort: nextEffort },
        modelParamsRef.current,
        false,
      );
      modelParamsRef.current = nextParams;
      setModelParams(nextParams);
      setHealth((prev) => ({
        ...prev,
        grok_model: cleanModel,
        grok_model_params: nextParams,
      }));
      try {
        const res = await consoleApi.saveModelParams({
          grok_model: cleanModel,
          grok_reasoning_effort: nextEffort,
        });
        const syncedParams = res.model_params
          ? normalizeAiModelParams(res.model_params, nextParams, false)
          : nextParams;
        modelParamsRef.current = syncedParams;
        setModelParams(syncedParams);
        const resolvedModel = typeof res.grok_model === 'string' ? res.grok_model : cleanModel;
        setHealth((prev) => ({
          ...prev,
          grok_model: resolvedModel,
          grok_model_params: syncedParams,
          ...(Array.isArray(res.ai_vision_model_catalog)
            ? { ai_vision_model_catalog: res.ai_vision_model_catalog }
            : {}),
        }));
        const effLabel = resolvedModel
          ? `${resolvedModel}${
              syncedParams.grok_reasoning_effort && syncedParams.grok_reasoning_effort !== 'auto'
                ? ` (${syncedParams.grok_reasoning_effort})`
                : ''
            }`
          : '未选模型';
        appendUiLog(`翻译模型已切换为: ${effLabel}`, 'info');
      } catch (err) {
        appendUiLog(formatApiError(err, '切换翻译模型失败'), 'warn');
        refreshHealth();
      } finally {
        setMainModelSaving(false);
      }
    },
    [appendUiLog, refreshHealth],
  );

  const persistAiVisionModelParams = useCallback(
    async (nextParams: AiModelParams) => {
      if (aiVisionSaveTimerRef.current !== null) {
        window.clearTimeout(aiVisionSaveTimerRef.current);
        aiVisionSaveTimerRef.current = null;
      }
      aiVisionPendingRef.current = true;
      try {
        const res = await consoleApi.saveAiVisionSettings({
          ai_vision_reasoning_effort: nextParams.grok_reasoning_effort,
          ai_vision_model_params: nextParams,
        });
        if (res.ai_vision_model_params && typeof res.ai_vision_model_params === 'object') {
          const synced = normalizeAiModelParams(res.ai_vision_model_params, nextParams, false);
          aiVisionParamsRef.current = synced;
          setAiVisionModelParams(synced);
          setHealth((prev) => ({
            ...prev,
            ai_vision_reasoning_effort: synced.grok_reasoning_effort,
            ai_vision_model_params: synced,
          }));
        }
      } catch (err) {
        appendUiLog(formatApiError(err, '保存识图模型参数失败'), 'warn');
      } finally {
        aiVisionPendingRef.current = false;
      }
    },
    [appendUiLog],
  );

  const handleChangeVisionModelParams = useCallback(
    (patch: Partial<AiModelParams>) => {
      const next = normalizeAiModelParams(
        { ...aiVisionParamsRef.current, ...patch },
        aiVisionParamsRef.current,
        false,
      );
      aiVisionParamsRef.current = next;
      setAiVisionModelParams(next);
      aiVisionPendingRef.current = true;
      if (aiVisionSaveTimerRef.current !== null) {
        window.clearTimeout(aiVisionSaveTimerRef.current);
      }
      aiVisionSaveTimerRef.current = window.setTimeout(() => {
        void persistAiVisionModelParams(aiVisionParamsRef.current);
      }, 220);
    },
    [persistAiVisionModelParams],
  );

  const handleCommitVisionModelParams = useCallback(
    (patch: Partial<AiModelParams>) => {
      const next = normalizeAiModelParams(
        { ...aiVisionParamsRef.current, ...patch },
        aiVisionParamsRef.current,
        false,
      );
      aiVisionParamsRef.current = next;
      setAiVisionModelParams(next);
      void persistAiVisionModelParams(next);
    },
    [persistAiVisionModelParams],
  );

  const handleResetVisionModelParams = useCallback(() => {
    const reset: AiModelParams = {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: aiVisionParamsRef.current.grok_reasoning_effort,
    };
    aiVisionParamsRef.current = reset;
    setAiVisionModelParams(reset);
    void persistAiVisionModelParams(reset);
  }, [persistAiVisionModelParams]);

  const handleSaveAiVisionConfig = useCallback(
    async (nextVisionModel: string, nextEffort: AiReasoningEffort) => {
      const cleanModel = nextVisionModel.trim();
      setVisionModelSaving(true);
      const nextParams = normalizeAiModelParams(
        { ...aiVisionParamsRef.current, grok_reasoning_effort: nextEffort },
        aiVisionParamsRef.current,
        false,
      );
      aiVisionParamsRef.current = nextParams;
      setAiVisionModelParams(nextParams);
      setHealth((prev) => ({
        ...prev,
        ai_vision_model: cleanModel,
        ai_vision_reasoning_effort: nextEffort,
        ai_vision_model_params: nextParams,
      }));
      try {
        const res = await consoleApi.saveAiVisionSettings({
          ai_vision_model: cleanModel,
          ai_vision_reasoning_effort: nextEffort,
          ai_vision_model_params: nextParams,
        });
        const syncedParams = res.ai_vision_model_params
          ? normalizeAiModelParams(res.ai_vision_model_params, nextParams, false)
          : nextParams;
        aiVisionParamsRef.current = syncedParams;
        setAiVisionModelParams(syncedParams);
        setHealth((prev) => ({
          ...prev,
          ai_vision_model: res.ai_vision_model ?? cleanModel,
          ai_vision_reasoning_effort: res.ai_vision_reasoning_effort ?? nextEffort,
          ai_vision_model_params: syncedParams,
          ...(Array.isArray(res.ai_vision_model_catalog)
            ? { ai_vision_model_catalog: res.ai_vision_model_catalog }
            : {}),
        }));
        const label = res.ai_vision_model
          ? `${res.ai_vision_model}${
              res.ai_vision_reasoning_effort && res.ai_vision_reasoning_effort !== 'auto'
                ? ` (${res.ai_vision_reasoning_effort})`
                : ''
            }`
          : '同翻译模型';
        appendUiLog(`识图模型已切换为: ${label}`, 'info');
      } catch (err) {
        appendUiLog(formatApiError(err, '切换识图模型失败'), 'warn');
        refreshHealth();
      } finally {
        setVisionModelSaving(false);
      }
    },
    [appendUiLog, refreshHealth],
  );

  const dispatchTaskSpec = useCallback(
    async (spec: {
      platform: Platform;
      simulate: boolean;
      payload: Record<string, unknown>;
      preserveLogs?: boolean;
      bannerText?: string;
    }) => {
      manualStopRef.current = false;
      setFailedRetryInfo(null);
      activeTaskMetaRef.current = { platform: spec.platform, basePayload: spec.payload };
      pollOffsetRef.current = 0;
      pollEpochRef.current += 1;
      pollInFlightRef.current = false;
      if (!spec.preserveLogs) {
        const initLogs: LogEntry[] = spec.bannerText
          ? [{ ts: nowHms(), level: 'info', text: spec.bannerText }]
          : [];
        allLogsRef.current = initLogs;
        setLogs(initLogs);
      } else if (spec.bannerText) {
        const nextEntry: LogEntry = { ts: nowHms(), level: 'info', text: spec.bannerText };
        allLogsRef.current = [...allLogsRef.current, nextEntry];
        setLogs((prev) => [...prev, nextEntry]);
      }

      if (spec.platform === 'x') {
        await consoleApi.runXTask(spec.payload);
      } else {
        await consoleApi.runTgTask(spec.payload);
      }
      startStatusPollingRef.current();
    },
    [],
  );

  // Poll Task Status
  const pollStatusOnce = useCallback(async () => {
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    const reqOffset = pollOffsetRef.current;
    const reqEpoch = pollEpochRef.current;
    try {
      const st = await consoleApi.getStatus(reqOffset);
      if (reqEpoch !== pollEpochRef.current) return;
      setBackendAvailable(true);
      setTaskStatus(st);
      const deltaStart = Math.max(0, pollOffsetRef.current - reqOffset);
      const freshLogs = Array.isArray(st.logs) ? st.logs.slice(deltaStart) : [];
      if (freshLogs.length > 0) {
        const combined = [...allLogsRef.current, ...freshLogs];
        allLogsRef.current = combined.length > 5000 ? combined.slice(-4000) : combined;
        setLogs((prev) => {
          const next = [...prev, ...freshLogs];
          return next.length > 5000 ? next.slice(-4000) : next;
        });
      }
      pollOffsetRef.current = Math.max(pollOffsetRef.current, st.next_offset);

      if (st.status !== 'running') {
        if (statusTimerRef.current !== null) {
          window.clearInterval(statusTimerRef.current);
          statusTimerRef.current = null;
        }
        refreshHealth();
        refreshRecentTasks();

        const meta = activeTaskMetaRef.current;
        const retryInfo =
          meta && (st.status === 'error' || (st.stats?.errors || 0) > 0)
            ? extractFailedRetryFromLogs(allLogsRef.current, meta.platform, meta.basePayload)
            : null;
        if (retryInfo) {
          setFailedRetryInfo(retryInfo);
        }

        let willContinueQueue = false;
        if (manualStopRef.current || st.status === 'stopped') {
          if (taskQueueRef.current.length > 0) {
            setQueuePaused(true);
            appendUiLog('检测到任务被手动停止，已暂停后续排队任务。', 'warn');
          }
        } else if (!queuePausedRef.current && taskQueueRef.current.length > 0) {
          willContinueQueue = true;
          const [nextItem, ...rest] = taskQueueRef.current;
          setTaskQueue(rest);
          window.setTimeout(() => {
            dispatchTaskSpec({
              platform: nextItem.platform,
              simulate: nextItem.simulate,
              payload: nextItem.payload,
              preserveLogs: true,
              bannerText: `[队列接续] 开始执行: ${nextItem.label} (剩余排队 ${rest.length} 项)`,
            }).catch((err) => {
              setQueuePaused(true);
              appendUiLog(formatApiError(err, '队列自动执行下一项失败，已暂停队列'), 'error');
            });
          }, 350);
        }

        if (!willContinueQueue) {
          const notifyKey = `${st.task_id ?? 'cur'}:${st.status}:${st.stats?.downloaded || 0}:${st.stats?.errors || 0}`;
          if (lastNotifiedTaskEndRef.current !== notifyKey) {
            lastNotifiedTaskEndRef.current = notifyKey;
            if (st.status === 'error') {
              showToast({
                tone: 'error',
                title: '任务执行含异常',
                message: `本次下载 ${st.stats?.downloaded || 0} 个文件，含 ${st.stats?.errors || 0} 项异常。`,
                actionLabel: st.stats?.downloaded ? '查看已下载' : '查看任务历史',
                onAction: () => {
                  if (st.stats?.downloaded) {
                    setDownloadsModalOpen(true);
                  } else {
                    setHistoryModalTab('history');
                    setHistoryModalPresetId('all');
                    setHistoryModalOpen(true);
                  }
                },
              });
            } else if (st.status === 'completed') {
              const dlCount = st.stats?.downloaded || 0;
              showToast({
                tone: dlCount > 0 ? 'success' : 'info',
                title: dlCount > 0 ? '任务已完成' : '任务已结束',
                message:
                  dlCount > 0
                    ? `本次新增下载 ${dlCount} 个文件。`
                    : '本次未新增文件（可能已被去重跳过或暂无匹配内容）。',
                actionLabel: dlCount > 0 ? '查看已下载' : '查看去重台账',
                onAction: () => {
                  if (dlCount > 0) {
                    setDownloadsModalOpen(true);
                  } else {
                    setHistoryModalTab('history');
                    setHistoryModalPresetId('all');
                    setHistoryModalOpen(true);
                  }
                },
              });
            }
          }
        }
      }
    } catch {
      if (statusTimerRef.current !== null) {
        window.clearInterval(statusTimerRef.current);
        statusTimerRef.current = null;
      }
    } finally {
      pollInFlightRef.current = false;
    }
  }, [appendUiLog, dispatchTaskSpec, refreshHealth, refreshRecentTasks, showToast]);

  const startStatusPolling = useCallback(() => {
    if (statusTimerRef.current !== null) {
      window.clearInterval(statusTimerRef.current);
    }
    pollStatusOnce();
    statusTimerRef.current = window.setInterval(pollStatusOnce, 500);
  }, [pollStatusOnce]);
  startStatusPollingRef.current = startStatusPolling;

  const pushLexiconSnapshotToExtension = useCallback(
    (entries: BuiltinLexiconEntry[], zhWords: string[]) => {
      try {
        window.postMessage(
          {
            source: 'x_console_page',
            type: 'LEXICON_SNAPSHOT',
            entries,
            zhWords,
          },
          '*',
        );
      } catch {
        // ignore
      }
    },
    [],
  );

  const applyLexiconState = useCallback(
    (
      nextEntries: BuiltinLexiconEntry[],
      nextWords?: string[],
      nextCategories?: string[],
    ) => {
      const resolvedWords =
        Array.isArray(nextWords) && nextWords.length > 0
          ? nextWords
          : extractZhWordsFromEntries(nextEntries);
      setLexiconEntries(nextEntries);
      setLexiconWords(resolvedWords);
      setLexiconCategories(mergeLexiconCategories(nextEntries, nextCategories));
      pushLexiconSnapshotToExtension(nextEntries, resolvedWords);
    },
    [pushLexiconSnapshotToExtension],
  );

  const refreshBuiltinLexicon = useCallback(async () => {
    try {
      const res = await consoleApi.getBuiltinLexicon();
      if (Array.isArray(res.entries) && Array.isArray(res.zhWords)) {
        applyLexiconState(res.entries, res.zhWords, res.categories);
      }
    } catch {
      // fallback to bundled seed / existing state
    }
  }, [applyLexiconState]);

  const handleAddLexiconWord = useCallback(
    async (word: string, sourceLang?: 'auto' | TranslateLangCode, category?: string) => {
      const res = await consoleApi.addBuiltinLexiconWord(word, sourceLang, category);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleUpdateLexiconEntry = useCallback(
    async (payload: BuiltinLexiconUpdatePayload) => {
      const res = await consoleApi.updateBuiltinLexiconEntry(payload);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleDeleteLexiconWord = useCallback(
    async (word: string) => {
      const res = await consoleApi.deleteBuiltinLexiconWord(word);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleRecordLexiconClick = useCallback(async (word: string) => {
    const targetLower = word.trim().replace(/^#+/, '').trim().toLowerCase();
    if (!targetLower) return;
    setLexiconEntries((prev) =>
      prev.map((entry) => {
        const match = (entry.zh || []).some(
          (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === targetLower,
        );
        if (!match) return entry;
        return { ...entry, clicks: (entry.clicks || 0) + 1 };
      }),
    );
    try {
      const res = await consoleApi.recordBuiltinLexiconClick(word);
      if (Array.isArray(res.entries)) {
        setLexiconEntries((prev) => {
          const prevClicksMap = new Map<string, number>();
          prev.forEach((e) => {
            const z0 = String(e.zh?.[0] || '').trim().toLowerCase();
            if (z0) prevClicksMap.set(z0, e.clicks || 0);
          });
          return res.entries.map((e) => {
            const z0 = String(e.zh?.[0] || '').trim().toLowerCase();
            const prevClicks = z0 ? prevClicksMap.get(z0) || 0 : 0;
            return { ...e, clicks: Math.max(prevClicks, e.clicks || 0) };
          });
        });
      }
    } catch {
      // keep optimistic click count silently
    }
  }, []);

  const handleMoveLexiconWord = useCallback(
    async (word: string, category: string) => {
      const targetLower = word.trim().replace(/^#+/, '').trim().toLowerCase();
      setLexiconEntries((prev) =>
        prev.map((entry) => {
          const match = (entry.zh || []).some(
            (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === targetLower,
          );
          return match ? { ...entry, category } : entry;
        }),
      );
      const res = await consoleApi.moveBuiltinLexiconWord(word, category);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleReorderLexiconWord = useCallback(
    async (sourceWord: string, targetWord: string, targetCategory?: string) => {
      const srcLower = sourceWord.trim().replace(/^#+/, '').trim().toLowerCase();
      const dstLower = targetWord.trim().replace(/^#+/, '').trim().toLowerCase();
      if (!srcLower || !dstLower || srcLower === dstLower) return;

      const prevEntries = lexiconEntries;
      const prevWords = lexiconWords;
      const matchEntry = (entry: BuiltinLexiconEntry, target: string) =>
        (entry.zh || []).some(
          (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === target,
        );

      const fromIdx = prevEntries.findIndex((e) => matchEntry(e, srcLower));
      const toIdx = prevEntries.findIndex((e) => matchEntry(e, dstLower));
      if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
        const nextEntries = prevEntries.map((e) => ({ ...e }));
        const [moved] = nextEntries.splice(fromIdx, 1);
        const resolvedCat =
          (targetCategory || '').trim() ||
          String(prevEntries[toIdx]?.category || '').trim() ||
          moved.category;
        if (resolvedCat) moved.category = resolvedCat;
        nextEntries.splice(toIdx, 0, moved);
        applyLexiconState(nextEntries);
      }

      try {
        const res = await consoleApi.reorderBuiltinLexiconWords({
          sourceWord,
          targetWord,
          targetCategory,
        });
        applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
        return res;
      } catch (err) {
        applyLexiconState(prevEntries, prevWords);
        throw err;
      }
    },
    [applyLexiconState, lexiconEntries, lexiconWords],
  );

  const handleAddLexiconCategory = useCallback(
    async (name: string) => {
      const res = await consoleApi.addBuiltinLexiconCategory(name);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleDeleteLexiconCategory = useCallback(
    async (name: string) => {
      const res = await consoleApi.deleteBuiltinLexiconCategory(name);
      applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
      return res;
    },
    [applyLexiconState],
  );

  const handleReorderLexiconCategories = useCallback(
    async (nextOrder: string[]) => {
      const prevOrder = lexiconCategories;
      setLexiconCategories(mergeLexiconCategories(lexiconEntries, nextOrder));
      try {
        const res = await consoleApi.reorderBuiltinLexiconCategories(nextOrder);
        applyLexiconState(res.entries || [], res.zhWords || [], res.categories);
        return res;
      } catch (err) {
        setLexiconCategories(prevOrder);
        throw err;
      }
    },
    [applyLexiconState, lexiconCategories, lexiconEntries],
  );

  // Initial mount: check health, tasks, built-in lexicon, running task, Chrome extension bridge
  useEffect(() => {
    refreshHealth();
    refreshRecentTasks();
    refreshBuiltinLexicon();
    consoleApi
      .getStatus(0)
      .then((st) => {
        if (st.status === 'running') {
          setTaskStatus(st);
          setLogs(st.logs || []);
          pollEpochRef.current += 1;
          pollOffsetRef.current = st.next_offset || 0;
          pollInFlightRef.current = false;
          startStatusPolling();
        }
      })
      .catch(() => {
        // ignore if offline
      });

    const triggerFocusHealthRefresh = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusHealthRefreshRef.current < 2500) return;
      lastFocusHealthRefreshRef.current = now;
      void refreshHealth();
    };
    window.addEventListener('focus', triggerFocusHealthRefresh);
    document.addEventListener('visibilitychange', triggerFocusHealthRefresh);

    const healthInterval = window.setInterval(refreshHealth, 10000);
    return () => {
      window.clearInterval(healthInterval);
      window.removeEventListener('focus', triggerFocusHealthRefresh);
      document.removeEventListener('visibilitychange', triggerFocusHealthRefresh);
      if (statusTimerRef.current !== null) {
        window.clearInterval(statusTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [refreshHealth, refreshRecentTasks, refreshBuiltinLexicon, startStatusPolling]);

  // Chrome Extension Bridge listener + PING
  useEffect(() => {
    const syncTokenPayload = async (
      token: string,
      fp: string,
      logDetail?: string,
      forcePush = false,
      announceChanged = false,
    ) => {
      const cleanToken = String(token || '').trim();
      if (!cleanToken) return;
      const resolvedFp = fp || cleanToken.slice(-8);
      const prevSyncedFp = lastSyncedBridgeTokenFpRef.current;
      const backendFp = healthRef.current?.token_fingerprint || '';
      if (!forcePush && backendFp && backendFp === resolvedFp) {
        lastSyncedBridgeTokenFpRef.current = resolvedFp;
        return;
      }
      if (prevSyncedFp === resolvedFp && (!backendFp || backendFp === resolvedFp)) {
        return;
      }
      lastSyncedBridgeTokenFpRef.current = resolvedFp;
      try {
        const res = await consoleApi.pushExtensionToken(cleanToken);
        await refreshHealth();
        const actuallyChanged = Boolean(
          res.changed || (announceChanged && (prevSyncedFp !== resolvedFp || (backendFp && backendFp !== resolvedFp))),
        );
        window.dispatchEvent(
          new CustomEvent('gdl:auth-token-synced', {
            detail: {
              auth_token: cleanToken,
              token_fingerprint: res.token_fingerprint || resolvedFp,
              changed: actuallyChanged,
            },
          }),
        );
        if (actuallyChanged) {
          appendUiLog(logDetail || '扩展桥接: 检测到 X 账号切换，已自动同步最新 auth_token', 'success');
        }
      } catch {
        // ignore transient errors; next PING will retry if fingerprint still differs
      }
    };

    const sendPing = () => {
      window.postMessage(
        {
          source: 'x_console_page',
          type: 'PING',
          backendTokenFingerprint:
            typeof healthRef.current?.token_fingerprint === 'string'
              ? healthRef.current.token_fingerprint
              : undefined,
        },
        '*',
      );
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.source !== 'x_split_bridge') return;
      if (data.type === 'BRIDGE_READY') {
        setExtensionReady(true);
        setExtensionBridgeInfo((prev) => ({ ...prev, needsReload: false }));
        setSyncStatusText((prev) => (prev.includes('刷新') || prev.includes('invalidated') ? '' : prev));
        sendPing();
        pushLexiconSnapshotToExtension(lexiconSnapshotRef.current.entries, lexiconSnapshotRef.current.words);
      } else if (data.type === 'PONG') {
        if (data.ok === false) {
          setExtensionReady(false);
          setExtensionBridgeInfo((prev) => ({
            ...prev,
            hasXTab: false,
            inSplitView: false,
            needsReload: isContextInvalidatedPayload(data),
          }));
          return;
        }
        setExtensionReady(true);
        setExtensionBridgeInfo({
          hasXTab: Boolean(data.hasXTab),
          sameWindow: Boolean(data.sameWindow),
          inSplitView: Boolean(data.inSplitView),
          needsReload: false,
        });
        setSyncStatusText((prev) => (prev.includes('刷新') || prev.includes('invalidated') ? '' : prev));
        if (typeof data.auth_token === 'string' && data.auth_token.trim()) {
          const incomingFp = String(data.token_fingerprint || '');
          const backendFp = healthRef.current?.token_fingerprint || '';
          if (data.tokenChanged || (incomingFp && backendFp !== incomingFp && typeof healthRef.current?.token_fingerprint === 'string')) {
            void syncTokenPayload(
              data.auth_token,
              incomingFp,
              data.tokenChanged ? '扩展桥接: 检测到 X 账号切换，已自动同步最新 auth_token' : undefined,
              Boolean(data.tokenChanged),
              Boolean(data.tokenChanged),
            );
          }
        }
      } else if (data.type === 'LEXICON_UPDATED') {
        if (Array.isArray(data.entries) && Array.isArray(data.zhWords)) {
          setLexiconEntries(data.entries);
          setLexiconWords(data.zhWords);
        } else {
          refreshBuiltinLexicon();
        }
      } else if (data.type === 'TOKEN_SYNCED' || data.type === 'SYNC_TOKEN_RESULT') {
        if (isContextInvalidatedPayload(data)) {
          setExtensionReady(false);
          setExtensionBridgeInfo((prev) => ({ ...prev, needsReload: true }));
          appendUiLog('扩展刚更新或已重载，请刷新当前控制台页面 (F5) 后重试同步。', 'warn');
          return;
        }
        if (data.ok !== false) {
          setExtensionReady(true);
        }
        if (typeof data.auth_token === 'string' && data.auth_token.trim()) {
          const incomingFp = String(data.token_fingerprint || '');
          const backendFp = healthRef.current?.token_fingerprint || '';
          if (!data.changed && incomingFp && backendFp && incomingFp === backendFp) {
            return;
          }
          void syncTokenPayload(
            data.auth_token,
            incomingFp,
            data.changed
              ? data.detail
                ? `扩展桥接: ${data.detail}`
                : '扩展桥接: 检测到 X 账号切换，已自动同步最新 auth_token'
              : undefined,
            Boolean(data.changed),
            Boolean(data.changed),
          );
        } else {
          refreshHealth();
          if (data.detail && (data.type === 'SYNC_TOKEN_RESULT' || data.changed)) {
            appendUiLog(`扩展桥接: ${data.detail}`, data.synced ? 'success' : 'info');
          }
        }
      } else if (data.type === 'SPLIT_WINDOWS_RESULT' || data.type === 'DUAL_TABS_RESULT') {
        if (isContextInvalidatedPayload(data)) {
          setExtensionReady(false);
          setExtensionBridgeInfo((prev) => ({ ...prev, needsReload: true }));
          appendUiLog('扩展刚更新或已重载，请刷新当前控制台页面 (F5) 后重试分屏打开。', 'warn');
          return;
        }
        if (data.ok) {
          setExtensionReady(true);
          setExtensionBridgeInfo((prev) => ({
            ...prev,
            hasXTab: true,
            sameWindow: true,
            inSplitView: Boolean(data.inSplitView),
            needsReload: false,
          }));
          if (data.detail) appendUiLog(data.detail, 'info');
        } else if (data.error) {
          appendUiLog(`扩展分屏失败: ${data.error}`, 'warn');
        }
      }
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        sendPing();
        refreshBuiltinLexicon();
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    sendPing();
    const pingTimer = window.setInterval(sendPing, 6000);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(pingTimer);
    };
  }, [refreshHealth, refreshBuiltinLexicon, pushLexiconSnapshotToExtension, appendUiLog]);



  // Helper to read/write input value by translator target
  const getTargetInput = useCallback(
    (target: TranslatorTarget): string => {
      if (target === 'search') return searchForm.keyword;
      if (target === 'links') return linksForm.keyword;
      return tgForm.tagsInput;
    },
    [searchForm.keyword, linksForm.keyword, tgForm.tagsInput],
  );

  const setTargetInput = useCallback((target: TranslatorTarget, nextVal: string) => {
    if (target === 'search') {
      setSearchForm((prev) => ({ ...prev, keyword: nextVal }));
    } else if (target === 'links') {
      setLinksForm((prev) => ({ ...prev, keyword: nextVal }));
    } else {
      setTgForm((prev) => ({ ...prev, tagsInput: nextVal }));
    }
  }, []);

  // Auto unlock language restriction silently when foreign languages are active
  const applyTranslatorToTarget = useCallback(
    (target: TranslatorTarget, st: TranslatorState) => {
      const hasForeign = TRANSLATE_LANGS.some(
        (l) =>
          Boolean(st.selectedLangs[l.code]) &&
          (st.terms.length > 0
            ? st.terms.some((t) => l.code !== (t.source_lang || st.sourceLang))
            : l.code !== st.sourceLang),
      );
      let nextConflictNotice = '';

      if (hasForeign && st.autoUnlockLangFilter && (target === 'search' || target === 'links')) {
        if (target === 'search' && searchForm.langs.length > 0) {
          setSearchForm((prev) => ({ ...prev, langs: [] }));
          nextConflictNotice = '已自动放开推文语言筛选，以确保多语言搜图不会被单语过滤掉。';
        } else if (target === 'links' && linksForm.langs.length > 0) {
          setLinksForm((prev) => ({ ...prev, langs: [] }));
          nextConflictNotice = '已自动放开推文语言限制，以确保多语言命中有效。';
        }
      }

      let formula = buildTranslatedFormula(st);
      if (target === 'tg') {
        // For Telegram, format nicely
        if (!formula && st.terms.length) {
          formula = st.terms.map((t) => t.source_text).join(' ');
        }
      }

      if (st.preservedOperators.length > 0) {
        formula = formula ? `${formula} ${st.preservedOperators.join(' ')}` : st.preservedOperators.join(' ');
      }

      const appliedTokens = collectAppliedForeignTokens(st);
      setTranslators((prev) => ({
        ...prev,
        [target]: {
          ...st,
          appliedForeignTokens: appliedTokens,
          lastAppliedFormula: formula,
          langConflictNotice: nextConflictNotice || st.langConflictNotice,
        },
      }));

      if (formula) {
        setTargetInput(target, formula);
      }
    },
    [searchForm.langs.length, linksForm.langs.length, setTargetInput],
  );

  const resetTranslatorForTarget = useCallback(
    (target: TranslatorTarget, opts?: { keepOpen?: boolean; error?: string }) => {
      if (translateTimerRef.current[target] !== null) {
        window.clearTimeout(translateTimerRef.current[target]!);
        translateTimerRef.current[target] = null;
      }
      translateReqEpochRef.current[target] += 1;
      setTranslators((prev) => {
        const old = prev[target];
        return {
          ...prev,
          [target]: {
            ...old,
            open: typeof opts?.keepOpen === 'boolean' ? opts.keepOpen : old.open,
            loading: false,
            error: opts?.error || '',
            sourceSummary: '',
            lastSyncedSourceKey: '',
            scopeMode: 'include_source',
            selectedLangs: {},
            disabledTerms: {},
            editedTokens: {},
            selectedSynonyms: {},
            appliedForeignTokens: {},
            preservedOperators: [],
            terms: [],
            langConflictNotice: '',
            lastAppliedFormula: '',
          },
        };
      });
    },
    [],
  );

  const fetchTranslationForTarget = useCallback(
    async (
      target: TranslatorTarget,
      rawText: string,
      forceOpen = true,
      options?: { ignoreForeignMap?: boolean; resetSelections?: boolean },
    ): Promise<TranslatorState | null> => {
      if (forceOpen) {
        setLexiconPanels((prev) => (prev[target] ? { ...prev, [target]: false } : prev));
      }
      const reqEpoch = ++translateReqEpochRef.current[target];
      const curState = translatorsRef.current[target];
      const extracted = extractTermsAndOperators(
        rawText,
        options?.ignoreForeignMap ? null : curState,
      );
      if (extracted.terms.length === 0) {
        resetTranslatorForTarget(target, {
          keepOpen: forceOpen ? true : curState.open,
          error: forceOpen ? '请先在上方输入框填写需要翻译的关键词或 #标签' : '',
        });
        return null;
      }

      const sourceKey = extracted.terms.join(' | ');
      setTranslators((prev) => ({
        ...prev,
        [target]: {
          ...prev[target],
          open: forceOpen ? true : prev[target].open,
          loading: true,
          error: '',
          sourceSummary: extracted.terms.join(' '),
          lastSyncedSourceKey: sourceKey,
          preservedOperators: extracted.operators,
          ...(options?.resetSelections
            ? {
                selectedLangs: {},
                editedTokens: {},
                selectedSynonyms: {},
                disabledTerms: {},
                appliedForeignTokens: {},
                lastAppliedFormula: '',
                langConflictNotice: '',
              }
            : {}),
        },
      }));

      try {
        const res = await consoleApi.translateTerms(extracted.terms, ['zh', 'en', 'ja', 'ko']);
        if (translateReqEpochRef.current[target] !== reqEpoch) {
          return null;
        }
        const initialSynonyms: Record<string, string[]> = {};
        const mappedTerms: TranslateTermState[] = (res.terms || []).map((item, idx) => {
          const byLang: TranslateTermState['byLang'] = {};
          (item.translations || []).forEach((tr) => {
            byLang[tr.lang] = tr;
            if (Array.isArray(tr.active_alternatives) && tr.active_alternatives.length > 0) {
              initialSynonyms[`${idx}:${tr.lang}`] = tr.active_alternatives;
            }
          });
          return {
            index: idx,
            source_text: item.source_text,
            clean_query: item.clean_query,
            has_hash: Boolean(item.has_hash),
            source_lang: item.source_lang,
            source_label: item.source_label,
            keyword_token: item.keyword_token,
            byLang,
          };
        });

        const warningText =
          Array.isArray(res.warnings) && res.warnings.length > 0 ? res.warnings.join('；') : '';

        const baseOld = translatorsRef.current[target];
        const nextUpdated: TranslatorState = {
          ...baseOld,
          open: forceOpen ? true : baseOld.open,
          loading: false,
          error: warningText,
          sourceSummary: extracted.terms.join(' '),
          lastSyncedSourceKey: sourceKey,
          sourceLang: res.source_lang || baseOld.sourceLang,
          sourceLabel: res.source_label || baseOld.sourceLabel,
          terms: mappedTerms,
          selectedSynonyms: initialSynonyms,
          editedTokens: {},
          preservedOperators: extracted.operators,
          ...(options?.resetSelections
            ? {
                selectedLangs: {},
                disabledTerms: {},
                lastAppliedFormula: '',
                langConflictNotice: '',
              }
            : {}),
        };
        nextUpdated.appliedForeignTokens = collectAppliedForeignTokens(nextUpdated);

        setTranslators((prev) => {
          const old = prev[target];
          const updated: TranslatorState = {
            ...old,
            open: forceOpen ? true : old.open,
            loading: false,
            error: warningText,
            sourceSummary: extracted.terms.join(' '),
            lastSyncedSourceKey: sourceKey,
            sourceLang: res.source_lang || old.sourceLang,
            sourceLabel: res.source_label || old.sourceLabel,
            terms: mappedTerms,
            selectedSynonyms: initialSynonyms,
            editedTokens: {},
            preservedOperators: extracted.operators,
            ...(options?.resetSelections
              ? {
                  selectedLangs: {},
                  disabledTerms: {},
                  lastAppliedFormula: '',
                  langConflictNotice: '',
                }
              : {}),
          };
          updated.appliedForeignTokens = collectAppliedForeignTokens(updated);
          return { ...prev, [target]: updated };
        });
        return nextUpdated;
      } catch (err) {
        if (translateReqEpochRef.current[target] !== reqEpoch) {
          return null;
        }
        setTranslators((prev) => ({
          ...prev,
          [target]: {
            ...prev[target],
            loading: false,
            error: formatApiError(err, '获取多语言译文失败'),
          },
        }));
        return null;
      }
    },
    [resetTranslatorForTarget],
  );

  const scheduleTranslatorSync = useCallback(
    (target: TranslatorTarget, rawText: string) => {
      if (translateTimerRef.current[target] !== null) {
        window.clearTimeout(translateTimerRef.current[target]!);
        translateTimerRef.current[target] = null;
      }

      if (!rawText.trim()) {
        resetTranslatorForTarget(target);
        return;
      }

      const cur = translatorsRef.current[target];
      if (!cur.open) return;

      const ext = extractTermsAndOperators(rawText, cur);
      if (ext.terms.length === 0) {
        const rawNonOps = splitKeywordTokens(rawText).filter((t) => !isSearchOperatorToken(t));
        if (rawNonOps.length === 0) {
          translateTimerRef.current[target] = window.setTimeout(() => {
            translateTimerRef.current[target] = null;
            resetTranslatorForTarget(target);
          }, 150);
          return;
        }
        const hasForeignMatch = rawNonOps.some((tok) => Boolean(cur.appliedForeignTokens[normalizeTokenKey(tok)]));
        if (cur.scopeMode === 'foreign_only' && hasForeignMatch) {
          return;
        }
        translateTimerRef.current[target] = window.setTimeout(() => {
          translateTimerRef.current[target] = null;
          fetchTranslationForTarget(target, rawText, false, {
            ignoreForeignMap: true,
            resetSelections: true,
          });
        }, 300);
        return;
      }

      const key = ext.terms.join(' | ');
      if (key !== cur.lastSyncedSourceKey || cur.terms.length === 0) {
        translateTimerRef.current[target] = window.setTimeout(() => {
          translateTimerRef.current[target] = null;
          fetchTranslationForTarget(target, rawText, false);
        }, 320);
      }
    },
    [fetchTranslationForTarget, resetTranslatorForTarget],
  );

  const handleToggleLexicon = (target: TranslatorTarget) => {
    setLexiconPanels((prev) => {
      const next = !prev[target];
      if (next) {
        setTranslators((tPrev) => ({
          ...tPrev,
          [target]: { ...tPrev[target], open: false },
        }));
      }
      return { ...prev, [target]: next };
    });
  };

  const handleCloseLexicon = (target: TranslatorTarget) => {
    setLexiconPanels((prev) => ({ ...prev, [target]: false }));
  };

  const handleToggleTranslator = (target: TranslatorTarget) => {
    const cur = translators[target];
    if (cur.open) {
      setTranslators((prev) => ({ ...prev, [target]: { ...prev[target], open: false } }));
      return;
    }
    setLexiconPanels((prev) => ({ ...prev, [target]: false }));
    const text = getTargetInput(target);
    fetchTranslationForTarget(target, text, true);
  };

  const handleTranslatorAction = (
    target: TranslatorTarget,
    action:
      | { type: 'scope'; value: 'include_source' | 'foreign_only' }
      | { type: 'strategy'; value: 'per_lang_or' | 'cross_and' }
      | { type: 'toggleLang'; lang: TranslateLangCode }
      | { type: 'selectAllForeign' }
      | { type: 'clearLangs' }
      | { type: 'restoreOriginal' }
      | { type: 'editToken'; termIdx: number; lang: TranslateLangCode; value: string }
      | { type: 'revertToken'; termIdx: number; lang: TranslateLangCode }
      | { type: 'toggleSynonym'; termIdx: number; lang: TranslateLangCode; synonym: string }
      | { type: 'toggleTerm'; termIdx: number }
      | { type: 'retry' }
      | { type: 'close' },
  ) => {
    const cur = translators[target];
    if (action.type === 'close') {
      setTranslators((prev) => ({ ...prev, [target]: { ...prev[target], open: false } }));
      return;
    }
    if (action.type === 'retry') {
      const text = getTargetInput(target);
      void fetchTranslationForTarget(target, text, true);
      return;
    }
    if (action.type === 'restoreOriginal') {
      const liveInput = getTargetInput(target).trim();
      if (!cur.terms.length || !liveInput) {
        resetTranslatorForTarget(target);
        return;
      }
      if (translateTimerRef.current[target] !== null) {
        window.clearTimeout(translateTimerRef.current[target]!);
        translateTimerRef.current[target] = null;
      }
      translateReqEpochRef.current[target] += 1;

      const restoredTerms = cur.terms
        .map((t) => formatTokenClient(t.source_text || t.clean_query, Boolean(t.has_hash)))
        .filter(Boolean);
      const useOr = target === 'search' ? searchForm.keywordOr : target === 'links' ? linksForm.keywordOr : tgForm.tagOr;
      const restoredText = formatKeywordsAndOperators(restoredTerms, cur.preservedOperators, useOr);
      const resetState: TranslatorState = {
        ...cur,
        scopeMode: 'include_source',
        selectedLangs: {},
        editedTokens: {},
        selectedSynonyms: {},
        disabledTerms: {},
        appliedForeignTokens: {},
        langConflictNotice: '',
        lastAppliedFormula: restoredText,
      };
      setTranslators((prev) => ({ ...prev, [target]: resetState }));
      if (restoredText) setTargetInput(target, restoredText);
      return;
    }

    let next: TranslatorState = { ...cur };
    if (action.type === 'scope') {
      next.scopeMode = action.value;
    } else if (action.type === 'strategy') {
      next.multiStrategy = action.value;
    } else if (action.type === 'toggleLang') {
      next.selectedLangs = {
        ...cur.selectedLangs,
        [action.lang]: !cur.selectedLangs[action.lang],
      };
    } else if (action.type === 'selectAllForeign') {
      const sel: Partial<Record<TranslateLangCode, boolean>> = {};
      const distinctSrc = new Set(cur.terms.map((t) => t.source_lang || cur.sourceLang));
      if (distinctSrc.size > 1) {
        TRANSLATE_LANGS.forEach((l) => {
          sel[l.code] = true;
        });
      } else {
        TRANSLATE_LANGS.forEach((l) => {
          if (l.code !== cur.sourceLang) sel[l.code] = true;
        });
      }
      next.selectedLangs = sel;
    } else if (action.type === 'clearLangs') {
      next.selectedLangs = {};
      next.langConflictNotice = '';
    } else if (action.type === 'editToken') {
      const editKey = `${action.termIdx}:${action.lang}`;
      const parsedTerms = parseSynonymInputList(action.value);
      if (parsedTerms.length === 0) return;

      next.editedTokens = {
        ...cur.editedTokens,
        [editKey]: parsedTerms.join(', '),
      };
      next.selectedSynonyms = {
        ...cur.selectedSynonyms,
        [editKey]: parsedTerms.slice(1),
      };

      const termObj = cur.terms[action.termIdx];
      if (termObj) {
        const existingByLang = { ...termObj.byLang };
        const curItem = existingByLang[action.lang];
        const cleanPrimary = parsedTerms[0].replace(/^#+/, '').trim();
        const extraAlts = parsedTerms.slice(1).map((x) => x.replace(/^#+/, '').trim()).filter(Boolean);
        const mergedAlts = [...extraAlts];
        (curItem?.alternatives || []).forEach((oldAlt) => {
          const nk = normalizeTokenKey(oldAlt);
          if (nk && nk !== normalizeTokenKey(cleanPrimary) && !mergedAlts.some((m) => normalizeTokenKey(m) === nk)) {
            mergedAlts.push(oldAlt);
          }
        });
        existingByLang[action.lang] = {
          lang: action.lang,
          label: curItem?.label || action.lang,
          text: cleanPrimary,
          token: formatTokenClient(cleanPrimary, termObj.has_hash),
          keyword_token: formatTokenClient(cleanPrimary, termObj.has_hash),
          alternatives: mergedAlts,
          active_alternatives: extraAlts,
          provider: 'custom',
          ok: true,
        };
        next.terms = cur.terms.map((t, idx) =>
          idx === action.termIdx ? { ...t, byLang: existingByLang } : t,
        );

        void consoleApi
          .saveCustomLexicon({
            source_text: termObj.source_text || termObj.clean_query,
            source_lang: termObj.source_lang,
            target_lang: action.lang,
            terms: parsedTerms,
          })
          .catch(() => {
            // keep local optimistic edit even if persistence fails transiently
          });
      }
    } else if (action.type === 'revertToken') {
      const editKey = `${action.termIdx}:${action.lang}`;
      const copy = { ...cur.editedTokens };
      delete copy[editKey];
      next.editedTokens = copy;
      const synCopy = { ...cur.selectedSynonyms };
      delete synCopy[editKey];
      next.selectedSynonyms = synCopy;

      const termObj = cur.terms[action.termIdx];
      const wasCustom = termObj?.byLang?.[action.lang]?.provider === 'custom';
      if (termObj && wasCustom) {
        const sourceTermsSnapshot = cur.terms.map((t) => t.source_text || t.clean_query);
        void consoleApi
          .deleteCustomLexicon({
            source_text: termObj.source_text || termObj.clean_query,
            target_lang: action.lang,
          })
          .then(() => fetchTranslationForTarget(target, sourceTermsSnapshot.join(' '), false))
          .then((refreshed) => {
            if (refreshed) {
              applyTranslatorToTarget(target, {
                ...refreshed,
                selectedLangs: next.selectedLangs,
                scopeMode: next.scopeMode,
                multiStrategy: next.multiStrategy,
              });
            }
          })
          .catch(() => {
            // ignore
          });
      }
    } else if (action.type === 'toggleSynonym') {
      const editKey = `${action.termIdx}:${action.lang}`;
      const synKey = normalizeTokenKey(action.synonym);
      const currentList = [...(cur.selectedSynonyms?.[editKey] || [])];
      const existingIdx = currentList.findIndex((s) => normalizeTokenKey(s) === synKey);
      let updatedList: string[];
      if (existingIdx >= 0) {
        updatedList = currentList.filter((_, i) => i !== existingIdx);
      } else {
        updatedList = [...currentList, action.synonym];
      }
      next.selectedSynonyms = {
        ...cur.selectedSynonyms,
        [editKey]: updatedList,
      };
      if (cur.editedTokens[editKey]) {
        const baseList = parseSynonymInputList(cur.editedTokens[editKey]);
        const primary = baseList[0];
        const nextCombined = [primary, ...updatedList].filter(Boolean);
        next.editedTokens = {
          ...cur.editedTokens,
          [editKey]: nextCombined.join(', '),
        };
      }
    } else if (action.type === 'toggleTerm') {
      const termObj = cur.terms[action.termIdx];
      const key = getTermSelectionKey(termObj, action.termIdx);
      next.disabledTerms = {
        ...cur.disabledTerms,
        [key]: !cur.disabledTerms[key],
      };
    }

    applyTranslatorToTarget(target, next);
  };

  // OR toggle handlers for Search, Links, Telegram
  const handleToggleSearchKeywordOr = (useOr: boolean) => {
    const reformatted = reformatKeywordTokensByOrMode(searchForm.keyword, useOr);
    setSearchForm((prev) => ({
      ...prev,
      keywordOr: useOr,
      keyword: reformatted ?? prev.keyword,
    }));
  };

  const handleToggleLinksKeywordOr = (useOr: boolean) => {
    const reformatted = reformatKeywordTokensByOrMode(linksForm.keyword, useOr);
    setLinksForm((prev) => ({
      ...prev,
      keywordOr: useOr,
      keyword: reformatted ?? prev.keyword,
    }));
  };

  const handleToggleTgTagOr = (useOr: boolean) => {
    const tags = parseTgTagsList(tgForm.tagsInput);
    let nextTags = tgForm.tagsInput;
    if (tags.length > 1) {
      nextTags = useOr ? tags.join(' OR ') : tags.join(' ');
    }
    setTgForm((prev) => ({ ...prev, tagOr: useOr, tagsInput: nextTags }));
  };

  // Language filter toggles
  const toggleInArray = (arr: string[], val: string): string[] =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  // Auto-sync search expression to split-screen X window when toggled
  const syncUrlToXWindow = useCallback(
    async (url: string, searchMeta?: { query: string; searchTab: SearchTab }) => {
      if (!url) return;
      const hasExtension =
        extensionReady ||
        (typeof document !== 'undefined' && document.documentElement.dataset.xSplitExtension === '1');
      if (!hasExtension) {
        setSyncStatusText(
          extensionBridgeInfo.needsReload
            ? '扩展刚更新，请按 F5 刷新控制台页面恢复同步'
            : '扩展未连接，无法同步右侧 X（请检查扩展）',
        );
        window.setTimeout(() => setSyncStatusText(''), 3000);
        return;
      }

      const targetSig = searchMeta?.query ? `${searchMeta.query}::${searchMeta.searchTab}` : '';
      setSyncStatusText('正在同步到右侧 X...');
      const requestId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let settled = false;
      let timerId = 0;
      let invalidatedGraceId = 0;

      const cleanup = () => {
        window.removeEventListener('message', onSyncResult);
        if (timerId) window.clearTimeout(timerId);
        if (invalidatedGraceId) window.clearTimeout(invalidatedGraceId);
      };

      const markInvalidated = () => {
        if (settled) return;
        settled = true;
        cleanup();
        setExtensionReady(false);
        setExtensionBridgeInfo((prev) => ({ ...prev, needsReload: true }));
        setSyncStatusText('扩展已更新，请按 F5 刷新控制台恢复同步');
        window.setTimeout(() => setSyncStatusText(''), 3500);
      };

      const onSyncResult = (event: MessageEvent) => {
        const data = event.data;
        if (
          !data ||
          data.source !== 'x_split_bridge' ||
          data.type !== 'NAVIGATE_RESULT' ||
          data.requestId !== requestId
        ) {
          return;
        }
        if (!data.ok && isContextInvalidatedPayload(data)) {
          if (!invalidatedGraceId) {
            invalidatedGraceId = window.setTimeout(markInvalidated, 550);
          }
          return;
        }
        settled = true;
        cleanup();
        if (data.ok) {
          if (targetSig) {
            lastSyncedXSigRef.current = targetSig;
          }
          setExtensionReady(true);
          setExtensionBridgeInfo((prev) => ({
            ...prev,
            hasXTab: true,
            sameWindow: Boolean(data.sameWindow ?? prev.sameWindow),
            inSplitView: Boolean(data.inSplitView),
            needsReload: false,
          }));
          if (data.skipped) {
            setSyncStatusText('');
          } else {
            setSyncStatusText(
              data.queued
                ? '正在等待右侧 X 加载后同步...'
                : data.method === 'inpage_search'
                  ? '已免刷新同步至右侧 X 搜索框'
                  : data.inSplitView
                    ? '已同步至右侧 X 拆分视图'
                    : '已同步至右侧 X 标签',
            );
            window.setTimeout(() => setSyncStatusText(''), 2400);
          }
        } else {
          setSyncStatusText(data.blocked ? data.error || '右侧 X 需登录或验证，已暂停同步' : `同步失败: ${data.error || '未知原因'}`);
          window.setTimeout(() => setSyncStatusText(''), 3600);
        }
      };

      window.addEventListener('message', onSyncResult);
      timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        setSyncStatusText('扩展响应超时，请按 F5 刷新控制台页面重试');
        window.setTimeout(() => setSyncStatusText(''), 3000);
      }, 6500);

      window.postMessage(
        {
          source: 'x_console_page',
          type: 'NAVIGATE_X',
          url,
          query: searchMeta?.query || '',
          searchTab: searchMeta?.searchTab || '',
          autoTriggered: true,
          requestId,
        },
        '*',
      );
    },
    [extensionReady, extensionBridgeInfo.needsReload],
  );

  const openInRightXWindow = useCallback(
    (url: string, searchMeta?: { query: string; searchTab: SearchTab }) => {
      const cleaned = (url || '').trim();
      if (!/^https?:\/\//i.test(cleaned)) return;

      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
      if (searchMeta?.query) {
        lastSyncedXSigRef.current = `${searchMeta.query}::${searchMeta.searchTab}`;
      }

      const hasExtension =
        extensionReady ||
        (typeof document !== 'undefined' && document.documentElement.dataset.xSplitExtension === '1');

      if (!hasExtension) {
        if (extensionBridgeInfo.needsReload) {
          setSyncStatusText('扩展刚更新，请按 F5 刷新控制台后再在右侧分屏打开');
          appendUiLog('检测到扩展刚重载导致连接失效，请按 F5 刷新当前控制台页面后再点击「在 X 打开」。', 'warn');
          window.setTimeout(() => setSyncStatusText(''), 3500);
          return;
        }
        void consoleApi.navigateXBrowser(cleaned).catch(() => {});
        if (searchMeta?.query) {
          appendUiLog('未检测到 Chrome 扩展桥接，已在新标签打开 X；如需在右侧拆分视图中打开，请安装/刷新扩展。', 'warn');
        }
        openExternalSafe(cleaned);
        return;
      }

      const requestId = `nav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let settled = false;
      let timerId = 0;
      let invalidatedGraceId = 0;

      const cleanup = () => {
        window.removeEventListener('message', onNavResult);
        if (timerId) window.clearTimeout(timerId);
        if (invalidatedGraceId) window.clearTimeout(invalidatedGraceId);
      };

      const markInvalidated = () => {
        if (settled) return;
        settled = true;
        cleanup();
        setExtensionReady(false);
        setExtensionBridgeInfo((prev) => ({ ...prev, needsReload: true }));
        setSyncStatusText('扩展已更新，请按 F5 刷新控制台页面后再试');
        appendUiLog('检测到扩展刚更新或上下文已失效，请按 F5 刷新当前控制台页面后即可在右侧拆分视图打开。', 'warn');
        window.setTimeout(() => setSyncStatusText(''), 3500);
      };

      const onNavResult = (event: MessageEvent) => {
        const data = event.data;
        if (
          !data ||
          data.source !== 'x_split_bridge' ||
          data.type !== 'NAVIGATE_RESULT' ||
          data.requestId !== requestId
        ) {
          return;
        }
        if (!data.ok && isContextInvalidatedPayload(data)) {
          if (!invalidatedGraceId) {
            invalidatedGraceId = window.setTimeout(markInvalidated, 550);
          }
          return;
        }
        settled = true;
        cleanup();
        if (data.ok) {
          setExtensionReady(true);
          setExtensionBridgeInfo((prev) => ({
            ...prev,
            hasXTab: true,
            sameWindow: Boolean(data.sameWindow ?? prev.sameWindow),
            inSplitView: Boolean(data.inSplitView),
            needsReload: false,
          }));
          setSyncStatusText(
            data.method === 'inpage_search'
              ? '已在右侧 X 搜索框免刷新搜索'
              : data.method === 'inpage_navigate'
                ? '已在右侧 X 页面免刷新跳转'
                : data.inSplitView
                  ? '已在右侧 X 拆分视图打开'
                  : data.created
                    ? '已在当前窗口右侧打开 X 页面'
                    : '已在右侧 X 标签页打开',
          );
          window.setTimeout(() => setSyncStatusText(''), 2500);
        } else {
          if (data.error) {
            appendUiLog(`右侧打开 X 失败: ${data.error}`, 'warn');
          }
          openExternalSafe(cleaned);
        }
      };

      window.addEventListener('message', onNavResult);
      timerId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        appendUiLog('扩展未及时响应，已回退至新标签打开（请确认扩展已启用并刷新当前页面）。', 'warn');
        openExternalSafe(cleaned);
      }, 6500);

      setSyncStatusText(searchMeta?.query ? '正在同步到右侧 X 搜索框...' : '正在在右侧 X 拆分视图打开...');
      window.postMessage(
        {
          source: 'x_console_page',
          type: 'NAVIGATE_X',
          url: cleaned,
          query: searchMeta?.query || '',
          searchTab: searchMeta?.searchTab || '',
          autoTriggered: false,
          requestId,
        },
        '*',
      );
    },
    [extensionReady, extensionBridgeInfo.needsReload, appendUiLog],
  );

  const handleOpenSourceUrl = useCallback(
    (url: string) => {
      const cleaned = (url || '').trim();
      if (!/^https?:\/\//i.test(cleaned)) return;
      if (/^https?:\/\/([^/]+\.)?(x|twitter)\.com(\/|$)/i.test(cleaned)) {
        openInRightXWindow(cleaned);
      } else {
        openExternalSafe(cleaned);
      }
    },
    [openInRightXWindow],
  );

  useEffect(() => {
    const clearTimer = () => {
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
    };

    if (!searchForm.autoSyncSearch || activePlatform !== 'x' || xMode !== 'search') {
      clearTimer();
      return;
    }

    const hasPrimaryTarget = Boolean(searchForm.keyword.trim() || searchForm.author.trim());
    if (!hasPrimaryTarget) {
      clearTimer();
      lastSyncedXSigRef.current = '';
      setSyncStatusText((prev) =>
        prev.includes('停止操作') || prev.includes('正在翻译') ? '' : prev,
      );
      return;
    }

    const hasExtension =
      extensionReadyRef.current ||
      (typeof document !== 'undefined' && document.documentElement.dataset.xSplitExtension === '1');

    if (translators.search.loading) {
      clearTimer();
      if (hasExtension) {
        setSyncStatusText('正在翻译关键词，完成后将同步...');
      }
      return;
    }

    const query = buildSearchQueryParts(searchForm);
    const url = buildSearchUrl(searchForm);
    if (!query || !url) {
      clearTimer();
      return;
    }

    const sig = `${query}::${searchForm.searchTab}`;
    if (sig === lastSyncedXSigRef.current) {
      clearTimer();
      setSyncStatusText((prev) =>
        prev.includes('停止操作') || prev.includes('正在翻译') ? '' : prev,
      );
      return;
    }

    clearTimer();
    if (hasExtension) {
      setSyncStatusText('已更改条件，停止操作 2.2 秒后免刷新同步...');
    }
    autoSyncTimerRef.current = window.setTimeout(() => {
      autoSyncTimerRef.current = null;
      syncUrlToXWindow(url, { query, searchTab: searchForm.searchTab });
    }, 2200);

    return clearTimer;
  }, [
    searchForm,
    activePlatform,
    xMode,
    translators.search.loading,
    syncUrlToXWindow,
  ]);

  // X Browser Launch & Token Sync
  const handleLaunchXBrowser = async (mode: XBrowserMode) => {
    setXBrowserMode(mode);
    try {
      localStorage.setItem(STORAGE_KEYS.browserMode, mode);
    } catch {
      // ignore
    }
    const searchQuery = buildSearchQueryParts(searchForm);
    const targetUrl = buildSearchUrl(searchForm) || 'https://x.com/explore';
    const hasExtension =
      extensionReady ||
      (typeof document !== 'undefined' && document.documentElement.dataset.xSplitExtension === '1');
    if (hasExtension) {
      const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
      window.postMessage(
        {
          source: 'x_console_page',
          type: mode === 'split_windows' ? 'SPLIT_WINDOWS' : 'DUAL_TABS',
          url: targetUrl,
          xUrl: targetUrl,
          query: searchQuery,
          searchTab: searchForm.searchTab,
          consoleUrl: window.location.href,
          screenBounds: {
            availLeft: typeof scr.availLeft === 'number' ? scr.availLeft : 0,
            availTop: typeof scr.availTop === 'number' ? scr.availTop : 0,
            availWidth: scr.availWidth,
            availHeight: scr.availHeight,
          },
        },
        '*',
      );
      appendUiLog('已请求 Chrome 扩展左右分屏打开 X。', 'info');
      return;
    }
    try {
      const res = await consoleApi.launchXBrowser({
        mode,
        x_url: targetUrl,
        console_url: window.location.href,
      });
      appendUiLog(res.message || '已启动 X 浏览联动窗口。', 'info');
    } catch {
      openExternalSafe(targetUrl);
    }
  };

  // Pick / Open Folder
  const handlePickFolder = async () => {
    try {
      const res = await consoleApi.pickFolder(saveOpts.outputDir);
      if (res.ok && res.path) {
        setSaveOpts((prev) => ({ ...prev, outputDir: res.path! }));
        showToast({ tone: 'success', message: `保存目录已切换为：${res.path}` });
      } else if (res.detail) {
        appendUiLog(res.detail, 'info');
      }
    } catch (err) {
      const msg = formatApiError(err, '选择文件夹失败');
      appendUiLog(msg, 'warn');
      showToast({ tone: 'error', message: msg });
    }
  };

  const handleOpenFolder = async () => {
    try {
      const res = await consoleApi.openFolder(saveOpts.outputDir);
      if (res.message) appendUiLog(res.message, 'info');
    } catch (err) {
      const msg = formatApiError(err, '打开保存目录失败');
      appendUiLog(msg, 'warn');
      showToast({ tone: 'error', message: msg });
    }
  };

  const handleOpenHistoryFile = async () => {
    try {
      const res = await consoleApi.openHistoryFile();
      if (res.message) appendUiLog(res.message, 'info');
    } catch (err) {
      const msg = formatApiError(err, '打开去重文本失败');
      appendUiLog(msg, 'warn');
      showToast({ tone: 'error', message: msg });
    }
  };

  // Record recent search
  const recordRecentSearch = (form: XSearchFormState) => {
    const query = buildSearchQueryParts(form);
    if (!query) return;
    const entry: RecentSearchEntry = {
      query,
      label: [form.keyword.trim(), form.author.trim() ? `@${form.author.trim().replace(/^@+/, '')}` : '']
        .filter(Boolean)
        .join(' · '),
      keyword: form.keyword,
      keywordOr: form.keywordOr,
      author: form.author,
      since: form.sinceDate,
      until: form.untilDate,
      minFaves: form.minFaves,
      media: form.mediaFilter,
      excludeVideos: form.excludeVideos,
      repliesMode: form.repliesMode,
      retweetsMode: form.retweetsMode,
      langs: form.langs,
      tab: form.searchTab,
    };
    setRecentSearches((prev) => {
      const deduped = [entry, ...prev.filter((x) => x.query !== entry.query)].slice(0, 8);
      try {
        localStorage.setItem(STORAGE_KEYS.recentSearches, JSON.stringify(deduped));
      } catch {
        // ignore
      }
      return deduped;
    });
  };

  const resolveAiFilterRunConfig = ():
    | {
        ok: true;
        resolvedPrompt: string;
        resolvedActivePreset: AiFilterPromptPreset | null;
        activePresetFolder: string;
        resolvedPassedIds: string[];
        resolvedRejectedIds: string[];
      }
    | { ok: false; error: string; recovery?: { label: string; run: () => void } } => {
    let resolvedPresets = Array.isArray(saveOpts.aiFilterPromptPresets)
      ? [...saveOpts.aiFilterPromptPresets]
      : [];
    let resolvedActivePreset =
      resolvedPresets.find((p) => p.id === saveOpts.aiFilterActivePresetId) ||
      resolvedPresets.find((p) => p.prompt.trim() === saveOpts.aiFilterPrompt.trim()) ||
      resolvedPresets[0] ||
      null;
    const resolvedPrompt = saveOpts.aiFilterPrompt.replace(/\r\n/g, '\n').trim();
    let resolvedPassedIds = saveOpts.aiFilterSkipPassedPresetIds || [];
    let resolvedRejectedIds = saveOpts.aiFilterSkipRejectedPresetIds || [];

    if (saveOpts.aiFilterEnabled && !resolvedPrompt) {
      return {
        ok: false,
        error: '已开启 AI 识图，请先在「AI 识图」中填写筛选提示词。',
        recovery: {
          label: '去填写提示词',
          run: () => setWorkspaceTab('ai'),
        },
      };
    }

    if (saveOpts.aiFilterEnabled && resolvedPrompt) {
      if (!resolvedActivePreset) {
        const newId = `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const fallbackTitle =
          resolvedPrompt.replace(/\s+/g, ' ').slice(0, 12) + (resolvedPrompt.length > 12 ? '…' : '');
        const folderName = sanitizePresetFolderName(
          fallbackTitle,
          resolvedPresets.map((p) => p.folderName || p.name),
          newId,
        );
        const created: AiFilterPromptPreset = {
          id: newId,
          name: fallbackTitle || `预设 ${resolvedPresets.length + 1}`,
          prompt: resolvedPrompt,
          folderName,
          skipPassedPresetIds: [newId],
          skipRejectedPresetIds: [newId],
        };
        resolvedPresets = [...resolvedPresets, created];
        resolvedActivePreset = created;
        resolvedPassedIds = [newId];
        resolvedRejectedIds = [newId];
        handleUpdateSaveOpts({
          aiFilterPromptPresets: resolvedPresets,
          aiFilterActivePresetId: created.id,
          aiFilterPrompt: resolvedPrompt,
          aiFilterSkipPassedPresetIds: resolvedPassedIds,
          aiFilterSkipRejectedPresetIds: resolvedRejectedIds,
          aiFilterSkipPassed: true,
          aiFilterSkipRejected: true,
        });
      } else if (resolvedPrompt !== resolvedActivePreset.prompt.trim()) {
        const isBlankStarter = !resolvedActivePreset.prompt.trim();
        const diff = calculatePromptDiffRatio(resolvedActivePreset.prompt, resolvedPrompt);
        const action =
          aiPromptCommitMode === 'auto'
            ? (isBlankStarter ? 'update' : diff.suggestedAction)
            : aiPromptCommitMode;
        if (action === 'create') {
          const newId = `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const fallbackTitle =
            resolvedPrompt.replace(/\s+/g, ' ').slice(0, 12) + (resolvedPrompt.length > 12 ? '…' : '');
          const folderName = sanitizePresetFolderName(
            fallbackTitle,
            resolvedPresets.map((p) => p.folderName || p.name),
            newId,
          );
          const created: AiFilterPromptPreset = {
            id: newId,
            name: fallbackTitle || `预设 ${resolvedPresets.length + 1}`,
            prompt: resolvedPrompt,
            folderName,
            skipPassedPresetIds: [newId],
            skipRejectedPresetIds: [newId],
          };
          resolvedPresets = [...resolvedPresets, created];
          resolvedActivePreset = created;
          resolvedPassedIds = [newId];
          resolvedRejectedIds = [newId];
          setAiPromptCommitMode('auto');
          handleUpdateSaveOpts({
            aiFilterPromptPresets: resolvedPresets,
            aiFilterActivePresetId: created.id,
            aiFilterPrompt: resolvedPrompt,
            aiFilterSkipPassedPresetIds: resolvedPassedIds,
            aiFilterSkipRejectedPresetIds: resolvedRejectedIds,
            aiFilterSkipPassed: true,
            aiFilterSkipRejected: true,
          });
          appendUiLog(
            `检测到提示词改动 ${diff.diffPct}%（超过 45%），已自动新建预设「${created.name}」与独立保存子目录 ${folderName}/`,
            'info',
          );
        } else {
          const targetId = resolvedActivePreset.id;
          resolvedPresets = resolvedPresets.map((p) =>
            p.id === targetId ? { ...p, prompt: resolvedPrompt } : p,
          );
          resolvedActivePreset = resolvedPresets.find((p) => p.id === targetId) || resolvedActivePreset;
          setAiPromptCommitMode('auto');
          handleUpdateSaveOpts({
            aiFilterPromptPresets: resolvedPresets,
            aiFilterPrompt: resolvedPrompt,
          });
        }
      }
    }

    const activePresetFolder =
      resolvedActivePreset?.folderName ||
      (resolvedActivePreset
        ? sanitizePresetFolderName(resolvedActivePreset.name, [], resolvedActivePreset.id)
        : '');

    if (saveOpts.aiFilterEnabled && resolvedActivePreset && activePresetFolder) {
      void handleEnsurePresetFolder({
        folderName: activePresetFolder,
        presetId: resolvedActivePreset.id,
        presetName: resolvedActivePreset.name,
      });
    }

    return {
      ok: true,
      resolvedPrompt,
      resolvedActivePreset,
      activePresetFolder,
      resolvedPassedIds,
      resolvedRejectedIds,
    };
  };

  const buildCurrentTaskSpec = (
    simulate: boolean,
  ):
    | { ok: true; platform: Platform; label: string; simulate: boolean; payload: Record<string, unknown> }
    | { ok: false; error: string; recovery?: { label: string; run: () => void } } => {
    if (activePlatform === 'x') {
      const cleanKeyword = normalizeAdjacentHashtags(searchForm.keyword.trim());
      const linksList = linksForm.batchMode
        ? extractLinksFromText(linksForm.batchUrls)
            .filter((i) => i.platform === 'x')
            .map((i) => i.url)
        : linksForm.singleUrl.trim()
          ? [linksForm.singleUrl.trim()]
          : [];

      if (xMode === 'search') {
        const query = buildSearchQueryParts({ ...searchForm, keyword: cleanKeyword });
        if (!query) {
          return {
            ok: false,
            error: '请至少填写一个搜索关键词、#标签或指定作者用户名。',
            recovery:
              effectiveWorkspaceTab !== 'target'
                ? {
                    label: '返回检索配置',
                    run: () => setWorkspaceTab('target'),
                  }
                : undefined,
          };
        }
        recordRecentSearch({ ...searchForm, keyword: cleanKeyword });
      } else if (linksList.length === 0) {
        return {
          ok: false,
          error: '请至少粘贴一条有效的 X 链接。',
          recovery:
            effectiveWorkspaceTab !== 'target'
              ? {
                  label: '返回链接抓取',
                  run: () => setWorkspaceTab('target'),
                }
              : undefined,
        };
      }

      const aiRes = resolveAiFilterRunConfig();
      if (!aiRes.ok) return aiRes;

      const filenameTpl =
        saveOpts.advFilenameSelect === 'custom'
          ? saveOpts.advFilenameCustom.trim() || '{tweet_id}_{num}.{extension}'
          : saveOpts.advFilenameSelect;

      const activeTabMedia = xMode === 'search' ? searchForm.mediaFilter : linksForm.mediaFilter;
      const derivedMediaType =
        activeTabMedia === 'filter:images'
          ? 'images'
          : activeTabMedia === 'filter:videos'
            ? 'videos'
            : 'all';
      const abortVal = saveOpts.advAbortAfter ? Number(saveOpts.advAbortAfter) : 0;

      const payload: Record<string, unknown> = {
        mode: xMode,
        simulate,
        keyword: cleanKeyword,
        author: searchForm.author.trim(),
        langs: searchForm.langs,
        media_filter: searchForm.mediaFilter,
        exclude_videos: searchForm.excludeVideos,
        exclude_replies: searchForm.repliesMode === 'false',
        exclude_retweets: searchForm.retweetsMode === 'false',
        search_tab: searchForm.searchTab,
        since_date: searchForm.sinceDate,
        until_date: searchForm.untilDate,
        min_faves: searchForm.minFaves ? Number(searchForm.minFaves) : 0,
        batch_mode: linksForm.batchMode,
        urls: linksList,
        links_keyword: normalizeAdjacentHashtags(linksForm.keyword.trim()),
        links_keyword_or: linksForm.keywordOr,
        links_langs: linksForm.langs,
        links_media_filter: linksForm.mediaFilter,
        links_exclude_replies: linksForm.repliesMode === 'false',
        links_exclude_retweets: linksForm.retweetsMode === 'false',
        output_dir: saveOpts.outputDir.trim() || './downloads',
        folder_mode: saveOpts.folderMode,
        caption_mode: saveOpts.captionMode,
        use_archive: saveOpts.useArchive,
        skip_existing_by_name: saveOpts.skipExistingByName,
        retweets: xMode === 'search' ? searchForm.retweetsMode : linksForm.retweetsMode,
        replies: xMode === 'search' ? searchForm.repliesMode : linksForm.repliesMode,
        include: saveOpts.advInclude,
        size_preset: saveOpts.advSize,
        quoted: saveOpts.advQuoted,
        conversations: saveOpts.advConversations,
        pinned: saveOpts.advPinned,
        filter_ads: saveOpts.advFilterAds,
        videos: activeTabMedia !== 'filter:images',
        media_type_filter: derivedMediaType,
        custom_filter: saveOpts.advCustomFilter,
        filesize_min: saveOpts.advFilesizeMin,
        filesize_max: saveOpts.advFilesizeMax,
        range: saveOpts.advRange.trim() === '0' ? '' : saveOpts.advRange.trim(),
        range_limit: saveOpts.advRange.trim() === '0' ? '' : saveOpts.advRange.trim(),
        filename_template: filenameTpl,
        abort_after: abortVal,
        abort_after_skips: abortVal,
        sleep_request: saveOpts.advSleepRequest,
        sleep: saveOpts.advSleep,
        rate_limit: saveOpts.advRateLimit,
        ratelimit_strategy: saveOpts.advRatelimitStrategy,
        sync_mtime: saveOpts.advSyncMtime,
        windows_filenames: saveOpts.advWindowsFilenames,
        no_skip: saveOpts.advNoSkip,
        ai_filter_enabled: saveOpts.aiFilterEnabled,
        ai_filter_batch_size: saveOpts.aiFilterBatchSize,
        ai_filter_prefetch_size: saveOpts.aiFilterPrefetchSize,
        ai_filter_prompt: aiRes.resolvedPrompt || saveOpts.aiFilterPrompt,
        ai_filter_active_preset_id: aiRes.resolvedActivePreset?.id || '',
        ai_filter_active_preset_name: aiRes.resolvedActivePreset?.name || '',
        ai_filter_active_preset_folder: aiRes.activePresetFolder,
        ai_filter_error_policy: saveOpts.aiFilterErrorPolicy,
        ai_filter_skip_rejected: saveOpts.aiFilterSkipRejected,
        ai_filter_skip_passed: saveOpts.aiFilterSkipPassed,
        ai_filter_skip_rejected_preset_ids: aiRes.resolvedRejectedIds,
        ai_filter_skip_passed_preset_ids: aiRes.resolvedPassedIds,
        ai_filter_max_images: saveOpts.aiFilterMaxImages,
        ai_filter_tg_push_enabled: saveOpts.aiFilterTgPushEnabled,
        ai_filter_tg_target_mode: saveOpts.aiFilterTgTargetMode,
        ai_filter_tg_target_chat_id: saveOpts.aiFilterTgTargetChatId,
        ai_filter_tg_target_title: saveOpts.aiFilterTgTargetTitle,
        ai_filter_tg_group_template: saveOpts.aiFilterTgGroupTemplate,
        ai_filter_tg_album_batch: saveOpts.aiFilterTgAlbumBatch,
        ai_filter_tg_include_source: saveOpts.aiFilterTgIncludeSource,
        ai_filter_tg_delete_local: saveOpts.aiFilterTgDeleteLocal,
        ai_vision_model: (health.ai_vision_model || '').trim(),
        ai_vision_reasoning_effort: health.ai_vision_reasoning_effort || 'auto',
        ai_vision_model_params: aiVisionParamsRef.current,
      };

      const labelBase =
        xMode === 'search'
          ? `X 搜索 · ${cleanKeyword || searchForm.author.trim() || '条件抓取'}`
          : `X 链接 · ${linksList.length > 1 ? `${linksList.length} 条链接` : linksList[0]}`;
      return {
        ok: true,
        platform: 'x',
        simulate,
        label: simulate ? `${labelBase} [试跑]` : labelBase,
        payload,
      };
    }

    if (tgForm.sourceMode === 'link' && !tgForm.chatLink.trim()) {
      return { ok: false, error: '请先输入 Telegram 频道、群组或单条消息链接。' };
    }
    if (tgForm.sourceMode === 'dialog' && !tgStatus.isAuthorized) {
      return {
        ok: false,
        error: '请先登录 Telegram 账号后再执行群组扫描与下载。',
        recovery: {
          label: '打开 TG 登录',
          run: () => setTgAuthOpen(true),
        },
      };
    }
    if (
      tgForm.sourceMode === 'dialog' &&
      tgForm.dialogScope === 'multi' &&
      tgForm.selectedDialogIds.length === 0
    ) {
      return { ok: false, error: '多选模式下请至少勾选 1 个 Telegram 群组或频道。' };
    }
    if (saveOpts.aiFilterEnabled && tgForm.mediaType === 'videos') {
      return {
        ok: false,
        error: '已开启 AI 识图（仅支持图片筛查），当前 TG 媒体类型为「仅视频」，请切换为「仅照片」或「全部」。',
        recovery: {
          label: '切换为仅照片',
          run: () => {
            setTgForm((prev) => ({ ...prev, mediaType: 'photos' }));
            setWorkspaceTab('target');
          },
        },
      };
    }

    const aiRes = resolveAiFilterRunConfig();
    if (!aiRes.ok) return aiRes;

    const tgTpl =
      saveOpts.tgFilenameSelect === 'custom'
        ? saveOpts.tgFilenameCustom.trim() || '{msg_id}_{file_name}'
        : saveOpts.tgFilenameSelect;
    const limitVal = saveOpts.aiFilterEnabled ? 0 : parseCaptureLimitNumber(tgForm.messageLimit);
    const tagModeVal = tgForm.tagOr ? 'or' : 'and';

    const payload: Record<string, unknown> = {
      simulate,
      source_mode: tgForm.sourceMode,
      dialog_scope: tgForm.dialogScope,
      dialog_type_filter: tgForm.typeFilter,
      type_filter: tgForm.typeFilter,
      dialog_id: tgForm.selectedDialogId,
      dialog_ids: tgForm.dialogScope === 'multi' ? tgForm.selectedDialogIds : [],
      dialog_title: tgForm.selectedDialogTitle,
      folder_id: tgForm.selectedFolderId,
      folder_dialog_ids: tgForm.selectedFolderDialogIds,
      chat_link: tgForm.chatLink.trim(),
      tags: tgForm.tagsInput.trim(),
      tags_input: tgForm.tagsInput.trim(),
      tag_mode: tagModeVal,
      tag_logic: tagModeVal,
      media_type: tgForm.mediaType,
      limit: limitVal,
      message_limit: limitVal,
      since_date: tgForm.sinceDate.trim(),
      until_date: tgForm.untilDate.trim(),
      min_size_mb: tgForm.minSizeMb.trim(),
      max_size_mb: tgForm.maxSizeMb.trim(),
      output_dir: saveOpts.outputDir.trim() || './downloads',
      folder_mode: saveOpts.folderMode === 'flat' ? 'flat' : 'chat',
      caption_mode: saveOpts.captionMode,
      use_archive: saveOpts.useArchive,
      skip_existing_by_name: saveOpts.skipExistingByName,
      no_skip: saveOpts.advNoSkip,
      filename_template: tgTpl,
      tg_filename_template: tgTpl,
      ai_filter_enabled: saveOpts.aiFilterEnabled,
      ai_filter_batch_size: saveOpts.aiFilterBatchSize,
      ai_filter_prefetch_size: saveOpts.aiFilterPrefetchSize,
      ai_filter_prompt: aiRes.resolvedPrompt || saveOpts.aiFilterPrompt,
      ai_filter_active_preset_id: aiRes.resolvedActivePreset?.id || '',
      ai_filter_active_preset_name: aiRes.resolvedActivePreset?.name || '',
      ai_filter_active_preset_folder: aiRes.activePresetFolder,
      ai_filter_error_policy: saveOpts.aiFilterErrorPolicy,
      ai_filter_skip_rejected: saveOpts.aiFilterSkipRejected,
      ai_filter_skip_passed: saveOpts.aiFilterSkipPassed,
      ai_filter_skip_rejected_preset_ids: aiRes.resolvedRejectedIds,
      ai_filter_skip_passed_preset_ids: aiRes.resolvedPassedIds,
      ai_filter_max_images: saveOpts.aiFilterMaxImages,
      ai_filter_tg_push_enabled: saveOpts.aiFilterTgPushEnabled,
      ai_filter_tg_target_mode: saveOpts.aiFilterTgTargetMode,
      ai_filter_tg_target_chat_id: saveOpts.aiFilterTgTargetChatId,
      ai_filter_tg_target_title: saveOpts.aiFilterTgTargetTitle,
      ai_filter_tg_group_template: saveOpts.aiFilterTgGroupTemplate,
      ai_filter_tg_album_batch: saveOpts.aiFilterTgAlbumBatch,
      ai_filter_tg_include_source: saveOpts.aiFilterTgIncludeSource,
      ai_filter_tg_delete_local: saveOpts.aiFilterTgDeleteLocal,
      ai_vision_model: (health.ai_vision_model || '').trim(),
      ai_vision_reasoning_effort: health.ai_vision_reasoning_effort || 'auto',
      ai_vision_model_params: aiVisionParamsRef.current,
    };

    const tgLabelBase =
      tgForm.sourceMode === 'link'
        ? `TG 链接 · ${tgForm.chatLink.trim()}`
        : tgForm.dialogScope === 'multi'
          ? `TG 多选 · ${tgForm.selectedDialogIds.length} 个对话`
          : `TG · ${tgForm.selectedDialogTitle || tgForm.selectedDialogId || '对话扫描'}`;
    return {
      ok: true,
      platform: 'telegram',
      simulate,
      label: simulate ? `${tgLabelBase} [试跑]` : tgLabelBase,
      payload,
    };
  };

  // Execute X or Telegram Task
  const executeTask = async (simulate: boolean) => {
    if (taskStatus.status === 'running') return;
    const spec = buildCurrentTaskSpec(simulate);
    if (!spec.ok) {
      appendUiLog(spec.error, 'error');
      showToast({
        tone: 'warning',
        title: '无法启动任务',
        message: spec.error,
        actionLabel: spec.recovery?.label,
        onAction: spec.recovery?.run,
      });
      return;
    }
    try {
      await dispatchTaskSpec(spec);
    } catch (err) {
      const msg = formatApiError(err, `启动 ${spec.platform === 'x' ? 'X' : 'Telegram'} 任务失败`);
      appendUiLog(msg, 'error');
      showToast({
        tone: 'error',
        title: '启动任务失败',
        message: msg,
        actionLabel: '再试一次',
        onAction: () => {
          void executeTask(simulate);
        },
      });
    }
  };

  const handleEnqueueCurrentTask = (simulate = false) => {
    const spec = buildCurrentTaskSpec(simulate);
    if (!spec.ok) {
      appendUiLog(spec.error, 'error');
      showToast({
        tone: 'warning',
        title: '无法加入队列',
        message: spec.error,
        actionLabel: spec.recovery?.label,
        onAction: spec.recovery?.run,
      });
      return;
    }
    const item: QueuedTaskItem = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      platform: spec.platform,
      label: spec.label,
      simulate: spec.simulate,
      payload: spec.payload,
      createdAt: nowHms(),
    };
    setTaskQueue((prev) => [...prev, item]);
    appendUiLog(`已加入执行队列: ${item.label}`, 'info');
    showToast({
      tone: 'info',
      message: `已加入队列：${item.label}`,
    });
  };

  const handleMoveQueueItem = (id: string, delta: -1 | 1) => {
    setTaskQueue((prev) => {
      const idx = prev.findIndex((item) => item.id === id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleRemoveQueueItem = (id: string) => {
    setTaskQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearQueue = () => {
    setTaskQueue([]);
    setQueuePaused(false);
  };

  const handleToggleQueuePaused = () => {
    setQueuePaused((prev) => {
      const next = !prev;
      if (!next && taskStatus.status !== 'running' && taskQueueRef.current.length > 0) {
        const [first, ...rest] = taskQueueRef.current;
        setTaskQueue(rest);
        window.setTimeout(() => {
          dispatchTaskSpec({
            platform: first.platform,
            simulate: first.simulate,
            payload: first.payload,
            preserveLogs: true,
            bannerText: `[队列恢复] 开始执行: ${first.label}`,
          }).catch((err) => {
            setQueuePaused(true);
            appendUiLog(formatApiError(err, '恢复队列任务失败，已暂停队列'), 'error');
          });
        }, 100);
      }
      return next;
    });
  };

  const handleRetryFailedItems = async () => {
    if (!failedRetryInfo || taskStatus.status === 'running') return;
    try {
      if (failedRetryInfo.platform === 'telegram') {
        await dispatchTaskSpec({
          platform: 'telegram',
          simulate: false,
          payload: {
            ...failedRetryInfo.basePayload,
            simulate: false,
            retry_targets: failedRetryInfo.tgTargets,
          },
          bannerText: `[仅重试失败项] 正在重试 ${failedRetryInfo.tgTargets.length} 条失败的 Telegram 消息...`,
        });
      } else {
        await dispatchTaskSpec({
          platform: 'x',
          simulate: false,
          payload: {
            ...failedRetryInfo.basePayload,
            simulate: false,
            mode: 'links',
            batch_mode: failedRetryInfo.xUrls.length > 1,
            urls: failedRetryInfo.xUrls,
          },
          bannerText: `[仅重试失败项] 正在重试 ${failedRetryInfo.xUrls.length} 个失败的 X 链接...`,
        });
      }
    } catch (err) {
      appendUiLog(formatApiError(err, '重试失败项启动失败'), 'error');
    }
  };

  const handleStopTask = async () => {
    manualStopRef.current = true;
    try {
      await consoleApi.stopTask();
    } catch (err) {
      appendUiLog(formatApiError(err, '停止任务失败'), 'error');
    }
  };

  const handleUpdateCore = async () => {
    if (taskStatus.status === 'running') return;
    try {
      pollOffsetRef.current = 0;
      pollEpochRef.current += 1;
      pollInFlightRef.current = false;
      setLogs([]);
      await consoleApi.updateCore();
      startStatusPolling();
    } catch (err) {
      const msg = formatApiError(err, '更新内核失败');
      appendUiLog(msg, 'error');
      showToast({ tone: 'error', title: '更新内核失败', message: msg });
    }
  };

  const handleCopyLogs = async () => {
    const text = logs.map((l) => `[${l.ts}] ${l.text}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      appendUiLog('已复制全部终端日志到剪贴板。', 'info');
      showToast({ tone: 'success', message: '已复制全部终端日志到剪贴板' });
    } catch {
      appendUiLog('复制失败，请手动选中终端文本复制。', 'warn');
      showToast({ tone: 'warning', message: '复制失败，请手动选中终端文本复制' });
    }
  };

  const handleCopySearchUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      appendUiLog(`已复制 X 搜索链接: ${url}`, 'info');
      showToast({ tone: 'success', message: '已复制 X 搜索链接' });
    } catch {
      appendUiLog('复制链接失败。', 'warn');
      showToast({ tone: 'warning', message: '复制链接失败，请重试' });
    }
  };

  const effectiveWorkspaceTab: WorkspaceTab = workspaceTab;

  const hasBoundVisionModel = (health.ai_vision_model_catalog || []).some(
    (it) => it.bound && it.available,
  );
  const readinessBlockers: Array<{
    id: string;
    tone: 'error' | 'warning';
    text: string;
    actionLabel: string;
    onAction: () => void;
  }> = [];

  if (!backendAvailable) {
    readinessBlockers.push({
      id: 'backend-offline',
      tone: 'error',
      text: '本地服务未连接，请确认后台运行后重试。',
      actionLabel: '重试连接',
      onAction: () => {
        void refreshHealth();
      },
    });
  } else if (healthLoaded) {
    if (activePlatform === 'x' && !health.exe_found) {
      readinessBlockers.push({
        id: 'missing-exe',
        tone: 'warning',
        text: '未检测到 gallery-dl 内核，X 抓取需先安装或更新内核。',
        actionLabel: '更新内核',
        onAction: () => {
          void handleUpdateCore();
        },
      });
    }
    if (activePlatform === 'x' && !health.has_token) {
      readinessBlockers.push({
        id: 'missing-token',
        tone: 'warning',
        text: '尚未配置 X Auth Token，部分内容可能受限。',
        actionLabel: '配置 Token',
        onAction: () => {
          setSettingsInitialTab('general');
          setSettingsModalOpen(true);
        },
      });
    }
    if (saveOpts.aiFilterEnabled && effectiveWorkspaceTab !== 'ai') {
      if (!hasBoundVisionModel) {
        readinessBlockers.push({
          id: 'missing-ai-model',
          tone: 'warning',
          text: '已开启 AI 识图，但尚未绑定可用的 API 与模型。',
          actionLabel: '绑定模型',
          onAction: () => {
            setSettingsInitialTab('models');
            setSettingsModalOpen(true);
          },
        });
      } else if (!saveOpts.aiFilterPrompt.trim()) {
        readinessBlockers.push({
          id: 'missing-ai-prompt',
          tone: 'warning',
          text: '已开启 AI 识图，但筛选提示词为空。',
          actionLabel: '填写提示词',
          onAction: () => {
            setWorkspaceTab('ai');
          },
        });
      }
    }
    if (activePlatform === 'telegram' && saveOpts.aiFilterEnabled && tgForm.mediaType === 'videos') {
      readinessBlockers.push({
        id: 'tg-ai-videos-conflict',
        tone: 'warning',
        text: '已开启 AI 识图，当前 TG 媒体类型为「仅视频」无法进行图片筛选。',
        actionLabel: '改为仅照片',
        onAction: () => {
          setTgForm((prev) => ({ ...prev, mediaType: 'photos' }));
        },
      });
    }
    if (activePlatform === 'telegram' && !tgStatus.isAuthorized) {
      readinessBlockers.push({
        id: 'tg-unauthorized',
        tone: 'warning',
        text: 'Telegram 尚未登录，群组列表模式需登录后使用（公开链接可直接抓取）。',
        actionLabel: 'TG 登录',
        onAction: () => setTgAuthOpen(true),
      });
    }
  }

  const translationModelControl = {
    activeModel: (health.grok_model || '').trim(),
    modelParams,
    modelCatalog: health.ai_vision_model_catalog || [],
    mainModelSaving,
    onChangeMainModel: handleSaveMainModelConfig,
    onChangeModelParams: handleChangeModelParams,
    onCommitModelParams: handleCommitModelParams,
    onResetModelParams: handleResetModelParams,
    onOpenModelSettings: () => {
      setSettingsInitialTab('models');
      setSettingsModalOpen(true);
    },
  };

  return (
    <div className="min-h-screen md:h-screen md:overflow-hidden flex flex-col bg-[var(--ui-bg)] transition-colors">
      <Header
        activePlatform={activePlatform}
        tgStatus={tgStatus}
        onLaunchXBrowser={() => handleLaunchXBrowser(xBrowserMode || 'dual_tabs')}
        onOpenTgLogin={() => setTgAuthOpen(true)}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
      />

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Navigation & Storage Rail (compact top bar on < lg) */}
        <WorkbenchSidebar
          activePlatform={activePlatform}
          onSwitchPlatform={(p) => {
            setActivePlatform(p);
          }}
          workspaceTab={effectiveWorkspaceTab}
          onSelectWorkspaceTab={(tab) => {
            setWorkspaceTab(tab);
          }}
          saveOpts={saveOpts}
          historyCount={historyCount}
          health={health}
          tgStatus={tgStatus}
          tgFoldersCount={tgFolders.length}
          backendAvailable={backendAvailable}
          extensionReady={extensionReady}
          extensionBridgeInfo={extensionBridgeInfo}
          isTaskRunning={taskStatus.status === 'running'}
          onPickFolder={handlePickFolder}
          onOpenFolder={handleOpenFolder}
          onOpenSaveDrawer={() => setSaveDrawerOpen(true)}
          onViewDownloads={() => {
            setSaveDrawerOpen(false);
            setDownloadsModalOpen(true);
          }}
          onManageHistory={() => {
            setSaveDrawerOpen(false);
            setHistoryModalTab('history');
            setHistoryModalPresetId('all');
            setHistoryModalOpen(true);
          }}
          onOpenSettings={() => {
            setSettingsInitialTab('general');
            setSettingsModalOpen(true);
          }}
          onUpdateCore={handleUpdateCore}
          onOpenTgLogin={() => setTgAuthOpen(true)}
          onRefreshTgDialogs={() => refreshTgDialogs(true)}
          onLogoutTg={async () => {
            try {
              await consoleApi.tgLogout();
              lastAutoSyncedTgKeyRef.current = '';
              setTgDialogs([]);
              setTgFolders([]);
              refreshHealth();
              appendUiLog('已退出当前 Telegram 账号。', 'info');
            } catch (err) {
              appendUiLog(formatApiError(err, '退出 Telegram 失败'), 'error');
            }
          }}
        />

        {/* Workspace Stage + Right Monitor Dock */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col md:flex-row">
          <main className="flex-1 min-w-0 min-h-0 overflow-y-auto ui-scroll bg-[var(--ui-surface)] transition-colors">
            {readinessBlockers.length > 0 && (
              <div
                id="workspace-readiness-strip"
                className="border-b border-amber-200/80 dark:border-amber-800/45 bg-amber-50/70 dark:bg-[#19150E] px-4 sm:px-6 py-2"
              >
                <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  {readinessBlockers.map((blocker) => (
                    <div
                      key={blocker.id}
                      className={`inline-flex flex-wrap items-center gap-2 ${
                        blocker.tone === 'error'
                          ? 'text-[var(--ui-danger)]'
                          : 'text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {blocker.id === 'tg-unauthorized' ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-[var(--ui-warning)] shrink-0" />
                      ) : blocker.id === 'missing-ai-model' ? (
                        <KeyRound className="w-3.5 h-3.5 text-[var(--ui-warning)] shrink-0" />
                      ) : blocker.id === 'backend-offline' ? (
                        <RefreshCw className="w-3.5 h-3.5 text-[var(--ui-danger)] shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--ui-warning)] shrink-0" />
                      )}
                      <span>{blocker.text}</span>
                      <button
                        type="button"
                        onClick={blocker.onAction}
                        className="ui-btn-tactile px-2 py-0.5 rounded-md border border-amber-300/80 dark:border-amber-700/60 bg-[var(--ui-surface)] hover:bg-[var(--ui-surface-subtle)] text-[var(--ui-accent-text)] text-[11px] font-medium cursor-pointer transition-colors"
                      >
                        {blocker.actionLabel}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="max-w-5xl mx-auto w-full">
              <div
                key={activePlatform}
                className={effectiveWorkspaceTab === 'target' ? 'ui-view-switch block' : 'hidden'}
              >
                {activePlatform === 'x' ? (
                  <XWorkspace
                mode={xMode}
                onChangeMode={setXMode}
                searchForm={searchForm}
                onUpdateSearchForm={(patch) => {
                  setSearchForm((prev) => ({ ...prev, ...patch }));
                  if (typeof patch.keyword === 'string') {
                    scheduleTranslatorSync('search', patch.keyword);
                  }
                }}
                onToggleSearchKeywordOr={handleToggleSearchKeywordOr}
                onToggleSearchLang={(val) =>
                  setSearchForm((prev) => ({ ...prev, langs: toggleInArray(prev.langs, val) }))
                }
                onResetSearchFilters={() => {
                  setSearchForm((prev) => ({ ...INITIAL_X_SEARCH, autoSyncSearch: prev.autoSyncSearch }));
                  resetTranslatorForTarget('search');
                }}
                searchTranslator={translators.search}
                onToggleSearchTranslator={() => handleToggleTranslator('search')}
                searchLexiconOpen={lexiconPanels.search}
                onToggleSearchLexicon={() => handleToggleLexicon('search')}
                onCloseSearchLexicon={() => handleCloseLexicon('search')}
                onTranslatorAction={(target, action) => handleTranslatorAction(target, action)}
                lexiconWords={lexiconWords}
                lexiconEntries={lexiconEntries}
                lexiconCategories={lexiconCategories}
                onAddLexiconWord={handleAddLexiconWord}
                onUpdateLexiconEntry={handleUpdateLexiconEntry}
                onDeleteLexiconWord={handleDeleteLexiconWord}
                onRecordLexiconClick={handleRecordLexiconClick}
                onMoveLexiconWord={handleMoveLexiconWord}
                onReorderLexiconWord={handleReorderLexiconWord}
                onAddLexiconCategory={handleAddLexiconCategory}
                onDeleteLexiconCategory={handleDeleteLexiconCategory}
                onReorderLexiconCategories={handleReorderLexiconCategories}
                recentSearches={recentSearches}
                onApplyRecentSearch={(entry) => {
                  const nextKw = entry.keyword || '';
                  setSearchForm((prev) => ({
                    ...prev,
                    keyword: nextKw,
                    keywordOr: typeof entry.keywordOr === 'boolean' ? entry.keywordOr : prev.keywordOr,
                    author: entry.author || '',
                    sinceDate: entry.since || '',
                    untilDate: entry.until || '',
                    minFaves: entry.minFaves || '',
                    mediaFilter: entry.media || 'filter:media',
                    excludeVideos: typeof entry.excludeVideos === 'boolean' ? entry.excludeVideos : prev.excludeVideos,
                    repliesMode: entry.repliesMode || prev.repliesMode,
                    retweetsMode: entry.retweetsMode || prev.retweetsMode,
                    langs: entry.langs || [],
                    searchTab: entry.tab || 'top',
                  }));
                  scheduleTranslatorSync('search', nextKw);
                }}
                onOpenSearchInX={openInRightXWindow}
                onCopySearchUrl={handleCopySearchUrl}
                syncStatusText={syncStatusText}
                linksForm={linksForm}
                onUpdateLinksForm={(patch) => {
                  setLinksForm((prev) => ({ ...prev, ...patch }));
                  if (typeof patch.keyword === 'string') {
                    scheduleTranslatorSync('links', patch.keyword);
                  }
                }}
                onToggleLinksKeywordOr={handleToggleLinksKeywordOr}
                onToggleLinksLang={(val) =>
                  setLinksForm((prev) => ({ ...prev, langs: toggleInArray(prev.langs, val) }))
                }
                onResetLinksFilters={() => {
                  setLinksForm((prev) => ({
                    ...prev,
                    keyword: '',
                    keywordOr: false,
                    langs: [],
                    mediaFilter: '',
                    repliesMode: 'false',
                    retweetsMode: 'false',
                  }));
                  resetTranslatorForTarget('links');
                }}
                linksTranslator={translators.links}
                onToggleLinksTranslator={() => handleToggleTranslator('links')}
                linksLexiconOpen={lexiconPanels.links}
                onToggleLinksLexicon={() => handleToggleLexicon('links')}
                onCloseLinksLexicon={() => handleCloseLexicon('links')}
                advRange={saveOpts.advRange}
                aiFilterEnabled={saveOpts.aiFilterEnabled}
                onChangeAdvRange={(advRange) => handleUpdateSaveOpts({ advRange })}
                translationModelControl={translationModelControl}
              />
                ) : (
                  <TelegramWorkspace
                    tgStatus={tgStatus}
                    dialogs={tgDialogs}
                    dialogsLoading={tgDialogsLoading}
                    folders={tgFolders}
                    form={tgForm}
                    onUpdateForm={(patch) => {
                      setTgForm((prev) => ({ ...prev, ...patch }));
                      if (typeof patch.tagsInput === 'string') {
                        scheduleTranslatorSync('tg', patch.tagsInput);
                      }
                    }}
                    onToggleTagOr={handleToggleTgTagOr}
                    translator={translators.tg}
                    onToggleTranslator={() => handleToggleTranslator('tg')}
                    lexiconOpen={lexiconPanels.tg}
                    onToggleLexicon={() => handleToggleLexicon('tg')}
                    onCloseLexicon={() => handleCloseLexicon('tg')}
                    onTranslatorAction={(action) => handleTranslatorAction('tg', action)}
                    lexiconWords={lexiconWords}
                    lexiconEntries={lexiconEntries}
                    lexiconCategories={lexiconCategories}
                    onAddLexiconWord={handleAddLexiconWord}
                    onUpdateLexiconEntry={handleUpdateLexiconEntry}
                    onDeleteLexiconWord={handleDeleteLexiconWord}
                    onRecordLexiconClick={handleRecordLexiconClick}
                    onMoveLexiconWord={handleMoveLexiconWord}
                    onReorderLexiconWord={handleReorderLexiconWord}
                    onAddLexiconCategory={handleAddLexiconCategory}
                    onDeleteLexiconCategory={handleDeleteLexiconCategory}
                    onReorderLexiconCategories={handleReorderLexiconCategories}
                    onOpenTgLogin={() => setTgAuthOpen(true)}
                    onRefreshDialogs={() => refreshTgDialogs(true)}
                    aiFilterEnabled={saveOpts.aiFilterEnabled}
                    translationModelControl={translationModelControl}
                  />
                )}
              </div>
              <div className={effectiveWorkspaceTab === 'ai' ? 'ui-view-switch block' : 'hidden'}>
                <AiVisionFilterPanel
                  saveOpts={saveOpts}
                  onUpdateSaveOpts={handleUpdateSaveOpts}
                  visionModelCatalog={health.ai_vision_model_catalog || []}
                  activeModel={(health.grok_model || '').trim()}
                  aiVisionModel={(health.ai_vision_model || '').trim()}
                  aiVisionReasoningEffort={health.ai_vision_reasoning_effort || 'auto'}
                  aiVisionModelParams={aiVisionModelParams}
                  visionModelSaving={visionModelSaving}
                  onChangeVisionConfig={handleSaveAiVisionConfig}
                  onChangeVisionModelParams={handleChangeVisionModelParams}
                  onCommitVisionModelParams={handleCommitVisionModelParams}
                  onResetVisionModelParams={handleResetVisionModelParams}
                  onOpenModelSettings={() => {
                    setSettingsInitialTab('models');
                    setSettingsModalOpen(true);
                  }}
                  healthLoaded={healthLoaded}
                  aiRejectedCount={aiFilterCounts.rejected}
                  aiPassedCount={aiFilterCounts.passed}
                  aiFilterCounts={aiFilterCounts}
                  promptCommitMode={aiPromptCommitMode}
                  onChangePromptCommitMode={setAiPromptCommitMode}
                  onEnsurePresetFolder={handleEnsurePresetFolder}
                  onOpenAiFilterHistory={(tab, presetId) => {
                    setHistoryModalTab(tab);
                    setHistoryModalPresetId(presetId || 'all');
                    setHistoryModalOpen(true);
                  }}
                  tgStatus={tgStatus}
                  tgDialogs={tgDialogs}
                  tgDialogsLoading={tgDialogsLoading}
                  onRefreshTgDialogs={() => void refreshTgDialogs(true)}
                  onOpenTgLogin={() => setTgAuthOpen(true)}
                  isActive={effectiveWorkspaceTab === 'ai'}
                />
              </div>
            </div>
          </main>

        {/* Right Pinned Execution & Terminal Monitor Dock */}
        <ExecutionMonitorStep
          activePlatform={activePlatform}
          taskStatus={taskStatus}
          logs={logs}
          logFilter={logFilter}
          onChangeLogFilter={setLogFilter}
          autoScroll={autoScroll}
          onChangeAutoScroll={setAutoScroll}
          onRunSimulate={() => executeTask(true)}
          onRunOrStopPrimary={() =>
            taskStatus.status === 'running' ? handleStopTask() : executeTask(false)
          }
          taskQueue={taskQueue}
          queuePaused={queuePaused}
          onEnqueueCurrentTask={() => handleEnqueueCurrentTask(false)}
          onMoveQueueItem={handleMoveQueueItem}
          onRemoveQueueItem={handleRemoveQueueItem}
          onClearQueue={handleClearQueue}
          onToggleQueuePaused={handleToggleQueuePaused}
          failedRetryInfo={failedRetryInfo}
          onRetryFailedItems={handleRetryFailedItems}
          onCopyLogs={handleCopyLogs}
          onClearLogs={() => setLogs([])}
          outputDir={saveOpts.outputDir}
          onOpenUrl={handleOpenSourceUrl}
          recentTasks={recentTasks}
          recentTasksLoading={recentTasksLoading}
          onRefreshRecentTasks={refreshRecentTasks}
          onLoadTaskLogs={async (taskId) => {
            const res = await consoleApi.getTaskLogs(taskId, 400);
            return res.logs || [];
          }}
          onRescueAiItems={handleRescueAiItems}
          rescuingKeys={rescuingKeys}
          onOpenDownloads={() => setDownloadsModalOpen(true)}
          onOpenAiHistory={(tab, presetId) => {
            setHistoryModalTab(tab);
            setHistoryModalPresetId(presetId || 'all');
            setHistoryModalOpen(true);
          }}
          onOpenOutputFolder={handleOpenFolder}
          onOpenLedger={() => {
            setHistoryModalTab('history');
            setHistoryModalPresetId('all');
            setHistoryModalOpen(true);
          }}
        />
        </div>
      </div>

      {/* Modals & Drawers */}
      <SaveOptionsDrawer
        open={saveDrawerOpen}
        onClose={() => setSaveDrawerOpen(false)}
        activePlatform={activePlatform}
        saveOpts={saveOpts}
        onUpdateSaveOpts={handleUpdateSaveOpts}
        onPickFolder={handlePickFolder}
        onOpenFolder={handleOpenFolder}
        onViewDownloads={() => {
          setSaveDrawerOpen(false);
          setDownloadsModalOpen(true);
        }}
        historyCount={historyCount}
        onOpenHistoryFile={handleOpenHistoryFile}
        onManageHistory={() => {
          setSaveDrawerOpen(false);
          setHistoryModalTab('history');
          setHistoryModalPresetId('all');
          setHistoryModalOpen(true);
        }}
      />
      <SettingsModal
        open={settingsModalOpen}
        initialTab={settingsInitialTab}
        onClose={() => setSettingsModalOpen(false)}
        onSaved={() => {
          tempPendingRef.current = false;
          aiVisionPendingRef.current = false;
          refreshHealth();
          appendUiLog('设置与模型已保存生效。', 'success');
          showToast({ tone: 'success', message: '设置已保存生效' });
        }}
        onBackupImported={() => {
          refreshHealth();
          refreshBuiltinLexicon();
          appendUiLog('备份数据已导入，设置与词库已刷新。', 'success');
          showToast({ tone: 'success', message: '备份数据已导入，设置与词库已刷新' });
        }}
      />
      <TgAuthModal
        open={tgAuthOpen}
        tgStatus={tgStatus}
        onClose={() => setTgAuthOpen(false)}
        onAuthSuccess={({ dialogs, folders }) => {
          if (dialogs) setTgDialogs(dialogs);
          if (folders) setTgFolders(folders);
          refreshHealth();
          showToast({ tone: 'success', message: 'Telegram 账号已登录，对话列表已同步' });
        }}
        onLoggedOut={() => {
          lastAutoSyncedTgKeyRef.current = '';
          setTgDialogs([]);
          setTgFolders([]);
          refreshHealth();
          showToast({ tone: 'info', message: '已退出当前 Telegram 账号' });
        }}
      />
      <DownloadsModal
        open={downloadsModalOpen}
        outputDir={saveOpts.outputDir}
        onClose={() => setDownloadsModalOpen(false)}
        onOpenUrl={handleOpenSourceUrl}
        onLedgerSynced={({ historyTotal, counts }) => {
          if (typeof historyTotal === 'number') setHistoryCount(historyTotal);
          if (counts) setAiFilterCounts(counts);
        }}
      />
      <HistoryLedgerModal
        open={historyModalOpen}
        initialTab={historyModalTab}
        initialPresetId={historyModalPresetId}
        presets={saveOpts.aiFilterPromptPresets}
        onClose={() => setHistoryModalOpen(false)}
        onChanged={(total) => setHistoryCount(total)}
        onAiCountsChanged={setAiFilterCounts}
        onAiRescued={(msg) => {
          appendUiLog(msg, 'success');
          refreshHealth();
          showToast({
            tone: 'success',
            message: msg,
            actionLabel: '查看已下载',
            onAction: () => setDownloadsModalOpen(true),
          });
        }}
        onAiPushedToTg={(msg) => {
          appendUiLog(msg, 'success');
          void refreshTgDialogs(false);
          refreshHealth();
          showToast({ tone: 'success', message: msg });
        }}
        outputDir={saveOpts.outputDir}
        folderMode={saveOpts.folderMode}
        useArchive={saveOpts.useArchive}
        windowsFilenames={saveOpts.advWindowsFilenames}
        tgStatus={tgStatus}
        tgDialogs={tgDialogs}
        tgDialogsLoading={tgDialogsLoading}
        onRefreshTgDialogs={() => void refreshTgDialogs(true)}
        onOpenTgLogin={() => setTgAuthOpen(true)}
        onOpenUrl={handleOpenSourceUrl}
      />
      <WorkflowToastBanner toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
