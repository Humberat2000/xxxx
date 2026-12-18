import express, { type Request, type Response } from 'express';
import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { formatTimeNow, TaskManager, type LogEntry, type TaskStats } from './task_manager.ts';
import {
  appendHistoryEntry,
  deleteAiFilterRecords,
  deleteCustomLexiconEntry,
  deleteHistoryEntry,
  exportAllCustomLexiconEntries,
  getAiFilterCounts,
  getAiFilterRecordById,
  getCustomLexiconForSource,
  getHistoryFilePath,
  getTaskLogsDb,
  listAiFilterRecords,
  listCustomLexiconEntries,
  listHistoryEntries,
  listTaskRuns,
  loadAiFilterIndex,
  loadHistoryIndex,
  lookupAiRecordMediaUrls,
  reconcileLocallyDeletedAiFiles,
  recordXDownloadLine,
  rejectPassedAiFilterRecord,
  renameAiFilterPresetRecords,
  replaceCustomLexiconEntries,
  scanFolderMediaIndex,
  syncDeletedFilesWithLedgers,
  upsertAiFilterRecord,
  upsertCustomLexiconEntry,
} from './history_ledger.ts';
import { compileGalleryDlContentExpr, parseBooleanQueryAst } from './boolean_query.ts';
import {
  buildChatCompletionsPayload,
  buildNextCompatiblePayload,
  DEFAULT_AI_FILTER_PROMPT,
  DEFAULT_AI_FILTER_SETTINGS,
  DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
  DEFAULT_AI_MODEL_PARAMS,
  DEFAULT_AI_MODELS,
  getModelParamProfile,
  isRemovedMediaModel,
  LEGACY_ARCHIVE_PRESET_ID,
  LEGACY_ARCHIVE_PRESET_NAME,
  normalizeAiFilterSettings,
  normalizeAiModelParams,
  normalizeAiTgGroupTemplate,
  normalizeAiTgTargetChatId,
  normalizeAiVisionReasoningEffort,
  normalizeGrokTemperature,
  normalizePresetIdList,
  sanitizePresetFolderName,
  type AiFilterErrorPolicy,
  type AiFilterSettings,
  type AiFilterTgTargetMode,
  type AiModelParams,
  type AiReasoningEffort,
  type AiResponseFormatMode,
} from './ai_model_params.ts';
import {
  configureTgAiVisionProvider,
  configureTgPairedProxiesProvider,
  configureTgProxyProvider,
  deliverExternalItemsToTg,
  describeAiTgTargetPreview,
  downloadTgMessageOrigBytes,
  exportTgSessionBundle,
  fetchTgMessageThumbBytes,
  getTgDialogsCached,
  getTgFoldersCached,
  getTgStatus,
  importTgSessionBundle,
  IS_CLOUD_SANDBOX,
  listDownloadedFiles,
  listDownloadedFilesDetailed,
  loginTgWithSession,
  logoutTg,
  pushAiRecordsToTg,
  recallTgMessagesForCleanup,
  refreshTgDialogs,
  resolveConfinedFilePath,
  resolveConfinedOutputDir,
  restoreTgSessionFromDisk,
  sendTgLoginCode,
  startTelegramTask,
  tryAutoRestoreTgIfIdle,
  type TgAiVisionResolvedContext,
  type TgDeliveryItem,
  type TgPushOpts,
  type TgRunPayload,
  verifyTgLoginCode,
  verifyTgPassword,
} from './telegram_service.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import dns from 'node:dns/promises';
import net from 'node:net';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DEFAULT_SIZES = ['orig', '4096x4096', 'large', 'medium'];
const DEFAULT_GROK_API_BASE = 'https://fuelapi.top/v1';
const DEFAULT_GROK_MODEL = 'grok-4.5';
const GROK_API_TIMEOUT_MS = 45000;
const PROXY_PRECHECK_TIMEOUT_MS = 1200;

interface AiApiKeyEntry {
  id: string;
  name: string;
  api_base?: string;
  api_key: string;
  bound_models: string[];
}

interface AiApiGroupEntry {
  id: string;
  name: string;
  api_base: string;
  keys: Array<{
    id: string;
    name: string;
    api_key: string;
    bound_models: string[];
  }>;
}

const DEFAULT_GROK_SYSTEM_PROMPT = `你是一个多语言社交平台内容识别与标签词库维护助手，仅用于构建 X 跨语言检索同义词表。

【输出格式死规定】
1. 必须只输出一个合法的纯 JSON 对象，严禁输出 Markdown 代码块、严禁输出任何解释文字。
2. 严禁在标签中添加任何括号、缩写注释、平假名注音或罗马音。
3. 严格按「目标语言」列表中的所有语言 key 输出；若「目标语言」中包含源语言（用于补充外语同义标签），也必须一并输出该语言的其他高频 X 同义词。
4. 每个数组放 1~4 个词，按 X 平台搜索热度从高到低排列；若包含 zh，zh 数组固定只保留 1 个最常用的中文词。

【选词规则】
1. 必须输出 X 成人/亚文化圈用户发推时真正使用的短标签或黑话，严禁输出医学/词典书面语。
2. 英文优先使用完整常见短语，避开容易与日常/IT/商业撞车的 2~3 位冷门字母缩写（仅 NTR、BDSM、JOI、POV、3P、ATM 这类公认无歧义词除外）。
3. 若源词是英文驼峰或粘连词（如 FootWorship），先拆解理解后再翻译。
4. 严禁机械字面直译（如 black silk、original flavor），避开日常电商/新闻噪音词和纯男同向高频词；原味与鞋袜类词条以袜子和鞋子表达优先。
5. 不要在译文中原样照抄源词（公认国际缩写除外）；若目标语言包含源语言，请补充该语言下其他常用的 X 同义标签。

【参考示例】
示例1输入：源词: 黑丝 | 源语言: zh | 目标语言: en, ja, ko
示例1输出：{"en": ["black pantyhose", "black tights", "black nylons"], "ja": ["黒スト", "黒ストッキング", "黒タイツ"], "ko": ["검스", "검정 스타킹"]}

示例2输入：源词: FootWorship | 源语言: en | 目标语言: zh, ja, ko
示例2输出：{"zh": ["舔脚"], "ja": ["足舐め"], "ko": ["발핥기", "발 핥기"]}

示例3输入：源词: 圣水 | 源语言: zh | 目标语言: en, ja, ko
示例3输出：{"en": ["golden shower", "watersports", "pee fetish", "piss fetish"], "ja": ["聖水", "聖水プレイ", "飲尿", "おしっこ"], "ko": ["성수", "성수플", "골든샤워", "음뇨"]}

示例4输入：源词: 호구 | 源语言: ko | 目标语言: zh, en, ja, ko
示例4输出：{"zh": ["财奴"], "en": ["paypig", "cash slave", "findom", "wallet slave"], "ja": ["貢ぎマゾ", "財布奴隷", "ATM奴隷", "貢ぎ奴隷"], "ko": ["금융노예", "페이피그", "ATM노예"]}`;

interface UserSettings extends AiModelParams, AiFilterSettings {
  auth_token: string;
  proxy: string;
  proxy_mode: 'auto' | 'manual';
  grok_api_base: string;
  grok_api_key: string;
  grok_model: string;
  ai_vision_model: string;
  ai_vision_reasoning_effort: AiReasoningEffort;
  ai_vision_model_params: AiModelParams;
  grok_use_proxy: boolean;
  grok_system_prompt: string;
  ai_models: string[];
  ai_api_groups: AiApiGroupEntry[];
  ai_api_keys: AiApiKeyEntry[];
}

interface RunTaskPayload {
  mode?: 'search' | 'links';
  keyword?: string;
  author?: string;
  lang?: string;
  langs?: string[];
  media_filter?: string;
  search_tab?: 'top' | 'live' | 'media' | 'list';
  since_date?: string;
  until_date?: string;
  min_faves?: number | string;
  exclude_replies?: boolean;
  exclude_retweets?: boolean;
  exclude_videos?: boolean;
  urls?: string[];
  batch_mode?: boolean;
  links_keyword?: string;
  links_keyword_or?: boolean;
  links_langs?: string[];
  links_media_filter?: string;
  links_exclude_replies?: boolean;
  links_exclude_retweets?: boolean;
  output_dir?: string;
  folder_mode?: 'flat' | 'author';
  caption_mode?: 'none' | 'txt' | 'json';
  use_archive?: boolean;
  skip_existing_by_name?: boolean;
  retweets?: 'false' | 'true' | 'original';
  replies?: 'false' | 'true' | 'self';
  quoted?: boolean;
  conversations?: boolean;
  pinned?: boolean;
  filter_ads?: boolean;
  videos?: boolean;
  include?: string;
  size_preset?: string;
  media_type_filter?: 'all' | 'images' | 'videos';
  custom_filter?: string;
  filesize_min?: string;
  filesize_max?: string;
  range_limit?: string;
  range?: string;
  filename_template?: string;
  sync_mtime?: boolean;
  abort_after?: number;
  abort_after_skips?: number;
  no_skip?: boolean;
  windows_filenames?: boolean;
  sleep_request?: string;
  sleep?: string;
  rate_limit?: string;
  ratelimit_strategy?: 'wait' | 'abort';
  simulate?: boolean;
  ai_filter_enabled?: boolean;
  ai_filter_batch_size?: number;
  ai_filter_prefetch_size?: number;
  ai_filter_prompt?: string;
  ai_filter_error_policy?: AiFilterErrorPolicy;
  ai_filter_skip_rejected?: boolean;
  ai_filter_skip_passed?: boolean;
  ai_filter_active_preset_id?: string;
  ai_filter_active_preset_name?: string;
  ai_filter_active_preset_folder?: string;
  ai_filter_skip_rejected_preset_ids?: string[];
  ai_filter_skip_passed_preset_ids?: string[];
  ai_filter_max_images?: number;
  ai_vision_model?: string;
  ai_vision_reasoning_effort?: AiReasoningEffort;
  ai_vision_model_params?: AiModelParams;
  ai_filter_tg_push_enabled?: boolean;
  ai_filter_tg_target_mode?: AiFilterTgTargetMode;
  ai_filter_tg_target_chat_id?: string;
  ai_filter_tg_target_title?: string;
  ai_filter_tg_group_template?: string;
  ai_filter_tg_album_batch?: boolean;
  ai_filter_tg_include_source?: boolean;
  ai_filter_tg_delete_local?: boolean;
}

const SETTINGS_FILE = path.resolve(__dirname, 'user_settings.json');

function maskSecretKey(rawKey: string): string {
  const val = String(rawKey || '').trim();
  if (!val) return '';
  if (val.length <= 8) return '•'.repeat(val.length);
  return `${val.slice(0, 4)}${'•'.repeat(Math.min(12, Math.max(4, val.length - 8)))}${val.slice(-4)}`;
}

function isFakeIpAddress(rawIp: string): boolean {
  const ip = String(rawIp || '').split('%')[0].trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return false;
  const v4Mapped = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = v4Mapped.split('.').map((n) => Number(n));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    return parts[0] === 198 && (parts[1] === 18 || parts[1] === 19);
  }
  return !IS_CLOUD_SANDBOX && /^fc00:/i.test(ip);
}

function isBlockedApiIp(rawIp: string, allowFakeIp = false): boolean {
  const ip = String(rawIp || '').split('%')[0].trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (ip === '::' || ip.startsWith('fe80:') || ip.startsWith('ff')) {
    return true;
  }
  const v4Mapped = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = v4Mapped.split('.').map((n) => Number(n));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a >= 224 && a <= 239) return true; // multicast
    if (!IS_CLOUD_SANDBOX) {
      if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 198 && (b === 18 || b === 19)) return false;
      if (a >= 240) return true;
      return false;
    }
    if (allowFakeIp && a === 198 && (b === 18 || b === 19)) return false;
    if (a === 10 || a === 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 240) return true;
    return false;
  }
  if (!IS_CLOUD_SANDBOX) {
    if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd')) return false;
    return false;
  }
  if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  return false;
}

async function assertSafeGrokApiBase(rawBase: string): Promise<string> {
  const val = normalizeGrokApiBaseSync(rawBase);
  if (!val) return '';
  const parsed = new URL(val);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isBlockedApiIp(host, !IS_CLOUD_SANDBOX)) {
      throw new Error('API 地址不支持内网、本机回环或元数据地址');
    }
    return val;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isBlockedApiIp(rec.address, true)) {
        throw new Error('API 地址解析到保留或元数据地址，已拦截');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('已拦截')) {
      throw err;
    }
    // Allow DNS failures here (e.g. proxy-only environments) as long as hostname is valid.
  }
  return val;
}

function normalizeGrokApiBaseSync(rawBase: string): string {
  let val = String(rawBase || '').trim();
  if (!val) return '';
  if (val.startsWith('-')) {
    throw new Error('API 地址格式无效');
  }
  if (!val.includes('://')) {
    val = `https://${val}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error('API 地址格式无效，示例：https://api.example.com/v1');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('API 地址仅支持 http:// 或 https:// 协议');
  }
  if (parsed.username || parsed.password) {
    throw new Error('API 地址中请勿包含用户名或密码');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host || host === 'metadata.google.internal' || host === 'metadata' || host === '169.254.169.254') {
    throw new Error('API 地址不支持内网、本机回环或元数据地址');
  }
  if (IS_CLOUD_SANDBOX && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local'))) {
    throw new Error('API 地址不支持内网、本机回环或元数据地址');
  }
  if (net.isIP(host) && isBlockedApiIp(host, !IS_CLOUD_SANDBOX)) {
    throw new Error('API 地址不支持内网、本机回环或元数据地址');
  }
  const cleaned = val.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return cleaned;
}

function normalizeGrokModel(rawModel: string): string {
  const val = String(rawModel || '').trim();
  if (!val) return '';
  if (/\s/.test(val) || val.length > 120) {
    throw new Error('模型名称格式无效');
  }
  return val;
}

function normalizeGrokSystemPrompt(rawPrompt: unknown): string {
  const val = String(rawPrompt || '').replace(/\r\n/g, '\n').trim();
  if (!val || val === DEFAULT_GROK_SYSTEM_PROMPT.trim()) return '';
  if (val.length > 12000) {
    throw new Error('翻译系统提示词长度不能超过 12000 字符');
  }
  return val;
}


function normalizeAiModels(rawModels: unknown, fallbackToDefault = true): string[] {
  if (!Array.isArray(rawModels)) {
    return fallbackToDefault ? [...DEFAULT_AI_MODELS] : [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawModels) {
    let cleaned = '';
    try {
      cleaned = normalizeGrokModel(String(item || ''));
    } catch {
      continue;
    }
    if (!cleaned || isRemovedMediaModel(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function flattenAiApiGroups(groups: AiApiGroupEntry[]): AiApiKeyEntry[] {
  const flattened: AiApiKeyEntry[] = [];
  if (!Array.isArray(groups)) return flattened;
  for (const g of groups) {
    const gBase = String(g.api_base || '').trim();
    for (const k of g.keys || []) {
      flattened.push({
        id: String(k.id || `key-${flattened.length + 1}`),
        name: String(k.name || `Key ${flattened.length + 1}`),
        api_base: gBase,
        api_key: String(k.api_key || '').trim(),
        bound_models: Array.isArray(k.bound_models) ? [...k.bound_models] : [],
      });
    }
  }
  return flattened;
}

function normalizeAiApiGroups(
  rawGroups: unknown,
  opts: {
    existingGroups?: AiApiGroupEntry[];
    existingKeys?: AiApiKeyEntry[];
    legacyKeysList?: unknown;
    legacyBase?: string;
    legacyKey?: string;
    legacyModel?: string;
    strict?: boolean;
  } = {},
): AiApiGroupEntry[] {
  const existingKeySecrets = new Map<string, string>();
  if (Array.isArray(opts.existingKeys)) {
    for (const ek of opts.existingKeys) {
      const eid = String(ek?.id || '').trim();
      if (eid) existingKeySecrets.set(eid, String(ek.api_key || '').trim());
    }
  }
  if (Array.isArray(opts.existingGroups)) {
    for (const eg of opts.existingGroups) {
      for (const ek of eg?.keys || []) {
        const eid = String(ek?.id || '').trim();
        const sec = String(ek?.api_key || '').trim();
        if (eid && sec) existingKeySecrets.set(eid, sec);
      }
    }
  }

  const seenGroupIds = new Set<string>();
  const seenKeyIds = new Set<string>();
  // Strict 1-to-N invariant: each model can belong to at most ONE key across all groups.
  const seenBoundModels = new Set<string>();

  const normalizeSingleKey = (rawK: Record<string, unknown>, fallbackIdx: number) => {
    const rawKid = String(rawK.id || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    let keyId = rawKid || `key-${fallbackIdx}`;
    while (seenKeyIds.has(keyId)) {
      keyId = `${keyId}-${fallbackIdx}`;
    }
    seenKeyIds.add(keyId);

    const kName = String(rawK.name || '').trim().slice(0, 40) || `Key ${fallbackIdx}`;
    let apiKey = '';
    if (rawK.clear_api_key) {
      apiKey = '';
    } else if (typeof rawK.api_key === 'string' && rawK.api_key.trim()) {
      apiKey = rawK.api_key.trim();
    } else {
      apiKey = existingKeySecrets.get(keyId) || '';
    }

    const boundModels: string[] = [];
    if (Array.isArray(rawK.bound_models)) {
      for (const bm of rawK.bound_models) {
        let mClean = '';
        try {
          mClean = normalizeGrokModel(String(bm || ''));
        } catch {
          continue;
        }
        if (!mClean || isRemovedMediaModel(mClean)) continue;
        const mLow = mClean.toLowerCase();
        if (seenBoundModels.has(mLow)) continue;
        seenBoundModels.add(mLow);
        boundModels.push(mClean);
      }
    }

    return {
      id: keyId,
      name: kName,
      api_key: apiKey,
      bound_models: boundModels,
    };
  };

  const normalizedGroups: AiApiGroupEntry[] = [];
  if (Array.isArray(rawGroups) && rawGroups.length > 0) {
    for (let gIdx = 0; gIdx < rawGroups.length; gIdx++) {
      const rawG = rawGroups[gIdx] as Record<string, unknown> | null;
      if (!rawG || typeof rawG !== 'object') continue;
      const rawGid = String(rawG.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      let groupId = rawGid || `group-${gIdx + 1}`;
      while (seenGroupIds.has(groupId)) {
        groupId = `${groupId}-${gIdx + 1}`;
      }
      seenGroupIds.add(groupId);

      const gName = String(rawG.name || '').trim().slice(0, 40) || `API 组 ${normalizedGroups.length + 1}`;
      const rawBase = String(rawG.api_base || '').trim();
      let apiBase = '';
      if (opts.strict) {
        apiBase = normalizeGrokApiBaseSync(rawBase);
      } else {
        try {
          apiBase = normalizeGrokApiBaseSync(rawBase);
        } catch {
          apiBase = '';
        }
      }

      const rawKeys = Array.isArray(rawG.keys) ? rawG.keys : [];
      const groupKeys: AiApiGroupEntry['keys'] = [];
      for (let kIdx = 0; kIdx < rawKeys.length; kIdx++) {
        const rawK = rawKeys[kIdx] as Record<string, unknown> | null;
        if (rawK && typeof rawK === 'object') {
          groupKeys.push(normalizeSingleKey(rawK, kIdx + 1));
        }
      }
      if (groupKeys.length === 0) {
        groupKeys.push(normalizeSingleKey({}, 1));
      }

      normalizedGroups.push({
        id: groupId,
        name: gName,
        api_base: apiBase,
        keys: groupKeys,
      });
    }
  }

  if (normalizedGroups.length === 0 && Array.isArray(opts.legacyKeysList) && opts.legacyKeysList.length > 0) {
    const baseToIdx = new Map<string, number>();
    for (const item of opts.legacyKeysList) {
      const rawK = item as Record<string, unknown> | null;
      if (!rawK || typeof rawK !== 'object') continue;
      const rawBase = String(rawK.api_base || '').trim();
      let apiBase = '';
      if (opts.strict) {
        apiBase = normalizeGrokApiBaseSync(rawBase);
      } else {
        try {
          apiBase = normalizeGrokApiBaseSync(rawBase);
        } catch {
          apiBase = '';
        }
      }
      const bKey = apiBase.toLowerCase();
      let gIdx = baseToIdx.get(bKey);
      if (gIdx === undefined) {
        const gNum = normalizedGroups.length + 1;
        let gid = `group-${gNum}`;
        while (seenGroupIds.has(gid)) gid = `${gid}-${gNum}`;
        seenGroupIds.add(gid);
        gIdx = normalizedGroups.length;
        baseToIdx.set(bKey, gIdx);
        normalizedGroups.push({
          id: gid,
          name: `API 组 ${gNum}`,
          api_base: apiBase,
          keys: [],
        });
      }
      const targetGroup = normalizedGroups[gIdx];
      targetGroup.keys.push(normalizeSingleKey(rawK, targetGroup.keys.length + 1));
    }
  }

  if (normalizedGroups.length === 0) {
    let safeBase = '';
    if (opts.legacyBase) {
      try {
        safeBase = normalizeGrokApiBaseSync(opts.legacyBase);
      } catch {
        safeBase = '';
      }
    }
    let safeModel = '';
    if (opts.legacyModel) {
      try {
        safeModel = normalizeGrokModel(opts.legacyModel);
      } catch {
        safeModel = '';
      }
    }
    normalizedGroups.push({
      id: 'group-1',
      name: 'API 组 1',
      api_base: safeBase,
      keys: [
        {
          id: 'key-1',
          name: 'Key 1',
          api_key: String(opts.legacyKey || '').trim(),
          bound_models: safeModel ? [safeModel] : [],
        },
      ],
    });
  }

  return normalizedGroups;
}

function getRuntimeGroups(): AiApiGroupEntry[] {
  if (Array.isArray(userSettings.ai_api_groups) && userSettings.ai_api_groups.length > 0) {
    return userSettings.ai_api_groups;
  }
  return normalizeAiApiGroups(undefined, {
    legacyKeysList: userSettings.ai_api_keys,
    legacyBase: userSettings.grok_api_base,
    legacyKey: userSettings.grok_api_key,
    legacyModel: userSettings.grok_model,
  });
}

function getSanitizedAiApiGroups() {
  const groups = getRuntimeGroups();
  const envKey = String(process.env.GROK_API_KEY || '').trim();
  const totalKeys = groups.reduce((acc, g) => acc + (g.keys?.length || 0), 0);
  const onlyOne = totalKeys === 1;
  return groups.map((grp, gIdx) => ({
    id: grp.id || `group-${gIdx + 1}`,
    name: grp.name || `API 组 ${gIdx + 1}`,
    api_base: grp.api_base || '',
    keys: (grp.keys || []).map((item, kIdx) => {
      const saved = String(item.api_key || '').trim();
      const effective = saved || (onlyOne ? envKey : '');
      return {
        id: item.id || `key-${kIdx + 1}`,
        name: item.name || `Key ${kIdx + 1}`,
        has_api_key: Boolean(effective),
        api_key_masked: maskSecretKey(saved || effective),
        bound_models: Array.isArray(item.bound_models) ? item.bound_models : [],
      };
    }),
  }));
}

function getSanitizedAiApiKeys() {
  const out: Array<{
    id: string;
    name: string;
    api_base: string;
    has_api_key: boolean;
    api_key_masked: string;
    bound_models: string[];
  }> = [];
  for (const grp of getSanitizedAiApiGroups()) {
    const gBase = grp.api_base || '';
    for (const k of grp.keys) {
      out.push({ ...k, api_base: gBase });
    }
  }
  return out;
}

function pickPrimaryPair(groups: AiApiGroupEntry[], modelName = ''): { apiBase: string; apiKey: string } {
  const mLow = modelName.trim().toLowerCase();
  if (mLow) {
    for (const grp of groups) {
      for (const k of grp.keys || []) {
        if ((k.bound_models || []).some((m) => m.trim().toLowerCase() === mLow)) {
          return { apiBase: grp.api_base || '', apiKey: k.api_key || '' };
        }
      }
    }
  }
  for (const grp of groups) {
    for (const k of grp.keys || []) {
      return { apiBase: grp.api_base || '', apiKey: k.api_key || '' };
    }
  }
  return { apiBase: '', apiKey: '' };
}

function loadLocalUserSettings(): UserSettings {
  const defaultGroups = normalizeAiApiGroups(undefined);
  const defaults: UserSettings = {
    auth_token: '',
    proxy: '',
    proxy_mode: 'auto',
    grok_api_base: '',
    grok_api_key: '',
    grok_model: '',
    ai_vision_model: '',
    ai_vision_reasoning_effort: 'auto',
    ai_vision_model_params: { ...DEFAULT_AI_MODEL_PARAMS },
    grok_use_proxy: false,
    ...DEFAULT_AI_MODEL_PARAMS,
    ...DEFAULT_AI_FILTER_SETTINGS,
    grok_system_prompt: '',
    ai_models: [...DEFAULT_AI_MODELS],
    ai_api_groups: defaultGroups,
    ai_api_keys: flattenAiApiGroups(defaultGroups),
  };
  if (!IS_CLOUD_SANDBOX && fs.existsSync(SETTINGS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8')) as Partial<UserSettings>;
      const rawMode = String(parsed.proxy_mode || '').trim().toLowerCase();
      let apiBase = '';
      try {
        apiBase = normalizeGrokApiBaseSync(String(parsed.grok_api_base || ''));
      } catch {
        apiBase = '';
      }
      let model = '';
      try {
        model = normalizeGrokModel(String(parsed.grok_model || ''));
      } catch {
        model = '';
      }
      let visionModel = '';
      try {
        visionModel = normalizeGrokModel(String(parsed.ai_vision_model || ''));
      } catch {
        visionModel = '';
      }
      const legacyVisionEffort = normalizeAiVisionReasoningEffort(parsed.ai_vision_reasoning_effort);
      const rawVisionParams =
        parsed.ai_vision_model_params && typeof parsed.ai_vision_model_params === 'object'
          ? parsed.ai_vision_model_params
          : undefined;
      const visionModelParams = normalizeAiModelParams(
        rawVisionParams || {},
        { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: legacyVisionEffort },
        false,
      );
      const visionEffort = visionModelParams.grok_reasoning_effort;
      let systemPrompt = '';
      try {
        systemPrompt = normalizeGrokSystemPrompt(parsed.grok_system_prompt || '');
      } catch {
        systemPrompt = '';
      }
      const legacyKey = String(parsed.grok_api_key || '').trim();
      const aiModels = Array.isArray(parsed.ai_models)
        ? normalizeAiModels(parsed.ai_models, false)
        : [...DEFAULT_AI_MODELS];
      const aiApiGroups = normalizeAiApiGroups(parsed.ai_api_groups, {
        legacyKeysList: parsed.ai_api_keys,
        legacyBase: apiBase,
        legacyKey,
        legacyModel: model,
      });
      const aiApiKeys = flattenAiApiGroups(aiApiGroups);
      const primary = pickPrimaryPair(aiApiGroups, model);
      const modelParams = normalizeAiModelParams(parsed, DEFAULT_AI_MODEL_PARAMS, false);
      const aiFilterParams = normalizeAiFilterSettings(parsed, DEFAULT_AI_FILTER_SETTINGS);
      return {
        auth_token: String(parsed.auth_token || '').trim(),
        proxy: String(parsed.proxy || '').trim(),
        proxy_mode: rawMode === 'manual' ? 'manual' : 'auto',
        grok_api_base: primary.apiBase || apiBase,
        grok_api_key: primary.apiKey || legacyKey,
        grok_model: model,
        ai_vision_model: visionModel,
        ai_vision_reasoning_effort: visionEffort,
        ai_vision_model_params: visionModelParams,
        grok_use_proxy: Boolean(parsed.grok_use_proxy),
        ...modelParams,
        ...aiFilterParams,
        grok_system_prompt: systemPrompt,
        ai_models: aiModels,
        ai_api_groups: aiApiGroups,
        ai_api_keys: aiApiKeys,
      };
    } catch {
      // ignore malformed settings file
    }
  }
  return defaults;
}

function saveLocalUserSettings(next: UserSettings): void {
  if (IS_CLOUD_SANDBOX) return;
  try {
    let apiBase = '';
    try {
      apiBase = normalizeGrokApiBaseSync(next.grok_api_base);
    } catch {
      apiBase = '';
    }
    let model = '';
    try {
      model = normalizeGrokModel(next.grok_model);
    } catch {
      model = '';
    }
    let visionModel = '';
    try {
      visionModel = normalizeGrokModel(next.ai_vision_model);
    } catch {
      visionModel = '';
    }
    const legacyVisionEffort = normalizeAiVisionReasoningEffort(next.ai_vision_reasoning_effort);
    const visionModelParams = normalizeAiModelParams(
      next.ai_vision_model_params && typeof next.ai_vision_model_params === 'object'
        ? next.ai_vision_model_params
        : {},
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: legacyVisionEffort },
      false,
    );
    const visionEffort = visionModelParams.grok_reasoning_effort;
    let systemPrompt = '';
    try {
      systemPrompt = normalizeGrokSystemPrompt(next.grok_system_prompt);
    } catch {
      systemPrompt = '';
    }
    const aiModels = Array.isArray(next.ai_models)
      ? normalizeAiModels(next.ai_models, false)
      : [...DEFAULT_AI_MODELS];
    const hasStructured = Array.isArray(next.ai_api_groups) || Array.isArray(next.ai_api_keys);
    const aiApiGroups = normalizeAiApiGroups(next.ai_api_groups, {
      legacyKeysList: next.ai_api_keys,
      legacyBase: apiBase,
      legacyKey: next.grok_api_key,
      legacyModel: model,
    });
    const aiApiKeys = flattenAiApiGroups(aiApiGroups);
    const primary = pickPrimaryPair(aiApiGroups, model);
    const syncedBase = hasStructured ? primary.apiBase : apiBase || primary.apiBase;
    const syncedKey = hasStructured
      ? primary.apiKey
      : String(next.grok_api_key || '').trim() || primary.apiKey;
    const modelParams = normalizeAiModelParams(next, DEFAULT_AI_MODEL_PARAMS, false);
    const aiFilterParams = normalizeAiFilterSettings(next, DEFAULT_AI_FILTER_SETTINGS);
    const payload: UserSettings = {
      auth_token: String(next.auth_token || '').trim(),
      proxy: String(next.proxy || '').trim(),
      proxy_mode: next.proxy_mode === 'manual' ? 'manual' : 'auto',
      grok_api_base: syncedBase,
      grok_api_key: syncedKey,
      grok_model: model,
      ai_vision_model: visionModel,
      ai_vision_reasoning_effort: visionEffort,
      ai_vision_model_params: visionModelParams,
      grok_use_proxy: Boolean(next.grok_use_proxy),
      ...modelParams,
      ...aiFilterParams,
      grok_system_prompt: systemPrompt,
      ai_models: aiModels,
      ai_api_groups: aiApiGroups,
      ai_api_keys: aiApiKeys,
    };
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  } catch {
    // ignore write error
  }
}

function getEffectiveGrokConfig(targetModel = '') {
  const model = String(targetModel || userSettings.grok_model || '').trim();
  const useProxy = Boolean(userSettings.grok_use_proxy);
  const envKey = String(process.env.GROK_API_KEY || '').trim();

  const groups = getRuntimeGroups();
  const totalKeys = groups.reduce((acc, g) => acc + (g.keys?.length || 0), 0);

  let matchedGroup: AiApiGroupEntry | null = null;
  let matchedKey: AiApiGroupEntry['keys'][number] | null = null;
  const modelLow = model.toLowerCase();
  if (modelLow) {
    for (const grp of groups) {
      for (const slot of grp.keys || []) {
        if ((slot.bound_models || []).some((m) => m.trim().toLowerCase() === modelLow)) {
          matchedGroup = grp;
          matchedKey = slot;
          break;
        }
      }
      if (matchedKey) break;
    }
  }

  let unboundMultiKey = false;
  if (!matchedKey) {
    if (totalKeys === 1 && groups[0]?.keys?.[0]) {
      matchedGroup = groups[0];
      matchedKey = groups[0].keys[0];
    } else if (modelLow) {
      unboundMultiKey = true;
    }
  }

  let rawBase = String(matchedGroup?.api_base || '').trim();
  if (!rawBase && totalKeys === 1 && !unboundMultiKey) {
    rawBase = String(userSettings.grok_api_base || '').trim();
  }
  let apiBase = '';
  try {
    apiBase = normalizeGrokApiBaseSync(rawBase);
  } catch {
    apiBase = '';
  }

  let savedKey = String(matchedKey?.api_key || '').trim();
  if (!savedKey && totalKeys === 1 && !unboundMultiKey) {
    savedKey = String(userSettings.grok_api_key || '').trim() || envKey;
  }
  const anyKeyConfigured =
    groups.some((grp) => (grp.keys || []).some((k) => Boolean(String(k.api_key || '').trim()))) ||
    Boolean(String(userSettings.grok_api_key || '').trim() || envKey);

  const systemPrompt = String(userSettings.grok_system_prompt || '').trim() || DEFAULT_GROK_SYSTEM_PROMPT;
  const modelParams = normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false);
  const visionModelParams = normalizeAiModelParams(
    userSettings.ai_vision_model_params && typeof userSettings.ai_vision_model_params === 'object'
      ? userSettings.ai_vision_model_params
      : {},
    {
      ...DEFAULT_AI_MODEL_PARAMS,
      grok_reasoning_effort: normalizeAiVisionReasoningEffort(userSettings.ai_vision_reasoning_effort),
    },
    false,
  );

  return {
    apiBase,
    apiKey: savedKey,
    model,
    useProxy,
    temperature: modelParams.grok_temperature,
    modelParams,
    visionModelParams,
    systemPrompt,
    groupId: matchedGroup?.id || '',
    groupName: matchedGroup?.name || 'API 组 1',
    keyId: matchedKey?.id || '',
    keyName: matchedKey?.name || 'Key 1',
    unboundMultiKey,
    totalKeys,
    anyKeyConfigured,
  };
}

interface AiVisionModelCatalogItem {
  model: string;
  available: boolean;
  bound: boolean;
  group_name?: string;
  key_name?: string;
  reason?: string;
}

function getAiModelCatalogStatus(): AiVisionModelCatalogItem[] {
  const groups = getRuntimeGroups();

  const boundLookup = new Map<string, { grp: AiApiGroupEntry; slot: AiApiGroupEntry['keys'][number] }>();
  const orderedModels: string[] = [];
  const seenLow = new Set<string>();

  for (const grp of groups) {
    for (const slot of grp.keys || []) {
      for (const rawM of slot.bound_models || []) {
        const m = String(rawM || '').trim();
        if (!m || isRemovedMediaModel(m)) continue;
        const low = m.toLowerCase();
        if (!boundLookup.has(low)) {
          boundLookup.set(low, { grp, slot });
        }
        if (!seenLow.has(low)) {
          seenLow.add(low);
          orderedModels.push(m);
        }
      }
    }
  }

  const boundAvailable: AiVisionModelCatalogItem[] = [];
  const boundUnavailable: AiVisionModelCatalogItem[] = [];

  for (const m of orderedModels) {
    const pair = boundLookup.get(m.toLowerCase());
    if (!pair) continue;
    const gBase = String(pair.grp.api_base || '').trim();
    const kVal = String(pair.slot.api_key || '').trim();
    const gName = String(pair.grp.name || 'API 组').trim();
    const kName = String(pair.slot.name || 'Key').trim();
    if (gBase && kVal) {
      boundAvailable.push({
        model: m,
        available: true,
        bound: true,
        group_name: gName,
        key_name: kName,
      });
    } else {
      boundUnavailable.push({
        model: m,
        available: false,
        bound: true,
        group_name: gName,
        key_name: kName,
        reason: !gBase ? '未填 Base URL' : '未填 Key',
      });
    }
  }

  return [...boundAvailable, ...boundUnavailable];
}

let userSettings: UserSettings = loadLocalUserSettings();

const proxySyncState = {
  auto_synced: false,
  last_sync_at: '',
  detail: '',
  socks_proxy: '',
};

const xBrowserState = {
  mode: 'dual_tabs' as 'split_windows' | 'dual_tabs',
  token_synced: false,
  last_sync_at: '',
  last_x_url: 'https://x.com',
};

function normalizeProxyUrl(proxy: string): string {
  const value = (proxy || '').trim();
  if (!value) return '';
  if (value.startsWith('-')) {
    throw new Error('代理地址格式无效');
  }
  const normalized = value.includes('://') ? value : `http://${value}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('代理地址格式无效，示例：http://127.0.0.1:7890');
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:', 'socks4a:'].includes(parsed.protocol.toLowerCase())) {
    throw new Error('代理仅支持 http / https / socks4 / socks4a / socks5 / socks5h 协议');
  }
  return normalized;
}

function isLoopbackHost(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0';
}

function isLoopbackProxyUrl(proxyUrl: string): boolean {
  const raw = String(proxyUrl || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw.includes('://') ? raw : `http://${raw}`);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

function getEffectiveRuntimeProxy(rawProxy = userSettings.proxy): string {
  const clean = String(rawProxy || '').trim();
  if (!clean) return '';
  if (IS_CLOUD_SANDBOX && isLoopbackProxyUrl(clean)) {
    return '';
  }
  return clean;
}

function upgradeSocksRemoteDns(proxyUrl: string): string {
  const clean = String(proxyUrl || '').trim();
  if (/^socks5:\/\//i.test(clean)) return `socks5h://${clean.slice(9)}`;
  if (/^socks4:\/\//i.test(clean)) return `socks4a://${clean.slice(9)}`;
  return clean;
}

const PAIRED_PORT_OFFSETS = new Map<string, [string, number]>([
  ['http:10809', ['socks5', 10808]],
  ['socks5:10808', ['http', 10809]],
  ['http:7890', ['socks5', 7891]],
  ['socks5:7891', ['http', 7890]],
  ['http:2081', ['socks5', 2080]],
  ['socks5:2080', ['http', 2081]],
  ['http:7897', ['socks5', 7897]],
  ['socks5:7897', ['http', 7897]],
]);

function getPairedProxyCandidates(proxyUrl: string, opts: { includeSocks5h?: boolean } = {}): string[] {
  const includeSocks5h = opts.includeSocks5h ?? true;
  let clean = '';
  try {
    clean = proxyUrl ? normalizeProxyUrl(proxyUrl) : '';
  } catch {
    return [];
  }
  if (!clean) return [];

  const out: string[] = [];
  const add = (u: string) => {
    const val = String(u || '').trim();
    if (val && !out.includes(val)) out.push(val);
  };

  add(clean);
  try {
    const parsed = new URL(clean);
    const scheme = parsed.protocol.replace(':', '').toLowerCase();
    const host = parsed.hostname.trim();
    const port = Number(parsed.port || 0) || (scheme.startsWith('socks') ? 1080 : scheme === 'https' ? 443 : 80);
    const authPrefix = parsed.username
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
      : '';
    const hostFmt = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    if (includeSocks5h && scheme === 'socks5') {
      add(`socks5h://${authPrefix}${hostFmt}:${port}`);
    }
    const pairedWinSocks = String(proxySyncState.socks_proxy || '').trim();
    if (pairedWinSocks) {
      add(pairedWinSocks);
      if (includeSocks5h && /^socks5:\/\//i.test(pairedWinSocks)) {
        add(upgradeSocksRemoteDns(pairedWinSocks));
      }
    }
    if (!IS_CLOUD_SANDBOX && isLoopbackHost(host)) {
      const baseScheme = scheme.startsWith('socks5') ? 'socks5' : scheme === 'http' || scheme === 'https' ? 'http' : scheme;
      const mapped = PAIRED_PORT_OFFSETS.get(`${baseScheme}:${port}`);
      if (mapped) {
        const [mScheme, mPort] = mapped;
        add(`${mScheme}://${authPrefix}${hostFmt}:${mPort}`);
        if (includeSocks5h && mScheme === 'socks5') {
          add(`socks5h://${authPrefix}${hostFmt}:${mPort}`);
        }
      }
      if (scheme === 'http' || scheme === 'https') {
        add(`socks5://${authPrefix}${hostFmt}:${port}`);
        if (includeSocks5h) add(`socks5h://${authPrefix}${hostFmt}:${port}`);
      } else if (scheme.startsWith('socks')) {
        add(`http://${authPrefix}${hostFmt}:${port}`);
      }
    }
  } catch {
    // keep normalized clean url only
  }
  return out;
}

function buildProxyRouteCandidates(proxyUrl: string, preferProxy = true, includeSocks5h = true): string[] {
  const paired = proxyUrl ? getPairedProxyCandidates(proxyUrl, { includeSocks5h }) : [];
  if (paired.length === 0) return [''];
  return preferProxy ? [...paired, ''] : ['', ...paired];
}

interface SystemProxyProbeResult {
  enabled: boolean;
  proxy: string;
  socksProxy: string;
  detail: string;
}

function parseWindowsProxyEndpoints(rawServer: string): { primary: string; socksProxy: string } {
  const raw = (rawServer || '').trim();
  if (!raw) return { primary: '', socksProxy: '' };
  if (raw.includes('=')) {
    const parts = new Map<string, string>();
    for (const item of raw.split(';')) {
      const eqIdx = item.indexOf('=');
      if (eqIdx === -1) continue;
      const key = item.slice(0, eqIdx).trim().toLowerCase();
      const val = item.slice(eqIdx + 1).trim();
      if (key && val) parts.set(key, val);
    }
    const normVal = (k: string, v: string): string => {
      if (!v) return '';
      let target = v;
      if (!target.includes('://') && k.startsWith('socks')) {
        const scheme = k === 'socks4a' ? 'socks4a' : k === 'socks4' ? 'socks4' : k === 'socks5h' ? 'socks5h' : 'socks5';
        target = `${scheme}://${target}`;
      }
      try {
        return normalizeProxyUrl(target);
      } catch {
        return '';
      }
    };
    let primary = '';
    for (const pref of ['https', 'http']) {
      if (parts.has(pref)) {
        primary = normVal(pref, parts.get(pref) || '');
        if (primary) break;
      }
    }
    let socksProxy = '';
    for (const sp of ['socks5', 'socks5h', 'socks', 'socks4', 'socks4a']) {
      if (parts.has(sp)) {
        socksProxy = normVal(sp, parts.get(sp) || '');
        if (socksProxy) break;
      }
    }
    if (!primary) primary = socksProxy;
    if (!primary && parts.size > 0) {
      const first = parts.entries().next().value as [string, string];
      primary = normVal(first[0], first[1]);
    }
    return { primary, socksProxy };
  }
  try {
    const single = normalizeProxyUrl(raw);
    return { primary: single, socksProxy: single.toLowerCase().startsWith('socks') ? single : '' };
  } catch {
    return { primary: '', socksProxy: '' };
  }
}

let systemProxyCache: { checkedAt: number; result: SystemProxyProbeResult } | null = null;

function readSystemProxy(force = false): SystemProxyProbeResult {
  const now = Date.now();
  if (!force && systemProxyCache && now - systemProxyCache.checkedAt < 5000) {
    return systemProxyCache.result;
  }

  let result: SystemProxyProbeResult | null = null;
  if (process.platform === 'win32') {
    try {
      const regOut = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      const enabledMatch = regOut.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i);
      const serverMatch = regOut.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
      if (enabledMatch && parseInt(enabledMatch[1], 16) === 1 && serverMatch) {
        const { primary, socksProxy } = parseWindowsProxyEndpoints(serverMatch[1]);
        if (primary) {
          const splitNote = socksProxy && socksProxy !== primary ? `（SOCKS: ${socksProxy}）` : '';
          result = {
            enabled: true,
            proxy: primary,
            socksProxy,
            detail: `已读取 Windows 系统代理: ${primary}${splitNote}`,
          };
        }
      }
      if (!result) {
        result = { enabled: false, proxy: '', socksProxy: '', detail: 'Windows 系统代理当前未开启' };
      }
    } catch {
      // fall through to env vars
    }
  }

  if (!result) {
    const envProxy =
      process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
    if (envProxy.trim()) {
      try {
        const normalized = normalizeProxyUrl(envProxy);
        result = {
          enabled: true,
          proxy: normalized,
          socksProxy: normalized.toLowerCase().startsWith('socks') ? normalized : '',
          detail: `已读取环境代理: ${normalized}`,
        };
      } catch {
        // ignore invalid env proxy
      }
    }
  }

  if (!result) {
    result = {
      enabled: false,
      proxy: '',
      socksProxy: '',
      detail: '未检测到开启的系统代理，请手动填写（如 http://127.0.0.1:7890）',
    };
  }

  systemProxyCache = { checkedAt: now, result };
  return result;
}

function autoSyncSystemProxy(opts: { forceProbe?: boolean; forceEnableAuto?: boolean } = {}): {
  enabled: boolean;
  synced: boolean;
  proxy: string;
  detail: string;
} {
  const { forceProbe = false, forceEnableAuto = false } = opts;
  if (forceEnableAuto) {
    userSettings = { ...userSettings, proxy_mode: 'auto' };
  }

  if (userSettings.proxy_mode === 'manual') {
    proxySyncState.auto_synced = false;
    proxySyncState.socks_proxy = '';
    proxySyncState.detail = '当前使用手动设置的代理地址';
    return {
      enabled: false,
      synced: false,
      proxy: userSettings.proxy,
      detail: proxySyncState.detail,
    };
  }

  const detected = readSystemProxy(forceProbe || forceEnableAuto);
  if (detected.enabled && detected.proxy) {
    const changed = userSettings.proxy !== detected.proxy || userSettings.proxy_mode !== 'auto';
    userSettings = {
      ...userSettings,
      proxy: detected.proxy,
      proxy_mode: 'auto',
    };
    proxySyncState.socks_proxy = detected.socksProxy || '';
    if (changed || forceEnableAuto) {
      saveLocalUserSettings(userSettings);
    }
    proxySyncState.auto_synced = true;
    if (changed || !proxySyncState.last_sync_at) {
      proxySyncState.last_sync_at = formatTimeNow();
    }
    proxySyncState.detail = detected.detail;
    return {
      enabled: true,
      synced: true,
      proxy: detected.proxy,
      detail: detected.detail,
    };
  }

  const hadProxy = Boolean(userSettings.proxy || proxySyncState.socks_proxy);
  userSettings = {
    ...userSettings,
    proxy: '',
  };
  proxySyncState.socks_proxy = '';
  if (hadProxy || forceEnableAuto) {
    saveLocalUserSettings(userSettings);
  }
  proxySyncState.auto_synced = false;
  proxySyncState.detail = detected.detail;
  return {
    enabled: false,
    synced: false,
    proxy: '',
    detail: detected.detail,
  };
}

autoSyncSystemProxy({ forceProbe: true });

function validateXUrl(rawUrl: string): string {
  const cleaned = (rawUrl || '').trim();
  if (!cleaned) return 'https://x.com';
  if (cleaned.startsWith('-')) {
    throw new Error('链接格式无效');
  }
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('仅支持 http:// 或 https:// 链接');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 链接');
  }
  return cleaned;
}

function findGalleryDlBinary(): string | null {
  const candidates = [
    path.join(__dirname, 'gallery-dl.exe'),
    path.join(__dirname, 'gallery-dl'),
    '/usr/local/bin/gallery-dl',
    '/usr/bin/gallery-dl',
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  if (!IS_CLOUD_SANDBOX) {
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const out = execFileSync(cmd, [process.platform === 'win32' ? 'gallery-dl.exe' : 'gallery-dl'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const firstLine = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (firstLine && fs.existsSync(firstLine)) {
        return firstLine;
      }
    } catch {
      // not found in PATH
    }
  }
  return null;
}

function buildSearchUrl(payload: RunTaskPayload): string {
  const parts: string[] = [];
  if (payload.keyword?.trim()) {
    parts.push(payload.keyword.trim().replace(/([^\s("])#/g, '$1 #'));
  }
  if (payload.author?.trim()) {
    const authorClean = payload.author.trim().replace(/^@+/, '');
    if (authorClean) parts.push(`from:${authorClean}`);
  }
  const langClauses = (payload.langs || []).map((x) => x.trim()).filter(Boolean);
  if (langClauses.length === 1) {
    parts.push(langClauses[0]);
  } else if (langClauses.length > 1) {
    parts.push(`(${langClauses.join(' OR ')})`);
  } else if (payload.lang?.trim()) {
    parts.push(payload.lang.trim());
  }
  const mediaFilter = (payload.media_filter || '').trim();
  if (mediaFilter) parts.push(mediaFilter);
  if (mediaFilter === 'filter:images' && payload.exclude_videos) parts.push('-filter:videos');
  const sinceDate = String(payload.since_date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(sinceDate) && !/\bsince:/i.test(payload.keyword || '')) {
    parts.push(`since:${sinceDate}`);
  }
  const untilDate = String(payload.until_date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(untilDate) && !/\buntil:/i.test(payload.keyword || '')) {
    parts.push(`until:${untilDate}`);
  }
  const minFaves = Number(payload.min_faves || 0);
  if (Number.isInteger(minFaves) && minFaves > 0 && !/\bmin_faves:/i.test(payload.keyword || '')) {
    parts.push(`min_faves:${minFaves}`);
  }
  const excludeReplies = payload.exclude_replies ?? (payload.replies ? payload.replies === 'false' : true);
  const excludeRetweets = payload.exclude_retweets ?? (payload.retweets ? payload.retweets === 'false' : true);
  if (excludeReplies) parts.push('-filter:replies');
  if (excludeRetweets) parts.push('-filter:nativeretweets');

  const query = parts.join(' ').trim();
  if (!query) {
    throw new Error('请至少填写一个搜索关键词、标签或作者用户名');
  }
  const rawTab = String(payload.search_tab || 'top').trim().toLowerCase();
  const searchTab = rawTab === 'top' || rawTab === 'live' || rawTab === 'media' || rawTab === 'list' ? rawTab : 'top';
  return `https://x.com/search?q=${encodeURIComponent(query)}&f=${searchTab}`;
}

function resolveTargetUrls(payload: RunTaskPayload): string[] {
  if ((payload.mode || 'search') === 'search') {
    return [buildSearchUrl(payload)];
  }
  const cleaned = (payload.urls || []).map((u) => u.trim()).filter(Boolean);
  if (cleaned.length === 0) {
    throw new Error('请至少粘贴一条 X 链接');
  }
  return cleaned.map((raw) => validateXUrl(raw));
}

function parseTriState(value: string | undefined): boolean | string {
  if (value === 'true') return true;
  if (value === 'false' || !value) return false;
  return value;
}

const IMAGE_EXTENSIONS_FILTER = "('jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'jfif', 'bmp', 'heic')";
const VIDEO_EXTENSIONS_FILTER = "('mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv', 'm3u8', 'mpd', 'gifv', '3gp', 'ogv')";

function resolveEffectiveMediaMode(payload: RunTaskPayload): { imagesOnly: boolean; videosOnly: boolean } {
  const isLinks = payload.mode === 'links';
  const tabMedia = String(isLinks ? payload.links_media_filter || '' : payload.media_filter || '').trim();
  const advMedia = String(payload.media_type_filter || 'all').trim();
  const videosChecked = payload.videos ?? true;

  if (tabMedia === 'filter:images') {
    return { imagesOnly: true, videosOnly: false };
  }
  if (tabMedia === 'filter:videos') {
    if (advMedia === 'images') {
      return { imagesOnly: true, videosOnly: false };
    }
    return { imagesOnly: false, videosOnly: true };
  }

  if (advMedia === 'images' || (!videosChecked && advMedia !== 'videos')) {
    return { imagesOnly: true, videosOnly: false };
  }
  if (advMedia === 'videos') {
    return { imagesOnly: false, videosOnly: true };
  }
  return { imagesOnly: false, videosOnly: false };
}

function buildGalleryDlFilterExpr(
  payload: RunTaskPayload,
  dedup?: { xPairKeys: Set<string>; xTweetIds: Set<string> },
): string {
  const clauses: string[] = [];
  const { imagesOnly, videosOnly } = resolveEffectiveMediaMode(payload);
  if (imagesOnly) {
    clauses.push(`((extension or '').lower() in ${IMAGE_EXTENSIONS_FILTER})`);
  } else if (videosOnly) {
    clauses.push(`((extension or '').lower() in ${VIDEO_EXTENSIONS_FILTER})`);
  }
  if (payload.mode === 'links') {
    const lkw = (payload.links_keyword || '').trim();
    if (lkw) {
      const lkwDefaultLogic: 'and' | 'or' =
        typeof payload.links_keyword_or === 'boolean'
          ? payload.links_keyword_or
            ? 'or'
            : 'and'
          : /\bOR\b/i.test(lkw)
            ? 'or'
            : 'and';
      const lkwAst = parseBooleanQueryAst(lkw, lkwDefaultLogic);
      const lkwExpr = compileGalleryDlContentExpr(lkwAst);
      if (lkwExpr) {
        clauses.push(lkwExpr);
      }
    }
    const llangs = (payload.links_langs || [])
      .map((x) => x.replace(/^lang:/i, '').trim().toLowerCase())
      .filter(Boolean);
    if (llangs.length > 0) {
      const tupleBody = llangs.map((x) => JSON.stringify(x)).join(', ');
      clauses.push(llangs.length === 1 ? `((lang or '').lower() in (${tupleBody},))` : `((lang or '').lower() in (${tupleBody}))`);
    }
  }
  if (dedup && !payload.no_skip) {
    if (dedup.xPairKeys.size > 0) {
      const pairLiterals = [...dedup.xPairKeys].map((k) => JSON.stringify(k)).join(', ');
      clauses.push(`((str(tweet_id) + '_' + str(num)) not in {${pairLiterals}})`);
    }
    if (dedup.xTweetIds.size > 0) {
      const idLiterals = [...dedup.xTweetIds].map((k) => JSON.stringify(k)).join(', ');
      clauses.push(`(str(tweet_id) not in {${idLiterals}})`);
    }
  }
  const custom = (payload.custom_filter || '').replace(/[\r\n\x00]+/g, ' ').trim();
  if (custom) {
    clauses.push(`(${custom})`);
  }
  return clauses.join(' and ');
}

function buildTwitterConfig(
  payload: RunTaskPayload,
  settings: UserSettings,
  dedup?: { xPairKeys: Set<string>; xTweetIds: Set<string> },
): Record<string, unknown> {
  const rawSizes = (payload.size_preset || DEFAULT_SIZES.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const sizes = rawSizes.length ? rawSizes : [...DEFAULT_SIZES];

  const isLinks = payload.mode === 'links';
  const { imagesOnly, videosOnly } = resolveEffectiveMediaMode(payload);
  const retweetsVal = isLinks
    ? payload.links_exclude_retweets
      ? false
      : payload.retweets === 'true' || payload.retweets === 'original'
        ? parseTriState(payload.retweets)
        : true
    : parseTriState(payload.retweets);

  const repliesVal = isLinks
    ? payload.links_exclude_replies
      ? false
      : payload.replies === 'true' || payload.replies === 'self'
        ? parseTriState(payload.replies)
        : true
    : parseTriState(payload.replies);

  const twitterCfg: Record<string, unknown> = {
    retweets: retweetsVal,
    replies: repliesVal,
    quoted: Boolean(payload.quoted),
    conversations: Boolean(payload.conversations),
    pinned: Boolean(payload.pinned),
    ads: !(payload.filter_ads ?? true),
    videos: imagesOnly ? false : (videosOnly ? true : (payload.videos ?? true)),
    size: sizes,
    ratelimit: payload.ratelimit_strategy || 'wait',
    filename: payload.filename_template?.trim() || '{tweet_id}_{num}.{extension}',
  };

  const combinedFilter = buildGalleryDlFilterExpr(payload, dedup);
  if (combinedFilter) {
    twitterCfg.filter = combinedFilter;
  }

  if (payload.include && payload.include !== 'default') {
    twitterCfg.include = payload.include;
  }
  if (settings.auth_token.trim()) {
    twitterCfg.cookies = { auth_token: settings.auth_token.trim() };
  }

  const postprocessors: Array<Record<string, unknown>> = [];
  if ((payload.caption_mode || 'txt') === 'txt') {
    postprocessors.push({
      name: 'metadata',
      event: 'post',
      mode: 'custom',
      filename: '{tweet_id}.txt',
      'content-format':
        '作者: @{author[name]}\n时间: {date}\n链接: https://x.com/{author[name]}/status/{tweet_id}\n\n{content}',
    });
  }
  if (payload.sync_mtime ?? true) {
    postprocessors.push({ name: 'mtime', event: 'post' });
  }
  if (postprocessors.length > 0) {
    twitterCfg.postprocessors = postprocessors;
  }

  return { extractor: { twitter: twitterCfg } };
}

function safeSimpleToken(val: string | undefined, pattern: RegExp): string {
  const cleaned = (val || '').trim();
  if (!cleaned || cleaned.startsWith('-') || !pattern.test(cleaned)) return '';
  return cleaned;
}

function buildCliPreview(
  exePath: string,
  payload: RunTaskPayload,
  settings: UserSettings,
  urls: string[],
  outputDir: string,
): string[] {
  const args: string[] = [exePath, '-c', 'runtime_config.json'];
  if ((payload.folder_mode || 'flat') === 'flat') {
    args.push('-D', outputDir);
  } else {
    args.push('-d', outputDir);
  }
  if (settings.proxy.trim()) {
    args.push('--proxy', normalizeProxyUrl(settings.proxy));
  }
  const abortAfter = Number(payload.abort_after || payload.abort_after_skips || 0);
  if (Number.isInteger(abortAfter) && abortAfter > 0 && abortAfter <= 100000) {
    args.push('-A', String(abortAfter));
  }
  if (payload.no_skip) args.push('--no-skip');
  if (payload.windows_filenames ?? true) args.push('--windows-filenames');
  const minSize = safeSimpleToken(payload.filesize_min, /^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$/);
  const maxSize = safeSimpleToken(payload.filesize_max, /^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$/);
  const rangeLimit = safeSimpleToken(payload.range_limit || payload.range, /^[0-9]+(?:-[0-9]+)?$/);
  const sleepReq = safeSimpleToken(payload.sleep_request, /^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$/);
  const sleepDl = safeSimpleToken(payload.sleep, /^[0-9]+(?:\.[0-9]+)?(?:-[0-9]+(?:\.[0-9]+)?)?$/);
  const rateLimit = safeSimpleToken(payload.rate_limit, /^[0-9]+(?:\.[0-9]+)?[kKmMgG]?$/);

  if (minSize) args.push('--filesize-min', minSize);
  if (maxSize) args.push('--filesize-max', maxSize);
  if (rangeLimit) args.push('--range', rangeLimit);
  if (sleepReq) args.push('--sleep-request', sleepReq);
  if (sleepDl) args.push('--sleep', sleepDl);
  if (rateLimit) args.push('-r', rateLimit);
  if (payload.caption_mode === 'json') args.push('--write-metadata');
  if (payload.simulate) args.push('-s');
  if (payload.batch_mode || urls.length > 1) {
    args.push('-i', 'runtime_urls.txt');
  } else {
    args.push(...urls);
  }
  return args;
}

const taskManager = new TaskManager();

const SAMPLE_SIM_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface ResolvedAiPresetContext {
  activePresetId: string;
  activePresetName: string;
  presetFolderName: string;
  presetDir: string;
  skipPassedPresetIds: string[];
  skipRejectedPresetIds: string[];
  aiCfg: AiFilterSettings;
}

function resolveAiPresetContext(
  payload: Partial<RunTaskPayload>,
  resolvedDir: string,
  settings: UserSettings,
): ResolvedAiPresetContext {
  const settingsAi = normalizeAiFilterSettings(settings, DEFAULT_AI_FILTER_SETTINGS);
  const aiCfg = normalizeAiFilterSettings(payload as Partial<Record<string, unknown>>, settingsAi);
  const presets = aiCfg.ai_filter_prompt_presets;

  const rawPresetId = String(payload.ai_filter_active_preset_id || aiCfg.ai_filter_active_preset_id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const matchedPreset = presets.find((p) => p.id === rawPresetId) || presets[0] || null;
  const activePresetId = (matchedPreset?.id || rawPresetId || LEGACY_ARCHIVE_PRESET_ID).trim();
  const activePresetName = (
    String(payload.ai_filter_active_preset_name || '').trim() ||
    matchedPreset?.name ||
    (activePresetId === LEGACY_ARCHIVE_PRESET_ID ? LEGACY_ARCHIVE_PRESET_NAME : activePresetId)
  ).slice(0, 60);

  const rawFolder =
    String(payload.ai_filter_active_preset_folder || '').trim() ||
    String(matchedPreset?.folderName || '').trim() ||
    activePresetName;
  const presetFolderName = sanitizePresetFolderName(rawFolder, undefined, activePresetId);
  const baseRoot = path.resolve(resolvedDir);
  let presetDir = path.resolve(baseRoot, presetFolderName);
  if (presetDir !== baseRoot && !presetDir.startsWith(baseRoot + path.sep)) {
    presetDir = baseRoot;
  }

  const rawSkipPassed =
    payload.ai_filter_skip_passed_preset_ids !== undefined
      ? payload.ai_filter_skip_passed_preset_ids
      : matchedPreset?.skipPassedPresetIds ?? aiCfg.ai_filter_skip_passed_preset_ids;
  const rawSkipRejected =
    payload.ai_filter_skip_rejected_preset_ids !== undefined
      ? payload.ai_filter_skip_rejected_preset_ids
      : matchedPreset?.skipRejectedPresetIds ?? aiCfg.ai_filter_skip_rejected_preset_ids;

  const skipPassedPresetIds = Array.isArray(rawSkipPassed)
    ? normalizePresetIdList(rawSkipPassed)
    : activePresetId
      ? [activePresetId]
      : [];
  const skipRejectedPresetIds = Array.isArray(rawSkipRejected)
    ? normalizePresetIdList(rawSkipRejected)
    : activePresetId
      ? [activePresetId]
      : [];

  return {
    activePresetId,
    activePresetName,
    presetFolderName,
    presetDir,
    skipPassedPresetIds,
    skipRejectedPresetIds,
    aiCfg,
  };
}

function ensureAiFilterPresetFolder(opts: {
  outputDir?: string;
  folderName?: string;
  oldFolderName?: string;
  presetId?: string;
  presetName?: string;
}): { ok: boolean; root: string; folderName: string; folderPath: string; renamed: boolean } {
  const { resolvedDir } = resolveConfinedOutputDir(opts.outputDir || './downloads');
  const baseRoot = path.resolve(resolvedDir);
  fs.mkdirSync(baseRoot, { recursive: true });

  const safeFolder = sanitizePresetFolderName(
    opts.folderName || opts.presetName || 'ai_preset',
    undefined,
    opts.presetId || 'ai_preset',
  );
  const targetDir = path.resolve(baseRoot, safeFolder);
  if (targetDir !== baseRoot && !targetDir.startsWith(baseRoot + path.sep)) {
    throw new Error('预设子目录路径越界');
  }

  let renamed = false;
  const cleanOld = String(opts.oldFolderName || '').trim();
  if (cleanOld) {
    const safeOld = sanitizePresetFolderName(cleanOld, undefined, 'ai_preset');
    const oldDir = path.resolve(baseRoot, safeOld);
    if (
      oldDir !== baseRoot &&
      oldDir.startsWith(baseRoot + path.sep) &&
      oldDir !== targetDir &&
      fs.existsSync(oldDir) &&
      fs.statSync(oldDir).isDirectory() &&
      !fs.existsSync(targetDir)
    ) {
      try {
        fs.renameSync(oldDir, targetDir);
        renamed = true;
      } catch {
        // ignore cross-device or permission rename issues
      }
    }
  }

  fs.mkdirSync(targetDir, { recursive: true });
  if (String(opts.presetId || '').trim() && String(opts.presetName || '').trim()) {
    renameAiFilterPresetRecords(String(opts.presetId), String(opts.presetName));
  }
  return {
    ok: true,
    root: baseRoot,
    folderName: safeFolder,
    folderPath: targetDir,
    renamed,
  };
}

const localThumbIndexCache = new Map<
  string,
  {
    ts: number;
    byName: Map<string, string>;
    byStem: Map<string, string>;
    byPair: Map<string, string>;
    byTid: Map<string, string>;
  }
>();

function invalidateLocalThumbIndexCache(): void {
  localThumbIndexCache.clear();
}

const AI_TG_THUMBS_DIR = IS_CLOUD_SANDBOX
  ? path.resolve(os.tmpdir(), 'gdl-ai-tg-thumbs')
  : path.resolve(__dirname, 'ai_tg_thumbs');

function tgThumbSafeKey(chatIdStr: string, msgId: number): string {
  const safeCid = String(chatIdStr || '0').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tg_${safeCid}_${Number(msgId) || 0}.jpg`;
}

function saveTgThumbCache(chatIdStr: string, msgId: number, jpgBytes: Buffer): string {
  const fname = tgThumbSafeKey(chatIdStr, msgId);
  const uri = `tg-thumb://${fname}`;
  if (!jpgBytes || jpgBytes.length === 0) return uri;
  try {
    fs.mkdirSync(AI_TG_THUMBS_DIR, { recursive: true });
    const target = path.resolve(AI_TG_THUMBS_DIR, fname);
    if (target.startsWith(AI_TG_THUMBS_DIR + path.sep)) {
      fs.writeFileSync(target, jpgBytes);
    }
  } catch {
    // ignore cache write failure
  }
  return uri;
}

function resolveTgThumbCacheFile(thumbUrl: string): string | null {
  const raw = String(thumbUrl || '').trim();
  if (!raw.startsWith('tg-thumb://')) return null;
  const fname = path.basename(raw.slice('tg-thumb://'.length).trim());
  if (!fname || !/^[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|webp)$/i.test(fname)) return null;
  const target = path.resolve(AI_TG_THUMBS_DIR, fname);
  if (!target.startsWith(AI_TG_THUMBS_DIR + path.sep)) return null;
  try {
    const st = fs.lstatSync(target);
    if (st.isFile() && !st.isSymbolicLink() && st.size > 0) return target;
  } catch {
    return null;
  }
  return null;
}

const AI_VISION_SYSTEM_PROMPT = `你是一个精准的图像内容分类审核助手。请严格依据用户提供的【筛选规则】判断图片是否符合要求。

【输出规范】
1. 必须只输出一个合法纯 JSON 对象，严禁输出 Markdown 代码块（不要 \`\`\`json）或额外解释。
2. JSON 结构严格固定为：{"match": true或false, "reason": "15字以内简明中文理由"}
3. match 为 true 表示图片严格符合筛选规则应当保留下载；match 为 false 表示不符合筛选规则应当跳过。
4. 只在画面或关联上下文确实明确符合【筛选规则】时才返回 true；模糊、无关、画质糊到无法辨认主体时一律返回 false。`;

function buildSimulatedSteps(
  payload: RunTaskPayload,
  urls: string[],
  displayDir: string,
  resolvedDir: string,
  configData: Record<string, unknown>,
  settings: UserSettings,
  presetCtx?: ResolvedAiPresetContext,
): Array<{
  delayMs: number;
  text: string;
  level: LogEntry['level'];
  statDelta?: keyof TaskStats | 'none';
  onTrigger?: (mgr: TaskManager) => void;
}> {
  const simulate = Boolean(payload.simulate);
  const steps: Array<{
    delayMs: number;
    text: string;
    level: LogEntry['level'];
    statDelta?: keyof TaskStats | 'none';
    onTrigger?: (mgr: TaskManager) => void;
  }> = [];

  steps.push({
    delayMs: 120,
    text: '[沙箱演练] 已生成等效配置',
    level: 'info',
  });

  if (!settings.auth_token) {
    steps.push({
      delayMs: 240,
      text: '[warning] 未配置 X auth_token',
      level: 'warn',
    });
  }

  const authorHandle = (payload.author || '').trim().replace(/^@+/, '') || 'x_creator';

  if (payload.ai_filter_enabled && presetCtx) {
    const {
      activePresetId,
      activePresetName,
      presetFolderName,
      presetDir,
      skipPassedPresetIds,
      skipRejectedPresetIds,
      aiCfg,
    } = presetCtx;
    const visionModel = String(
      payload.ai_vision_model || settings.ai_vision_model || settings.grok_model || 'gemini-4-hydrogen',
    );
    const fallbackVisionEffort = normalizeAiVisionReasoningEffort(
      payload.ai_vision_reasoning_effort ?? settings.ai_vision_reasoning_effort ?? 'auto',
    );
    const visionParams = normalizeAiModelParams(
      payload.ai_vision_model_params || settings.ai_vision_model_params || {},
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: fallbackVisionEffort },
      false,
    );
    const visionEffortEffective = getModelParamProfile(
      visionModel,
      visionParams.grok_reasoning_effort,
      visionParams.grok_response_format,
    ).reasoningEffort.effective;
    const batchSize = aiCfg.ai_filter_batch_size;
    const skipByName = payload.skip_existing_by_name ?? true;
    const noSkip = Boolean(payload.no_skip);

    fs.mkdirSync(presetDir, { recursive: true });
    const folderIdx = skipByName && !noSkip ? scanFolderMediaIndex(presetDir) : { count: 0, stems: new Set<string>(), xPairKeys: new Set<string>(), xTweetIds: new Set<string>() };
    const aiIdx = loadAiFilterIndex({
      passedPresetIds: aiCfg.ai_filter_skip_passed && !noSkip ? skipPassedPresetIds : [],
      rejectedPresetIds: aiCfg.ai_filter_skip_rejected && !noSkip ? skipRejectedPresetIds : [],
    });

    const samplePool = [
      { id: '1897421583019241472_1', tid: '1897421583019241472', match: true, reason: '前景脱靴展示黑丝足底' },
      { id: '1897420911243890688_1', tid: '1897420911243890688', match: false, reason: '普通半身立绘未突出鞋袜' },
      { id: '1897419442018230272_1', tid: '1897419442018230272', match: true, reason: '手拎乐福鞋与白袜特写' },
      { id: '1897418801425100800_1', tid: '1897418801425100800', match: false, reason: '全景构图无重点主体' },
      { id: '1897417920445071360_1', tid: '1897417920445071360', match: true, reason: '高跟鞋侧拍特写' },
      { id: '1897416301922816000_1', tid: '1897416301922816000', match: true, reason: '过膝袜坐姿脚底特写' },
      { id: '1897415022310891520_1', tid: '1897415022310891520', match: false, reason: '纯风景背景无关联主体' },
      { id: '1897414109822976000_1', tid: '1897414109822976000', match: true, reason: '系带马丁靴与长袜特写' },
    ];

    const candidates: typeof samplePool = [];
    let dedupSkipped = 0;
    for (const s of samplePool) {
      let isDup = false;
      if (!noSkip) {
        if (
          skipByName &&
          (folderIdx.xPairKeys.has(s.id) || folderIdx.xTweetIds.has(s.tid) || folderIdx.stems.has(s.id.toLowerCase()))
        ) {
          isDup = true;
        } else if (aiCfg.ai_filter_skip_passed && (aiIdx.passedPairs.has(s.id) || aiIdx.passedIds.has(s.tid))) {
          isDup = true;
        } else if (aiCfg.ai_filter_skip_rejected && (aiIdx.rejectedPairs.has(s.id) || aiIdx.rejectedIds.has(s.tid))) {
          isDup = true;
        }
      }
      if (isDup) {
        dedupSkipped += 1;
      } else {
        candidates.push(s);
      }
    }

    const maxNewImages = Math.max(1, aiCfg.ai_filter_max_images);
    const prefetchSize = aiCfg.ai_filter_prefetch_size;

    steps.push({
      delayMs: 360,
      text: `[AI 筛选] ${activePresetName} · ${visionModel} (${visionEffortEffective}) · 并发 ${batchSize} · 预拉 ${prefetchSize} · 目标 ${maxNewImages}`,
      level: 'info',
      onTrigger: (mgr) => {
        mgr.setAiFilter({
          enabled: true,
          phase: candidates.length === 0 ? 'done' : 'collecting',
          model: visionModel,
          preset_id: activePresetId,
          preset_name: activePresetName,
          preset_folder: presetFolderName,
          batch_index: 0,
          total_batches: 0,
          batch_size: batchSize,
          prefetch_size: prefetchSize,
          max_images: maxNewImages,
          fetch_done: true,
          total_candidates: samplePool.length + 1,
          queued_images: candidates.length,
          processed: 0,
          matched: 0,
          skipped: 0,
          dedup_skipped: dedupSkipped,
          videos_filtered: 1,
          errors: 0,
          recent_items: [],
        });
      },
    });

    if (candidates.length === 0) {
      return steps;
    }

    const tgPushOpts: TgPushOpts = {
      enabled: Boolean(aiCfg.ai_filter_tg_push_enabled),
      targetMode: aiCfg.ai_filter_tg_target_mode === 'existing' ? 'existing' : 'auto_preset',
      targetChatId: normalizeAiTgTargetChatId(aiCfg.ai_filter_tg_target_chat_id),
      targetTitle: String(aiCfg.ai_filter_tg_target_title || '').trim(),
      groupTemplate: normalizeAiTgGroupTemplate(aiCfg.ai_filter_tg_group_template || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE),
      albumBatch: aiCfg.ai_filter_tg_album_batch !== false,
      includeSource: aiCfg.ai_filter_tg_include_source !== false,
      deleteLocal: Boolean(aiCfg.ai_filter_tg_delete_local),
      tagHint: String(payload.keyword || payload.links_keyword || '').trim().slice(0, 32),
    };

    if (simulate) {
      steps.push({
        delayMs: 700,
        text: `# [模拟送审] 候选 ${candidates.length} 张（目标 ${maxNewImages} 张）-> ${presetFolderName}/`,
        level: 'simulate',
        statDelta: 'downloaded',
        onTrigger: (mgr) => {
          mgr.setAiFilter({
            enabled: true,
            phase: 'done',
            model: visionModel,
            preset_id: activePresetId,
            preset_name: activePresetName,
            preset_folder: presetFolderName,
            batch_index: 0,
            total_batches: 0,
            batch_size: batchSize,
            prefetch_size: prefetchSize,
            max_images: maxNewImages,
            fetch_done: true,
            total_candidates: samplePool.length + 1,
            queued_images: candidates.length,
            processed: 0,
            matched: 0,
            skipped: 0,
            dedup_skipped: dedupSkipped,
            videos_filtered: 1,
            errors: 0,
            recent_items: [],
          });
        },
      });
      if (tgPushOpts.enabled) {
        const previewLabel = describeAiTgTargetPreview(activePresetId, activePresetName, tgPushOpts);
        steps.push({
          delayMs: 820,
          text: `[试跑预览] ${previewLabel}（将自动上传本地原图；预计同步通过图片）`,
          level: 'simulate',
        });
      }
      return steps;
    }

    const passedForTg: TgDeliveryItem[] = [];

    const activeCandidates: typeof samplePool = [];
    let plannedDownloads = 0;
    for (const c of candidates) {
      if (plannedDownloads >= maxNewImages) break;
      activeCandidates.push(c);
      if (c.match) plannedDownloads += 1;
    }

    const recent: Array<{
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
      verdict: 'match' | 'skip';
      reason: string;
    }> = [];
    let matchedCnt = 0;
    let skippedCnt = 0;
    const folderMode = payload.folder_mode || 'flat';

    activeCandidates.forEach((s, i) => {
      if (s.match) matchedCnt += 1;
      else skippedCnt += 1;
      const fname = `${s.id}.png`;
      const sourceUrl = `https://x.com/${authorHandle}/status/${s.tid}`;
      const mediaUrl = `https://pbs.twimg.com/media/${s.id}.jpg`;
      const thumbUrl = `https://pbs.twimg.com/media/${s.id}?format=jpg&name=small`;
      const origUrl = `https://pbs.twimg.com/media/${s.id}?format=jpg&name=orig`;

      recent.push({
        preset_id: activePresetId,
        preset_name: activePresetName,
        x_pair_key: s.id,
        x_tweet_id: s.tid,
        author: authorHandle,
        filename: fname,
        media_url: mediaUrl,
        thumb_url: thumbUrl,
        orig_url: origUrl,
        source_url: sourceUrl,
        verdict: s.match ? 'match' : 'skip',
        reason: s.reason,
      });
      const snapRecent = [...recent];
      const mSnap = matchedCnt;
      const skSnap = skippedCnt;
      const relPath =
        folderMode === 'author'
          ? `${presetFolderName}/${authorHandle}/${fname}`
          : `${presetFolderName}/${fname}`;
      steps.push({
        delayMs: 650 + i * 320,
        text: s.match
          ? `[AI 命中] ${relPath} | ${s.reason} | ${sourceUrl}`
          : `# [AI 跳过] ${fname} | ${s.reason} | ${sourceUrl}`,
        level: s.match ? 'success' : 'skip',
        statDelta: s.match ? 'downloaded' : 'skipped',
        onTrigger: (mgr) => {
          if (s.match) {
            const subDir = folderMode === 'author' ? path.join(presetDir, authorHandle) : presetDir;
            fs.mkdirSync(subDir, { recursive: true });
            const targetFile = path.join(subDir, fname);
            fs.writeFileSync(targetFile, SAMPLE_SIM_PNG_BYTES);
            invalidateLocalThumbIndexCache();
            appendHistoryEntry({ filename: fname, platformId: `x:${s.id}`, url: sourceUrl });
            upsertAiFilterRecord({
              preset_id: activePresetId,
              preset_name: activePresetName,
              verdict: 'passed',
              x_pair_key: s.id,
              x_tweet_id: s.tid,
              author: authorHandle,
              filename: fname,
              media_url: mediaUrl,
              thumb_url: thumbUrl,
              orig_url: origUrl,
              source_url: sourceUrl,
              reason: s.reason,
              model: visionModel,
              local_path: targetFile,
            });
            mgr.addArtifact({
              name: fname,
              relPath,
              kind: 'image',
              size: SAMPLE_SIM_PNG_BYTES.length,
            });
            if (tgPushOpts.enabled) {
              passedForTg.push({
                mediaKey: `x:${s.id}`,
                platform: 'x',
                presetId: activePresetId,
                presetName: activePresetName,
                localPath: targetFile,
                sourceUrl,
                author: authorHandle,
                allowDeleteLocal: true,
              });
            }
          } else {
            upsertAiFilterRecord({
              preset_id: activePresetId,
              preset_name: activePresetName,
              verdict: 'rejected',
              x_pair_key: s.id,
              x_tweet_id: s.tid,
              author: authorHandle,
              filename: fname,
              media_url: mediaUrl,
              thumb_url: thumbUrl,
              orig_url: origUrl,
              source_url: sourceUrl,
              reason: s.reason,
              model: visionModel,
            });
          }
          mgr.setAiFilter({
            enabled: true,
            phase: i === activeCandidates.length - 1 ? 'done' : 'filtering',
            model: visionModel,
            preset_id: activePresetId,
            preset_name: activePresetName,
            preset_folder: presetFolderName,
            batch_index: 0,
            total_batches: 0,
            batch_size: batchSize,
            prefetch_size: prefetchSize,
            max_images: maxNewImages,
            fetch_done: true,
            total_candidates: samplePool.length + 1,
            queued_images: candidates.length,
            processed: i + 1,
            matched: mSnap,
            skipped: skSnap,
            dedup_skipped: dedupSkipped,
            videos_filtered: 1,
            errors: 0,
            recent_items: snapRecent,
          });
          if (i === activeCandidates.length - 1 && tgPushOpts.enabled && passedForTg.length > 0) {
            void deliverExternalItemsToTg({
              presetId: activePresetId,
              presetName: activePresetName,
              pushOpts: tgPushOpts,
              items: [...passedForTg],
              logCb: (m, lvl = 'info') => mgr.appendLog(m, lvl),
              onDeletedLocal: () => invalidateLocalThumbIndexCache(),
            }).catch((tgErr) => {
              mgr.appendLog(
                `[TG 同步异常] 已停止本轮推送（本地已保留文件）: ${tgErr instanceof Error ? tgErr.message : String(tgErr)}`,
                'warn',
              );
            });
          }
        },
      });
    });
    return steps;
  }

  const { videosOnly } = resolveEffectiveMediaMode(payload);
  const ext = videosOnly ? 'mp4' : 'png';
  const tpl = payload.filename_template?.trim() || '{tweet_id}_{num}.{extension}';
  const useArchive = payload.use_archive ?? true;
  const noSkip = Boolean(payload.no_skip);
  const hist = useArchive && !noSkip ? loadHistoryIndex() : null;

  const sampleIds = ['1897421583019241472', '1897420911243890688', '1897419442018230272'];
  urls.slice(0, 3).forEach((targetUrl, uIdx) => {
    steps.push({
      delayMs: 520 + uIdx * 650,
      text: `目标: ${targetUrl}`,
      level: 'info',
    });

    const tweetId = sampleIds[uIdx % sampleIds.length];
    const pairKey = `${tweetId}_1`;
    const resolvedName = tpl
      .replace(/\{tweet_id\}/g, tweetId)
      .replace(/\{num\}/g, '1')
      .replace(/\{extension\}/g, ext)
      .replace(/\{author\[name\]\}/g, authorHandle)
      .replace(/\{date:[^}]+\}/g, '20261204');

    const fullFilePath =
      payload.folder_mode === 'author'
        ? `${displayDir}/twitter/${authorHandle}/${resolvedName}`
        : `${displayDir}/${resolvedName}`;

    const isInGlobalHist =
      Boolean(hist) && (hist!.xPairKeys.has(pairKey) || hist!.xTweetIds.has(tweetId));

    if (simulate) {
      steps.push({
        delayMs: 740 + uIdx * 650,
        text: `# https://x.com/${authorHandle}/status/${tweetId} -> ${fullFilePath}`,
        level: 'simulate',
        statDelta: 'downloaded',
      });
    } else if (isInGlobalHist) {
      steps.push({
        delayMs: 740 + uIdx * 650,
        text: `# [去重跳过] ${fullFilePath}`,
        level: 'skip',
        statDelta: 'skipped',
      });
    } else {
      const sourceUrl = `https://x.com/${authorHandle}/status/${tweetId}`;
      steps.push({
        delayMs: 740 + uIdx * 650,
        text: `${fullFilePath} | ${sourceUrl}`,
        level: 'success',
        statDelta: 'downloaded',
        onTrigger: (mgr) => {
          if (!videosOnly) {
            const targetSubDir =
              payload.folder_mode === 'author'
                ? path.join(resolvedDir, 'twitter', authorHandle)
                : resolvedDir;
            fs.mkdirSync(targetSubDir, { recursive: true });
            const targetFile = path.join(targetSubDir, resolvedName);
            fs.writeFileSync(targetFile, SAMPLE_SIM_PNG_BYTES);
            invalidateLocalThumbIndexCache();
            const rel =
              payload.folder_mode === 'author'
                ? `twitter/${authorHandle}/${resolvedName}`
                : resolvedName;
            mgr.addArtifact({
              name: resolvedName,
              relPath: rel,
              kind: 'image',
              size: SAMPLE_SIM_PNG_BYTES.length,
            });
          }
          if (useArchive) {
            appendHistoryEntry({
              filename: resolvedName,
              platformId: `x:${pairKey}`,
              url: sourceUrl,
            });
          }
        },
      });
      if (uIdx === 1 && useArchive) {
        const skippedId = '1897415022310891520';
        steps.push({
          delayMs: 920 + uIdx * 650,
          text: `# [本地跳过] ${displayDir}/${skippedId}_1.${ext}`,
          level: 'skip',
          statDelta: 'skipped',
        });
      }
    }
  });

  return steps;
}

async function createServer() {
  const app = express();
  const allowedExtOriginRe =
    /^(?:chrome-extension:\/\/[a-z0-9]+|edge-extension:\/\/[a-z0-9]+|https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?|https:\/\/[a-z0-9.-]+\.run\.app)$/i;
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    if (origin && allowedExtOriginRe.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  let lastTrackedOutputDir = './downloads';
  let lastAutoReconcileAt = 0;
  let autoReconcilePromise: Promise<{
    movedToRejected: number;
    tgSentRemoved: number;
    tgRecall: Awaited<ReturnType<typeof recallTgMessagesForCleanup>> | null;
  }> | null = null;

  const autoReconcileDeletedAiFilesAndSyncTg = async (force = false, customDir = '') => {
    if (customDir && customDir.trim()) {
      lastTrackedOutputDir = customDir.trim();
    }
    if (taskManager.isRunning()) {
      return { movedToRejected: 0, tgSentRemoved: 0, tgRecall: null };
    }
    const now = Date.now();
    if (!force && now - lastAutoReconcileAt < 2000) {
      return { movedToRejected: 0, tgSentRemoved: 0, tgRecall: null };
    }
    if (autoReconcilePromise) {
      return await autoReconcilePromise;
    }
    lastAutoReconcileAt = now;
    autoReconcilePromise = (async () => {
      try {
        const aiCfg = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
        const targetRawDir = (customDir && customDir.trim()) || lastTrackedOutputDir || './downloads';
        const { resolvedDir } = resolveConfinedOutputDir(targetRawDir);
        const recRes = reconcileLocallyDeletedAiFiles({
          outputDir: resolvedDir,
          presets: aiCfg.ai_filter_prompt_presets,
          deleteLocalEnabled: Boolean(aiCfg.ai_filter_tg_delete_local),
        });
        let tgRecall: Awaited<ReturnType<typeof recallTgMessagesForCleanup>> | null = null;
        if (recRes.tgRecallTargets.length > 0) {
          tgRecall = await recallTgMessagesForCleanup(recRes.tgRecallTargets);
        }
        return {
          movedToRejected: recRes.movedToRejected,
          tgSentRemoved: recRes.tgSentRemoved,
          tgRecall,
        };
      } catch {
        return { movedToRejected: 0, tgSentRemoved: 0, tgRecall: null };
      } finally {
        autoReconcilePromise = null;
      }
    })();
    return await autoReconcilePromise;
  };

  app.get('/api/health', async (_req: Request, res: Response) => {
    autoSyncSystemProxy();
    await tryAutoRestoreTgIfIdle();
    const autoReconcile = await autoReconcileDeletedAiFilesAndSyncTg(false);
    const bin = findGalleryDlBinary();
    const hist = loadHistoryIndex();
    res.json({
      ok: true,
      app_id: 'x-gallery-dl-console',
      exe_found: IS_CLOUD_SANDBOX ? true : Boolean(bin),
      exe_path: bin || (IS_CLOUD_SANDBOX ? 'built-in-node-runner (cloud-sandbox)' : ''),
      proxy: userSettings.proxy,
      has_proxy: Boolean(userSettings.proxy),
      proxy_mode: userSettings.proxy_mode,
      proxy_auto_synced: proxySyncState.auto_synced,
      proxy_last_sync_at: proxySyncState.last_sync_at,
      has_token: Boolean(userSettings.auth_token),
      token_fingerprint: userSettings.auth_token
        ? crypto.createHash('sha256').update(userSettings.auth_token.trim()).digest('hex').slice(0, 16)
        : '',
      has_grok_api_key: Boolean(getEffectiveGrokConfig().anyKeyConfigured),
      grok_model: getEffectiveGrokConfig().model,
      ai_vision_model: String(userSettings.ai_vision_model || '').trim(),
      ai_vision_reasoning_effort: getEffectiveGrokConfig().visionModelParams.grok_reasoning_effort,
      ai_vision_model_params: getEffectiveGrokConfig().visionModelParams,
      ai_vision_model_catalog: getAiModelCatalogStatus(),
      grok_temperature: normalizeGrokTemperature(userSettings.grok_temperature),
      grok_model_params: normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false),
      ai_filter_settings: normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS),
      ai_filter_counts: getAiFilterCounts(),
      auto_reconcile: autoReconcile,
      is_windows: process.platform === 'win32',
      history_count: hist.total,
      history_path: IS_CLOUD_SANDBOX ? 'downloaded_history.txt' : hist.path,
      x_browser: {
        browser_found: true,
        browser_name: process.platform === 'win32' ? 'Chrome / Edge' : 'Web Browser',
        window_open: false,
        cdp_alive: false,
        mode: xBrowserState.mode,
        token_synced: xBrowserState.token_synced,
        last_sync_at: xBrowserState.last_sync_at,
        x_url: xBrowserState.last_x_url,
      },
      telegram: getTgStatus(),
    });
  });

  app.get('/api/x-browser/status', (_req: Request, res: Response) => {
    res.json({
      browser_found: true,
      browser_name: process.platform === 'win32' ? 'Chrome / Edge' : 'Web Browser',
      window_open: false,
      cdp_alive: false,
      mode: xBrowserState.mode,
      token_synced: xBrowserState.token_synced,
      last_sync_at: xBrowserState.last_sync_at,
      x_url: xBrowserState.last_x_url,
    });
  });

  app.post('/api/x-browser/launch', (req: Request, res: Response) => {
    try {
      const mode = req.body?.mode === 'dual_tabs' ? 'dual_tabs' : 'split_windows';
      const safeXUrl = validateXUrl(String(req.body?.x_url || 'https://x.com'));
      xBrowserState.mode = mode;
      xBrowserState.last_x_url = safeXUrl;
      if (process.platform === 'win32') {
        try {
          spawn('cmd', ['/c', 'start', '', safeXUrl], { detached: true, stdio: 'ignore' }).unref();
          res.json({
            ok: true,
            fallback: false,
            mode,
            x_url: safeXUrl,
            message: '已在默认浏览器打开 X，建议配合 Chrome 拆分视图扩展使用。',
          });
          return;
        } catch {
          // fallback below
        }
      }
      res.json({
        ok: true,
        fallback: true,
        mode,
        x_url: safeXUrl,
        message:
          mode === 'dual_tabs'
            ? '云端预览环境无法直接操控桌面 Chrome 窗口；如需并排联动，请在本地浏览器打开 X 并使用「拆分视图插件」。'
            : '云端预览环境无法直接拉起桌面 Chrome 分屏窗口；你可以直接点击「在右侧 X 打开」或复制链接前往 X。',
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/x-browser/navigate', (req: Request, res: Response) => {
    try {
      const safeUrl = validateXUrl(String(req.body?.url || 'https://x.com'));
      xBrowserState.last_x_url = safeUrl;
      res.json({ ok: true, fallback: true, url: safeUrl });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/x-browser/sync-token', (_req: Request, res: Response) => {
    const hasToken = Boolean(userSettings.auth_token);
    res.json({
      ok: true,
      synced: hasToken,
      has_token: hasToken,
      detail: hasToken
        ? '已同步本地设置的 auth_token'
        : '云端容器无法直接读取浏览器 Cookie，请在「Token 与代理设置」手动粘贴 auth_token。',
    });
  });

  app.post('/api/x-browser/mode', (req: Request, res: Response) => {
    const mode = req.body?.mode === 'dual_tabs' ? 'dual_tabs' : 'split_windows';
    xBrowserState.mode = mode;
    res.json({ ok: true, mode });
  });

  app.post('/api/x-browser/extension-token', (req: Request, res: Response) => {
    const token = String(req.body?.auth_token || '').trim();
    if (!token) {
      res.json({ ok: true, synced: false, changed: false, detail: '未收到有效 auth_token' });
      return;
    }
    const prevToken = String(userSettings.auth_token || '').trim();
    const changed = prevToken !== token;
    if (changed) {
      userSettings = { ...userSettings, auth_token: token };
      saveLocalUserSettings(userSettings);
    }
    xBrowserState.token_synced = true;
    xBrowserState.last_sync_at = formatTimeNow();
    const tokenFingerprint = crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
    res.json({
      ok: true,
      synced: true,
      changed,
      has_token: true,
      token_fingerprint: tokenFingerprint,
      last_sync_at: xBrowserState.last_sync_at,
    });
  });

  async function probeEndpointStatus(
    url: string,
    proxyUrl: string,
    timeoutMs = 5000,
  ): Promise<{ reachable: boolean; status: number; latencyMs: number; error: string }> {
    const started = Date.now();
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    if (proxyUrl) {
      const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
      const upgraded = upgradeSocksRemoteDns(proxyUrl);
      const tryProxies = upgraded !== proxyUrl ? [proxyUrl, upgraded] : [proxyUrl];
      let lastErrMsg = '';
      for (let i = 0; i < tryProxies.length; i += 1) {
        const curProxy = tryProxies[i];
        try {
          const { stdout } = await execFileAsync(
            curlBin,
            ['-sS', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code}', '-I', '-m', String(Math.ceil(timeoutMs / 1000)), '--proxy', curProxy, '-A', ua, url],
            { timeout: timeoutMs + 2000, maxBuffer: 64 * 1024 },
          );
          const code = parseInt(String(stdout || '').trim(), 10) || 0;
          if (code > 0 || i + 1 === tryProxies.length) {
            return {
              reachable: code >= 200 && code < 500,
              status: code,
              latencyMs: Date.now() - started,
              error: code === 0 ? '代理无响应' : '',
            };
          }
          lastErrMsg = '代理无响应';
        } catch (err) {
          lastErrMsg = err instanceof Error ? err.message : String(err);
          if (i + 1 === tryProxies.length) {
            return {
              reachable: false,
              status: 0,
              latencyMs: Date.now() - started,
              error: lastErrMsg,
            };
          }
        }
      }
      return { reachable: false, status: 0, latencyMs: Date.now() - started, error: lastErrMsg || '代理无响应' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': ua }, signal: ctrl.signal });
      return {
        reachable: resp.status >= 200 && resp.status < 500,
        status: resp.status,
        latencyMs: Date.now() - started,
        error: '',
      };
    } catch (err) {
      return {
        reachable: false,
        status: 0,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const X_PUBLIC_WEB_BEARER =
    'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  async function requestXAccountSettings(
    headersObj: Record<string, string>,
    proxyUrl: string,
    timeoutMs = 6500,
  ): Promise<{ status: number; setCookies: string[]; body: string }> {
    const endpoint = 'https://x.com/i/api/1.1/account/settings.json';
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    if (proxyUrl) {
      const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
      const upgraded = upgradeSocksRemoteDns(proxyUrl);
      const tryProxies = upgraded !== proxyUrl ? [proxyUrl, upgraded] : [proxyUrl];
      let lastErr: unknown = null;
      for (let idx = 0; idx < tryProxies.length; idx += 1) {
        try {
          const args = ['-sS', '-i', '-m', String(Math.ceil(timeoutMs / 1000)), '--proxy', tryProxies[idx], '-A', ua];
          for (const [hk, hv] of Object.entries(headersObj)) {
            if (!/[\r\n\x00]/.test(hk) && !/[\r\n\x00]/.test(hv)) {
              args.push('-H', `${hk}: ${hv}`);
            }
          }
          args.push(endpoint);
          const { stdout } = await execFileAsync(curlBin, args, {
            timeout: timeoutMs + 2000,
            maxBuffer: 512 * 1024,
          });
          const raw = String(stdout || '');
          let rest = raw;
          let lastStatus = 0;
          const setCookies: string[] = [];
          while (/^HTTP\/[0-9.]+\s+\d{3}/i.test(rest)) {
            const sepIdx = rest.search(/\r?\n\r?\n/);
            if (sepIdx === -1) break;
            const headerBlock = rest.slice(0, sepIdx);
            const sepMatch = rest.slice(sepIdx).match(/^\r?\n\r?\n/);
            rest = rest.slice(sepIdx + (sepMatch ? sepMatch[0].length : 2));
            const lines = headerBlock.split(/\r?\n/);
            const statusMatch = lines[0]?.match(/^HTTP\/[0-9.]+\s+(\d{3})/i);
            if (statusMatch) lastStatus = parseInt(statusMatch[1], 10) || 0;
            for (let i = 1; i < lines.length; i += 1) {
              const line = lines[i];
              if (/^set-cookie:/i.test(line)) {
                setCookies.push(line.replace(/^set-cookie:\s*/i, '').trim());
              }
            }
          }
          return { status: lastStatus, setCookies, body: rest };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(endpoint, {
        method: 'GET',
        headers: { 'User-Agent': ua, ...headersObj },
        signal: ctrl.signal,
      });
      const hdrs = resp.headers as Headers & { getSetCookie?: () => string[] };
      const setCookies =
        typeof hdrs.getSetCookie === 'function'
          ? hdrs.getSetCookie()
          : [resp.headers.get('set-cookie') || ''].filter(Boolean);
      const body = await resp.text();
      return { status: resp.status, setCookies, body };
    } finally {
      clearTimeout(timer);
    }
  }

  function extractCt0FromCookies(setCookies: string[]): string {
    for (const c of setCookies) {
      const m = String(c || '').match(/(?:^|;\s*)ct0=([^;\s]+)/i);
      if (m && m[1]) return m[1].trim();
    }
    return '';
  }

  async function verifyXAuthToken(
    tokenVal: string,
    proxyUrl: string,
    timeoutMs = 6500,
  ): Promise<{ valid: boolean | null; screenName: string; statusText: string }> {
    if (!tokenVal) {
      return { valid: null, screenName: '', statusText: '未填写 auth_token' };
    }
    if (/[\r\n\x00;\s]/.test(tokenVal)) {
      return { valid: false, screenName: '', statusText: 'auth_token 包含非法空白或分隔字符，请重新复制' };
    }
    try {
      const baseHeaders: Record<string, string> = {
        Authorization: `Bearer ${X_PUBLIC_WEB_BEARER}`,
        Cookie: `auth_token=${tokenVal}`,
        'x-twitter-active-user': 'yes',
        'x-twitter-auth-type': 'OAuth2Session',
        Referer: 'https://x.com/',
      };
      const step1 = await requestXAccountSettings(baseHeaders, proxyUrl, timeoutMs);
      let finalResp = step1;
      const ct0 = extractCt0FromCookies(step1.setCookies);
      if (ct0 && step1.status !== 200) {
        finalResp = await requestXAccountSettings(
          {
            ...baseHeaders,
            Cookie: `auth_token=${tokenVal}; ct0=${ct0}`,
            'x-csrf-token': ct0,
          },
          proxyUrl,
          timeoutMs,
        );
      }

      if (finalResp.status === 200) {
        let screenName = '';
        try {
          const parsed = JSON.parse(finalResp.body) as { screen_name?: string };
          screenName = String(parsed?.screen_name || '').trim();
        } catch {
          screenName = '';
        }
        return {
          valid: true,
          screenName,
          statusText: screenName ? `auth_token 有效 (@${screenName})` : 'auth_token 实测有效',
        };
      }
      if (finalResp.status === 401 || finalResp.status === 403) {
        return {
          valid: false,
          screenName: '',
          statusText: `auth_token 已失效或被拒 (HTTP ${finalResp.status})，请重新登录 X 并同步`,
        };
      }
      return {
        valid: null,
        screenName: '',
        statusText:
          finalResp.status > 0
            ? `auth_token 暂未验证 (X 返回 HTTP ${finalResp.status})`
            : 'auth_token 格式正常 (当前网络未能直连 X 验证)',
      };
    } catch {
      return {
        valid: null,
        screenName: '',
        statusText: /^[a-fA-F0-9]{32,64}$/.test(tokenVal)
          ? 'auth_token 格式正常 (当前网络未连上 X 验证接口)'
          : 'auth_token 已填写 (未连上 X 验证接口)',
      };
    }
  }

  app.post('/api/test-proxy', async (req: Request, res: Response) => {
    try {
      const rawProxy = req.body?.proxy !== undefined ? String(req.body.proxy) : userSettings.proxy;
      const proxyUrl = normalizeProxyUrl(rawProxy);
      const sandboxBypassedLoopback = Boolean(proxyUrl && IS_CLOUD_SANDBOX && isLoopbackProxyUrl(proxyUrl));
      const effectiveTestProxy = sandboxBypassedLoopback ? '' : proxyUrl;
      const tokenVal = String(req.body?.auth_token !== undefined ? req.body.auth_token : userSettings.auth_token).trim();
      const grokCfg = getEffectiveGrokConfig();
      const fallbackBase =
        grokCfg.apiBase || getSanitizedAiApiGroups().find((g) => Boolean(g.api_base))?.api_base || '';
      const grokBase = await assertSafeGrokApiBase(
        req.body?.grok_api_base !== undefined ? String(req.body.grok_api_base) : fallbackBase,
      );
      const grokUseProxy =
        req.body?.grok_use_proxy !== undefined ? Boolean(req.body.grok_use_proxy) : grokCfg.useProxy;

      const apiProbeProxy = grokUseProxy ? effectiveTestProxy : '';
      const xProbePromise = probeEndpointStatus('https://x.com', effectiveTestProxy, 5500);
      const apiProbePromise = grokBase
        ? probeEndpointStatus(`${grokBase}/models`, apiProbeProxy, 5500)
        : Promise.resolve({ reachable: false, status: 0, latencyMs: 0, error: '未配置 API 地址' });
      const tokenCheckPromise = verifyXAuthToken(tokenVal, effectiveTestProxy, 6500);
      const [xProbe, apiProbe, tokenCheck] = await Promise.all([xProbePromise, apiProbePromise, tokenCheckPromise]);

      const tokenStatus = tokenCheck.statusText;
      const ok = xProbe.reachable && (!grokBase || apiProbe.reachable);
      const apiModeLabel = apiProbeProxy ? '代理' : '直连';
      const parts: string[] = [];
      if (sandboxBypassedLoopback) {
        parts.push(`云端预览已自动跳过本地回环代理 (${proxyUrl})`);
      }
      parts.push(
        xProbe.reachable
          ? `X 连通正常 (${xProbe.latencyMs}ms)`
          : `X 连接失败 (${xProbe.error || `HTTP ${xProbe.status || '超时'}`})`,
      );
      parts.push(
        !grokBase
          ? '未配置翻译 API 地址'
          : apiProbe.reachable
            ? `翻译 API (${apiModeLabel}) 可达 (${apiProbe.latencyMs}ms)`
            : `翻译 API (${apiModeLabel}) 不可达 (${apiProbe.error || `HTTP ${apiProbe.status || '超时'}`})`,
      );
      parts.push(tokenStatus);

      res.json({
        ok,
        proxy: proxyUrl,
        x_reachable: xProbe.reachable,
        translate_reachable: apiProbe.reachable,
        latency_ms: xProbe.reachable ? xProbe.latencyMs : apiProbe.latencyMs,
        token_status: tokenStatus,
        token_valid: tokenCheck.valid,
        token_screen_name: tokenCheck.screenName,
        detail: parts.join(' · '),
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/settings', (_req: Request, res: Response) => {
    autoSyncSystemProxy({ forceProbe: true });
    const grokCfg = getEffectiveGrokConfig();
    const rawSavedKey = String(userSettings.grok_api_key || '').trim();
    const effectiveKey = grokCfg.apiKey;
    const aiModels = Array.isArray(userSettings.ai_models) ? userSettings.ai_models : [...DEFAULT_AI_MODELS];
    const customPrompt = String(userSettings.grok_system_prompt || '').trim();
    res.json({
      auth_token: userSettings.auth_token,
      proxy: userSettings.proxy,
      proxy_mode: userSettings.proxy_mode,
      grok_api_base: grokCfg.apiBase,
      grok_model: grokCfg.model,
      ai_vision_model: String(userSettings.ai_vision_model || '').trim(),
      ai_vision_reasoning_effort: grokCfg.visionModelParams.grok_reasoning_effort,
      ai_vision_model_params: grokCfg.visionModelParams,
      grok_use_proxy: grokCfg.useProxy,
      ...grokCfg.modelParams,
      ...normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS),
      default_ai_filter_prompt: DEFAULT_AI_FILTER_PROMPT,
      grok_system_prompt: customPrompt || DEFAULT_GROK_SYSTEM_PROMPT,
      default_grok_system_prompt: DEFAULT_GROK_SYSTEM_PROMPT,
      grok_system_prompt_customized: Boolean(customPrompt),
      has_grok_api_key: Boolean(grokCfg.anyKeyConfigured),
      grok_api_key_masked: maskSecretKey(rawSavedKey || effectiveKey),
      ai_models: aiModels,
      ai_api_groups: getSanitizedAiApiGroups(),
      ai_api_keys: getSanitizedAiApiKeys(),
      proxy_auto_synced: proxySyncState.auto_synced,
      proxy_last_sync_at: proxySyncState.last_sync_at,
    });
  });

  app.post('/api/settings', async (req: Request, res: Response) => {
    try {
      const authToken = String(req.body?.auth_token || '').trim();
      const proxy = normalizeProxyUrl(String(req.body?.proxy || ''));
      const rawMode = String(req.body?.proxy_mode || '').trim().toLowerCase();
      let proxyMode: 'auto' | 'manual';
      if (rawMode === 'auto' || rawMode === 'manual') {
        proxyMode = rawMode;
      } else {
        const sysProbe = readSystemProxy(true);
        proxyMode = proxy && sysProbe.enabled && sysProbe.proxy === proxy ? 'auto' : 'manual';
      }

      let grokApiBase = await assertSafeGrokApiBase(
        req.body?.grok_api_base !== undefined ? String(req.body.grok_api_base) : userSettings.grok_api_base,
      );
      const grokModel = normalizeGrokModel(
        req.body?.grok_model !== undefined ? String(req.body.grok_model) : userSettings.grok_model,
      );
      const aiVisionModel = normalizeGrokModel(
        req.body?.ai_vision_model !== undefined ? String(req.body.ai_vision_model) : userSettings.ai_vision_model,
      );
      const currentVisionParams = normalizeAiModelParams(
        userSettings.ai_vision_model_params && typeof userSettings.ai_vision_model_params === 'object'
          ? userSettings.ai_vision_model_params
          : {},
        {
          ...DEFAULT_AI_MODEL_PARAMS,
          grok_reasoning_effort: normalizeAiVisionReasoningEffort(userSettings.ai_vision_reasoning_effort),
        },
        false,
      );
      let aiVisionModelParams = currentVisionParams;
      let aiVisionReasoningEffort = currentVisionParams.grok_reasoning_effort;
      if (
        req.body?.ai_vision_model_params &&
        typeof req.body.ai_vision_model_params === 'object' &&
        !Array.isArray(req.body.ai_vision_model_params)
      ) {
        aiVisionModelParams = normalizeAiModelParams(
          req.body.ai_vision_model_params as Partial<Record<string, unknown>>,
          currentVisionParams,
          true,
        );
        if (
          req.body?.ai_vision_reasoning_effort !== undefined &&
          !('grok_reasoning_effort' in (req.body.ai_vision_model_params as Record<string, unknown>))
        ) {
          aiVisionReasoningEffort = normalizeAiVisionReasoningEffort(req.body.ai_vision_reasoning_effort, true);
          aiVisionModelParams = { ...aiVisionModelParams, grok_reasoning_effort: aiVisionReasoningEffort };
        } else {
          aiVisionReasoningEffort = aiVisionModelParams.grok_reasoning_effort;
        }
      } else if (req.body?.ai_vision_reasoning_effort !== undefined) {
        aiVisionReasoningEffort = normalizeAiVisionReasoningEffort(req.body.ai_vision_reasoning_effort, true);
        aiVisionModelParams = { ...currentVisionParams, grok_reasoning_effort: aiVisionReasoningEffort };
      }
      const grokUseProxy =
        req.body?.grok_use_proxy !== undefined ? Boolean(req.body.grok_use_proxy) : Boolean(userSettings.grok_use_proxy);
      const currentModelParams = normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false);
      const nextModelParams = normalizeAiModelParams(
        (req.body || {}) as Partial<Record<string, unknown>>,
        currentModelParams,
        true,
      );
      const currentAiFilter = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
      const nextAiFilter = normalizeAiFilterSettings(
        (req.body || {}) as Partial<Record<string, unknown>>,
        currentAiFilter,
      );
      const grokSystemPrompt =
        req.body?.grok_system_prompt !== undefined
          ? normalizeGrokSystemPrompt(req.body.grok_system_prompt)
          : String(userSettings.grok_system_prompt || '').trim();

      const aiModels = Array.isArray(req.body?.ai_models)
        ? normalizeAiModels(req.body.ai_models, false)
        : Array.isArray(userSettings.ai_models)
          ? userSettings.ai_models
          : [...DEFAULT_AI_MODELS];

      let aiApiGroups: AiApiGroupEntry[];
      let grokApiKey = userSettings.grok_api_key;
      if (Array.isArray(req.body?.ai_api_groups)) {
        aiApiGroups = normalizeAiApiGroups(req.body.ai_api_groups, {
          existingGroups: userSettings.ai_api_groups,
          existingKeys: userSettings.ai_api_keys,
          legacyBase: grokApiBase,
          legacyModel: grokModel,
          strict: true,
        });
        for (const grp of aiApiGroups) {
          if (grp.api_base) {
            grp.api_base = await assertSafeGrokApiBase(grp.api_base);
          }
        }
        const primary = pickPrimaryPair(aiApiGroups, grokModel);
        grokApiBase = primary.apiBase || grokApiBase;
        grokApiKey = primary.apiKey;
      } else if (Array.isArray(req.body?.ai_api_keys)) {
        aiApiGroups = normalizeAiApiGroups(undefined, {
          existingGroups: userSettings.ai_api_groups,
          existingKeys: userSettings.ai_api_keys,
          legacyKeysList: req.body.ai_api_keys,
          legacyBase: grokApiBase,
          legacyModel: grokModel,
          strict: true,
        });
        for (const grp of aiApiGroups) {
          if (grp.api_base) {
            grp.api_base = await assertSafeGrokApiBase(grp.api_base);
          }
        }
        const primary = pickPrimaryPair(aiApiGroups, grokModel);
        grokApiBase = primary.apiBase || grokApiBase;
        grokApiKey = primary.apiKey;
      } else {
        const hasScalarApiEdit =
          req.body != null &&
          ('grok_api_base' in req.body || 'grok_api_key' in req.body || 'clear_grok_api_key' in req.body);
        if (req.body?.clear_grok_api_key) {
          grokApiKey = '';
        } else if (typeof req.body?.grok_api_key === 'string' && req.body.grok_api_key.trim()) {
          grokApiKey = req.body.grok_api_key.trim();
        }
        aiApiGroups = normalizeAiApiGroups(userSettings.ai_api_groups, {
          existingGroups: userSettings.ai_api_groups,
          existingKeys: userSettings.ai_api_keys,
          legacyKeysList: userSettings.ai_api_keys,
          legacyBase: grokApiBase,
          legacyKey: grokApiKey,
          legacyModel: grokModel,
        });
        if (hasScalarApiEdit && aiApiGroups.length > 0) {
          let targetGroupIdx = aiApiGroups.findIndex((g) =>
            g.keys.some((k) => k.bound_models.includes(grokModel)),
          );
          if (targetGroupIdx === -1) targetGroupIdx = 0;
          const targetGrp = aiApiGroups[targetGroupIdx];
          if ('grok_api_base' in req.body) {
            targetGrp.api_base = grokApiBase;
          }
          if ('grok_api_key' in req.body || 'clear_grok_api_key' in req.body) {
            let targetKeyIdx = targetGrp.keys.findIndex((k) => k.bound_models.includes(grokModel));
            if (targetKeyIdx === -1) targetKeyIdx = 0;
            if (targetGrp.keys[targetKeyIdx]) {
              targetGrp.keys[targetKeyIdx].api_key = grokApiKey;
            }
          }
        }
        const primary = pickPrimaryPair(aiApiGroups, grokModel);
        grokApiBase = primary.apiBase || grokApiBase;
        grokApiKey = primary.apiKey;
      }
      const aiApiKeys = flattenAiApiGroups(aiApiGroups);

      userSettings = {
        auth_token: authToken,
        proxy,
        proxy_mode: proxyMode,
        grok_api_base: grokApiBase,
        grok_api_key: grokApiKey,
        grok_model: grokModel,
        ai_vision_model: aiVisionModel,
        ai_vision_reasoning_effort: aiVisionReasoningEffort,
        ai_vision_model_params: aiVisionModelParams,
        grok_use_proxy: grokUseProxy,
        ...nextModelParams,
        ...nextAiFilter,
        grok_system_prompt: grokSystemPrompt,
        ai_models: aiModels,
        ai_api_groups: aiApiGroups,
        ai_api_keys: aiApiKeys,
      };
      saveLocalUserSettings(userSettings);
      for (const preset of nextAiFilter.ai_filter_prompt_presets) {
        if (preset.id && preset.name) {
          renameAiFilterPresetRecords(preset.id, preset.name);
        }
      }
      translateCache.clear();
      if (proxyMode === 'auto') {
        autoSyncSystemProxy({ forceProbe: true });
      } else {
        proxySyncState.auto_synced = false;
      }
      const effectiveCfg = getEffectiveGrokConfig();
      const effectiveKey = effectiveCfg.apiKey;
      res.json({
        ok: true,
        has_token: Boolean(userSettings.auth_token),
        has_proxy: Boolean(userSettings.proxy),
        proxy: userSettings.proxy,
        proxy_mode: userSettings.proxy_mode,
        grok_api_base: effectiveCfg.apiBase || grokApiBase,
        grok_model: grokModel,
        ai_vision_model: aiVisionModel,
        ai_vision_reasoning_effort: aiVisionReasoningEffort,
        ai_vision_model_params: aiVisionModelParams,
        grok_use_proxy: grokUseProxy,
        ...nextModelParams,
        ...nextAiFilter,
        default_ai_filter_prompt: DEFAULT_AI_FILTER_PROMPT,
        grok_system_prompt: grokSystemPrompt || DEFAULT_GROK_SYSTEM_PROMPT,
        default_grok_system_prompt: DEFAULT_GROK_SYSTEM_PROMPT,
        grok_system_prompt_customized: Boolean(grokSystemPrompt),
        has_grok_api_key: Boolean(effectiveCfg.anyKeyConfigured),
        grok_api_key_masked: maskSecretKey(grokApiKey || effectiveKey),
        ai_models: aiModels,
        ai_api_groups: getSanitizedAiApiGroups(),
        ai_api_keys: getSanitizedAiApiKeys(),
        proxy_auto_synced: proxySyncState.auto_synced,
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/temperature', (req: Request, res: Response) => {
    try {
      const rawTemp =
        req.body && 'grok_temperature' in req.body ? req.body.grok_temperature : req.body?.temperature;
      const grokTemperature = normalizeGrokTemperature(rawTemp, true);
      userSettings = {
        ...userSettings,
        grok_temperature: grokTemperature,
      };
      saveLocalUserSettings(userSettings);
      translateCache.clear();
      res.json({
        ok: true,
        grok_temperature: grokTemperature,
        model_params: normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false),
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/model-params', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Partial<Record<string, unknown>>;
      const currentParams = normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false);
      const nextParams = normalizeAiModelParams(body, currentParams, true);
      let nextGrokModel = String(userSettings.grok_model || '').trim();
      let nextApiBase = userSettings.grok_api_base;
      let nextApiKey = userSettings.grok_api_key;
      if ('grok_model' in body) {
        nextGrokModel = normalizeGrokModel(String(body.grok_model || ''));
        const groups = getRuntimeGroups();
        const primary = pickPrimaryPair(groups, nextGrokModel);
        if (primary.apiBase) nextApiBase = primary.apiBase;
        if (primary.apiKey) nextApiKey = primary.apiKey;
      }
      userSettings = {
        ...userSettings,
        grok_model: nextGrokModel,
        grok_api_base: nextApiBase,
        grok_api_key: nextApiKey,
        ...nextParams,
      };
      saveLocalUserSettings(userSettings);
      translateCache.clear();
      res.json({
        ok: true,
        grok_model: nextGrokModel,
        grok_temperature: nextParams.grok_temperature,
        model_params: nextParams,
        ai_vision_model_catalog: getAiModelCatalogStatus(),
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/ai-filter', (req: Request, res: Response) => {
    try {
      const currentCfg = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
      const nextCfg = normalizeAiFilterSettings(
        (req.body || {}) as Partial<Record<string, unknown>>,
        currentCfg,
      );
      userSettings = {
        ...userSettings,
        ...nextCfg,
      };
      saveLocalUserSettings(userSettings);
      for (const preset of nextCfg.ai_filter_prompt_presets) {
        if (preset.id && preset.name) {
          renameAiFilterPresetRecords(preset.id, preset.name);
        }
      }
      res.json({ ok: true, ai_filter_settings: nextCfg, ai_filter_counts: getAiFilterCounts() });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/ai-vision', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const aiVisionModel =
        'ai_vision_model' in body
          ? normalizeGrokModel(String(body.ai_vision_model || ''))
          : String(userSettings.ai_vision_model || '').trim();
      const currentVisionParams = normalizeAiModelParams(
        userSettings.ai_vision_model_params && typeof userSettings.ai_vision_model_params === 'object'
          ? userSettings.ai_vision_model_params
          : {},
        {
          ...DEFAULT_AI_MODEL_PARAMS,
          grok_reasoning_effort: normalizeAiVisionReasoningEffort(userSettings.ai_vision_reasoning_effort),
        },
        false,
      );
      let nextVisionParams = currentVisionParams;
      let aiVisionReasoningEffort = currentVisionParams.grok_reasoning_effort;
      if (
        body.ai_vision_model_params &&
        typeof body.ai_vision_model_params === 'object' &&
        !Array.isArray(body.ai_vision_model_params)
      ) {
        const rawParams = body.ai_vision_model_params as Partial<Record<string, unknown>>;
        nextVisionParams = normalizeAiModelParams(rawParams, currentVisionParams, true);
        if ('ai_vision_reasoning_effort' in body && !('grok_reasoning_effort' in rawParams)) {
          aiVisionReasoningEffort = normalizeAiVisionReasoningEffort(body.ai_vision_reasoning_effort, true);
          nextVisionParams = { ...nextVisionParams, grok_reasoning_effort: aiVisionReasoningEffort };
        } else {
          aiVisionReasoningEffort = nextVisionParams.grok_reasoning_effort;
        }
      } else if ('ai_vision_reasoning_effort' in body) {
        aiVisionReasoningEffort = normalizeAiVisionReasoningEffort(body.ai_vision_reasoning_effort, true);
        nextVisionParams = { ...currentVisionParams, grok_reasoning_effort: aiVisionReasoningEffort };
      }
      userSettings = {
        ...userSettings,
        ai_vision_model: aiVisionModel,
        ai_vision_reasoning_effort: aiVisionReasoningEffort,
        ai_vision_model_params: nextVisionParams,
      };
      saveLocalUserSettings(userSettings);
      res.json({
        ok: true,
        ai_vision_model: aiVisionModel,
        ai_vision_reasoning_effort: aiVisionReasoningEffort,
        ai_vision_model_params: nextVisionParams,
        ai_vision_model_catalog: getAiModelCatalogStatus(),
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ai-filter/presets/ensure-folder', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = ensureAiFilterPresetFolder({
        outputDir: String(body.output_dir || './downloads'),
        folderName: String(body.folder_name || body.folderName || ''),
        oldFolderName: String(body.old_folder_name || body.oldFolderName || ''),
        presetId: String(body.preset_id || body.presetId || ''),
        presetName: String(body.preset_name || body.presetName || ''),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/system-proxy', (req: Request, res: Response) => {
    const apply = String(req.query.apply || '') === '1' || String(req.query.apply || '').toLowerCase() === 'true';
    if (apply) {
      const syncRes = autoSyncSystemProxy({ forceProbe: true, forceEnableAuto: true });
      res.json({
        enabled: syncRes.enabled,
        proxy: syncRes.enabled ? syncRes.proxy : '',
        detail: syncRes.detail,
        applied: syncRes.synced,
      });
      return;
    }
    res.json(readSystemProxy(true));
  });

  const execFileAsync = promisify(execFile);
  type TranslateLangCode = 'zh' | 'en' | 'ja' | 'ko';
  const TRANSLATE_LANG_ORDER: TranslateLangCode[] = ['zh', 'en', 'ja', 'ko'];
  const TRANSLATE_LANG_META: Record<TranslateLangCode, { label: string }> = {
    zh: { label: '中文' },
    en: { label: '英文' },
    ja: { label: '日文' },
    ko: { label: '韩文' },
  };

  const INTERNATIONAL_ABBR_WHITELIST = new Set([
    'ntr', 'bdsm', 'joi', 'pov', '3p', 'atm', 'cosplay', 'sm', 'cbt', 'fwb', 'milf', 'jav', 'pawg', 'jk', 's', 'm',
  ]);

  const GROK_SYSTEM_PROMPT = DEFAULT_GROK_SYSTEM_PROMPT;

  class GrokApiKeyMissingError extends Error {}
  class GrokTimeoutError extends Error {}
  class GrokHttpError extends Error {}

  function normalizeCompareCollapsed(text: string): string {
    return String(text || '').trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function normalizeDedupeKey(text: string): string {
    return String(text || '').trim().replace(/^#+/, '').replace(/\s+/g, '').toLowerCase();
  }

  interface LexiconEntry {
    zh: string[];
    en: string[];
    ja: string[];
    ko: string[];
    category?: string;
    clicks?: number;
  }

  const DEFAULT_LEXICON_CATEGORIES = [
    '丝袜鞋履',
    '足控原味',
    '制服穿搭',
    '主奴调教',
    '人物角色',
    '特征玩法',
  ];

  function getLexiconFilePath(): string {
    return path.join(__dirname, 'translation_lexicon.json');
  }

  function getLexiconCategoriesFilePath(): string {
    return path.join(__dirname, 'lexicon_categories.json');
  }

  function loadLexiconCategories(entries: LexiconEntry[]): string[] {
    let list: string[] = [];
    const catPath = getLexiconCategoriesFilePath();
    try {
      if (fs.existsSync(catPath)) {
        const parsed = JSON.parse(fs.readFileSync(catPath, 'utf-8'));
        if (Array.isArray(parsed)) {
          list = parsed.map((x) => String(x || '').trim()).filter(Boolean);
        }
      }
    } catch {
      list = [];
    }
    if (list.length === 0) {
      list = [...DEFAULT_LEXICON_CATEGORIES];
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of list) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    for (const entry of entries) {
      const cat = String(entry.category || '').trim();
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        out.push(cat);
      }
    }
    return out;
  }

  function saveLexiconCategories(categories: string[]): string[] {
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const raw of categories) {
      const c = String(raw || '').trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        cleaned.push(c);
      }
    }
    const catPath = getLexiconCategoriesFilePath();
    fs.writeFileSync(catPath, `${JSON.stringify(cleaned, null, 2)}\n`, 'utf-8');
    return cleaned;
  }

  function getBuiltinZhWords(entries: LexiconEntry[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of entries) {
      const list = Array.isArray(entry.zh) ? entry.zh : [];
      for (const raw of list) {
        const w = String(raw || '').trim();
        if (!w) continue;
        const k = w.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(w);
      }
    }
    return out;
  }

  function loadTranslationLexicon(): {
    entries: LexiconEntry[];
    categories: string[];
    exactByLang: Map<string, LexiconEntry>;
    exactAny: Map<string, LexiconEntry>;
  } {
    const exactByLang = new Map<string, LexiconEntry>();
    const exactAny = new Map<string, LexiconEntry>();
    let entries: LexiconEntry[] = [];
    try {
      const lexPath = getLexiconFilePath();
      if (fs.existsSync(lexPath)) {
        const parsed = JSON.parse(fs.readFileSync(lexPath, 'utf-8'));
        if (Array.isArray(parsed)) {
          entries = parsed
            .filter((x) => x && typeof x === 'object')
            .map((x) => {
              const rawObj = x as Record<string, unknown>;
              const cat = String(rawObj.category || '').trim() || '未分类';
              const rawClicks = rawObj.clicks;
              const clicks =
                typeof rawClicks === 'number' && Number.isFinite(rawClicks) && rawClicks >= 0
                  ? Math.floor(rawClicks)
                  : 0;
              return {
                zh: Array.isArray(rawObj.zh) ? rawObj.zh.map((t) => String(t)) : [],
                en: Array.isArray(rawObj.en) ? rawObj.en.map((t) => String(t)) : [],
                ja: Array.isArray(rawObj.ja) ? rawObj.ja.map((t) => String(t)) : [],
                ko: Array.isArray(rawObj.ko) ? rawObj.ko.map((t) => String(t)) : [],
                category: cat,
                clicks,
              };
            });
        }
      }
    } catch {
      entries = [];
    }

    for (const entry of entries) {
      for (const lc of TRANSLATE_LANG_ORDER) {
        const list = Array.isArray(entry[lc]) ? entry[lc] : [];
        for (const rawTerm of list) {
          const collapsed = normalizeCompareCollapsed(String(rawTerm || ''));
          const compact = normalizeDedupeKey(String(rawTerm || ''));
          if (collapsed) {
            if (!exactByLang.has(`${lc}:${collapsed}`)) exactByLang.set(`${lc}:${collapsed}`, entry);
            if (!exactAny.has(collapsed)) exactAny.set(collapsed, entry);
          }
          if (compact && compact !== collapsed) {
            if (!exactByLang.has(`${lc}:${compact}`)) exactByLang.set(`${lc}:${compact}`, entry);
            if (!exactAny.has(compact)) exactAny.set(compact, entry);
          }
        }
      }
    }
    const categories = loadLexiconCategories(entries);
    return { entries, categories, exactByLang, exactAny };
  }

  let LEXICON = loadTranslationLexicon();

  function reloadTranslationLexicon() {
    LEXICON = loadTranslationLexicon();
    return LEXICON;
  }

  function saveTranslationLexicon(entries: LexiconEntry[]) {
    const lexPath = getLexiconFilePath();
    fs.writeFileSync(lexPath, `${JSON.stringify(entries, null, 2)}\n`, 'utf-8');
    reloadTranslationLexicon();
  }

  function lookupLexiconExact(query: string, sourceLang: TranslateLangCode): LexiconEntry | null {
    const collapsed = normalizeCompareCollapsed(query);
    const compact = normalizeDedupeKey(query);
    if (!collapsed && !compact) return null;
    return (
      LEXICON.exactByLang.get(`${sourceLang}:${collapsed}`) ||
      LEXICON.exactAny.get(collapsed) ||
      LEXICON.exactByLang.get(`${sourceLang}:${compact}`) ||
      LEXICON.exactAny.get(compact) ||
      null
    );
  }

  const TRANSLATE_CACHE_TTL_MS = 30 * 60 * 1000;
  const TRANSLATE_CACHE_MAX = 1000;
  const translateCache = new Map<
    string,
    { value: { text: string; alternatives: string[]; provider: string }; expiresAt: number }
  >();

  function detectTextLanguage(text: string): TranslateLangCode {
    const s = (text || '').trim();
    if (/[\u3040-\u30ff]/.test(s)) return 'ja';
    if (/[\uac00-\ud7af\u1100-\u11ff]/.test(s)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(s)) return 'zh';
    return 'en';
  }

  function formatTranslatedToken(translated: string, hasHash: boolean): string {
    const cleaned = (translated || '').trim().replace(/\s+/g, ' ').replace(/^"+|"+$/g, '').trim();
    if (!cleaned) return '';
    if (hasHash) {
      let body = cleaned.replace(/^#+/, '').trim();
      body = body.replace(/['’`]/g, '');
      body = body.replace(/[-–—.,!?;:/\\()\[\]{}"“”「」『』【】（）+&~·@#]+/g, ' ');
      const parts = body.split(/\s+/).filter(Boolean);
      const multi = parts.length > 1;
      const joined = parts
        .map((p) => {
          const sanitized = p.replace(/[^\p{L}\p{N}_]/gu, '');
          if (!sanitized) return '';
          return multi && /^[a-zA-Z]/.test(sanitized)
            ? sanitized[0].toUpperCase() + sanitized.slice(1)
            : sanitized;
        })
        .filter(Boolean)
        .join('');
      return joined ? `#${joined}` : '';
    }
    const kw = cleaned.replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
    if (!kw) return '';
    return /\s+/.test(kw) ? `"${kw}"` : kw;
  }

  function isTimeoutOrAbortError(err: unknown): boolean {
    if (err instanceof GrokTimeoutError) return true;
    const e = err as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } } | null;
    if (!e) return false;
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
    const combined = `${e.message || ''} ${e.code || ''} ${e.cause?.message || ''} ${e.cause?.code || ''}`.toLowerCase();
    return (
      combined.includes('this operation was aborted') ||
      combined.includes('aborted') ||
      combined.includes('timed out') ||
      combined.includes('timeout') ||
      combined.includes('etimedout') ||
      combined.includes('und_err_headers_timeout') ||
      combined.includes('und_err_connect_timeout')
    );
  }

  function tcpCheckOnce(targetHost: string, port: number, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: targetHost, port });
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
    });
  }

  async function isProxyTcpReachable(proxyUrl: string, timeoutMs = PROXY_PRECHECK_TIMEOUT_MS): Promise<boolean> {
    if (!proxyUrl) return true;
    let host = '';
    let port = 0;
    try {
      const parsed = new URL(proxyUrl);
      host = parsed.hostname;
      port = Number(parsed.port) || (parsed.protocol.startsWith('socks') ? 1080 : parsed.protocol === 'https:' ? 443 : 80);
    } catch {
      return false;
    }
    if (!host || !port) return false;
    if (IS_CLOUD_SANDBOX && isLoopbackHost(host)) return false;
    if (host.toLowerCase() === 'localhost') {
      if (await tcpCheckOnce('127.0.0.1', port, Math.min(timeoutMs, 800))) {
        return true;
      }
    }
    return tcpCheckOnce(host, port, timeoutMs);
  }

  async function httpPostJsonWithOptionalProxy(
    url: string,
    headers: Record<string, string>,
    payload: Record<string, unknown>,
    proxyUrl = '',
    timeoutMs = GROK_API_TIMEOUT_MS,
  ): Promise<{ status: number; text: string }> {
    const bodyStr = JSON.stringify(payload);
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

    if (proxyUrl) {
      const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
      const upgraded = upgradeSocksRemoteDns(proxyUrl);
      const tryProxies = upgraded !== proxyUrl ? [proxyUrl, upgraded] : [proxyUrl];
      const tmpBodyFile = path.join(
        os.tmpdir(),
        `gdl-grok-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`,
      );
      fs.writeFileSync(tmpBodyFile, bodyStr, 'utf-8');
      try {
        const escapeCurlCfg = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const maxSec = Math.max(10, Math.ceil(timeoutMs / 1000));
        let lastErr: unknown = null;
        for (let pIdx = 0; pIdx < tryProxies.length; pIdx += 1) {
          const curProxy = tryProxies[pIdx];
          const cfgLines = [
            `url = "${escapeCurlCfg(url)}"`,
            `proxy = "${escapeCurlCfg(curProxy)}"`,
            'request = "POST"',
            'connect-timeout = 10',
            `max-time = ${maxSec}`,
            'write-out = "\\n__HTTP_CODE__:%{http_code}"',
            'silent',
            'show-error',
            `user-agent = "${ua}"`,
            'header = "Content-Type: application/json"',
            'header = "Accept: application/json"',
            ...Object.entries(headers).map(([k, v]) => `header = "${escapeCurlCfg(`${k}: ${v}`)}"`),
            `data-binary = "@${escapeCurlCfg(tmpBodyFile)}"`,
          ];
          try {
            const rawOut = await new Promise<string>((resolve, reject) => {
              const child = spawn(curlBin, ['-K', '-'], {
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
              });
              let out = '';
              let errOut = '';
              let killedByTimer = false;
              const timer = setTimeout(() => {
                killedByTimer = true;
                child.kill();
                reject(new GrokTimeoutError('请求超时（超过45秒未响应），请检查网络或稍后重试'));
              }, timeoutMs + 5000);
              child.stdout.on('data', (d) => {
                out += d.toString('utf-8');
              });
              child.stderr.on('data', (d) => {
                errOut += d.toString('utf-8');
              });
              child.on('error', (err) => {
                clearTimeout(timer);
                reject(err);
              });
              child.on('close', (code) => {
                clearTimeout(timer);
                if (killedByTimer) return;
                const marker = '\n__HTTP_CODE__:';
                const markerIdx = out.lastIndexOf(marker);
                const parsedCode =
                  markerIdx !== -1 ? parseInt(out.slice(markerIdx + marker.length).trim(), 10) || 0 : 0;

                if (code === 28) {
                  reject(new GrokTimeoutError('请求超时（超过45秒未响应），请检查网络或稍后重试'));
                  return;
                }
                if (code !== 0 && (markerIdx === -1 || parsedCode === 0)) {
                  reject(new Error(errOut.trim() || `代理请求失败 (curl 退出码 ${code})`));
                  return;
                }
                if (markerIdx !== -1 && parsedCode === 0) {
                  reject(new Error(errOut.trim() || '代理未收到有效的 HTTP 响应'));
                  return;
                }
                resolve(out);
              });
              child.stdin.write(`${cfgLines.join('\n')}\n`);
              child.stdin.end();
            });

            const marker = '\n__HTTP_CODE__:';
            const idx = rawOut.lastIndexOf(marker);
            if (idx !== -1) {
              const respBody = rawOut.slice(0, idx);
              const status = parseInt(rawOut.slice(idx + marker.length).trim(), 10) || 0;
              return { status, text: respBody };
            }
            return { status: 200, text: rawOut };
          } catch (err) {
            if (err instanceof GrokTimeoutError || pIdx + 1 === tryProxies.length) {
              throw err;
            }
            lastErr = err;
          }
        }
        throw lastErr;
      } finally {
        try {
          if (fs.existsSync(tmpBodyFile)) fs.unlinkSync(tmpBodyFile);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': ua,
          ...headers,
        },
        body: bodyStr,
        signal: ctrl.signal,
      });
      const text = await resp.text();
      return { status: resp.status, text };
    } catch (err) {
      if (ctrl.signal.aborted || isTimeoutOrAbortError(err)) {
        throw new GrokTimeoutError('请求超时（超过45秒未响应），请检查网络或稍后重试');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function extractApiErrorDetail(status: number, rawBody: string): string {
    let msg = '';
    try {
      const parsed = JSON.parse(rawBody) as { error?: { message?: string }; message?: string; detail?: string };
      if (parsed?.error?.message) msg = String(parsed.error.message);
      else if (parsed?.message) msg = String(parsed.message);
      else if (parsed?.detail) msg = String(parsed.detail);
    } catch {
      // ignore non-JSON body
    }
    const rawCompact = (rawBody || '').replace(/\s+/g, ' ').trim();
    const rawSnippet = rawCompact.length > 480 ? `${rawCompact.slice(0, 480)}...` : rawCompact;
    const msgCompact = msg.replace(/\s+/g, ' ').trim();
    if (msgCompact && rawSnippet && rawSnippet !== msgCompact) {
      const bodyPart = rawSnippet.length > 320 ? `${rawSnippet.slice(0, 320)}...` : rawSnippet;
      return `HTTP ${status}: ${msgCompact} | 响应体: ${bodyPart}`;
    }
    const chosen = msgCompact || rawSnippet;
    return chosen ? `HTTP ${status}: ${chosen}` : `HTTP ${status}`;
  }

  function cleanGrokJsonResults(
    rawContent: string,
    sourceWord: string,
    targetLangs: TranslateLangCode[],
  ): Partial<Record<TranslateLangCode, string[]>> {
    let cleanedRaw = String(rawContent || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();
    cleanedRaw = cleanedRaw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

    const jsonMatch = cleanedRaw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('模型未返回有效的 JSON 对象');
    }

    let parsed: Record<string, unknown>;
    try {
      const obj = JSON.parse(jsonMatch[0]);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        throw new Error('JSON 根节点不是对象');
      }
      parsed = obj as Record<string, unknown>;
    } catch (err) {
      throw new Error(`模型返回的 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    const srcCompact = normalizeDedupeKey(sourceWord);
    const out: Partial<Record<TranslateLangCode, string[]>> = {};

    for (const tl of targetLangs) {
      const rawArr = parsed[tl];
      if (!Array.isArray(rawArr)) {
        out[tl] = [];
        continue;
      }
      const seen = new Set<string>();
      const items: string[] = [];
      const limit = tl === 'zh' ? 1 : 4;
      for (const cand of rawArr) {
        const s = String(cand || '')
          .trim()
          .replace(/^#+/, '')
          .trim()
          .replace(/\s+/g, ' ');
        if (!s) continue;
        const candCompact = normalizeDedupeKey(s);
        if (!candCompact) continue;
        if (candCompact === srcCompact && !INTERNATIONAL_ABBR_WHITELIST.has(candCompact)) {
          continue;
        }
        const dedupeKey = s.toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push(s);
        if (items.length >= limit) break;
      }
      out[tl] = items;
    }

    return out;
  }

  async function translateBatchWithGrok(
    word: string,
    sourceLang: TranslateLangCode,
    targetLangs: TranslateLangCode[],
    proxyUrl: string,
  ): Promise<Partial<Record<TranslateLangCode, string[]>>> {
    const cfg = getEffectiveGrokConfig();
    const keyLabel = cfg.groupName ? `${cfg.groupName} · ${cfg.keyName}` : cfg.keyName || 'Key 1';
    if (!cfg.model) {
      throw new GrokApiKeyMissingError('尚未选择翻译模型名称，请先打开 X 页面「Token 与代理」为 Key 绑定模型后再试。');
    }
    if (cfg.unboundMultiKey) {
      throw new GrokApiKeyMissingError(
        `模型「${cfg.model}」尚未绑定到任何 Key 窗口，请先打开 X 页面「Token 与代理」将模型绑定到对应 Key 后再试。`,
      );
    }
    if (!cfg.apiBase) {
      throw new GrokApiKeyMissingError(
        `「${keyLabel}」尚未配置 API 地址，请先打开 X 页面「Token 与代理」填写 Base URL 后再试。`,
      );
    }
    if (!cfg.apiKey) {
      throw new GrokApiKeyMissingError(
        `「${keyLabel}」尚未配置 API Key，请先打开 X 页面「Token 与代理」填写 API Key 后再试。`,
      );
    }

    const apiBase = await assertSafeGrokApiBase(cfg.apiBase);
    const endpoint = `${apiBase}/chat/completions`;
    const includesSelf = targetLangs.includes(sourceLang);
    const userPrompt = includesSelf
      ? `源词: ${word} | 源语言: ${sourceLang} | 目标语言: ${targetLangs.join(', ')}（其中 zh 仅保留 1 个最常用中文词；其余各语言包括同语种 ${sourceLang} 请各输出 1~4 个高频 X 同义标签，不要照抄原词）`
      : `源词: ${word} | 源语言: ${sourceLang} | 目标语言: ${targetLangs.join(', ')}`;

    const systemPrompt = String(cfg.systemPrompt || '').trim() || GROK_SYSTEM_PROMPT;
    const basePayload = buildChatCompletionsPayload({
      model: cfg.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      params: cfg.modelParams,
      targetLangs,
    });
    const headers = { Authorization: `Bearer ${cfg.apiKey}` };

    const proxyCandidates = buildProxyRouteCandidates(proxyUrl, cfg.useProxy, true);

    let timeoutOccurred = false;
    let primaryErr: Error | null = null;
    const attemptLogs: string[] = [];

    for (const pxy of proxyCandidates) {
      const routeLabel = pxy ? `代理 ${pxy}` : '直连';
      if (pxy) {
        const proxyAlive = await isProxyTcpReachable(pxy, PROXY_PRECHECK_TIMEOUT_MS);
        if (!proxyAlive) {
          const skipMsg = `代理不可达（端口未开启或连接超时）: ${pxy}`;
          console.warn(`[Grok API] 跳过${routeLabel}: ${skipMsg}`);
          attemptLogs.push(`${routeLabel}: ${skipMsg}`);
          if (!primaryErr) primaryErr = new Error(skipMsg);
          continue;
        }
      }

      let resp: { status: number; text: string };
      try {
        let activePayload = basePayload;
        resp = await httpPostJsonWithOptionalProxy(endpoint, headers, activePayload, pxy, GROK_API_TIMEOUT_MS);
        for (let retryStep = 0; retryStep < 6; retryStep++) {
          const compat = buildNextCompatiblePayload(activePayload, resp.status, resp.text);
          if (!compat) break;
          console.warn(
            `[Grok API] HTTP ${resp.status} 不支持参数 [${compat.droppedKeys.join(', ')}]，自动降级重试 (${routeLabel}) endpoint=${endpoint}`,
          );
          activePayload = compat.nextPayload;
          resp = await httpPostJsonWithOptionalProxy(endpoint, headers, activePayload, pxy, GROK_API_TIMEOUT_MS);
        }
      } catch (err) {
        if (isTimeoutOrAbortError(err)) {
          const tMsg = '请求超时（超过45秒未响应），请检查网络或稍后重试';
          console.error(
            `[Grok API] 请求超时 (${routeLabel}, >${GROK_API_TIMEOUT_MS}ms) endpoint=${endpoint} model=${cfg.model}: ${
              err instanceof Error ? `${err.name}: ${err.message}` : String(err)
            }`,
          );
          throw new GrokTimeoutError(tMsg);
        } else {
          const errMsg = err instanceof Error ? err.message : String(err);
          console.error(
            `[Grok API] 网络连接异常 (${routeLabel}) endpoint=${endpoint} model=${cfg.model}: ${errMsg}`,
          );
          attemptLogs.push(`${routeLabel}: ${errMsg}`);
          if (!primaryErr) primaryErr = err instanceof Error ? err : new Error(errMsg);
        }
        continue;
      }

      if (resp.status < 200 || resp.status >= 300) {
        const detail = extractApiErrorDetail(resp.status, resp.text);
        console.error(
          `[Grok API] 中转站返回 HTTP ${resp.status} (${routeLabel}) endpoint=${endpoint} model=${cfg.model}\nResponse Body: ${resp.text}`,
        );
        throw new GrokHttpError(detail);
      }

      let data: { choices?: Array<{ message?: { content?: string } }> };
      try {
        data = JSON.parse(resp.text) as { choices?: Array<{ message?: { content?: string } }> };
      } catch (parseErr) {
        const rawHead = resp.text.replace(/\s+/g, ' ').trim().slice(0, 400);
        console.error(
          `[Grok API] 响应非有效 JSON (${routeLabel}) endpoint=${endpoint} status=${resp.status} body=${resp.text}`,
        );
        throw new GrokHttpError(
          `API 返回非 JSON 内容 (${parseErr instanceof Error ? parseErr.message : String(parseErr)}): ${rawHead}`,
        );
      }

      const content = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!content) {
        console.error(
          `[Grok API] 响应 choices[0].message.content 为空 (${routeLabel}) endpoint=${endpoint} body=${resp.text}`,
        );
        throw new GrokHttpError('API 响应内容为空');
      }
      return cleanGrokJsonResults(content, word, targetLangs);
    }

    if (timeoutOccurred) {
      throw new GrokTimeoutError('请求超时（超过45秒未响应），请检查网络或稍后重试');
    }
    if (attemptLogs.length > 1) {
      throw new Error(`Grok API 请求失败（${attemptLogs.join('；')}）`);
    }
    throw new Error(`Grok API 请求失败: ${primaryErr ? primaryErr.message : '网络连接异常'}`);
  }

  app.post('/api/translate', async (req: Request, res: Response) => {
    const rawTerms: string[] = [];
    const pushSplitTerms = (raw: string) => {
      const s = String(raw || '').trim();
      if (!s) return;
      const parts = s.split(/(?<=.)(?=#)/).map((p) => p.trim()).filter(Boolean);
      for (const p of parts) {
        if (p) rawTerms.push(p);
      }
    };
    if (Array.isArray(req.body?.terms)) {
      for (const item of req.body.terms) {
        pushSplitTerms(String(item || ''));
      }
      if (rawTerms.length > 5) {
        res.status(400).json({ detail: '单次最多支持同时翻译 5 个词条' });
        return;
      }
    } else {
      pushSplitTerms(String(req.body?.text || ''));
      if (rawTerms.length > 5) {
        rawTerms.length = 5;
      }
    }

    if (rawTerms.length === 0) {
      res.status(400).json({ detail: '请先输入要翻译的关键词' });
      return;
    }

    const reqSource = String(req.body?.source_lang || '').trim().toLowerCase() as TranslateLangCode;
    const parsedTerms: Array<{
      index: number;
      source_text: string;
      clean_query: string;
      has_hash: boolean;
      source_lang: TranslateLangCode;
      source_label: string;
      keyword_token: string;
      token: string;
    }> = [];

    for (let idx = 0; idx < rawTerms.length; idx++) {
      const rawTerm = rawTerms[idx];
      if (rawTerm.length > 120) {
        res.status(400).json({ detail: '单条翻译词条请控制在 120 个字符以内' });
        return;
      }
      const hasHash = rawTerm.startsWith('#');
      const cleanQuery = rawTerm.replace(/^#+/, '').trim().replace(/^"+|"+$/g, '').trim();
      if (!cleanQuery) {
        res.status(400).json({ detail: '请先输入有效的关键词' });
        return;
      }
      const termSl: TranslateLangCode = TRANSLATE_LANG_ORDER.includes(reqSource)
        ? reqSource
        : detectTextLanguage(cleanQuery);
      const kwTok = formatTranslatedToken(cleanQuery, hasHash);
      parsedTerms.push({
        index: idx,
        source_text: rawTerm,
        clean_query: cleanQuery,
        has_hash: hasHash,
        source_lang: termSl,
        source_label: TRANSLATE_LANG_META[termSl].label,
        keyword_token: kwTok,
        token: kwTok,
      });
    }

    autoSyncSystemProxy();
    const proxyUrl = getEffectiveRuntimeProxy();

    const primarySourceLang = parsedTerms[0].source_lang;
    const rawTargets = Array.isArray(req.body?.targets) ? req.body.targets : [];
    const filteredTargets: TranslateLangCode[] = [];
    for (const t of rawTargets) {
      const code = String(t || '').trim().toLowerCase() as TranslateLangCode;
      if (TRANSLATE_LANG_ORDER.includes(code) && !filteredTargets.includes(code)) {
        filteredTargets.push(code);
      }
    }
    const distinctSourceLangs = new Set(parsedTerms.map((t) => t.source_lang));
    const targets: TranslateLangCode[] =
      filteredTargets.length > 0
        ? filteredTargets
        : distinctSourceLangs.size > 1
          ? [...TRANSLATE_LANG_ORDER]
          : TRANSLATE_LANG_ORDER.filter((l) => l !== primarySourceLang);

    const dedupeTerms = (items: string[]) => {
      const seen = new Set<string>();
      const resList: string[] = [];
      for (const item of items) {
        const cleaned = String(item || '').trim().replace(/^"+|"+$/g, '').trim();
        if (!cleaned) continue;
        const norm = cleaned.replace(/^#+/, '').toLowerCase();
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        resList.push(cleaned);
      }
      return resList;
    };

    const termOutputs = await Promise.all(
      parsedTerms.map(async (termInfo) => {
        const customMap = getCustomLexiconForSource(termInfo.clean_query);
        const builtInEntry = lookupLexiconExact(termInfo.clean_query, termInfo.source_lang);
        const resolvedByLang = new Map<TranslateLangCode, Record<string, unknown>>();
        const missingLangs: TranslateLangCode[] = [];

        for (const tl of targets) {
          const customList = dedupeTerms(customMap[tl] || []);
          const builtInList = dedupeTerms(
            builtInEntry && Array.isArray(builtInEntry[tl]) ? builtInEntry[tl] : [],
          );

          if (customList.length > 0) {
            const primaryText = customList[0];
            const customAlts = customList.slice(1);
            const primaryNorm = primaryText.replace(/^#+/, '').toLowerCase();
            const customAltNorms = new Set(customAlts.map((x) => x.replace(/^#+/, '').toLowerCase()));
            const builtInExtras = builtInList.filter((x) => {
              const n = x.replace(/^#+/, '').toLowerCase();
              return n && n !== primaryNorm && !customAltNorms.has(n);
            });
            const allAlts = dedupeTerms([...customAlts, ...builtInExtras]);
            const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
            resolvedByLang.set(tl, {
              lang: tl,
              label: TRANSLATE_LANG_META[tl].label,
              text: primaryText,
              token: kwTok,
              keyword_token: kwTok,
              alternatives: allAlts,
              alternative_tokens: allAlts.map((a) => formatTranslatedToken(a, termInfo.has_hash)).filter(Boolean),
              active_alternatives: customAlts,
              active_alternative_tokens: customAlts
                .map((a) => formatTranslatedToken(a, termInfo.has_hash))
                .filter(Boolean),
              provider: 'custom',
              ok: true,
            });
            continue;
          }

          if (tl === termInfo.source_lang) {
            const primaryText = termInfo.clean_query;
            const primaryNorm = primaryText.replace(/^#+/, '').toLowerCase();
            const builtInExtras = builtInList.filter(
              (x) => x.replace(/^#+/, '').toLowerCase() !== primaryNorm,
            );
            const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
            resolvedByLang.set(tl, {
              lang: tl,
              label: TRANSLATE_LANG_META[tl].label,
              text: primaryText,
              token: kwTok,
              keyword_token: kwTok,
              alternatives: builtInExtras,
              alternative_tokens: builtInExtras
                .map((a) => formatTranslatedToken(a, termInfo.has_hash))
                .filter(Boolean),
              active_alternatives: [],
              active_alternative_tokens: [],
              provider: 'source',
              ok: true,
            });
            continue;
          }

          if (builtInList.length > 0) {
            const primaryText = builtInList[0];
            const builtInExtras = builtInList.slice(1);
            const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
            resolvedByLang.set(tl, {
              lang: tl,
              label: TRANSLATE_LANG_META[tl].label,
              text: primaryText,
              token: kwTok,
              keyword_token: kwTok,
              alternatives: builtInExtras,
              alternative_tokens: builtInExtras
                .map((a) => formatTranslatedToken(a, termInfo.has_hash))
                .filter(Boolean),
              active_alternatives: [],
              active_alternative_tokens: [],
              provider: 'lexicon',
              ok: true,
            });
            continue;
          }

          const cacheKey = `${termInfo.clean_query.trim().toLowerCase()}|${termInfo.source_lang}|${tl}`;
          const cached = translateCache.get(cacheKey);
          if (cached && cached.expiresAt > Date.now() && cached.value.text) {
            const primaryText = cached.value.text;
            const alts = cached.value.alternatives || [];
            const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
            resolvedByLang.set(tl, {
              lang: tl,
              label: TRANSLATE_LANG_META[tl].label,
              text: primaryText,
              token: kwTok,
              keyword_token: kwTok,
              alternatives: alts,
              alternative_tokens: alts.map((a) => formatTranslatedToken(a, termInfo.has_hash)).filter(Boolean),
              active_alternatives: [],
              active_alternative_tokens: [],
              provider: cached.value.provider,
              ok: true,
            });
          } else {
            if (cached) translateCache.delete(cacheKey);
            missingLangs.push(tl);
          }
        }

        if (missingLangs.length > 0) {
          try {
            const grokOut = await translateBatchWithGrok(
              termInfo.clean_query,
              termInfo.source_lang,
              missingLangs,
              proxyUrl,
            );
            for (const tl of missingLangs) {
              const list = grokOut[tl] || [];
              if (list.length > 0) {
                const primaryText = list[0];
                const alts = list.slice(1);
                const cacheKey = `${termInfo.clean_query.trim().toLowerCase()}|${termInfo.source_lang}|${tl}`;
                if (translateCache.size >= TRANSLATE_CACHE_MAX) {
                  const firstKey = translateCache.keys().next().value;
                  if (firstKey !== undefined) translateCache.delete(firstKey);
                }
                translateCache.set(cacheKey, {
                  value: { text: primaryText, alternatives: alts, provider: 'grok' },
                  expiresAt: Date.now() + TRANSLATE_CACHE_TTL_MS,
                });
                const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
                resolvedByLang.set(tl, {
                  lang: tl,
                  label: TRANSLATE_LANG_META[tl].label,
                  text: primaryText,
                  token: kwTok,
                  keyword_token: kwTok,
                  alternatives: alts,
                  alternative_tokens: alts.map((a) => formatTranslatedToken(a, termInfo.has_hash)).filter(Boolean),
                  active_alternatives: [],
                  active_alternative_tokens: [],
                  provider: 'grok',
                  ok: true,
                });
              } else {
                resolvedByLang.set(tl, {
                  lang: tl,
                  label: TRANSLATE_LANG_META[tl].label,
                  text: '',
                  token: '',
                  keyword_token: '',
                  alternatives: [],
                  alternative_tokens: [],
                  active_alternatives: [],
                  active_alternative_tokens: [],
                  error: `未能译出${TRANSLATE_LANG_META[tl].label}`,
                  ok: false,
                });
              }
            }
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            for (const tl of missingLangs) {
              resolvedByLang.set(tl, {
                lang: tl,
                label: TRANSLATE_LANG_META[tl].label,
                text: '',
                token: '',
                keyword_token: '',
                alternatives: [],
                alternative_tokens: [],
                active_alternatives: [],
                active_alternative_tokens: [],
                error: errMsg,
                ok: false,
              });
            }
          }
        }

        const translations = targets.map((tl) => resolvedByLang.get(tl)!);
        return { ...termInfo, translations };
      }),
    );

    const allTranslations = termOutputs.flatMap((t) => t.translations) as Array<{
      ok?: boolean;
      error?: string;
      provider?: string;
    }>;
    const nonSourceTranslations = allTranslations.filter((r) => r.provider !== 'source');
    if (nonSourceTranslations.length > 0 && !nonSourceTranslations.some((r) => r.ok)) {
      const firstErr =
        nonSourceTranslations.find((r) => r.error)?.error || '翻译服务暂时不可用，请检查设置与网络';
      res.status(502).json({ detail: firstErr });
      return;
    }
    if (!allTranslations.some((r) => r.ok)) {
      const firstErr = allTranslations.find((r) => r.error)?.error || '翻译服务暂时不可用，请检查设置与网络';
      res.status(502).json({ detail: firstErr });
      return;
    }

    const warnings = Array.from(
      new Set(
        nonSourceTranslations
          .filter((r) => !r.ok && r.error)
          .map((r) => String(r.error)),
      ),
    );

    const firstTerm = termOutputs[0];
    res.json({
      ok: true,
      source_text: firstTerm.source_text,
      clean_query: firstTerm.clean_query,
      has_hash: firstTerm.has_hash,
      source_lang: firstTerm.source_lang,
      source_label: firstTerm.source_label,
      translations: firstTerm.translations,
      terms: termOutputs,
      warnings,
    });
  });

  app.get('/api/lexicon/custom', (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const result = listCustomLexiconEntries(q);
    res.json({ ok: true, ...result });
  });

  app.post('/api/lexicon/custom', (req: Request, res: Response) => {
    const sourceText = String(req.body?.source_text || '').trim();
    const sourceLang = String(req.body?.source_lang || '').trim().toLowerCase();
    const targetLang = String(req.body?.target_lang || '').trim().toLowerCase();
    const rawTerms = Array.isArray(req.body?.terms)
      ? req.body.terms.map((x: unknown) => String(x || ''))
      : typeof req.body?.text === 'string'
        ? [req.body.text]
        : [];
    if (!sourceText || !TRANSLATE_LANG_ORDER.includes(targetLang as TranslateLangCode)) {
      res.status(400).json({ detail: '请提供有效的原词条和目标语言' });
      return;
    }
    const entry = upsertCustomLexiconEntry({
      sourceText,
      sourceLang,
      targetLang,
      terms: rawTerms,
    });
    if (!entry) {
      res.status(400).json({ detail: '译词内容不能为空' });
      return;
    }
    res.json({ ok: true, entry });
  });

  app.post('/api/lexicon/custom/delete', (req: Request, res: Response) => {
    const body = req.body || {};
    const result = deleteCustomLexiconEntry({
      id: typeof body.id === 'number' ? body.id : undefined,
      sourceText: typeof body.source_text === 'string' ? body.source_text : undefined,
      sourceKey: typeof body.source_key === 'string' ? body.source_key : undefined,
      targetLang: typeof body.target_lang === 'string' ? body.target_lang : undefined,
      clearAll: Boolean(body.clearAll),
    });
    res.json({ ok: true, ...result });
  });

  app.get('/api/lexicon/builtin', (_req: Request, res: Response) => {
    const current = reloadTranslationLexicon();
    const zhWords = getBuiltinZhWords(current.entries);
    res.json({
      ok: true,
      entries: current.entries,
      zhWords,
      categories: current.categories,
      totalEntries: current.entries.length,
      totalZhWords: zhWords.length,
    });
  });

  function normalizeLexiconTermList(rawList: unknown): string[] {
    const arr = Array.isArray(rawList) ? rawList : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of arr) {
      const cleaned = String(raw || '').trim().replace(/^#+/, '').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  app.post('/api/lexicon/builtin/add', async (req: Request, res: Response) => {
    const rawWord = String(req.body?.word || '').trim().replace(/^#+/, '').trim();
    if (!rawWord) {
      res.status(400).json({ detail: '请输入要添加的词汇' });
      return;
    }

    const reqLangRaw = String(req.body?.sourceLang || 'auto').trim().toLowerCase();
    const explicitSource = reqLangRaw === 'zh' || reqLangRaw === 'en' || reqLangRaw === 'ja' || reqLangRaw === 'ko';
    const srcLang: TranslateLangCode = explicitSource
      ? (reqLangRaw as TranslateLangCode)
      : detectTextLanguage(rawWord);
    const reqCategory = String(req.body?.category || '').trim();

    autoSyncSystemProxy();
    const current = reloadTranslationLexicon();
    const normKey = normalizeDedupeKey(rawWord);
    const existingIdx = current.entries.findIndex((e) =>
      TRANSLATE_LANG_ORDER.some((lc) =>
        (Array.isArray(e[lc]) ? e[lc] : []).some((w) => normalizeDedupeKey(String(w || '')) === normKey),
      ),
    );
    if (existingIdx >= 0) {
      const existing = current.entries[existingIdx];
      const zhWords = getBuiltinZhWords(current.entries);
      res.json({
        ok: true,
        existed: true,
        word: rawWord,
        sourceLang: srcLang,
        displayZh: (existing.zh && existing.zh[0]) || rawWord,
        entryIndex: existingIdx,
        entry: existing,
        warnings: [],
        entries: current.entries,
        zhWords,
        categories: current.categories,
      });
      return;
    }

    const grokCfg = getEffectiveGrokConfig();
    const keyLabel = grokCfg.groupName ? `${grokCfg.groupName} · ${grokCfg.keyName}` : grokCfg.keyName || 'Key 1';
    if (!grokCfg.model) {
      res.status(400).json({
        detail: '尚未选择翻译模型名称，请先打开 X 页面「Token 与代理」为 Key 绑定模型后再新增词条（已有词库检索不受影响）。',
      });
      return;
    }
    if (grokCfg.unboundMultiKey) {
      res.status(400).json({
        detail: `当前模型「${grokCfg.model}」尚未绑定到任何 Key 窗口，请先打开 X 页面「Token 与代理」将其绑定到对应 Key 后再新增词条。`,
      });
      return;
    }
    if (!grokCfg.apiBase) {
      res.status(400).json({
        detail: `「${keyLabel}」尚未配置 API 地址（Base URL），请先打开 X 页面「Token 与代理」填写后再新增词条。`,
      });
      return;
    }
    if (!grokCfg.apiKey) {
      res.status(400).json({
        detail: `「${keyLabel}」尚未配置 API Key，请先打开 X 页面「Token 与代理」填写后再新增词条（已有词库检索不受影响）。`,
      });
      return;
    }

    const latestBeforeWrite = reloadTranslationLexicon();
    const targetCategory =
      reqCategory || latestBeforeWrite.categories[0] || '未分类';
    const newEntry: LexiconEntry = {
      zh: [],
      en: [],
      ja: [],
      ko: [],
      category: targetCategory,
      clicks: 0,
    };
    newEntry[srcLang] = [rawWord];

    const queryLangs: TranslateLangCode[] =
      srcLang === 'zh'
        ? TRANSLATE_LANG_ORDER.filter((l) => l !== 'zh')
        : [...TRANSLATE_LANG_ORDER];
    const warnings: string[] = [];
    try {
      const translatedMap = await translateBatchWithGrok(rawWord, srcLang, queryLangs, getEffectiveRuntimeProxy());
      for (const tl of queryLangs) {
        const vals = translatedMap[tl] || [];
        if (tl === srcLang) {
          const mergedSrc: string[] = [rawWord];
          const seenSrc = new Set<string>([rawWord.toLowerCase()]);
          for (const item of vals) {
            const low = item.toLowerCase();
            if (seenSrc.has(low)) continue;
            seenSrc.add(low);
            mergedSrc.push(item);
            if (mergedSrc.length >= 4) break;
          }
          newEntry[tl] = mergedSrc;
        } else if (vals.length > 0) {
          newEntry[tl] = vals;
        } else {
          warnings.push(`${TRANSLATE_LANG_META[tl].label}: 未返回有效译词`);
        }
      }
    } catch (err) {
      warnings.push(`Grok 自动翻译失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (newEntry.zh.length === 0) {
      newEntry.zh = [rawWord];
      warnings.push('中文未自动译出，已暂用原词展示，可点击「修改词条」调整中文写法');
    }

    const latestForSave = reloadTranslationLexicon();
    if (!latestForSave.categories.includes(targetCategory)) {
      saveLexiconCategories([...latestForSave.categories, targetCategory]);
    }
    const nextEntries = [...latestForSave.entries, newEntry];
    saveTranslationLexicon(nextEntries);
    translateCache.clear();
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      existed: false,
      word: rawWord,
      sourceLang: srcLang,
      displayZh: newEntry.zh[0] || rawWord,
      entryIndex: nextEntries.length - 1,
      entry: newEntry,
      warnings,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/update', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      index?: unknown;
      originalWord?: unknown;
      zh?: unknown;
      en?: unknown;
      ja?: unknown;
      ko?: unknown;
      category?: unknown;
    };
    const zhList = normalizeLexiconTermList(body.zh);
    const enList = normalizeLexiconTermList(body.en);
    const jaList = normalizeLexiconTermList(body.ja);
    const koList = normalizeLexiconTermList(body.ko);
    if (zhList.length === 0) {
      res.status(400).json({ detail: '中文写法至少需要保留一个词汇，以便在词库中展示' });
      return;
    }

    const originalWord = String(body.originalWord || '').trim().replace(/^#+/, '').trim().toLowerCase();
    const current = reloadTranslationLexicon();
    const idxNum = typeof body.index === 'number' && Number.isInteger(body.index) ? body.index : -1;

    let targetIdx = -1;
    if (idxNum >= 0 && idxNum < current.entries.length) {
      if (!originalWord) {
        targetIdx = idxNum;
      } else {
        const candidateZh = Array.isArray(current.entries[idxNum].zh) ? current.entries[idxNum].zh : [];
        if (candidateZh.some((w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === originalWord)) {
          targetIdx = idxNum;
        }
      }
    }
    if (targetIdx < 0 && originalWord) {
      targetIdx = current.entries.findIndex((e) =>
        (Array.isArray(e.zh) ? e.zh : []).some(
          (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === originalWord,
        ),
      );
    }

    if (targetIdx < 0) {
      res.status(404).json({ detail: '未找到要修改的词条，请刷新后重试' });
      return;
    }

    const prevEntry = current.entries[targetIdx];
    const reqCategory = String(body.category || '').trim();
    const nextCategory = reqCategory || String(prevEntry.category || '').trim() || '未分类';
    if (!current.categories.includes(nextCategory)) {
      saveLexiconCategories([...current.categories, nextCategory]);
    }
    const nextEntry: LexiconEntry = {
      zh: zhList,
      en: enList,
      ja: jaList,
      ko: koList,
      category: nextCategory,
      clicks: typeof prevEntry.clicks === 'number' ? prevEntry.clicks : 0,
    };

    const nextEntries = current.entries.map((entry, idx) => (idx === targetIdx ? nextEntry : entry));
    saveTranslationLexicon(nextEntries);
    translateCache.clear();
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      word: nextEntry.zh[0],
      displayZh: nextEntry.zh[0],
      entryIndex: targetIdx,
      entry: nextEntry,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/delete', (req: Request, res: Response) => {
    const rawWord = String(req.body?.word || '').trim().replace(/^#+/, '').trim();
    if (!rawWord) {
      res.status(400).json({ detail: '请指定要删除的词汇' });
      return;
    }

    const targetLower = rawWord.toLowerCase();
    const current = reloadTranslationLexicon();
    let removed = 0;
    const nextEntries: LexiconEntry[] = [];

    for (const entry of current.entries) {
      const origZh = Array.isArray(entry.zh) ? entry.zh : [];
      const filteredZh = origZh.filter((w) => {
        const match = String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === targetLower;
        if (match) removed += 1;
        return !match;
      });
      if (origZh.length > 0 && filteredZh.length === 0) {
        continue;
      }
      nextEntries.push({
        zh: filteredZh,
        en: Array.isArray(entry.en) ? entry.en : [],
        ja: Array.isArray(entry.ja) ? entry.ja : [],
        ko: Array.isArray(entry.ko) ? entry.ko : [],
        category: String(entry.category || '').trim() || '未分类',
        clicks: typeof entry.clicks === 'number' ? entry.clicks : 0,
      });
    }

    if (removed > 0) {
      saveTranslationLexicon(nextEntries);
      translateCache.clear();
    }
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      removed,
      word: rawWord,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/click', (req: Request, res: Response) => {
    const rawWord = String(req.body?.word || '').trim().replace(/^#+/, '').trim();
    if (!rawWord) {
      res.status(400).json({ detail: '请指定词汇' });
      return;
    }
    const targetLower = rawWord.toLowerCase();
    const current = reloadTranslationLexicon();
    let updatedClicks = 0;
    let changed = false;
    const nextEntries = current.entries.map((entry) => {
      const match = (Array.isArray(entry.zh) ? entry.zh : []).some(
        (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === targetLower,
      );
      if (!match) return entry;
      changed = true;
      updatedClicks = (typeof entry.clicks === 'number' ? entry.clicks : 0) + 1;
      return { ...entry, clicks: updatedClicks };
    });
    if (changed) {
      saveTranslationLexicon(nextEntries);
    }
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      word: rawWord,
      clicks: updatedClicks,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/move', (req: Request, res: Response) => {
    const rawWord = String(req.body?.word || '').trim().replace(/^#+/, '').trim();
    const targetCategory = String(req.body?.category || '').trim();
    if (!rawWord || !targetCategory) {
      res.status(400).json({ detail: '请指定词汇和目标大类' });
      return;
    }
    const targetLower = rawWord.toLowerCase();
    const current = reloadTranslationLexicon();
    let found = false;
    const nextEntries = current.entries.map((entry) => {
      const match = (Array.isArray(entry.zh) ? entry.zh : []).some(
        (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === targetLower,
      );
      if (!match) return entry;
      found = true;
      return { ...entry, category: targetCategory };
    });
    if (!found) {
      res.status(404).json({ detail: '未找到要移动的词条' });
      return;
    }
    if (!current.categories.includes(targetCategory)) {
      saveLexiconCategories([...current.categories, targetCategory]);
    }
    saveTranslationLexicon(nextEntries);
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      word: rawWord,
      category: targetCategory,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/reorder', (req: Request, res: Response) => {
    const sourceWord = String(req.body?.sourceWord || '').trim().replace(/^#+/, '').trim();
    const targetWord = String(req.body?.targetWord || '').trim().replace(/^#+/, '').trim();
    const reqCategory = String(req.body?.targetCategory || '').trim();
    if (!sourceWord || !targetWord) {
      res.status(400).json({ detail: '请指定要排序的源标签和目标标签' });
      return;
    }

    const srcLower = sourceWord.toLowerCase();
    const dstLower = targetWord.toLowerCase();
    const current = reloadTranslationLexicon();
    const matchEntry = (entry: LexiconEntry, target: string) =>
      (Array.isArray(entry.zh) ? entry.zh : []).some(
        (w) => String(w || '').trim().replace(/^#+/, '').trim().toLowerCase() === target,
      );

    const fromIdx = current.entries.findIndex((e) => matchEntry(e, srcLower));
    const toIdx = current.entries.findIndex((e) => matchEntry(e, dstLower));
    if (fromIdx < 0 || toIdx < 0) {
      res.status(404).json({ detail: '未找到要排序的词条，请刷新后重试' });
      return;
    }

    const nextEntries = current.entries.map((e) => ({ ...e }));
    const [moved] = nextEntries.splice(fromIdx, 1);
    const resolvedCategory = reqCategory || String(current.entries[toIdx]?.category || '').trim() || moved.category;
    if (resolvedCategory) {
      moved.category = resolvedCategory;
      if (!current.categories.includes(resolvedCategory)) {
        saveLexiconCategories([...current.categories, resolvedCategory]);
      }
    }
    nextEntries.splice(toIdx, 0, moved);

    saveTranslationLexicon(nextEntries);
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      word: sourceWord,
      category: moved.category,
      entries: LEXICON.entries,
      zhWords,
      categories: LEXICON.categories,
    });
  });

  app.post('/api/lexicon/builtin/categories/add', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ detail: '请输入大类名称' });
      return;
    }
    if (name === '全部' || name.toLowerCase() === 'all') {
      res.status(400).json({ detail: '该名称为系统保留名称，请换一个名称' });
      return;
    }
    const current = reloadTranslationLexicon();
    if (current.categories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      res.status(400).json({ detail: `大类「${name}」已存在` });
      return;
    }
    const nextCategories = saveLexiconCategories([...current.categories, name]);
    reloadTranslationLexicon();
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      name,
      categories: nextCategories,
      entries: LEXICON.entries,
      zhWords,
    });
  });

  app.post('/api/lexicon/builtin/categories/delete', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ detail: '请指定要删除的大类' });
      return;
    }
    const current = reloadTranslationLexicon();
    if (!current.categories.includes(name)) {
      res.status(404).json({ detail: `未找到大类「${name}」` });
      return;
    }
    const remaining = current.categories.filter((c) => c !== name);
    if (remaining.length === 0) {
      res.status(400).json({ detail: '至少需要保留一个大类' });
      return;
    }
    const affectedCount = current.entries.filter((e) => e.category === name).length;
    const fallbackCategory = name !== '未分类' ? '未分类' : remaining[0];
    let nextCategories = [...remaining];
    if (affectedCount > 0 && !nextCategories.includes(fallbackCategory)) {
      nextCategories.push(fallbackCategory);
    }
    saveLexiconCategories(nextCategories);
    if (affectedCount > 0) {
      const nextEntries = current.entries.map((entry) =>
        entry.category === name ? { ...entry, category: fallbackCategory } : entry,
      );
      saveTranslationLexicon(nextEntries);
    } else {
      reloadTranslationLexicon();
    }
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      deleted: name,
      fallbackCategory,
      categories: LEXICON.categories,
      entries: LEXICON.entries,
      zhWords,
    });
  });

  app.post('/api/lexicon/builtin/categories/reorder', (req: Request, res: Response) => {
    const rawList = req.body?.categories;
    if (!Array.isArray(rawList)) {
      res.status(400).json({ detail: '请提供有效的大类排序列表' });
      return;
    }

    const current = reloadTranslationLexicon();
    const existingSet = new Set(current.categories);
    const seen = new Set<string>();
    const nextOrder: string[] = [];

    for (const raw of rawList) {
      const name = String(raw || '').trim();
      if (!name || name === '全部' || name.toLowerCase() === 'all') continue;
      if (!existingSet.has(name) || seen.has(name)) continue;
      seen.add(name);
      nextOrder.push(name);
    }

    for (const existing of current.categories) {
      if (!seen.has(existing)) {
        seen.add(existing);
        nextOrder.push(existing);
      }
    }

    if (nextOrder.length === 0) {
      res.status(400).json({ detail: '大类列表不能为空' });
      return;
    }

    saveLexiconCategories(nextOrder);
    reloadTranslationLexicon();
    const zhWords = getBuiltinZhWords(LEXICON.entries);
    res.json({
      ok: true,
      categories: LEXICON.categories,
      entries: LEXICON.entries,
      zhWords,
    });
  });

  app.post('/api/open-folder', (req: Request, res: Response) => {
    try {
      const { resolvedDir, displayDir } = resolveConfinedOutputDir(String(req.body?.path || './downloads'));
      fs.mkdirSync(resolvedDir, { recursive: true });
      if (process.platform === 'win32') {
        spawn('explorer', [resolvedDir], { detached: true, stdio: 'ignore' }).unref();
        res.json({
          ok: true,
          path: resolvedDir,
          files_count: listDownloadedFiles().length,
          message: '已在 Windows 资源管理器中打开保存目录',
        });
        return;
      }
      res.json({
        ok: true,
        path: displayDir,
        files_count: listDownloadedFiles().length,
        message: '已确认保存目录并准备就绪（云端环境可通过下方「已下载文件」直接浏览与下载）',
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/run', async (req: Request, res: Response) => {
    if (taskManager.isRunning()) {
      res.status(409).json({ detail: '已有任务正在运行，请先停止当前任务。' });
      return;
    }

    autoSyncSystemProxy({ forceProbe: true });
    const payload = (req.body || {}) as RunTaskPayload;
    await autoReconcileDeletedAiFilesAndSyncTg(true, typeof payload.output_dir === 'string' ? payload.output_dir : '');
    let urls: string[];
    let resolvedDir = '';
    let displayDir = './downloads';
    try {
      urls = resolveTargetUrls(payload);
      const confined = resolveConfinedOutputDir(payload.output_dir);
      resolvedDir = confined.resolvedDir;
      displayDir = confined.displayDir;
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
      return;
    }

    const useArchive = payload.use_archive ?? true;
    const skipByName = payload.skip_existing_by_name ?? true;
    const isAiFilter = Boolean(payload.ai_filter_enabled);
    const presetCtx = isAiFilter ? resolveAiPresetContext(payload, resolvedDir, userSettings) : undefined;

    const mergedXPairKeys = new Set<string>();
    const mergedXTweetIds = new Set<string>();
    const preLogs: string[] = [];
    let effectiveRunDir = resolvedDir;
    let effectiveDisplayDir = displayDir;

    if (isAiFilter && presetCtx) {
      effectiveRunDir = presetCtx.presetDir;
      effectiveDisplayDir = `${displayDir.replace(/[\\/]+$/, '')}/${presetCtx.presetFolderName}`;
      fs.mkdirSync(presetCtx.presetDir, { recursive: true });
      const aiIdx = loadAiFilterIndex({
        passedPresetIds: presetCtx.aiCfg.ai_filter_skip_passed && !payload.no_skip ? presetCtx.skipPassedPresetIds : [],
        rejectedPresetIds: presetCtx.aiCfg.ai_filter_skip_rejected && !payload.no_skip ? presetCtx.skipRejectedPresetIds : [],
      });
      const folderIdx =
        skipByName && !payload.no_skip
          ? scanFolderMediaIndex(presetCtx.presetDir)
          : { count: 0, stems: new Set<string>(), xPairKeys: new Set<string>(), xTweetIds: new Set<string>() };
      if (!payload.no_skip) {
        if (presetCtx.aiCfg.ai_filter_skip_passed) {
          aiIdx.passedPairs.forEach((k) => mergedXPairKeys.add(k));
          aiIdx.passedIds.forEach((k) => mergedXTweetIds.add(k));
        }
        if (presetCtx.aiCfg.ai_filter_skip_rejected) {
          aiIdx.rejectedPairs.forEach((k) => mergedXPairKeys.add(k));
          aiIdx.rejectedIds.forEach((k) => mergedXTweetIds.add(k));
        }
        if (skipByName) {
          folderIdx.xPairKeys.forEach((k) => mergedXPairKeys.add(k));
          folderIdx.xTweetIds.forEach((k) => mergedXTweetIds.add(k));
        }
      }
      preLogs.push(
        `去重: 预设「${presetCtx.activePresetName}」通过 ${aiIdx.passedPairs.size + aiIdx.passedIds.size} / 淘汰 ${aiIdx.rejectedPairs.size + aiIdx.rejectedIds.size} / 目录 ${folderIdx.count}`,
      );
    } else {
      const hist = useArchive && !payload.no_skip ? loadHistoryIndex() : null;
      const folderIdx =
        skipByName && !payload.no_skip
          ? scanFolderMediaIndex(resolvedDir)
          : { count: 0, stems: new Set<string>(), xPairKeys: new Set<string>(), xTweetIds: new Set<string>() };
      if (hist) {
        hist.xPairKeys.forEach((k) => mergedXPairKeys.add(k));
        hist.xTweetIds.forEach((k) => mergedXTweetIds.add(k));
      }
      if (skipByName && !payload.no_skip) {
        folderIdx.xPairKeys.forEach((k) => mergedXPairKeys.add(k));
        folderIdx.xTweetIds.forEach((k) => mergedXTweetIds.add(k));
      }
      if (!payload.no_skip && (useArchive || skipByName)) {
        const notes: string[] = [];
        if (hist) notes.push(`历史 ${hist.total}`);
        if (skipByName) notes.push(`目录 ${folderIdx.count}`);
        if (notes.length > 0) {
          preLogs.push(`去重: ${notes.join(' / ')}`);
        }
      }
    }

    const configData = buildTwitterConfig(payload, userSettings, {
      xPairKeys: mergedXPairKeys,
      xTweetIds: mergedXTweetIds,
    });
    const bin = findGalleryDlBinary();
    const exeLabel = bin || 'gallery-dl';
    const cmd = buildCliPreview(exeLabel, payload, userSettings, urls, effectiveDisplayDir);
    const displayCmd = cmd.join(' ');
    const taskType = payload.simulate ? 'simulate' : 'download';

    try {
      if (bin) {
        fs.mkdirSync(effectiveRunDir, { recursive: true });
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdl-run-'));
        try {
          if (process.platform !== 'win32') fs.chmodSync(tmpDir, 0o700);
          const cfgPath = path.join(tmpDir, 'runtime_config.json');
          fs.writeFileSync(cfgPath, JSON.stringify(configData, null, 2), { encoding: 'utf-8', mode: 0o600 });
          const realCmd = buildCliPreview(bin, payload, userSettings, urls, effectiveRunDir);
          const cfgIdx = realCmd.indexOf('runtime_config.json');
          if (cfgIdx !== -1) realCmd[cfgIdx] = cfgPath;
          if (payload.batch_mode || urls.length > 1) {
            const urlsPath = path.join(tmpDir, 'runtime_urls.txt');
            fs.writeFileSync(urlsPath, `${urls.join('\n')}\n`, { encoding: 'utf-8', mode: 0o600 });
            const urlIdx = realCmd.indexOf('runtime_urls.txt');
            if (urlIdx !== -1) realCmd[urlIdx] = urlsPath;
          }
          const targetSummary = urls.length === 1 ? urls[0] : `${urls[0]} (+${urls.length - 1})`;
          const cleanupTmpDir = () => {
            try {
              fs.rmSync(tmpDir, { recursive: true, force: true });
            } catch {
              // ignore temp cleanup failure
            }
          };
          taskManager.startRealProcess(
            realCmd,
            taskType,
            Boolean(payload.simulate),
            displayCmd,
            preLogs,
            process.cwd(),
            !payload.simulate && (useArchive || isAiFilter)
              ? (line) => {
                  if (recordXDownloadLine(line)) invalidateLocalThumbIndexCache();
                }
              : undefined,
            targetSummary,
            effectiveRunDir,
            cleanupTmpDir,
          );
        } catch (runErr) {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          } catch {
            // ignore temp cleanup failure
          }
          throw runErr;
        }
      } else {
        const targetSummary = urls.length === 1 ? urls[0] : `${urls[0]} (+${urls.length - 1})`;
        const steps = buildSimulatedSteps(payload, urls, displayDir, resolvedDir, configData, userSettings, presetCtx);
        taskManager.startSimulatedTask(taskType, displayCmd, steps, 'x', targetSummary, effectiveRunDir);
      }
      res.json({ ok: true, task_type: taskType, command: displayCmd });
    } catch (err) {
      res.status(500).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/update-core', (_req: Request, res: Response) => {
    if (taskManager.isRunning()) {
      res.status(409).json({ detail: '已有任务正在运行，请先停止当前任务。' });
      return;
    }
    autoSyncSystemProxy({ forceProbe: true });
    const bin = findGalleryDlBinary();
    const cmd = [bin || 'gallery-dl', '-U'];
    if (userSettings.proxy) {
      cmd.push('--proxy', normalizeProxyUrl(userSettings.proxy));
    }
    const displayCmd = cmd.join(' ');
    if (bin) {
      taskManager.startRealProcess(cmd, 'update', false, displayCmd, [], process.cwd(), undefined, 'gallery-dl -U');
    } else {
      taskManager.startSimulatedTask(
        'update',
        displayCmd,
        [
          { delayMs: 150, text: '正在检查 gallery-dl 内核版本...', level: 'info' },
          { delayMs: 450, text: '当前运行于 Node.js 云端兼容模式，内置规则与配置生成器已是最新状态。', level: 'success' },
        ],
        'x',
        'gallery-dl -U',
      );
    }
    res.json({ ok: true, task_type: 'update', command: displayCmd });
  });

  app.post('/api/stop', (_req: Request, res: Response) => {
    const stopped = taskManager.stop();
    res.json({ ok: true, stopped });
  });

  app.get('/api/status', (req: Request, res: Response) => {
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    res.json(taskManager.getStatus(offset));
  });

  app.get('/api/tasks', (req: Request, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 50;
    res.json({ ok: true, tasks: listTaskRuns(limit) });
  });

  app.get('/api/tasks/:taskId/logs', (req: Request, res: Response) => {
    const taskId = Number(req.params.taskId);
    const rawLimit = Number(req.query.limit ?? 500);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 500;
    if (!Number.isFinite(taskId) || taskId <= 0) {
      res.status(400).json({ detail: '无效的任务 ID' });
      return;
    }
    res.json({ ok: true, task_id: taskId, logs: getTaskLogsDb(taskId, limit) });
  });

  // ---------------- Telegram MTProto Routes ----------------
  app.get('/api/tg/status', async (_req: Request, res: Response) => {
    await tryAutoRestoreTgIfIdle();
    res.json(getTgStatus());
  });

  app.post('/api/tg/auth/send-code', async (req: Request, res: Response) => {
    try {
      const apiId = Number(req.body?.api_id);
      const apiHash = String(req.body?.api_hash || '');
      const phoneNumber = String(req.body?.phone_number || '');
      const result = await sendTgLoginCode({ apiId, apiHash, phoneNumber });
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/tg/auth/verify-code', async (req: Request, res: Response) => {
    try {
      const code = String(req.body?.code || '');
      const result = await verifyTgLoginCode(code);
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/tg/auth/verify-password', async (req: Request, res: Response) => {
    try {
      const password = String(req.body?.password || '');
      const result = await verifyTgPassword(password);
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/tg/auth/session', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await loginTgWithSession(
        String(body.session_string || body.sessionString || ''),
        body.api_id !== undefined ? body.api_id : body.apiId,
        String(body.api_hash || body.apiHash || ''),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/tg/auth/export-session', (_req: Request, res: Response) => {
    const bundle = exportTgSessionBundle(true);
    if (!bundle || !bundle.session_string) {
      res.status(400).json({ detail: '当前没有可导出的 Telegram StringSession（请先完成一次登录）' });
      return;
    }
    res.json({ ok: true, ...bundle });
  });

  app.post('/api/tg/auth/restore', async (_req: Request, res: Response) => {
    const ok = await tryAutoRestoreTgIfIdle(true);
    const status = getTgStatus();
    if (!ok && !status.isAuthorized) {
      res.status(400).json({ detail: '本地保存的 StringSession 恢复失败或已过期，请重新登录' });
      return;
    }
    res.json({
      ok: true,
      ...status,
      dialogs: getTgDialogsCached(),
      folders: getTgFoldersCached(),
    });
  });

  app.post('/api/tg/auth/logout', async (_req: Request, res: Response) => {
    await logoutTg();
    res.json({ ok: true, status: getTgStatus() });
  });

  app.get('/api/tg/dialogs', async (req: Request, res: Response) => {
    try {
      const refresh = String(req.query.refresh || '') === '1';
      const status = getTgStatus();
      if (!status.isAuthorized) {
        res.json({ ok: true, dialogs: [], folders: [], authorized: false });
        return;
      }
      const dialogs = refresh || status.dialogsCount === 0
        ? await refreshTgDialogs()
        : getTgDialogsCached();
      const folders = getTgFoldersCached();
      res.json({ ok: true, dialogs, folders, authorized: true });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/tg/run', async (req: Request, res: Response) => {
    try {
      const payload = (req.body || {}) as TgRunPayload;
      await autoReconcileDeletedAiFilesAndSyncTg(true, typeof payload.output_dir === 'string' ? payload.output_dir : '');
      const result = startTelegramTask(taskManager, payload);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.includes('已有任务正在运行') ? 409 : 400;
      res.status(code).json({ detail: msg });
    }
  });

  app.post('/api/tg/push-ai-items', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const aiCfg = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
      const presetFolderMap = new Map<string, string>();
      for (const p of aiCfg.ai_filter_prompt_presets) {
        presetFolderMap.set(p.id, p.folderName || p.name || p.id);
      }
      const allowedHostRe = /(?:^|\.)(?:twimg\.com|x\.com|twitter\.com)$/i;
      const result = await pushAiRecordsToTg(
        {
          record_ids: Array.isArray(body.record_ids) ? body.record_ids : [],
          target_mode: typeof body.target_mode === 'string' ? body.target_mode : undefined,
          target_chat_id: typeof body.target_chat_id === 'string' ? body.target_chat_id : undefined,
          target_title: typeof body.target_title === 'string' ? body.target_title : undefined,
          group_template: typeof body.group_template === 'string' ? body.group_template : undefined,
          album_batch: typeof body.album_batch === 'boolean' ? body.album_batch : undefined,
          include_source: typeof body.include_source === 'boolean' ? body.include_source : undefined,
          output_dir: typeof body.output_dir === 'string' ? body.output_dir : undefined,
        },
        {
          presetFolderMap,
          defaultOpts: {
            enabled: Boolean(aiCfg.ai_filter_tg_push_enabled),
            targetMode: aiCfg.ai_filter_tg_target_mode === 'existing' ? 'existing' : 'auto_preset',
            targetChatId: normalizeAiTgTargetChatId(aiCfg.ai_filter_tg_target_chat_id),
            targetTitle: String(aiCfg.ai_filter_tg_target_title || '').trim(),
            groupTemplate: normalizeAiTgGroupTemplate(aiCfg.ai_filter_tg_group_template || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE),
            albumBatch: aiCfg.ai_filter_tg_album_batch !== false,
            includeSource: aiCfg.ai_filter_tg_include_source !== false,
            deleteLocal: false,
          },
          findLocalFile: (opts) =>
            findLocalThumbFile({
              dir: opts.dir,
              filename: opts.filename,
              author: opts.author,
              presetFolder: opts.presetFolder,
              xPairKey: opts.xPairKey,
              xTweetId: opts.xTweetId,
              allowFuzzy: false,
            }),
          downloadRemoteUrl: async (urls) => {
            let lastErr = new Error('高清原图下载失败');
            for (const u of urls) {
              try {
                const parsed = new URL(u);
                if (!['http:', 'https:'].includes(parsed.protocol) || !allowedHostRe.test(parsed.hostname)) {
                  continue;
                }
                const { buf, mime } = await fetchThumbViaProxyOrDirect(u, {
                  maxBytes: 32 * 1024 * 1024,
                  timeoutMs: 30000,
                });
                const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg';
                return { bytes: buf, ext };
              } catch (err) {
                lastErr = err instanceof Error ? err : new Error(String(err));
              }
            }
            throw lastErr;
          },
        },
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  // ---------------- Confined Downloads Browser & Folder Picker ----------------
  app.post('/api/pick-folder', async (_req: Request, res: Response) => {
    if (process.platform !== 'win32') {
      res.json({
        ok: false,
        unsupported: true,
        detail: '云端/非 Windows 环境不支持原生系统目录选择器，请直接编辑输入框中的相对目录（如 ./downloads）。',
      });
      return;
    }
    try {
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$dlg.Description = "选择媒体保存目录"',
        '$dlg.ShowNewFolderButton = $true',
        'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }',
      ].join('; ');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-Command', psScript],
        { timeout: 120000, maxBuffer: 256 * 1024 },
      );
      const picked = String(stdout || '').trim();
      if (!picked) {
        res.json({ ok: true, cancelled: true, path: '' });
        return;
      }
      res.json({ ok: true, cancelled: false, path: picked });
    } catch (err) {
      res.status(500).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/downloads/list', async (req: Request, res: Response) => {
    try {
      const customDir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
      await autoReconcileDeletedAiFilesAndSyncTg(false, customDir);
      const rootInfo = customDir ? resolveConfinedOutputDir(customDir) : null;
      const detailed = listDownloadedFilesDetailed(customDir || undefined);
      res.json({
        ok: true,
        root: rootInfo ? rootInfo.resolvedDir : undefined,
        files: detailed.files,
        folders: detailed.folders,
        totalCount: detailed.totalCount,
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/downloads/preview', (req: Request, res: Response) => {
    try {
      const relPath = String(req.query.path || '');
      const customDir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
      const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      const stat = fs.statSync(fullPath);
      const maxBytes = 64 * 1024;
      const fd = fs.openSync(fullPath, 'r');
      try {
        const len = Math.min(stat.size, maxBytes);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, 0);
        res.json({
          ok: true,
          name: path.basename(fullPath),
          size: stat.size,
          truncated: stat.size > maxBytes,
          content: buf.toString('utf-8'),
        });
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/downloads/reveal', (req: Request, res: Response) => {
    try {
      const relPath = String(req.body?.path || '');
      const customDir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
      const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      if (process.platform === 'win32') {
        spawn('explorer.exe', [`/select,${fullPath}`], { detached: true, stdio: 'ignore' }).unref();
        res.json({ ok: true, opened: true, message: '已在资源管理器中定位该文件' });
        return;
      }
      res.json({ ok: true, opened: false, message: '仅支持在 Windows 本地定位文件，请直接点击预览或下载' });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/downloads/delete', async (req: Request, res: Response) => {
    try {
      const relPath = String(req.body?.path || '');
      const customDir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
      const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      fs.unlinkSync(fullPath);
      invalidateLocalThumbIndexCache();
      const syncRes = syncDeletedFilesWithLedgers([relPath]);
      const tgRecall = await recallTgMessagesForCleanup(syncRes.tgRecallTargets);
      res.json({
        ok: true,
        deleted: relPath,
        message: '已删除文件',
        historyTotal: syncRes.historyTotal,
        aiMovedToRejected: syncRes.aiMovedToRejected,
        tgSentRemoved: syncRes.tgSentRemoved,
        tgRecall,
        counts: syncRes.counts,
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/downloads/batch-delete', async (req: Request, res: Response) => {
    const rawPaths = req.body?.paths;
    if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
      res.status(400).json({ detail: '请至少选择一个要删除的文件' });
      return;
    }
    const customDir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
    const deleted: string[] = [];
    const failed: Array<{ path: string; reason: string }> = [];
    for (const rawPath of rawPaths) {
      const relPath = String(rawPath || '').trim();
      if (!relPath) continue;
      try {
        const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          failed.push({ path: relPath, reason: '文件不存在' });
          continue;
        }
        fs.unlinkSync(fullPath);
        deleted.push(relPath);
      } catch (err) {
        failed.push({ path: relPath, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    let syncRes: ReturnType<typeof syncDeletedFilesWithLedgers> | null = null;
    let tgRecall: Awaited<ReturnType<typeof recallTgMessagesForCleanup>> | undefined;
    if (deleted.length > 0) {
      invalidateLocalThumbIndexCache();
      syncRes = syncDeletedFilesWithLedgers(deleted);
      tgRecall = await recallTgMessagesForCleanup(syncRes.tgRecallTargets);
    }
    res.json({
      ok: true,
      deleted,
      failed,
      deletedCount: deleted.length,
      ...(syncRes
        ? {
            historyTotal: syncRes.historyTotal,
            aiMovedToRejected: syncRes.aiMovedToRejected,
            tgSentRemoved: syncRes.tgSentRemoved,
            tgRecall,
            counts: syncRes.counts,
          }
        : {}),
    });
  });

  app.get('/api/backup/export', (req: Request, res: Response) => {
    const includeSecrets = String(req.query.include_secrets || '') === '1';
    const groups = getRuntimeGroups().map((grp) => ({
      id: grp.id,
      name: grp.name,
      api_base: grp.api_base,
      keys: (grp.keys || []).map((k) => ({
        id: k.id,
        name: k.name,
        api_key: includeSecrets ? String(k.api_key || '').trim() : '',
        bound_models: Array.isArray(k.bound_models) ? [...k.bound_models] : [],
      })),
    }));
    const currentLex = reloadTranslationLexicon();
    const customEntries = exportAllCustomLexiconEntries();
    const tgSessionBundle = exportTgSessionBundle(includeSecrets);
    res.json({
      ok: true,
      version: 1,
      exported_at: formatTimeNow(),
      include_secrets: includeSecrets,
      settings: {
        auth_token: includeSecrets ? String(userSettings.auth_token || '').trim() : '',
        proxy: String(userSettings.proxy || '').trim(),
        proxy_mode: userSettings.proxy_mode === 'manual' ? 'manual' : 'auto',
        grok_api_base: String(userSettings.grok_api_base || '').trim(),
        grok_api_key: includeSecrets ? String(userSettings.grok_api_key || '').trim() : '',
        grok_model: String(userSettings.grok_model || '').trim(),
        ai_vision_model: String(userSettings.ai_vision_model || '').trim(),
        ai_vision_reasoning_effort: getEffectiveGrokConfig().visionModelParams.grok_reasoning_effort,
        ai_vision_model_params: getEffectiveGrokConfig().visionModelParams,
        grok_use_proxy: Boolean(userSettings.grok_use_proxy),
        ...normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false),
        ...normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS),
        grok_system_prompt: String(userSettings.grok_system_prompt || '').trim(),
        ai_models: Array.isArray(userSettings.ai_models) ? [...userSettings.ai_models] : [...DEFAULT_AI_MODELS],
        ai_api_groups: groups,
      },
      tg_session: tgSessionBundle,
      builtin_lexicon: {
        categories: [...currentLex.categories],
        entries: currentLex.entries.map((e) => ({
          zh: [...e.zh],
          en: [...e.en],
          ja: [...e.ja],
          ko: [...e.ko],
          category: e.category || '未分类',
          clicks: Number(e.clicks || 0),
        })),
      },
      custom_lexicon: customEntries,
    });
  });

  app.post('/api/backup/import', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const bundle = (
        body.bundle && typeof body.bundle === 'object' && !Array.isArray(body.bundle)
          ? body.bundle
          : body
      ) as Record<string, unknown>;
      if (!bundle || typeof bundle !== 'object') {
        res.status(400).json({ detail: '备份文件格式无效，请上传导出的 JSON 备份文件' });
        return;
      }

      const mode = String(body.mode || 'merge').trim().toLowerCase() === 'overwrite' ? 'overwrite' : 'merge';
      const importSettingsFlag = body.import_settings !== false;
      const importLexiconFlag = body.import_lexicon !== false;
      const summary: Record<string, unknown> = { mode };

      if (importSettingsFlag && bundle.settings && typeof bundle.settings === 'object' && !Array.isArray(bundle.settings)) {
        const rs = bundle.settings as Record<string, unknown>;
        const proxy = 'proxy' in rs ? normalizeProxyUrl(String(rs.proxy || '')) : userSettings.proxy;
        const rawMode = String('proxy_mode' in rs ? rs.proxy_mode : userSettings.proxy_mode).trim().toLowerCase();
        const proxyMode: 'auto' | 'manual' = rawMode === 'manual' ? 'manual' : 'auto';
        const importedAuth = String(rs.auth_token || '').trim();
        const authToken = importedAuth || String(userSettings.auth_token || '').trim();
        const grokApiBase = await assertSafeGrokApiBase(
          String('grok_api_base' in rs ? rs.grok_api_base : userSettings.grok_api_base),
        );
        const grokModel = normalizeGrokModel(
          String('grok_model' in rs ? rs.grok_model : userSettings.grok_model),
        );
        const aiVisionModel = normalizeGrokModel(
          String('ai_vision_model' in rs ? rs.ai_vision_model : userSettings.ai_vision_model),
        );
        const currentVisionParams = normalizeAiModelParams(
          userSettings.ai_vision_model_params && typeof userSettings.ai_vision_model_params === 'object'
            ? userSettings.ai_vision_model_params
            : {},
          {
            ...DEFAULT_AI_MODEL_PARAMS,
            grok_reasoning_effort: normalizeAiVisionReasoningEffort(userSettings.ai_vision_reasoning_effort),
          },
          false,
        );
        const importedVisionParams = normalizeAiModelParams(
          rs.ai_vision_model_params && typeof rs.ai_vision_model_params === 'object'
            ? (rs.ai_vision_model_params as Partial<Record<string, unknown>>)
            : {},
          'ai_vision_reasoning_effort' in rs
            ? {
                ...currentVisionParams,
                grok_reasoning_effort: normalizeAiVisionReasoningEffort(rs.ai_vision_reasoning_effort),
              }
            : currentVisionParams,
          false,
        );
        const aiVisionReasoningEffort = importedVisionParams.grok_reasoning_effort;
        const grokUseProxy = 'grok_use_proxy' in rs ? Boolean(rs.grok_use_proxy) : userSettings.grok_use_proxy;
        const importedModelParams = normalizeAiModelParams(
          rs as Partial<Record<string, unknown>>,
          normalizeAiModelParams(userSettings, DEFAULT_AI_MODEL_PARAMS, false),
          false,
        );
        const importedAiFilter = normalizeAiFilterSettings(
          rs as Partial<Record<string, unknown>>,
          normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS),
        );
        const grokSystemPrompt =
          'grok_system_prompt' in rs
            ? normalizeGrokSystemPrompt(rs.grok_system_prompt)
            : String(userSettings.grok_system_prompt || '').trim();
        const aiModels =
          'ai_models' in rs && Array.isArray(rs.ai_models)
            ? normalizeAiModels(rs.ai_models, false)
            : [...userSettings.ai_models];
        const importedLegacyKey = String(rs.grok_api_key || '').trim() || String(userSettings.grok_api_key || '').trim();

        let aiApiGroups: AiApiGroupEntry[];
        if (Array.isArray(rs.ai_api_groups) && rs.ai_api_groups.length > 0) {
          for (const g of rs.ai_api_groups) {
            if (g && typeof g === 'object' && typeof (g as { api_base?: unknown }).api_base === 'string') {
              await assertSafeGrokApiBase(String((g as { api_base?: string }).api_base || ''));
            }
          }
          aiApiGroups = normalizeAiApiGroups(rs.ai_api_groups, {
            existingGroups: userSettings.ai_api_groups,
            existingKeys: userSettings.ai_api_keys,
            legacyBase: grokApiBase,
            legacyKey: importedLegacyKey,
            legacyModel: grokModel,
            strict: true,
          });
        } else if (Array.isArray(rs.ai_api_keys) && rs.ai_api_keys.length > 0) {
          aiApiGroups = normalizeAiApiGroups(undefined, {
            existingGroups: userSettings.ai_api_groups,
            existingKeys: userSettings.ai_api_keys,
            legacyKeysList: rs.ai_api_keys,
            legacyBase: grokApiBase,
            legacyKey: importedLegacyKey,
            legacyModel: grokModel,
            strict: true,
          });
        } else {
          aiApiGroups = normalizeAiApiGroups(userSettings.ai_api_groups, {
            existingGroups: userSettings.ai_api_groups,
            existingKeys: userSettings.ai_api_keys,
            legacyBase: grokApiBase,
            legacyKey: importedLegacyKey,
            legacyModel: grokModel,
          });
        }
        const aiApiKeys = flattenAiApiGroups(aiApiGroups);
        const primary = pickPrimaryPair(aiApiGroups, grokModel);
        userSettings = {
          auth_token: authToken,
          proxy,
          proxy_mode: proxyMode,
          grok_api_base: primary.apiBase || grokApiBase,
          grok_api_key: primary.apiKey || importedLegacyKey,
          grok_model: grokModel,
          ai_vision_model: aiVisionModel,
          ai_vision_reasoning_effort: aiVisionReasoningEffort,
          ai_vision_model_params: importedVisionParams,
          grok_use_proxy: grokUseProxy,
          ...importedModelParams,
          ...importedAiFilter,
          grok_system_prompt: grokSystemPrompt,
          ai_models: aiModels,
          ai_api_groups: aiApiGroups,
          ai_api_keys: aiApiKeys,
        };
        saveLocalUserSettings(userSettings);
        if (proxyMode === 'auto') {
          autoSyncSystemProxy({ forceProbe: true });
        }
        summary.settings = {
          proxy_updated: 'proxy' in rs,
          models_count: aiModels.length,
          groups_count: aiApiGroups.length,
        };
      }

      if (importSettingsFlag && bundle.tg_session && typeof bundle.tg_session === 'object' && !Array.isArray(bundle.tg_session)) {
        summary.tg_session = await importTgSessionBundle(bundle.tg_session, true);
      }

      if (importLexiconFlag) {
        if (bundle.builtin_lexicon && typeof bundle.builtin_lexicon === 'object' && !Array.isArray(bundle.builtin_lexicon)) {
          const bl = bundle.builtin_lexicon as { entries?: unknown; categories?: unknown };
          const cleanCats: string[] = [];
          const seenCats = new Set<string>();
          if (Array.isArray(bl.categories)) {
            for (const rawC of bl.categories) {
              const cname = String(rawC || '').trim();
              if (!cname || cname === '全部' || cname.toLowerCase() === 'all') continue;
              if (seenCats.has(cname.toLowerCase())) continue;
              seenCats.add(cname.toLowerCase());
              cleanCats.push(cname);
            }
          }
          const normalizedEntries: LexiconEntry[] = [];
          if (Array.isArray(bl.entries)) {
            for (const rawE of bl.entries) {
              if (!rawE || typeof rawE !== 'object') continue;
              const obj = rawE as Record<string, unknown>;
              const zh = normalizeLexiconTermList(obj.zh);
              if (zh.length === 0) continue;
              const en = normalizeLexiconTermList(obj.en);
              const ja = normalizeLexiconTermList(obj.ja);
              const ko = normalizeLexiconTermList(obj.ko);
              const cat = String(obj.category || '').trim() || cleanCats[0] || '未分类';
              if (!seenCats.has(cat.toLowerCase())) {
                seenCats.add(cat.toLowerCase());
                cleanCats.push(cat);
              }
              const rawClicks = Number(obj.clicks || 0);
              const clicks = Number.isFinite(rawClicks) && rawClicks > 0 ? Math.floor(rawClicks) : 0;
              normalizedEntries.push({ zh, en, ja, ko, category: cat, clicks });
            }
          }
          const current = reloadTranslationLexicon();
          let finalCats: string[];
          let finalEntries: LexiconEntry[];
          if (mode === 'overwrite') {
            finalCats = cleanCats.length > 0 ? cleanCats : ['未分类'];
            finalEntries = normalizedEntries;
          } else {
            finalCats = [...current.categories];
            const existingCatLowers = new Set(finalCats.map((c) => c.toLowerCase()));
            for (const c of cleanCats) {
              if (!existingCatLowers.has(c.toLowerCase())) {
                existingCatLowers.add(c.toLowerCase());
                finalCats.push(c);
              }
            }
            if (finalCats.length === 0) finalCats = ['未分类'];

            finalEntries = current.entries.map((e) => ({ ...e, zh: [...e.zh], en: [...e.en], ja: [...e.ja], ko: [...e.ko] }));
            const keyToIdx = new Map<string, number>();
            finalEntries.forEach((existing, idx) => {
              for (const z of existing.zh) {
                const zk = normalizeCompareCollapsed(z);
                if (zk && !keyToIdx.has(zk)) keyToIdx.set(zk, idx);
              }
            });
            for (const imp of normalizedEntries) {
              let matchedIdx = -1;
              for (const z of imp.zh) {
                const zk = normalizeCompareCollapsed(z);
                if (zk && keyToIdx.has(zk)) {
                  matchedIdx = keyToIdx.get(zk) ?? -1;
                  break;
                }
              }
              if (matchedIdx >= 0) {
                const prev = finalEntries[matchedIdx];
                finalEntries[matchedIdx] = {
                  zh: normalizeLexiconTermList([...prev.zh, ...imp.zh]),
                  en: normalizeLexiconTermList([...prev.en, ...imp.en]),
                  ja: normalizeLexiconTermList([...prev.ja, ...imp.ja]),
                  ko: normalizeLexiconTermList([...prev.ko, ...imp.ko]),
                  category: String(prev.category || '').trim() || imp.category,
                  clicks: Math.max(Number(prev.clicks || 0), Number(imp.clicks || 0)),
                };
              } else {
                const newIdx = finalEntries.length;
                finalEntries.push(imp);
                for (const z of imp.zh) {
                  const zk = normalizeCompareCollapsed(z);
                  if (zk && !keyToIdx.has(zk)) keyToIdx.set(zk, newIdx);
                }
              }
            }
          }
          saveLexiconCategories(finalCats);
          saveTranslationLexicon(finalEntries);
          summary.builtin_lexicon = {
            categoriesCount: LEXICON.categories.length,
            entriesCount: LEXICON.entries.length,
            importedCount: normalizedEntries.length,
          };
        }

        if (Array.isArray(bundle.custom_lexicon)) {
          summary.custom_lexicon = replaceCustomLexiconEntries(
            bundle.custom_lexicon as Array<Record<string, unknown>>,
            mode,
          );
        }
      }

      translateCache.clear();
      res.json({ ok: true, imported: summary });
    } catch (err) {
      res.status(400).json({ detail: `导入备份失败: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.get('/api/downloads/file', (req: Request, res: Response) => {
    try {
      const relPath = String(req.query.path || '');
      const customDir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
      const inline = String(req.query.inline || '') === '1';
      const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const ext = path.extname(fullPath).toLowerCase();
      const safeInlineExts = new Set([
        '.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.jfif', '.bmp', '.heic',
        '.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.3gp', '.ogv',
        '.txt', '.json',
      ]);
      if (inline && safeInlineExts.has(ext)) {
        res.sendFile(fullPath);
        return;
      }
      res.download(fullPath, path.basename(fullPath));
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  // ---------------- Global Deduplication History Ledger ----------------
  app.get('/api/history', async (req: Request, res: Response) => {
    await autoReconcileDeletedAiFilesAndSyncTg(false);
    const q = String(req.query.q || '');
    const data = listHistoryEntries(q);
    res.json({
      ok: true,
      total: data.total,
      path: IS_CLOUD_SANDBOX ? 'downloaded_history.txt' : data.path,
      db_path: IS_CLOUD_SANDBOX ? 'console_data.sqlite3' : data.dbPath,
      entries: data.entries,
    });
  });

  app.post('/api/history/delete', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { id?: number; lineIndex?: number; raw?: string; clearAll?: boolean };
    const { tgRecallTargets, ...rest } = deleteHistoryEntry({
      id: typeof body.id === 'number' ? body.id : undefined,
      lineIndex: typeof body.lineIndex === 'number' ? body.lineIndex : undefined,
      raw: typeof body.raw === 'string' ? body.raw : undefined,
      clearAll: Boolean(body.clearAll),
    });
    const tgRecall = await recallTgMessagesForCleanup(tgRecallTargets);
    res.json({ ok: true, ...rest, tgRecall });
  });

  app.post('/api/history/open', (_req: Request, res: Response) => {
    const histPath = getHistoryFilePath();
    if (!fs.existsSync(histPath)) {
      fs.mkdirSync(path.dirname(histPath), { recursive: true });
      fs.writeFileSync(histPath, '# 全局下载去重台账 | 格式: 文件名 | 平台:ID | 来源链接 | 时间\n', 'utf-8');
    }
    if (process.platform === 'win32') {
      spawn('notepad.exe', [histPath], { detached: true, stdio: 'ignore' }).unref();
      res.json({ ok: true, opened: true, path: histPath, message: '已在记事本中打开全局去重文本 downloaded_history.txt' });
      return;
    }
    res.json({
      ok: true,
      opened: false,
      path: IS_CLOUD_SANDBOX ? 'downloaded_history.txt' : histPath,
      message: '请点击右侧「管理去重记录」直接查看或删条。',
    });
  });

  app.get('/api/ai-filter/records', async (req: Request, res: Response) => {
    const outputDir = String(req.query.output_dir || '').trim();
    await autoReconcileDeletedAiFilesAndSyncTg(false, outputDir);
    const rawVerdict = String(req.query.verdict || 'all').trim().toLowerCase();
    const verdict = rawVerdict === 'passed' || rawVerdict === 'rejected' ? rawVerdict : 'all';
    const q = String(req.query.q || '');
    const presetId = String(req.query.preset_id || req.query.presetId || '');
    const data = listAiFilterRecords(verdict, q, presetId);
    res.json({ ok: true, ...data });
  });

  app.post('/api/ai-filter/records/delete', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      id?: number;
      verdict?: string;
      preset_id?: string;
      presetId?: string;
      clearAll?: boolean;
    };
    const v = body.verdict === 'passed' || body.verdict === 'rejected' ? body.verdict : undefined;
    const rawPid = typeof body.preset_id === 'string' ? body.preset_id : typeof body.presetId === 'string' ? body.presetId : undefined;
    const { tgRecallTargets, ...rest } = deleteAiFilterRecords({
      id: typeof body.id === 'number' ? body.id : undefined,
      verdict: v,
      presetId: rawPid,
      clearAll: Boolean(body.clearAll),
    });
    const tgRecall = await recallTgMessagesForCleanup(tgRecallTargets);
    res.json({ ok: true, ...rest, tgRecall });
  });

  app.post('/api/ai-filter/records/reject', async (req: Request, res: Response) => {
    const recordId = Number(req.body?.id);
    if (!Number.isInteger(recordId) || recordId <= 0) {
      res.status(400).json({ detail: '无效的记录 ID' });
      return;
    }
    const rec = getAiFilterRecordById(recordId);
    if (!rec) {
      res.status(404).json({ detail: '未找到对应 AI 记录' });
      return;
    }

    let deletedFile = false;
    try {
      const rawOutputDir = String(req.body?.output_dir || './downloads');
      lastTrackedOutputDir = rawOutputDir;
      const { resolvedDir } = resolveConfinedOutputDir(rawOutputDir);
      const aiCfg = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
      const matchedPreset = aiCfg.ai_filter_prompt_presets.find((p) => p.id === rec.preset_id);
      const rawFolder =
        String(req.body?.preset_folder || '').trim() ||
        String(matchedPreset?.folderName || '').trim() ||
        String(rec.preset_name || '').trim();
      const presetFolder = rawFolder
        ? sanitizePresetFolderName(rawFolder, undefined, rec.preset_id || 'ai_preset')
        : '';

      if (String(rec.verdict || '').toLowerCase() === 'passed' && fs.existsSync(resolvedDir)) {
        const cleanFname = rec.filename ? path.basename(String(rec.filename).trim()) : '';
        const cleanAuthor = String(rec.author || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
        const pairKey = String(rec.x_pair_key || '').trim();
        const isTgRecord = pairKey.toLowerCase().startsWith('tg:');
        const candidates: string[] = [];
        if (cleanFname) {
          if (presetFolder) {
            if (cleanAuthor) candidates.push(path.resolve(resolvedDir, presetFolder, cleanAuthor, cleanFname));
            candidates.push(path.resolve(resolvedDir, presetFolder, cleanFname));
          }
          candidates.push(path.resolve(resolvedDir, cleanFname));
          if (cleanAuthor) {
            candidates.push(path.resolve(resolvedDir, 'twitter', cleanAuthor, cleanFname));
            candidates.push(path.resolve(resolvedDir, 'telegram', cleanAuthor, cleanFname));
            candidates.push(path.resolve(resolvedDir, cleanAuthor, cleanFname));
          }
        }
        let targetToDelete = candidates.find((c) => {
          if (c !== resolvedDir && !c.startsWith(resolvedDir + path.sep)) return false;
          try {
            const st = fs.lstatSync(c);
            return st.isFile() && !st.isSymbolicLink();
          } catch {
            return false;
          }
        });
        if (!targetToDelete && !isTgRecord) {
          const idx = buildLocalThumbIndex(resolvedDir, true);
          const tweetId = String(rec.x_tweet_id || '').trim();
          const stem = cleanFname ? path.basename(cleanFname, path.extname(cleanFname)).toLowerCase() : '';
          const indexedHit =
            (cleanFname ? idx.byName.get(cleanFname.toLowerCase()) : undefined) ||
            (stem ? idx.byStem.get(stem) : undefined) ||
            (pairKey ? idx.byPair.get(pairKey) : undefined) ||
            (!pairKey && tweetId ? idx.byTid.get(tweetId) : undefined);
          if (
            indexedHit &&
            (indexedHit === resolvedDir || indexedHit.startsWith(resolvedDir + path.sep))
          ) {
            try {
              const st = fs.lstatSync(indexedHit);
              if (st.isFile() && !st.isSymbolicLink()) targetToDelete = indexedHit;
            } catch {
              // ignore
            }
          }
        }
        if (targetToDelete) {
          fs.unlinkSync(targetToDelete);
          invalidateLocalThumbIndexCache();
          deletedFile = true;
        }
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const { tgRecallTargets, ...result } = rejectPassedAiFilterRecord(recordId, reason);
      const tgRecall = await recallTgMessagesForCleanup(tgRecallTargets);
      res.json({ ok: true, deletedFile, ...result, tgRecall });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ai-filter/rescue', async (req: Request, res: Response) => {
    const rawItems = Array.isArray(req.body?.items) ? (req.body.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) {
      res.status(400).json({ detail: '请至少选择一条需要补下载的记录' });
      return;
    }
    const rawOutputDir = String(req.body?.output_dir || './downloads');
    lastTrackedOutputDir = rawOutputDir;
    const { resolvedDir } = resolveConfinedOutputDir(rawOutputDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    const folderMode = String(req.body?.folder_mode || 'flat').trim().toLowerCase();
    const aiCfg = normalizeAiFilterSettings(userSettings, DEFAULT_AI_FILTER_SETTINGS);
    const presetLookup = new Map(aiCfg.ai_filter_prompt_presets.map((p) => [p.id, p]));
    const saved: Array<{ preset_id: string; x_pair_key: string; filename: string; relPath: string; size: number }> = [];
    const failed: Array<{ x_pair_key: string; error: string }> = [];
    const rescuedDeliveryItems: Array<{ presetId: string; presetName: string; item: TgDeliveryItem }> = [];
    const allowedHostRe = /(?:^|\.)(?:twimg\.com|x\.com|twitter\.com)$/i;

    for (const item of rawItems.slice(0, 100)) {
      const pairKey = String(item.x_pair_key || item.x_tweet_id || '').trim();
      const origUrl = String(item.orig_url || item.media_url || '').trim();
      const itemPresetId =
        String(item.preset_id || req.body?.preset_id || '')
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 64) || LEGACY_ARCHIVE_PRESET_ID;
      const matchedPreset = presetLookup.get(itemPresetId);
      const itemPresetName = (
        String(item.preset_name || '').trim() ||
        matchedPreset?.name ||
        (itemPresetId === LEGACY_ARCHIVE_PRESET_ID ? LEGACY_ARCHIVE_PRESET_NAME : itemPresetId)
      ).slice(0, 60);
      const rawFolder =
        String(item.preset_folder || req.body?.preset_folder || '').trim() ||
        matchedPreset?.folderName ||
        itemPresetName;
      const safePresetFolder = sanitizePresetFolderName(rawFolder, undefined, itemPresetId);
      const presetDir = path.resolve(resolvedDir, safePresetFolder);
      if (presetDir !== resolvedDir && !presetDir.startsWith(resolvedDir + path.sep)) {
        failed.push({ x_pair_key: pairKey, error: '预设子目录路径无效' });
        continue;
      }

      const tgLinkM = origUrl.match(/^tg:\/\/(-?\d+)\/(\d+)$/i);
      const tgPairM = pairKey.match(/^tg:(-?\d+)_(\d+)$/i);
      const isTg = Boolean(tgLinkM || tgPairM);

      if (isTg) {
        try {
          const tgChatId = (tgLinkM ? tgLinkM[1] : tgPairM?.[1]) || '';
          const tgMsgId = Number((tgLinkM ? tgLinkM[2] : tgPairM?.[2]) || 0);
          if (!tgChatId || !Number.isFinite(tgMsgId) || tgMsgId <= 0) {
            throw new Error('缺少有效的 Telegram 消息标识');
          }
          const dl = await downloadTgMessageOrigBytes(tgChatId, tgMsgId);
          const author = String(item.author || 'Telegram').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'Telegram';
          const fname = path.basename(
            String(item.filename || `${tgMsgId}_1.${dl.ext || 'jpg'}`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'),
          );
          const targetDir = folderMode !== 'flat' ? path.join(presetDir, author) : presetDir;
          fs.mkdirSync(targetDir, { recursive: true });
          const relTarget = folderMode !== 'flat' ? `${safePresetFolder}/${author}/${fname}` : `${safePresetFolder}/${fname}`;
          const targetPath = resolveConfinedFilePath(relTarget, rawOutputDir);
          fs.writeFileSync(targetPath, dl.bytes);
          let sourceUrl = String(item.source_url || '').trim();
          if (!sourceUrl && /^https?:\/\//i.test(String(item.media_url || '').trim())) {
            sourceUrl = String(item.media_url || '').trim();
          }
          const effectivePair = pairKey || `tg:${tgChatId}_${tgMsgId}`;
          appendHistoryEntry({ filename: fname, platformId: effectivePair, url: sourceUrl });
          upsertAiFilterRecord({
            preset_id: itemPresetId,
            preset_name: itemPresetName,
            verdict: 'passed',
            x_pair_key: effectivePair,
            x_tweet_id: '',
            author,
            filename: fname,
            media_url: String(item.media_url || origUrl),
            thumb_url: String(item.thumb_url || ''),
            orig_url: origUrl || `tg://${tgChatId}/${tgMsgId}`,
            source_url: sourceUrl,
            reason: '人工复核补下载',
            model: 'manual_rescue',
            local_path: targetPath,
          });
          invalidateLocalThumbIndexCache();
          saved.push({
            preset_id: itemPresetId,
            x_pair_key: effectivePair,
            filename: fname,
            relPath: path.relative(resolvedDir, targetPath).replace(/\\/g, '/'),
            size: dl.bytes.length,
          });
          rescuedDeliveryItems.push({
            presetId: itemPresetId,
            presetName: itemPresetName,
            item: {
              mediaKey: effectivePair,
              platform: 'telegram',
              presetId: itemPresetId,
              presetName: itemPresetName,
              localPath: targetPath,
              sourceUrl,
              author,
              sourceChatId: tgChatId,
              tgMsgId,
              allowDeleteLocal: true,
            },
          });
        } catch (err) {
          failed.push({ x_pair_key: pairKey, error: err instanceof Error ? err.message : String(err) });
        }
        continue;
      }

      try {
        const parsed = new URL(origUrl);
        if (!['http:', 'https:'].includes(parsed.protocol) || !allowedHostRe.test(parsed.hostname)) {
          throw new Error('非受信任的 X 媒体域名');
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 20000);
        try {
          const resp = await fetch(origUrl, { signal: ctrl.signal, headers: { Referer: 'https://x.com/' } });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const buf = Buffer.from(await resp.arrayBuffer());
          const author = String(item.author || 'unknown').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'unknown';
          const fname = path.basename(String(item.filename || `${pairKey || Date.now()}.jpg`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'));
          const targetDir = folderMode !== 'flat' ? path.join(presetDir, author) : presetDir;
          fs.mkdirSync(targetDir, { recursive: true });
          const relTarget = folderMode !== 'flat' ? `${safePresetFolder}/${author}/${fname}` : `${safePresetFolder}/${fname}`;
          const targetPath = resolveConfinedFilePath(relTarget, rawOutputDir);
          fs.writeFileSync(targetPath, buf);
          const tid = String(item.x_tweet_id || '').trim();
          const sourceUrl = String(item.source_url || (tid ? `https://x.com/${author}/status/${tid}` : '')).trim();
          const effectivePair = pairKey || fname;
          appendHistoryEntry({ filename: fname, platformId: `x:${effectivePair}`, url: sourceUrl });
          upsertAiFilterRecord({
            preset_id: itemPresetId,
            preset_name: itemPresetName,
            verdict: 'passed',
            x_pair_key: effectivePair,
            x_tweet_id: tid,
            author,
            filename: fname,
            media_url: String(item.media_url || origUrl),
            thumb_url: String(item.thumb_url || ''),
            orig_url: origUrl,
            source_url: sourceUrl,
            reason: '人工复核补下载',
            model: 'manual_rescue',
            local_path: targetPath,
          });
          if (saved.length >= 0) invalidateLocalThumbIndexCache();
          saved.push({
            preset_id: itemPresetId,
            x_pair_key: pairKey,
            filename: fname,
            relPath: path.relative(resolvedDir, targetPath).replace(/\\/g, '/'),
            size: buf.length,
          });
          rescuedDeliveryItems.push({
            presetId: itemPresetId,
            presetName: itemPresetName,
            item: {
              mediaKey: effectivePair.startsWith('x:') ? effectivePair : `x:${effectivePair}`,
              platform: 'x',
              presetId: itemPresetId,
              presetName: itemPresetName,
              localPath: targetPath,
              sourceUrl,
              author,
              allowDeleteLocal: true,
            },
          });
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        failed.push({ x_pair_key: pairKey, error: err instanceof Error ? err.message : String(err) });
      }
    }

    let tgPush: {
      enabled: boolean;
      skippedOffline: boolean;
      sentCount: number;
      skippedDupCount: number;
      failedCount: number;
      deletedLocalCount: number;
      targets: Array<Record<string, unknown>>;
      error?: string;
    } | null = null;

    if (aiCfg.ai_filter_tg_push_enabled && rescuedDeliveryItems.length > 0) {
      tgPush = {
        enabled: true,
        skippedOffline: false,
        sentCount: 0,
        skippedDupCount: 0,
        failedCount: 0,
        deletedLocalCount: 0,
        targets: [],
      };
      if (!getTgStatus().isAuthorized) {
        await tryAutoRestoreTgIfIdle();
      }
      if (!getTgStatus().isAuthorized) {
        tgPush.skippedOffline = true;
      } else {
        const pushOpts: TgPushOpts = {
          enabled: true,
          targetMode: aiCfg.ai_filter_tg_target_mode === 'existing' ? 'existing' : 'auto_preset',
          targetChatId: normalizeAiTgTargetChatId(aiCfg.ai_filter_tg_target_chat_id),
          targetTitle: String(aiCfg.ai_filter_tg_target_title || '').trim(),
          groupTemplate: normalizeAiTgGroupTemplate(
            aiCfg.ai_filter_tg_group_template || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
          ),
          albumBatch: aiCfg.ai_filter_tg_album_batch !== false,
          includeSource: aiCfg.ai_filter_tg_include_source !== false,
          deleteLocal: Boolean(aiCfg.ai_filter_tg_delete_local),
        };
        const buckets = new Map<string, { presetId: string; presetName: string; items: TgDeliveryItem[] }>();
        for (const entry of rescuedDeliveryItems) {
          const bKey = pushOpts.targetMode === 'existing' ? '__existing__' : entry.presetId;
          let bucket = buckets.get(bKey);
          if (!bucket) {
            bucket = { presetId: entry.presetId, presetName: entry.presetName, items: [] };
            buckets.set(bKey, bucket);
          }
          bucket.items.push(entry.item);
        }
        for (const bucket of buckets.values()) {
          try {
            const dRes = await deliverExternalItemsToTg({
              presetId: bucket.presetId,
              presetName: bucket.presetName,
              pushOpts,
              items: bucket.items,
              onDeletedLocal: () => invalidateLocalThumbIndexCache(),
            });
            if (!dRes) {
              tgPush.skippedOffline = true;
              continue;
            }
            tgPush.sentCount += dRes.sent;
            tgPush.skippedDupCount += dRes.skippedDup;
            tgPush.failedCount += dRes.failed;
            tgPush.deletedLocalCount += dRes.deletedLocal;
            tgPush.targets.push({ title: dRes.targetTitle, ...dRes });
          } catch (pushErr) {
            tgPush.failedCount += bucket.items.length;
            tgPush.error = pushErr instanceof Error ? pushErr.message : String(pushErr);
          }
        }
      }
    }

    res.json({ ok: true, saved, failed, savedCount: saved.length, tgPush, counts: getAiFilterCounts() });
  });

  // ---------------- Ledger Media Thumbnail Endpoint ----------------
  const thumbImageExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.jfif', '.bmp', '.heic']);
  const thumbVideoHintRe = /\.(?:mp4|m4v|mov|webm|mkv|avi|ts|flv|wmv|m3u8|mpd|gifv|3gp|ogv)$/i;
  const allowedThumbHostRe = /(?:^|\.)(?:twimg\.com|x\.com|twitter\.com)$/i;
  const remoteThumbCache = new Map<string, { ts: number; mime: string; buf: Buffer }>();
  const syndicationCache = new Map<string, { ts: number; urls: string[] }>();
  const inFlightThumbFetches = new Map<string, Promise<{ buf: Buffer; mime: string }>>();
  const MAX_REMOTE_THUMB_CONCURRENCY = 6;
  let activeRemoteThumbCount = 0;
  const remoteThumbWaiters: Array<() => void> = [];

  const acquireRemoteThumbSlot = (): Promise<void> => {
    if (activeRemoteThumbCount < MAX_REMOTE_THUMB_CONCURRENCY) {
      activeRemoteThumbCount += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      remoteThumbWaiters.push(() => {
        activeRemoteThumbCount += 1;
        resolve();
      });
    });
  };

  const releaseRemoteThumbSlot = (): void => {
    activeRemoteThumbCount = Math.max(0, activeRemoteThumbCount - 1);
    const next = remoteThumbWaiters.shift();
    if (next) next();
  };

  const buildLocalThumbIndex = (root: string, forceRefresh = false) => {
    const now = Date.now();
    const cached = localThumbIndexCache.get(root);
    if (!forceRefresh && cached && now - cached.ts < 10000) return cached;
    const byName = new Map<string, string>();
    const byStem = new Map<string, string>();
    const byPair = new Map<string, string>();
    const byTid = new Map<string, string>();
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full);
          continue;
        }
        if (!ent.isFile() || ent.isSymbolicLink()) continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (!thumbImageExts.has(ext)) continue;
        const nl = ent.name.toLowerCase();
        if (!byName.has(nl)) byName.set(nl, full);
        const stem = path.basename(ent.name, ext).toLowerCase();
        if (stem && !byStem.has(stem)) byStem.set(stem, full);
        const pairM = ent.name.match(/(\d{15,20})_(\d{1,3})(?=[._\s-]|$)/);
        if (pairM) {
          const pk = `${pairM[1]}_${pairM[2]}`;
          if (!byPair.has(pk)) byPair.set(pk, full);
        } else {
          const tidM = ent.name.match(/(\d{15,20})/);
          if (tidM && !byTid.has(tidM[1])) byTid.set(tidM[1], full);
        }
      }
    };
    if (fs.existsSync(root)) walk(root);
    const entry = { ts: Date.now(), byName, byStem, byPair, byTid };
    localThumbIndexCache.set(root, entry);
    return entry;
  };

  const lookupLocalThumbInIndex = (
    idx: {
      byName: Map<string, string>;
      byStem: Map<string, string>;
      byPair: Map<string, string>;
      byTid: Map<string, string>;
    },
    cleanFname: string,
    xPairKey: string,
    xTweetId: string,
  ): string | null => {
    if (cleanFname) {
      const byN = idx.byName.get(cleanFname.toLowerCase());
      if (byN && fs.existsSync(byN)) return byN;
      const ext = path.extname(cleanFname);
      const stem = (ext ? cleanFname.slice(0, -ext.length) : cleanFname).toLowerCase();
      const byS = stem ? idx.byStem.get(stem) : undefined;
      if (byS && fs.existsSync(byS)) return byS;
    }
    if (xPairKey) {
      const byP = idx.byPair.get(xPairKey);
      if (byP && fs.existsSync(byP)) return byP;
    }
    if (xTweetId) {
      const byT = idx.byPair.get(`${xTweetId}_1`) || idx.byTid.get(xTweetId);
      if (byT && fs.existsSync(byT)) return byT;
    }
    return null;
  };

  const findLocalThumbFile = (opts: {
    dir: string;
    filename: string;
    author: string;
    presetFolder: string;
    xPairKey: string;
    xTweetId: string;
    allowFuzzy?: boolean;
  }): string | null => {
    let root = '';
    try {
      root = resolveConfinedOutputDir(opts.dir || './downloads').resolvedDir;
    } catch {
      return null;
    }
    if (!fs.existsSync(root)) return null;
    const cleanFname = opts.filename ? path.basename(opts.filename.trim()) : '';
    const cleanAuthor = opts.author.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const cleanPreset = opts.presetFolder.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');

    if (cleanFname) {
      const cands: string[] = [];
      if (cleanPreset) {
        if (cleanAuthor) cands.push(path.resolve(root, cleanPreset, cleanAuthor, cleanFname));
        cands.push(path.resolve(root, cleanPreset, cleanFname));
      }
      if (cleanAuthor) {
        cands.push(path.resolve(root, 'twitter', cleanAuthor, cleanFname));
        cands.push(path.resolve(root, 'telegram', cleanAuthor, cleanFname));
        cands.push(path.resolve(root, cleanAuthor, cleanFname));
      }
      cands.push(path.resolve(root, cleanFname));
      for (const c of cands) {
        if (c !== root && !c.startsWith(root + path.sep)) continue;
        try {
          if (fs.existsSync(c)) {
            const st = fs.lstatSync(c);
            if (st.isFile() && !st.isSymbolicLink() && thumbImageExts.has(path.extname(c).toLowerCase())) {
              return c;
            }
          }
        } catch {
          // ignore
        }
      }
    }

    if (opts.allowFuzzy === false) return null;

    const idx = buildLocalThumbIndex(root, false);
    const firstHit = lookupLocalThumbInIndex(idx, cleanFname, opts.xPairKey, opts.xTweetId);
    if (firstHit) return firstHit;
    if (Date.now() - idx.ts > 1500) {
      const refreshed = buildLocalThumbIndex(root, true);
      const retryHit = lookupLocalThumbInIndex(refreshed, cleanFname, opts.xPairKey, opts.xTweetId);
      if (retryHit) return retryHit;
    }
    return null;
  };

  const toSmallXThumbUrl = (rawUrl: string): string => {
    try {
      const parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || !allowedThumbHostRe.test(parsed.hostname)) {
        return '';
      }
      const lower = rawUrl.toLowerCase();
      if (lower.includes('video.twimg.com') || thumbVideoHintRe.test(parsed.pathname)) {
        return '';
      }
      if (parsed.hostname.endsWith('pbs.twimg.com') && parsed.pathname.includes('/media/')) {
        const cleanPath = parsed.pathname.replace(/:(?:orig|large|medium|small|thumb|4096x4096)$/i, '');
        const lastSeg = cleanPath.split('/').pop() || '';
        const dotIdx = lastSeg.lastIndexOf('.');
        const finalPath = dotIdx > 0 && !parsed.searchParams.get('format')
          ? cleanPath.slice(0, cleanPath.length - (lastSeg.length - dotIdx))
          : cleanPath;
        return `${parsed.protocol}//${parsed.host}${finalPath}?format=jpg&name=small`;
      }
      return rawUrl;
    } catch {
      return '';
    }
  };

  const detectImageMimeBuf = (buf: Buffer, ctHeader = ''): string => {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'image/gif';
    const ct = ctHeader.split(';')[0].trim().toLowerCase();
    if (ct === 'image/jpeg' || ct === 'image/jpg') return 'image/jpeg';
    if (ct === 'image/png' || ct === 'image/webp' || ct === 'image/gif') return ct;
    return '';
  };

  const spawnCurlBytesOnce = (
    urlStr: string,
    proxyUrl: string,
    extraHeaders: string[],
    ua: string,
    maxBytes = 8 * 1024 * 1024,
    timeoutMs = 10000,
  ): Promise<Buffer> => {
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const maxSec = Math.max(5, Math.ceil(timeoutMs / 1000));
    const cfg = [
      `url = "${esc(urlStr)}"`,
      `proxy = "${esc(proxyUrl)}"`,
      'location',
      'connect-timeout = 6',
      `max-time = ${maxSec}`,
      'write-out = "\\n__HTTP_CODE__:%{http_code}"',
      'silent',
      'show-error',
      `user-agent = "${ua}"`,
      ...extraHeaders.map((h) => `header = "${esc(h)}"`),
    ];
    return new Promise<Buffer>((resolve, reject) => {
      const child = spawn(curlBin, ['-K', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const chunks: Buffer[] = [];
      let total = 0;
      let errOut = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('timeout'));
      }, timeoutMs + 2000);
      child.stdout.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total <= maxBytes + 128) chunks.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        errOut += chunk.toString('utf-8');
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const fullBuf = Buffer.concat(chunks);
        const markerBuf = Buffer.from('\n__HTTP_CODE__:');
        const idx = fullBuf.lastIndexOf(markerBuf);
        if (idx === -1) {
          if (code !== 0) {
            reject(new Error(errOut.trim() || `curl ${code}`));
            return;
          }
          resolve(fullBuf.subarray(0, maxBytes));
          return;
        }
        const statusCode = parseInt(fullBuf.subarray(idx + markerBuf.length).toString('utf-8').trim(), 10) || 0;
        if (statusCode < 200 || statusCode >= 400) {
          reject(new Error(statusCode > 0 ? `HTTP ${statusCode}` : (errOut.trim() || `curl ${code}`)));
          return;
        }
        resolve(fullBuf.subarray(0, Math.min(idx, maxBytes)));
      });
      child.stdin.write(`${cfg.join('\n')}\n`);
      child.stdin.end();
    });
  };

  const spawnCurlBytes = async (
    urlStr: string,
    proxyUrl: string,
    extraHeaders: string[],
    ua: string,
    maxBytes = 8 * 1024 * 1024,
    timeoutMs = 10000,
  ): Promise<Buffer> => {
    const upgraded = upgradeSocksRemoteDns(proxyUrl);
    try {
      return await spawnCurlBytesOnce(urlStr, proxyUrl, extraHeaders, ua, maxBytes, timeoutMs);
    } catch (err) {
      if (upgraded && upgraded !== proxyUrl) {
        return await spawnCurlBytesOnce(urlStr, upgraded, extraHeaders, ua, maxBytes, timeoutMs);
      }
      throw err;
    }
  };

  const fetchThumbViaProxyOrDirect = async (
    urlStr: string,
    opts?: { maxBytes?: number; timeoutMs?: number },
  ): Promise<{ buf: Buffer; mime: string }> => {
    const maxBytes = Math.max(1024 * 1024, opts?.maxBytes ?? 8 * 1024 * 1024);
    const timeoutMs = Math.max(5000, opts?.timeoutMs ?? 10000);
    const inflightKey = `${urlStr}|${maxBytes}`;
    const existing = inFlightThumbFetches.get(inflightKey);
    if (existing) return existing;

    const run = (async (): Promise<{ buf: Buffer; mime: string }> => {
      await acquireRemoteThumbSlot();
      try {
        const proxyUrl = getEffectiveRuntimeProxy();
        const authToken = String(userSettings.auth_token || '').trim();
        const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
        const routes = buildProxyRouteCandidates(proxyUrl, true, true);
        let lastErr: Error = new Error('fetch failed');

        for (const routeProxy of routes) {
          if (routeProxy && !(await isProxyTcpReachable(routeProxy, 1000))) {
            continue;
          }
          try {
            if (routeProxy) {
              const hdrs = ['Referer: https://x.com/'];
              if (authToken) hdrs.push(`Cookie: auth_token=${authToken}`);
              const buf = await spawnCurlBytes(urlStr, routeProxy, hdrs, ua, maxBytes, timeoutMs);
              const mime = detectImageMimeBuf(buf);
              if (!mime) throw new Error('invalid image');
              return { buf, mime };
            }
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), timeoutMs);
            try {
              const resp = await fetch(urlStr, {
                signal: ctrl.signal,
                headers: {
                  'User-Agent': ua,
                  Referer: 'https://x.com/',
                  ...(authToken ? { Cookie: `auth_token=${authToken}` } : {}),
                },
              });
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              const rawBuf = Buffer.from(await resp.arrayBuffer());
              const buf = rawBuf.length > maxBytes ? rawBuf.subarray(0, maxBytes) : rawBuf;
              const mime = detectImageMimeBuf(buf, resp.headers.get('content-type') || '');
              if (!mime) throw new Error('invalid image');
              return { buf, mime };
            } finally {
              clearTimeout(timer);
            }
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error(String(err));
          }
        }
        throw lastErr;
      } finally {
        releaseRemoteThumbSlot();
      }
    })();

    inFlightThumbFetches.set(inflightKey, run);
    try {
      return await run;
    } finally {
      inFlightThumbFetches.delete(inflightKey);
    }
  };

  const fetchSyndicationPhotoUrls = async (tweetId: string): Promise<string[]> => {
    const cleanTid = tweetId.trim();
    if (!/^\d{10,22}$/.test(cleanTid)) return [];
    const now = Date.now();
    const cached = syndicationCache.get(cleanTid);
    if (cached) {
      const ttl = cached.urls.length > 0 ? 300000 : 20000;
      if (now - cached.ts < ttl) return cached.urls;
    }

    const endpoint = `https://cdn.syndication.twimg.com/tweet-result?id=${cleanTid}&token=x`;
    const proxyUrl = getEffectiveRuntimeProxy();
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    const routes = buildProxyRouteCandidates(proxyUrl, true, true);

    let urls: string[] = [];
    for (const routeProxy of routes) {
      if (routeProxy && !(await isProxyTcpReachable(routeProxy, 1000))) {
        continue;
      }
      try {
        let rawJson = '';
        if (routeProxy) {
          const buf = await spawnCurlBytes(endpoint, routeProxy, ['Accept: application/json', 'Referer: https://x.com/'], ua, 2 * 1024 * 1024);
          rawJson = buf.toString('utf-8');
        } else {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          try {
            const resp = await fetch(endpoint, {
              signal: ctrl.signal,
              headers: { 'User-Agent': ua, Accept: 'application/json', Referer: 'https://x.com/' },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            rawJson = await resp.text();
          } finally {
            clearTimeout(timer);
          }
        }
        const parsed = JSON.parse(rawJson) as {
          mediaDetails?: Array<{ type?: string; media_url_https?: string }>;
          photos?: Array<{ url?: string }>;
        };
        const out: string[] = [];
        if (Array.isArray(parsed.mediaDetails)) {
          for (const md of parsed.mediaDetails) {
            if (md && (md.type === 'photo' || !md.type) && typeof md.media_url_https === 'string' && md.media_url_https) {
              out.push(md.media_url_https);
            }
          }
        }
        if (out.length === 0 && Array.isArray(parsed.photos)) {
          for (const ph of parsed.photos) {
            if (ph && typeof ph.url === 'string' && ph.url) out.push(ph.url);
          }
        }
        if (out.length > 0) {
          urls = out;
          break;
        }
      } catch {
        // try next route
      }
    }
    if (syndicationCache.size >= 400) {
      const firstKey = syndicationCache.keys().next().value;
      if (firstKey) syndicationCache.delete(firstKey);
    }
    syndicationCache.set(cleanTid, { ts: Date.now(), urls });
    return urls;
  };

  const parseAiVisionResponseText = (rawText: string): { match: boolean; reason: string } => {
    let cleaned = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const jsonM = cleaned.match(/\{[\s\S]*\}/);
    if (jsonM) {
      try {
        const obj = JSON.parse(jsonM[0]) as { match?: unknown; reason?: unknown };
        if (obj && typeof obj === 'object' && !Array.isArray(obj) && obj.match !== undefined) {
          const mv = obj.match;
          let isMatch = false;
          if (typeof mv === 'boolean') isMatch = mv;
          else if (typeof mv === 'number') isMatch = mv !== 0;
          else isMatch = ['true', '1', 'yes', '符合', '通过', '命中'].includes(String(mv).trim().toLowerCase());
          const reason = String(obj.reason || '').replace(/\s+/g, ' ').trim().slice(0, 60) || (isMatch ? '符合筛选条件' : '不符合筛选条件');
          return { match: isMatch, reason };
        }
      } catch {
        // fallback below
      }
    }
    const boolM = cleaned.match(/"match"\s*:\s*(true|false|1|0|"true"|"false")/i);
    if (boolM) {
      const tok = boolM[1].replace(/"/g, '').trim().toLowerCase();
      const isMatch = tok === 'true' || tok === '1';
      return { match: isMatch, reason: isMatch ? '符合筛选条件' : '不符合筛选条件' };
    }
    const low = cleaned.toLowerCase();
    if (low.includes('不符合') || low.includes('不满足') || low.includes('false')) {
      return { match: false, reason: cleaned.slice(0, 40) || '不符合筛选条件' };
    }
    if (low.includes('符合') || low.includes('满足') || low.includes('true')) {
      return { match: true, reason: cleaned.slice(0, 40) || '符合筛选条件' };
    }
    return { match: false, reason: 'AI 返回格式无法解析，判定跳过' };
  };

  const extractAssistantContentFromApiResp = (rawBody: string): string => {
    const data = JSON.parse(rawBody) as {
      choices?: Array<{ message?: { content?: unknown }; text?: unknown }>;
    };
    const choices = Array.isArray(data?.choices) ? data.choices : [];
    if (choices.length === 0) throw new Error('API 响应缺少 choices 字段');
    const msg = choices[0]?.message;
    const content = msg?.content ?? choices[0]?.text;
    if (Array.isArray(content)) {
      const joined = content
        .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text?: unknown }).text || '') : String(part || '')))
        .filter(Boolean)
        .join('\n')
        .trim();
      if (!joined) throw new Error('API 响应 content 为空');
      return joined;
    }
    const text = String(content || '').trim();
    if (!text) throw new Error('API 响应内容为空');
    return text;
  };

  const buildVisionJsonSchemaResponseFormat = () => ({
    type: 'json_schema',
    json_schema: {
      name: 'ai_vision_filter_verdict',
      strict: true,
      schema: {
        type: 'object',
        properties: {
          match: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['match', 'reason'],
        additionalProperties: false,
      },
    },
  });

  const stripVisionPayloadFor400 = (payload: Record<string, unknown>, stripDetail: boolean): Record<string, unknown> => {
    const out: Record<string, unknown> = { model: payload.model };
    const msgs = Array.isArray(payload.messages) ? payload.messages : [];
    out.messages = msgs.map((m) => {
      if (!m || typeof m !== 'object') return m;
      const msg = m as Record<string, unknown>;
      if (!stripDetail || !Array.isArray(msg.content)) return { ...msg };
      const cleanedParts = msg.content.map((part) => {
        if (part && typeof part === 'object' && (part as { type?: string }).type === 'image_url') {
          const img = ((part as { image_url?: Record<string, unknown> }).image_url) || {};
          return { type: 'image_url', image_url: { url: img.url } };
        }
        return part;
      });
      return { ...msg, content: cleanedParts };
    });
    return out;
  };

  const resolveTgPayloadAiContext = (payload: TgRunPayload, resolvedDir: string): TgAiVisionResolvedContext => {
    const presetCtx = resolveAiPresetContext(payload as unknown as Partial<RunTaskPayload>, resolvedDir, userSettings);
    const targetVisionModel = String(
      payload.ai_vision_model || userSettings.ai_vision_model || userSettings.grok_model || '',
    ).trim();
    const effCfg = getEffectiveGrokConfig(targetVisionModel);
    const fallbackEffort = normalizeAiVisionReasoningEffort(
      payload.ai_vision_reasoning_effort ?? userSettings.ai_vision_reasoning_effort ?? 'auto',
    );
    const visionParams = normalizeAiModelParams(
      payload.ai_vision_model_params || effCfg.visionModelParams || {},
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: fallbackEffort },
      false,
    );
    const requestedEffort = normalizeAiVisionReasoningEffort(
      payload.ai_vision_reasoning_effort || visionParams.grok_reasoning_effort || 'auto',
    );
    const profile = getModelParamProfile(effCfg.model, requestedEffort, visionParams.grok_response_format);
    const rawPolicy = String(payload.ai_filter_error_policy || presetCtx.aiCfg.ai_filter_error_policy || 'skip').trim().toLowerCase();
    return {
      activePresetId: presetCtx.activePresetId,
      activePresetName: presetCtx.activePresetName,
      presetFolderName: presetCtx.presetFolderName,
      presetDir: presetCtx.presetDir,
      skipPassedPresetIds: presetCtx.skipPassedPresetIds,
      skipRejectedPresetIds: presetCtx.skipRejectedPresetIds,
      batchSize: presetCtx.aiCfg.ai_filter_batch_size,
      prefetchSize: presetCtx.aiCfg.ai_filter_prefetch_size,
      filterPrompt: String(payload.ai_filter_prompt ?? presetCtx.aiCfg.ai_filter_prompt ?? '').trim(),
      errorPolicy: rawPolicy === 'download' ? 'download' : 'skip',
      skipPassed: payload.ai_filter_skip_passed ?? presetCtx.aiCfg.ai_filter_skip_passed,
      skipRejected: payload.ai_filter_skip_rejected ?? presetCtx.aiCfg.ai_filter_skip_rejected,
      maxImages: Number(payload.ai_filter_max_images ?? presetCtx.aiCfg.ai_filter_max_images ?? 0) || 0,
      visionModel: effCfg.model,
      visionReasoningEffort: requestedEffort,
      visionEffortEffective: profile.reasoningEffort.effective,
      visionParams: visionParams as unknown as Record<string, unknown>,
      apiBase: effCfg.apiBase,
      apiKey: effCfg.apiKey,
      unboundMultiKey: effCfg.unboundMultiKey,
      tgPushOpts: {
        enabled: Boolean(presetCtx.aiCfg.ai_filter_tg_push_enabled),
        targetMode: presetCtx.aiCfg.ai_filter_tg_target_mode === 'existing' ? 'existing' : 'auto_preset',
        targetChatId: normalizeAiTgTargetChatId(presetCtx.aiCfg.ai_filter_tg_target_chat_id),
        targetTitle: String(presetCtx.aiCfg.ai_filter_tg_target_title || '').trim(),
        groupTemplate: normalizeAiTgGroupTemplate(
          presetCtx.aiCfg.ai_filter_tg_group_template || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
        ),
        albumBatch: presetCtx.aiCfg.ai_filter_tg_album_batch !== false,
        includeSource: presetCtx.aiCfg.ai_filter_tg_include_source !== false,
        deleteLocal: Boolean(presetCtx.aiCfg.ai_filter_tg_delete_local),
        tagHint: String(payload.tags_input ?? payload.tags ?? '').trim().slice(0, 32),
      },
    };
  };

  const analyzeTgImageWithAi = async (opts: {
    bytes: Buffer;
    mimeHint?: string;
    filterPrompt: string;
    chatTitle: string;
    text: string;
    visionModel?: string;
    visionReasoningEffort?: string;
    visionParams?: Record<string, unknown>;
  }): Promise<{ match: boolean; reason: string; model: string; thumbJpegBytes?: Buffer }> => {
    const targetModel = String(opts.visionModel || userSettings.ai_vision_model || '').trim();
    const cfg = getEffectiveGrokConfig(targetModel);
    if (cfg.unboundMultiKey) {
      throw new Error(`识图模型「${cfg.model}」尚未在多 Key 设置中绑定专属分组与 API Key`);
    }
    if (!cfg.apiBase) throw new Error('尚未配置 AI API Base URL');
    if (!cfg.apiKey) throw new Error('尚未配置 AI API Key');
    if (!cfg.model) throw new Error('尚未选择识图使用的模型');

    const mime = detectImageMimeBuf(opts.bytes, opts.mimeHint || '') || 'image/jpeg';
    const dataUri = `data:${mime};base64,${opts.bytes.toString('base64')}`;
    let cleanText = String(opts.text || '').replace(/\s+/g, ' ').trim();
    if (cleanText.length > 260) cleanText = `${cleanText.slice(0, 259)}…`;
    const userPrompt = [
      `【筛选规则】\n${String(opts.filterPrompt || '').trim()}`,
      `【Telegram 消息上下文】\n来源对话: ${String(opts.chatTitle || 'Telegram').trim() || 'Telegram'}\n文案: ${cleanText || '(无)'}`,
      '请判断附图是否严格符合上述筛选规则，仅输出 JSON。',
    ].join('\n\n');

    const baseVisionParams = opts.visionParams && typeof opts.visionParams === 'object' ? opts.visionParams : cfg.visionModelParams;
    const fallbackEffort = normalizeAiVisionReasoningEffort(
      opts.visionReasoningEffort || userSettings.ai_vision_reasoning_effort || 'auto',
    );
    const vp = normalizeAiModelParams(
      baseVisionParams,
      { ...DEFAULT_AI_MODEL_PARAMS, grok_reasoning_effort: fallbackEffort },
      false,
    );
    const requestedEffort = normalizeAiVisionReasoningEffort(opts.visionReasoningEffort || vp.grok_reasoning_effort || 'auto');
    const profile = getModelParamProfile(cfg.model, requestedEffort, vp.grok_response_format);

    const requestPayload: Record<string, unknown> = {
      model: cfg.model,
      messages: [
        { role: 'system', content: AI_VISION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: dataUri, detail: 'low' } },
          ],
        },
      ],
    };
    if (profile.temperature.visible) {
      const clampedT = Math.min(profile.temperature.max, Math.max(profile.temperature.min, Number(vp.grok_temperature)));
      if (!(profile.vendor === 'anthropic' && profile.topP.visible && vp.grok_top_p !== null && vp.grok_top_p !== undefined)) {
        requestPayload.temperature = Number(clampedT.toFixed(2));
      }
    }
    if (profile.topP.visible && vp.grok_top_p !== null && vp.grok_top_p !== undefined) {
      requestPayload.top_p = Number(Math.min(profile.topP.max, Math.max(profile.topP.min, Number(vp.grok_top_p))).toFixed(2));
    }
    if (profile.presencePenalty.visible && vp.grok_presence_penalty !== null && vp.grok_presence_penalty !== undefined) {
      requestPayload.presence_penalty = Number(vp.grok_presence_penalty);
    }
    if (profile.frequencyPenalty.visible && vp.grok_frequency_penalty !== null && vp.grok_frequency_penalty !== undefined) {
      requestPayload.frequency_penalty = Number(vp.grok_frequency_penalty);
    }
    const isDefaultReasoning =
      requestedEffort === 'auto' ||
      (profile.reasoningEffort.defaultValue !== undefined &&
        profile.reasoningEffort.effective === profile.reasoningEffort.defaultValue);
    if (profile.reasoningEffort.effective !== 'auto' && !isDefaultReasoning) {
      requestPayload.reasoning_effort = profile.reasoningEffort.effective;
    }
    if (vp.grok_max_tokens !== null && vp.grok_max_tokens !== undefined) {
      requestPayload[profile.maxTokens.field] = Math.min(profile.maxTokens.max, Math.max(16, Math.round(Number(vp.grok_max_tokens))));
    }
    if (profile.seed.visible && vp.grok_seed !== null && vp.grok_seed !== undefined) {
      requestPayload.seed = Math.round(Number(vp.grok_seed));
    }
    if (profile.responseFormat.effective === 'json_schema') {
      requestPayload.response_format = buildVisionJsonSchemaResponseFormat();
    } else if (profile.responseFormat.effective === 'json_object') {
      requestPayload.response_format = { type: 'json_object' };
    }

    const apiBase = await assertSafeGrokApiBase(cfg.apiBase);
    const endpoint = `${apiBase}/chat/completions`;
    const headers = { Authorization: `Bearer ${cfg.apiKey}` };
    const proxyUrl = getEffectiveRuntimeProxy();
    const routes = buildProxyRouteCandidates(proxyUrl, cfg.useProxy, true);

    const callWithFallback = async (routeProxy: string): Promise<{ status: number; text: string }> => {
      let activePayload = { ...requestPayload };
      let resp = await httpPostJsonWithOptionalProxy(endpoint, headers, activePayload, routeProxy, GROK_API_TIMEOUT_MS);
      for (let i = 0; i < 2; i++) {
        if (resp.status !== 400 && resp.status !== 422) break;
        const compat = buildNextCompatiblePayload(activePayload, resp.status, resp.text);
        if (!compat) break;
        activePayload = compat.nextPayload;
        resp = await httpPostJsonWithOptionalProxy(endpoint, headers, activePayload, routeProxy, GROK_API_TIMEOUT_MS);
      }
      if (resp.status === 400 || resp.status === 422) {
        const hasExtra = ['temperature', 'top_p', 'reasoning_effort', 'response_format', 'seed', 'presence_penalty', 'frequency_penalty', 'max_tokens', 'max_completion_tokens']
          .some((k) => k in activePayload);
        if (hasExtra) {
          const bare = stripVisionPayloadFor400(activePayload, false);
          resp = await httpPostJsonWithOptionalProxy(endpoint, headers, bare, routeProxy, GROK_API_TIMEOUT_MS);
        }
        if ((resp.status === 400 || resp.status === 422) && resp.text.toLowerCase().includes('detail')) {
          const bareNoDetail = stripVisionPayloadFor400(activePayload, true);
          resp = await httpPostJsonWithOptionalProxy(endpoint, headers, bareNoDetail, routeProxy, GROK_API_TIMEOUT_MS);
        }
      }
      return resp;
    };

    let lastErr: Error | null = null;
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      if (route && !(await isProxyTcpReachable(route, PROXY_PRECHECK_TIMEOUT_MS))) {
        if (i + 1 < routes.length) continue;
        throw new Error(`AI 请求代理不可达: ${route}`);
      }
      try {
        const resp = await callWithFallback(route);
        if (resp.status >= 400) {
          throw new Error(extractApiErrorDetail(resp.status, resp.text));
        }
        const assistantText = extractAssistantContentFromApiResp(resp.text);
        const parsed = parseAiVisionResponseText(assistantText);
        return {
          match: parsed.match,
          reason: parsed.reason,
          model: cfg.model,
          thumbJpegBytes: opts.bytes,
        };
      } catch (err) {
        if (isTimeoutOrAbortError(err)) {
          throw new GrokTimeoutError('AI 识图请求超时（超过45秒未响应），已中止重试避免重复计费');
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastErr || new Error('AI 识图请求失败');
  };

  app.get('/api/media/thumbnail', async (req: Request, res: Response) => {
    const dir = String(req.query.dir || '').trim();
    const filename = String(req.query.filename || '').trim();
    const author = String(req.query.author || '').trim();
    const presetFolder = String(req.query.preset_folder || '').trim();
    const rawPair = String(req.query.x_pair_key || '').trim();
    const rawTid = String(req.query.x_tweet_id || '').trim();
    const platformId = String(req.query.platform_id || '').trim();
    const qThumbUrl = String(req.query.thumb_url || '').trim();
    const qOrigUrl = String(req.query.orig_url || '').trim();
    const qMediaUrl = String(req.query.media_url || '').trim();

    let effPair = rawPair;
    const pidLow = platformId.toLowerCase();
    if (!effPair && pidLow.startsWith('tg:')) {
      effPair = platformId.trim();
    } else if (!effPair && pidLow.startsWith('x:')) {
      const sub = platformId.slice(2).trim();
      if (sub.includes('_')) effPair = sub;
    }
    const isTgRef =
      effPair.toLowerCase().startsWith('tg:') ||
      pidLow.startsWith('tg:') ||
      qThumbUrl.toLowerCase().startsWith('tg-thumb://') ||
      qOrigUrl.toLowerCase().startsWith('tg://');

    if (!effPair && !isTgRef && filename) {
      const m = filename.match(/(\d{15,20})_(\d{1,3})(?=[._\s-]|$)/);
      if (m) effPair = `${m[1]}_${m[2]}`;
    }
    let effTid = isTgRef ? '' : rawTid;
    if (!isTgRef) {
      if (!effTid && effPair.includes('_')) effTid = effPair.split('_')[0];
      if (!effTid && pidLow.startsWith('x:')) {
        const m = platformId.match(/(\d{15,20})/);
        if (m) effTid = m[1];
      }
      if (!effTid && filename) {
        const m = filename.match(/(\d{15,20})/);
        if (m) effTid = m[1];
      }
    }

    const exactLocalHit = findLocalThumbFile({
      dir,
      filename,
      author,
      presetFolder,
      xPairKey: effPair,
      xTweetId: effTid,
      allowFuzzy: false,
    });
    if (exactLocalHit) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.sendFile(exactLocalHit);
      return;
    }

    const rawUrls = [qThumbUrl, qOrigUrl, qMediaUrl].filter(Boolean);
    if (rawUrls.length === 0 && (effPair || effTid || filename)) {
      const dbHit = lookupAiRecordMediaUrls({ xPairKey: effPair, xTweetId: effTid, filename });
      if (dbHit) {
        if (dbHit.thumb_url) rawUrls.push(dbHit.thumb_url);
        if (dbHit.orig_url) rawUrls.push(dbHit.orig_url);
        if (dbHit.media_url) rawUrls.push(dbHit.media_url);
      }
    }

    for (const rawU of rawUrls) {
      if (rawU.toLowerCase().startsWith('tg-thumb://')) {
        const cachedTgFile = resolveTgThumbCacheFile(rawU);
        if (cachedTgFile) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.sendFile(cachedTgFile);
          return;
        }
      }
    }

    if (!isTgRef) {
      const fuzzyLocalHit = findLocalThumbFile({
        dir,
        filename,
        author,
        presetFolder,
        xPairKey: effPair,
        xTweetId: effTid,
        allowFuzzy: true,
      });
      if (fuzzyLocalHit) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.sendFile(fuzzyLocalHit);
        return;
      }
    }

    if (isTgRef || effPair.toLowerCase().startsWith('tg:') || rawUrls.some((u) => u.toLowerCase().startsWith('tg://'))) {
      let tgChatId = '';
      let tgMsgId = 0;
      for (const rawU of rawUrls) {
        const m = rawU.match(/^tg:\/\/(-?\d+)\/(\d+)$/i);
        if (m) {
          tgChatId = m[1];
          tgMsgId = Number(m[2]);
          break;
        }
      }
      if (!tgChatId) {
        const pm = (effPair || platformId).match(/^tg:(-?\d+)_(\d+)$/i);
        if (pm) {
          tgChatId = pm[1];
          tgMsgId = Number(pm[2]);
        }
      }
      if (tgChatId && tgMsgId > 0) {
        const directCached = resolveTgThumbCacheFile(`tg-thumb://${tgThumbSafeKey(tgChatId, tgMsgId)}`);
        if (directCached) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.sendFile(directCached);
          return;
        }
        try {
          const thumbBuf = await fetchTgMessageThumbBytes(tgChatId, tgMsgId);
          if (thumbBuf && thumbBuf.length > 0) {
            const mime = detectImageMimeBuf(thumbBuf) || 'image/jpeg';
            saveTgThumbCache(tgChatId, tgMsgId, thumbBuf);
            res.setHeader('Content-Type', mime);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', 'public, max-age=300');
            res.send(thumbBuf);
            return;
          }
        } catch {
          // fall through to 404
        }
      }
    }

    if (rawUrls.length === 0 && effTid) {
      const synUrls = await fetchSyndicationPhotoUrls(effTid);
      if (synUrls.length > 0) {
        let pickIdx = 0;
        const pairNumM = effPair.match(/_(\d{1,3})$/);
        if (pairNumM) {
          const parsedIdx = Number(pairNumM[1]) - 1;
          if (Number.isInteger(parsedIdx) && parsedIdx >= 0 && parsedIdx < synUrls.length) {
            pickIdx = parsedIdx;
          }
        }
        rawUrls.push(synUrls[pickIdx]);
        if (pickIdx !== 0 && synUrls[0]) rawUrls.push(synUrls[0]);
      }
    }

    const candidateUrls: string[] = [];
    const seen = new Set<string>();
    for (const rawU of rawUrls) {
      const smallU = toSmallXThumbUrl(rawU);
      for (const c of smallU ? [smallU, rawU] : [rawU]) {
        if (!c || seen.has(c)) continue;
        try {
          const parsed = new URL(c);
          if (!['http:', 'https:'].includes(parsed.protocol) || !allowedThumbHostRe.test(parsed.hostname)) continue;
          if (c.toLowerCase().includes('video.twimg.com') || thumbVideoHintRe.test(parsed.pathname)) continue;
          seen.add(c);
          candidateUrls.push(c);
        } catch {
          // ignore
        }
      }
    }

    if (candidateUrls.length === 0) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.status(404).json({ detail: '未找到可用缩略图' });
      return;
    }

    const now = Date.now();
    for (const u of candidateUrls) {
      const cached = remoteThumbCache.get(u);
      if (cached && now - cached.ts < 300000) {
        res.setHeader('Content-Type', cached.mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.send(cached.buf);
        return;
      }
    }

    for (const u of candidateUrls) {
      try {
        const { buf, mime } = await fetchThumbViaProxyOrDirect(u);
        if (remoteThumbCache.size >= 180) {
          const firstKey = remoteThumbCache.keys().next().value;
          if (firstKey) remoteThumbCache.delete(firstKey);
        }
        remoteThumbCache.set(u, { ts: Date.now(), mime, buf });
        res.setHeader('Content-Type', mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.send(buf);
        return;
      } catch {
        // try next url
      }
    }

    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.status(404).json({ detail: '未找到可用缩略图' });
  });

  const distIndexPath = path.resolve(__dirname, 'dist', 'index.html');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(distIndexPath));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use((req: Request, res: Response, next) => {
      if (req.path === '/' || req.path.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        res.setHeader('Pragma', 'no-cache');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
          res.setHeader('Pragma', 'no-cache');
        }
      },
    }));
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  configureTgProxyProvider(() => getEffectiveRuntimeProxy());
  configureTgPairedProxiesProvider(() => getPairedProxyCandidates(getEffectiveRuntimeProxy(), { includeSocks5h: false }));
  configureTgAiVisionProvider({
    resolveAiContext: resolveTgPayloadAiContext,
    analyzeVisionImage: analyzeTgImageWithAi,
    saveTgThumbCache,
    invalidateThumbCache: invalidateLocalThumbIndexCache,
  });
  autoSyncSystemProxy({ forceProbe: true });
  await restoreTgSessionFromDisk();
  setInterval(() => {
    void autoReconcileDeletedAiFilesAndSyncTg(false);
  }, 5000).unref();
  app.listen(PORT, HOST, () => {
    console.log(`Console server listening on http://${HOST}:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
