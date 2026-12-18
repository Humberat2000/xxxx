import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { Api, TelegramClient, extensions, helpers, sessions, utils } from 'telegram';
import {
  evalBooleanQueryAst,
  extractTgSearchQueries,
  parseBooleanQueryAst,
  splitQueryTermsPreserveQuotes,
  type BooleanQueryNode,
} from './boolean_query.ts';
import {
  DEFAULT_AI_FILTER_PREFETCH_SIZE,
  DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
  normalizeAiFilterPrefetchSize,
  normalizeAiTgGroupTemplate,
  normalizeAiTgTargetChatId,
  renderAiTgGroupTitle,
  type AiFilterTgTargetMode,
} from './ai_model_params.ts';
import {
  appendHistoryEntry,
  deleteAiTgPresetGroup,
  getAiFilterRecordsByIds,
  getAiTgPresetGroup,
  getAiTgPresetGroupByChatId,
  getTgPeerCache,
  loadAiFilterIndex,
  loadAiTgSentKeys,
  loadHistoryIndex,
  markAiFilterLocalPruned,
  recordAiTgSentItems,
  scanFolderMediaIndex,
  upsertAiFilterRecord,
  upsertAiTgPresetGroup,
  upsertTgPeerCache,
  upsertTgPeersBulk,
  type TgRecallTargetGroup,
} from './history_ledger.ts';
import type { AiFilterLiveItemState, AiFilterLiveState, DownloadedFileItem, TaskManager } from './task_manager.ts';

const { StringSession } = sessions;

let activeTgProxyProvider: (() => string) | null = null;
export function configureTgProxyProvider(provider: () => string): void {
  activeTgProxyProvider = provider;
}

let activeTgPairedProxiesProvider: (() => string[]) | null = null;
export function configureTgPairedProxiesProvider(provider: () => string[]): void {
  activeTgPairedProxiesProvider = provider;
}

export interface TgPushOpts {
  enabled: boolean;
  targetMode: AiFilterTgTargetMode;
  targetChatId: string;
  targetTitle: string;
  groupTemplate: string;
  albumBatch: boolean;
  includeSource: boolean;
  deleteLocal: boolean;
  tagHint?: string;
}

export interface TgAiVisionResolvedContext {
  activePresetId: string;
  activePresetName: string;
  presetFolderName: string;
  presetDir: string;
  skipPassedPresetIds: string[];
  skipRejectedPresetIds: string[];
  batchSize: number;
  prefetchSize: number;
  filterPrompt: string;
  errorPolicy: 'skip' | 'download';
  skipPassed: boolean;
  skipRejected: boolean;
  maxImages: number;
  visionModel: string;
  visionReasoningEffort: string;
  visionEffortEffective: string;
  visionParams: Record<string, unknown>;
  apiBase: string;
  apiKey: string;
  unboundMultiKey: boolean;
  tgPushOpts?: TgPushOpts;
}

export interface TgAiVisionProvider {
  resolveAiContext: (payload: TgRunPayload, resolvedDir: string) => TgAiVisionResolvedContext;
  analyzeVisionImage: (opts: {
    bytes: Buffer;
    mimeHint?: string;
    filterPrompt: string;
    chatTitle: string;
    text: string;
    visionModel?: string;
    visionReasoningEffort?: string;
    visionParams?: Record<string, unknown>;
  }) => Promise<{ match: boolean; reason: string; model: string; thumbJpegBytes?: Buffer }>;
  saveTgThumbCache: (chatIdStr: string, msgId: number, jpgBytes: Buffer) => string;
  invalidateThumbCache: () => void;
}

let activeTgAiVisionProvider: TgAiVisionProvider | null = null;
export function configureTgAiVisionProvider(provider: TgAiVisionProvider): void {
  activeTgAiVisionProvider = provider;
}

export const IS_CLOUD_SANDBOX =
  process.platform !== 'win32' && (fs.existsSync('/.aistudio') || Boolean(process.env.K_SERVICE));
export const SANDBOX_DOWNLOADS_ROOT = path.resolve(os.tmpdir(), 'gdl-downloads');
const TG_SESSION_FILE = IS_CLOUD_SANDBOX
  ? path.resolve(os.tmpdir(), 'gdl-tg-session.json')
  : path.resolve(process.cwd(), 'tg_session.json');
let activeDownloadsRoot = IS_CLOUD_SANDBOX
  ? SANDBOX_DOWNLOADS_ROOT
  : path.resolve(process.cwd(), 'downloads');

export interface TgDialogItem {
  id: string;
  title: string;
  username: string;
  type: 'group' | 'supergroup' | 'channel';
  unreadCount: number;
}

export interface TgDialogFolder {
  id: string;
  title: string;
  emoticon: string;
  dialogIds: string[];
}

export interface TgRetryTarget {
  chat_id: string;
  message_id: number;
}

export interface TgRunPayload {
  source_mode?: 'dialog' | 'link';
  dialog_scope?: 'single' | 'all_chats' | 'folder' | 'multi';
  dialog_id?: string;
  dialog_ids?: string[];
  dialog_title?: string;
  folder_id?: string;
  folder_title?: string;
  folder_dialog_ids?: string[];
  type_filter?: 'all' | 'group' | 'channel';
  dialog_type_filter?: 'all' | 'group' | 'channel';
  chat_link?: string;
  tags_input?: string;
  tags?: string;
  tag_logic?: 'and' | 'or';
  tag_mode?: 'and' | 'or';
  media_type?: 'all' | 'photos' | 'videos';
  message_limit?: number;
  limit?: number;
  since_date?: string;
  until_date?: string;
  min_size_mb?: number | string;
  max_size_mb?: number | string;
  output_dir?: string;
  folder_mode?: 'flat' | 'chat' | 'author';
  caption_mode?: 'none' | 'txt' | 'json';
  use_archive?: boolean;
  skip_existing_by_name?: boolean;
  no_skip?: boolean;
  filename_template?: string;
  tg_filename_template?: string;
  simulate?: boolean;
  retry_targets?: TgRetryTarget[];
  message_ids?: number[];
  ai_filter_enabled?: boolean;
  ai_filter_batch_size?: number;
  ai_filter_prompt?: string;
  ai_filter_error_policy?: 'skip' | 'download';
  ai_filter_skip_rejected?: boolean;
  ai_filter_skip_passed?: boolean;
  ai_filter_active_preset_id?: string;
  ai_filter_active_preset_name?: string;
  ai_filter_active_preset_folder?: string;
  ai_filter_skip_rejected_preset_ids?: string[];
  ai_filter_skip_passed_preset_ids?: string[];
  ai_filter_max_images?: number;
  ai_vision_model?: string;
  ai_vision_reasoning_effort?: string;
  ai_vision_model_params?: Record<string, unknown>;
  ai_filter_tg_push_enabled?: boolean;
  ai_filter_tg_target_mode?: AiFilterTgTargetMode;
  ai_filter_tg_target_chat_id?: string;
  ai_filter_tg_target_title?: string;
  ai_filter_tg_group_template?: string;
  ai_filter_tg_album_batch?: boolean;
  ai_filter_tg_include_source?: boolean;
  ai_filter_tg_delete_local?: boolean;
}

interface TgAuthState {
  stage: 'idle' | 'awaiting_code' | 'awaiting_password' | 'authorized';
  apiId: number | null;
  apiHash: string;
  phoneNumber: string;
  phoneCodeHash: string;
  sessionString: string;
  client: TelegramClient | null;
  user: {
    id: string;
    username: string;
    firstName: string;
  } | null;
  dialogs: TgDialogItem[];
  folders: TgDialogFolder[];
  lastError: string;
  lastProxySig: string;
}

const tgState: TgAuthState = {
  stage: 'idle',
  apiId: null,
  apiHash: '',
  phoneNumber: '',
  phoneCodeHash: '',
  sessionString: '',
  client: null,
  user: null,
  dialogs: [],
  folders: [],
  lastError: '',
  lastProxySig: '',
};

const tgEntityMap = new Map<string, Api.TypeEntityLike>();

export function resolveConfinedOutputDir(rawDir: string | undefined): {
  resolvedDir: string;
  displayDir: string;
} {
  const cleaned = (rawDir || './downloads').trim() || './downloads';
  if (cleaned.includes('\0')) {
    throw new Error('保存目录路径包含非法字符');
  }

  if (!IS_CLOUD_SANDBOX) {
    const isWinAbs = /^[a-zA-Z]:[\\/]/.test(cleaned) || cleaned.startsWith('\\\\');
    const resolvedDir =
      isWinAbs || path.isAbsolute(cleaned)
        ? path.resolve(cleaned)
        : path.resolve(process.cwd(), cleaned);
    activeDownloadsRoot = resolvedDir;
    return {
      resolvedDir,
      displayDir: cleaned,
    };
  }

  fs.mkdirSync(SANDBOX_DOWNLOADS_ROOT, { recursive: true });
  // Normalize Windows backslashes and strip drive letters so paths remain confined to sandbox root
  const normalizedInput = cleaned
    .replace(/^[a-zA-Z]:/, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const safeRelative = normalizedInput === '.' || normalizedInput === './downloads' || normalizedInput === 'downloads'
    ? 'default'
    : normalizedInput.replace(/^\.\//, '');

  const candidate = path.resolve(SANDBOX_DOWNLOADS_ROOT, safeRelative);
  if (candidate !== SANDBOX_DOWNLOADS_ROOT && !candidate.startsWith(SANDBOX_DOWNLOADS_ROOT + path.sep)) {
    throw new Error('保存目录路径超出允许范围，请使用相对目录（如 ./downloads）');
  }
  activeDownloadsRoot = SANDBOX_DOWNLOADS_ROOT;
  return {
    resolvedDir: candidate,
    displayDir: cleaned,
  };
}

export function resolveConfinedFilePath(relPath: string, customDir?: string): string {
  if (!relPath || relPath.includes('\0')) {
    throw new Error('非法文件路径');
  }
  const root = customDir && customDir.trim()
    ? resolveConfinedOutputDir(customDir).resolvedDir
    : IS_CLOUD_SANDBOX
      ? SANDBOX_DOWNLOADS_ROOT
      : activeDownloadsRoot;
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const target = path.resolve(root, cleaned);
  if (!target.startsWith(root + path.sep)) {
    throw new Error('非法文件路径');
  }
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
    throw new Error('禁止访问符号链接文件');
  }
  return target;
}

export function listDownloadedFilesDetailed(customDir?: string): {
  files: DownloadedFileItem[];
  folders: string[];
  totalCount: number;
} {
  const root = customDir && customDir.trim()
    ? resolveConfinedOutputDir(customDir).resolvedDir
    : IS_CLOUD_SANDBOX
      ? SANDBOX_DOWNLOADS_ROOT
      : activeDownloadsRoot;
  if (!fs.existsSync(root)) {
    return { files: [], folders: [], totalCount: 0 };
  }
  const collected: Array<DownloadedFileItem & { mtimeMs: number }> = [];
  const folderSet = new Set<string>();
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        if (
          entry.name === 'tg_archive.json' ||
          entry.name === 'archive.sqlite3' ||
          entry.name === 'console_data.sqlite3' ||
          entry.name.endsWith('.part')
        ) {
          continue;
        }
        const stat = fs.statSync(fullPath);
        const relPath = path.relative(root, fullPath).replace(/\\/g, '/');
        const slashIdx = relPath.lastIndexOf('/');
        if (slashIdx > 0) {
          folderSet.add(relPath.slice(0, slashIdx));
        }
        const ext = path.extname(entry.name).toLowerCase();
        let kind: DownloadedFileItem['kind'] = 'other';
        if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.jfif', '.bmp', '.heic'].includes(ext)) kind = 'image';
        else if (['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.ts', '.flv', '.wmv', '.3gp', '.ogv', '.gifv'].includes(ext)) kind = 'video';
        else if (ext === '.txt') kind = 'text';
        else if (ext === '.json') kind = 'json';
        collected.push({ name: entry.name, relPath, size: stat.size, kind, mtimeMs: Math.round(stat.mtimeMs) });
      }
    }
  };
  walk(root);
  collected.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    files: collected.slice(0, 2000),
    folders: [...folderSet].sort(),
    totalCount: collected.length,
  };
}

export function listDownloadedFiles(customDir?: string): DownloadedFileItem[] {
  return listDownloadedFilesDetailed(customDir).files;
}

function sanitizeFilenamePart(raw: string): string {
  const cleaned = (raw || 'unknown')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.{2,}/g, '_')
    .trim();
  return cleaned || 'unknown';
}

function maskPhone(phone: string): string {
  const trimmed = (phone || '').trim();
  if (trimmed.length <= 4) return trimmed;
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

type TgBooleanNode = BooleanQueryNode;

function parseTgBooleanAst(rawInput: string | undefined, defaultLogic: 'and' | 'or' = 'and'): TgBooleanNode | null {
  return parseBooleanQueryAst(rawInput, defaultLogic);
}

function evalTgBooleanAst(text: string, node: TgBooleanNode | null): boolean {
  return evalBooleanQueryAst(text, node);
}

function parseTelegramTags(rawInput: string | undefined): string[] {
  return splitQueryTermsPreserveQuotes(rawInput || '').filter(
    (t) => !t.startsWith('-'),
  );
}

function matchesTagFilter(text: string, tags: string[], logic: 'and' | 'or'): boolean {
  if (tags.length === 0) return true;
  const normalizedText = (text || '').toLowerCase();
  if (!normalizedText) return false;
  if (logic === 'or') {
    return tags.some((tag) => normalizedText.includes(tag.toLowerCase()));
  }
  return tags.every((tag) => normalizedText.includes(tag.toLowerCase()));
}

export function parseTelegramChatTarget(rawLinkOrId: string): {
  kind: 'username' | 'numeric' | 'invite_unsupported';
  target: string;
  displayLabel: string;
  messageId?: number;
  singleOnly: boolean;
} {
  const cleaned = (rawLinkOrId || '').trim();
  if (!cleaned) {
    throw new Error('请输入有效的 Telegram 群组/频道链接、@用户名或群组 ID');
  }
  if (/^-?\d+$/.test(cleaned)) {
    return { kind: 'numeric', target: cleaned, displayLabel: `ID ${cleaned}`, singleOnly: false };
  }
  if (cleaned.startsWith('@') && cleaned.length > 1) {
    const uname = cleaned.slice(1).split(/[/?#]/)[0];
    return { kind: 'username', target: uname, displayLabel: `@${uname}`, singleOnly: false };
  }
  let parsed: URL;
  try {
    parsed = new URL(cleaned.startsWith('http') ? cleaned : `https://${cleaned}`);
  } catch {
    throw new Error('群组链接格式不正确，示例：https://t.me/groupname 或 @groupname');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 't.me' && host !== 'telegram.me' && host !== 'www.t.me') {
    throw new Error('仅支持 t.me 或 telegram.me 群组/频道链接');
  }
  const singleOnly = parsed.searchParams.has('single');
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    throw new Error('链接中缺少群组或频道标识');
  }
  if (parts[0].startsWith('+') || parts[0] === 'joinchat') {
    return {
      kind: 'invite_unsupported',
      target: cleaned,
      displayLabel: cleaned,
      singleOnly: false,
    };
  }
  if (parts[0] === 'c' && parts[1] && /^\d+$/.test(parts[1])) {
    const channelNumeric = `-100${parts[1]}`;
    const msgId = parts[2] && /^\d+$/.test(parts[2]) ? Number(parts[2]) : undefined;
    return {
      kind: 'numeric',
      target: channelNumeric,
      displayLabel: `私密群/频道 ${channelNumeric}`,
      messageId: msgId,
      singleOnly,
    };
  }
  if (parts[0] === 's' && parts[1]) {
    const msgId = parts[2] && /^\d+$/.test(parts[2]) ? Number(parts[2]) : undefined;
    return {
      kind: 'username',
      target: parts[1],
      displayLabel: `@${parts[1]}`,
      messageId: msgId,
      singleOnly,
    };
  }
  const msgId = parts[1] && /^\d+$/.test(parts[1]) ? Number(parts[1]) : undefined;
  return {
    kind: 'username',
    target: parts[0],
    displayLabel: `@${parts[0]}`,
    messageId: msgId,
    singleOnly,
  };
}

function classifyMessageMedia(msg: Api.Message): {
  kind: 'photo' | 'video' | null;
  ext: string;
} {
  const media = msg.media;
  if (!media) return { kind: null, ext: '' };
  if (media instanceof Api.MessageMediaPhoto) {
    return { kind: 'photo', ext: 'jpg' };
  }
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    const doc = media.document;
    const mime = (doc.mimeType || '').toLowerCase();
    const isVideoAttr = doc.attributes?.some(
      (attr) => attr instanceof Api.DocumentAttributeVideo,
    );
    const isAnimAttr = doc.attributes?.some(
      (attr) => attr instanceof Api.DocumentAttributeAnimated,
    );
    let fnExt = '';
    for (const attr of doc.attributes || []) {
      if (attr instanceof Api.DocumentAttributeFilename && attr.fileName) {
        fnExt = path.extname(String(attr.fileName).trim()).replace(/^\./, '').toLowerCase();
        break;
      }
    }
    const videoExts = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv', '3gp', 'ogv']);
    const photoExts = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'jfif', 'bmp', 'heic']);
    if (
      isVideoAttr ||
      (isAnimAttr && !mime.startsWith('image/')) ||
      mime.startsWith('video/') ||
      videoExts.has(fnExt)
    ) {
      const extFromMime = mime.split('/')[1]?.split(';')[0] || fnExt || 'mp4';
      const safeExt = extFromMime === 'quicktime' ? 'mov' : extFromMime.replace(/[^a-z0-9]/g, '') || 'mp4';
      return { kind: 'video', ext: safeExt };
    }
    if (mime.startsWith('image/') || photoExts.has(fnExt)) {
      const extFromMime = mime.split('/')[1]?.split(';')[0] || fnExt || 'jpg';
      const safeExt = extFromMime === 'jpeg' ? 'jpg' : extFromMime.replace(/[^a-z0-9]/g, '') || 'jpg';
      return { kind: 'photo', ext: safeExt };
    }
  }
  return { kind: null, ext: '' };
}

function extractOrigFilename(msg: Api.Message): string {
  const media = msg.media;
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    for (const attr of media.document.attributes || []) {
      if (attr instanceof Api.DocumentAttributeFilename && attr.fileName) {
        return String(attr.fileName).trim();
      }
    }
  }
  return '';
}

function getTgMediaSize(msg: Api.Message): number {
  const media = msg.media;
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    return Number(media.document.size || 0);
  }
  if (media instanceof Api.MessageMediaPhoto && media.photo instanceof Api.Photo) {
    let best = 0;
    for (const sz of media.photo.sizes || []) {
      const candidate =
        'size' in sz && typeof sz.size === 'number'
          ? sz.size
          : 'bytes' in sz && sz.bytes
            ? sz.bytes.length
            : 0;
      if (candidate > best) best = candidate;
    }
    return best;
  }
  return 0;
}

function buildTgFilename(
  template: string,
  msgId: number,
  num: number,
  ext: string,
  chatLabel: string,
  senderLabel: string,
  unixTs: number,
  origFilename = '',
  mediaKind: 'photo' | 'video' = 'photo',
): string {
  const tpl = (template || '{msg_id}_{num}.{extension}').trim() || '{msg_id}_{num}.{extension}';
  const d = unixTs ? new Date(unixTs * 1000) : new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const origStem = origFilename ? path.basename(origFilename, path.extname(origFilename)) : '';
  const safeOrig = origStem ? sanitizeFilenamePart(origStem) : `${mediaKind === 'photo' ? 'photo' : 'media'}_${num}`;
  const replaced = tpl
    .replace(/\{msg_id\}/g, String(msgId))
    .replace(/\{tweet_id\}/g, String(msgId))
    .replace(/\{num\}/g, String(num))
    .replace(/\{extension\}/g, ext)
    .replace(/\{chat\[title\]\}/g, sanitizeFilenamePart(chatLabel))
    .replace(/\{chat\}/g, sanitizeFilenamePart(chatLabel))
    .replace(/\{sender\}/g, sanitizeFilenamePart(senderLabel))
    .replace(/\{author\[name\]\}/g, sanitizeFilenamePart(senderLabel))
    .replace(/\{file_name\}/g, safeOrig)
    .replace(/\{filename\}/g, safeOrig)
    .replace(/\{date(?::[^}]*)?\}/g, ymd);

  let safeName = sanitizeFilenamePart(replaced);
  const lowerName = safeName.toLowerCase();
  const knownMediaExts = [
    '.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.jfif', '.bmp', '.heic',
    '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.ts', '.flv', '.wmv', '.3gp', '.ogv', '.gifv',
  ];
  if (ext && !lowerName.endsWith(`.${ext.toLowerCase()}`) && !knownMediaExts.some((ke) => lowerName.endsWith(ke))) {
    safeName = `${safeName}.${ext}`;
  }
  return safeName;
}

function scanExistingStems(dir: string): Set<string> {
  const stems = new Set<string>();
  if (!fs.existsSync(dir)) return stems;
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const p = path.join(current, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (['.txt', '.json', '.sqlite3', '.tmp'].includes(ext)) continue;
        const stem = path.basename(entry.name, ext).toLowerCase();
        if (stem) stems.add(stem);
      }
    }
  };
  walk(dir);
  return stems;
}

export function readSavedTgSessionMeta(): {
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  sessionString: string;
} | null {
  if (!fs.existsSync(TG_SESSION_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(TG_SESSION_FILE, 'utf-8')) as {
      apiId?: number;
      apiHash?: string;
      phoneNumber?: string;
      sessionString?: string;
    };
    const apiId = Number(parsed?.apiId || 0);
    const apiHash = String(parsed?.apiHash || '').trim();
    const sessionString = String(parsed?.sessionString || '').trim();
    const phoneNumber = String(parsed?.phoneNumber || '').trim();
    if (!Number.isFinite(apiId) || apiId <= 0 || !apiHash || !sessionString) return null;
    return { apiId, apiHash, phoneNumber, sessionString };
  } catch {
    return null;
  }
}

export function hasSavedTgSession(): boolean {
  if (tgState.sessionString && tgState.apiId && tgState.apiHash) return true;
  return readSavedTgSessionMeta() !== null;
}

export function getTgStatus() {
  const savedMeta = readSavedTgSessionMeta();
  const apiIdSaved = tgState.apiId && tgState.apiId > 0 ? tgState.apiId : savedMeta?.apiId ?? null;
  return {
    ok: true,
    stage: tgState.stage,
    isAuthorized: tgState.stage === 'authorized',
    apiIdConfigured: Boolean(tgState.apiId && tgState.apiHash),
    hasSavedSession: Boolean((tgState.sessionString && tgState.apiId && tgState.apiHash) || savedMeta),
    apiIdSaved,
    phoneMasked: tgState.phoneNumber ? maskPhone(tgState.phoneNumber) : '',
    user: tgState.user,
    dialogsCount: tgState.dialogs.length,
    lastError: tgState.lastError,
  };
}

export function getTgDialogsCached(): TgDialogItem[] {
  return tgState.dialogs;
}

export function getTgFoldersCached(): TgDialogFolder[] {
  return tgState.folders;
}

function buildHttpConnectSocketClass(proxyUrlObj: URL) {
  const proxyHost = proxyUrlObj.hostname;
  const proxyPort = Number(proxyUrlObj.port || (proxyUrlObj.protocol === 'https:' ? 443 : 80));
  const useTls = proxyUrlObj.protocol === 'https:';
  const username = proxyUrlObj.username ? decodeURIComponent(proxyUrlObj.username) : '';
  const password = proxyUrlObj.password ? decodeURIComponent(proxyUrlObj.password) : '';
  const authHeader =
    username || password
      ? `Proxy-Authorization: Basic ${Buffer.from(`${username}:${password}`).toString('base64')}\r\n`
      : '';

  return class HttpConnectPromisedSocket extends extensions.PromisedNetSockets {
    override async connect(port: number, ip: string): Promise<this> {
      const self = this as unknown as {
        client?: net.Socket;
        closed: boolean;
        stream: Buffer;
        canRead?: Promise<boolean>;
        resolveRead?: (v: boolean) => void;
      };
      self.stream = Buffer.alloc(0);
      self.closed = false;
      self.canRead = new Promise<boolean>((resolve) => {
        self.resolveRead = resolve;
      });

      const rawSock: net.Socket = await new Promise((resolve, reject) => {
        let settled = false;
        const sock: net.Socket = useTls
          ? tls.connect({ host: proxyHost, port: proxyPort, servername: proxyHost })
          : net.connect({ host: proxyHost, port: proxyPort });
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            sock.destroy();
            reject(new Error(`HTTP 代理握手超时 (${proxyHost}:${proxyPort})`));
          }
        }, 10000);

        let headerBuf = Buffer.alloc(0);
        const fail = (err: Error) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            sock.removeAllListeners();
            sock.destroy();
            reject(err);
          }
        };

        const onConnect = () => {
          sock.write(`CONNECT ${ip}:${port} HTTP/1.1\r\nHost: ${ip}:${port}\r\n${authHeader}\r\n`);
        };
        const onData = (chunk: Buffer) => {
          headerBuf = Buffer.concat([headerBuf, chunk]);
          if (headerBuf.length > 16384) {
            fail(new Error('HTTP 代理响应头过大'));
            return;
          }
          const sepIdx = headerBuf.indexOf('\r\n\r\n');
          if (sepIdx === -1) return;
          sock.off('data', onData);
          sock.off('error', onHandshakeErr);
          sock.off('close', onHandshakeClose);
          clearTimeout(timer);
          const headStr = headerBuf.slice(0, sepIdx).toString('latin1');
          const statusLine = headStr.split(/\r?\n/)[0] || '';
          if (!/^HTTP\/\d\.\d\s+200\b/i.test(statusLine)) {
            sock.destroy();
            if (!settled) {
              settled = true;
              reject(new Error(`HTTP 代理 CONNECT 拒绝: ${statusLine || '未知响应'}`));
            }
            return;
          }
          const remainder = headerBuf.slice(sepIdx + 4);
          if (remainder.length > 0) {
            self.stream = Buffer.concat([self.stream, remainder]);
          }
          if (!settled) {
            settled = true;
            resolve(sock);
          }
        };
        const onHandshakeErr = (err: Error) => fail(err);
        const onHandshakeClose = () => fail(new Error('HTTP 代理在 CONNECT 握手期间断开'));

        sock.once(useTls ? 'secureConnect' : 'connect', onConnect);
        sock.on('data', onData);
        sock.once('error', onHandshakeErr);
        sock.once('close', onHandshakeClose);
      });

      self.client = rawSock;
      rawSock.on('error', () => {
        self.resolveRead?.(false);
        self.closed = true;
        rawSock.destroy();
      });
      rawSock.on('close', () => {
        if (self.client && self.client.destroyed) {
          self.resolveRead?.(false);
          self.closed = true;
        }
      });
      await this.receive();
      if (self.stream.length > 0) {
        self.resolveRead?.(true);
      }
      return this;
    }

    override toString(): string {
      return 'HttpConnectPromisedSocket';
    }
  };
}

type ResolvedTgProxyTarget =
  | { mode: 'direct'; directUseWss?: boolean; displayUrl: string }
  | {
      mode: 'socks';
      host: string;
      port: number;
      socksType: 4 | 5;
      username?: string;
      password?: string;
      displayUrl: string;
    }
  | {
      mode: 'http';
      parsed: URL;
      host: string;
      port: number;
      username?: string;
      password?: string;
      displayUrl: string;
    };

function isLoopbackHostname(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '0.0.0.0';
}

function getCurrentTgUserId(): string {
  return String(tgState.user?.id || '').trim();
}

function getCurrentProxySig(): string {
  const p = String(activeTgProxyProvider?.() || '').trim();
  const paired = activeTgPairedProxiesProvider ? activeTgPairedProxiesProvider() : [];
  return `${p}|${paired.join(',')}`;
}

function tcpConnectProbe(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function probeProxyTcp(host: string, port: number, timeoutMs = 1600): Promise<boolean> {
  if (host.toLowerCase() === 'localhost') {
    if (await tcpConnectProbe('127.0.0.1', port, Math.min(timeoutMs, 800))) {
      return true;
    }
  }
  return await tcpConnectProbe(host, port, timeoutMs);
}

function parseProxyUrlToTarget(rawProxy: string): ResolvedTgProxyTarget {
  const clean = String(rawProxy || '').trim();
  if (!clean) {
    return { mode: 'direct', directUseWss: false, displayUrl: '直连' };
  }
  try {
    const parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(clean) ? clean : `http://${clean}`);
    const proto = parsed.protocol.toLowerCase();
    const host = parsed.hostname;
    const port = Number(parsed.port || 0) || (proto.startsWith('socks') ? 1080 : proto === 'https:' ? 443 : 80);
    if (!host || !port) {
      return { mode: 'direct', directUseWss: false, displayUrl: '直连' };
    }
    if (IS_CLOUD_SANDBOX && isLoopbackHostname(host)) {
      return { mode: 'direct', directUseWss: false, displayUrl: '直连' };
    }
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    if (proto.startsWith('socks')) {
      return {
        mode: 'socks',
        host,
        port,
        socksType: proto.startsWith('socks4') ? 4 : 5,
        username,
        password,
        displayUrl: `${proto.replace(':', '')}://${host}:${port}`,
      };
    }
    if (proto === 'http:' || proto === 'https:') {
      return {
        mode: 'http',
        parsed,
        host,
        port,
        username,
        password,
        displayUrl: `${proto.replace(':', '')}://${host}:${port}`,
      };
    }
  } catch {
    // fallback cleanly if proxy string is invalid
  }
  return { mode: 'direct', directUseWss: false, displayUrl: '直连' };
}

function resolveEffectiveTgProxy(): ResolvedTgProxyTarget {
  const rawProxy = String(activeTgProxyProvider?.() || '').trim();
  return parseProxyUrlToTarget(rawProxy);
}

function buildTgClientOptions(target: ResolvedTgProxyTarget = resolveEffectiveTgProxy()): {
  connectionRetries: number;
  useWSS: boolean;
  useIPV6: boolean;
  floodSleepThreshold: number;
  proxy?: { ip: string; port: number; socksType: 4 | 5; timeout?: number; username?: string; password?: string };
  networkSocket?: typeof extensions.PromisedNetSockets;
} {
  if (target.mode === 'socks') {
    return {
      connectionRetries: 3,
      useWSS: false,
      useIPV6: false,
      floodSleepThreshold: 0,
      proxy: {
        ip: target.host,
        port: target.port,
        socksType: target.socksType,
        timeout: 10,
        username: target.username,
        password: target.password,
      },
    };
  }
  if (target.mode === 'http') {
    return {
      connectionRetries: 3,
      useWSS: false,
      useIPV6: false,
      floodSleepThreshold: 0,
      networkSocket: buildHttpConnectSocketClass(target.parsed),
    };
  }
  return { connectionRetries: 3, useWSS: Boolean(target.directUseWss), useIPV6: false, floodSleepThreshold: 0 };
}

async function createAndConnectClient(apiId: number, apiHash: string, sessionStr = ''): Promise<TelegramClient> {
  const primaryTarget = resolveEffectiveTgProxy();
  const candidates: ResolvedTgProxyTarget[] = [];

  if (primaryTarget.mode === 'direct') {
    candidates.push({ mode: 'direct', directUseWss: false, displayUrl: '直连 (MTProto TCP)' });
    candidates.push({ mode: 'direct', directUseWss: true, displayUrl: '直连 (WSS 443)' });
  } else {
    const extraRaw = activeTgPairedProxiesProvider ? activeTgPairedProxiesProvider() : [];
    const rawTargets: ResolvedTgProxyTarget[] = [primaryTarget];
    for (const rawU of extraRaw) {
      const parsedT = parseProxyUrlToTarget(rawU);
      if (parsedT.mode !== 'direct') rawTargets.push(parsedT);
    }
    if (!IS_CLOUD_SANDBOX && primaryTarget.mode === 'http' && isLoopbackHostname(primaryTarget.host) && primaryTarget.port > 0) {
      rawTargets.push({
        mode: 'socks',
        host: primaryTarget.host,
        port: primaryTarget.port,
        socksType: 5,
        username: primaryTarget.username,
        password: primaryTarget.password,
        displayUrl: `socks5://${primaryTarget.host}:${primaryTarget.port}`,
      });
    }
    const dedupTargets: ResolvedTgProxyTarget[] = [];
    const seen = new Set<string>();
    const socksList = rawTargets.filter((t) => t.mode === 'socks');
    const otherList = rawTargets.filter((t) => t.mode !== 'socks');
    for (const t of [...socksList, ...otherList]) {
      if (t.mode === 'direct') continue;
      const sig = `${t.mode}:${t.host}:${t.port}:${t.mode === 'socks' ? t.socksType : t.parsed.protocol}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (await probeProxyTcp(t.host, t.port, 1600)) {
        dedupTargets.push(t);
      }
    }
    if (dedupTargets.length === 0) {
      throw new Error(
        `无法连接代理 ${primaryTarget.host}:${primaryTarget.port}（端口未开启或连接被拒绝，请检查代理软件是否已启动；若不需要代理请清空设置中的代理地址）`,
      );
    }
    candidates.push(...dedupTargets);
  }

  let lastErr: Error | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const client = new TelegramClient(
      new StringSession(sessionStr),
      apiId,
      apiHash,
      buildTgClientOptions(candidate),
    );
    try {
      await client.connect();
      return client;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      try {
        await client.disconnect();
      } catch {
        // ignore
      }
    }
  }

  const msg = lastErr?.message || '连接 Telegram 服务器失败';
  if (primaryTarget.mode !== 'direct' && /ECONNREFUSED|timeout|handshake|connect|proxy|socket|websocket/i.test(msg)) {
    const hint =
      primaryTarget.mode === 'socks'
        ? '当前代理端口可达但未连上 Telegram 数据中心，若使用 Clash/v2ray 请检查规则是否放行 Telegram 节点或开启 TUN 模式'
        : '请确认代理软件支持 CONNECT/SOCKS5 且节点可用';
    throw new Error(`${msg}（当前通道: ${primaryTarget.displayUrl}；${hint}）`);
  }
  throw lastErr || new Error('连接 Telegram 服务器失败');
}

export async function ensureTgConnected(forceReconnect = false): Promise<TelegramClient> {
  if (!tgState.client || tgState.stage !== 'authorized') {
    throw new Error('请先完成 Telegram 手机号登录');
  }
  const sig = getCurrentProxySig();
  const proxyChanged = Boolean(tgState.lastProxySig && sig !== tgState.lastProxySig);
  if (!forceReconnect && !proxyChanged && tgState.client.connected) {
    return tgState.client;
  }
  if (!forceReconnect && !proxyChanged) {
    try {
      await tgState.client.connect();
      if (tgState.client.connected) {
        tgState.lastProxySig = sig;
        return tgState.client;
      }
    } catch {
      // fall through to full reconnect with proxy candidates
    }
  }
  if (!tgState.sessionString || !tgState.apiId || !tgState.apiHash) {
    if (!tgState.client.connected) {
      await tgState.client.connect();
    }
    tgState.lastProxySig = sig;
    return tgState.client;
  }
  try {
    await tgState.client.disconnect();
  } catch {
    // ignore disconnect failure
  }
  const newClient = await createAndConnectClient(tgState.apiId, tgState.apiHash, tgState.sessionString);
  tgState.client = newClient;
  tgState.lastProxySig = sig;
  return newClient;
}

export async function sendTgLoginCode(params: {
  apiId: number | string;
  apiHash: string;
  phoneNumber: string;
}) {
  const apiIdStr = String(params.apiId ?? '').trim();
  const apiId = /^\d+$/.test(apiIdStr) ? Number(apiIdStr) : 0;
  const apiHash = (params.apiHash || '').trim();
  const phoneNumber = (params.phoneNumber || '').trim();

  if (!Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new Error('API ID 必须是正整数（可在 my.telegram.org 申请）');
  }
  if (!apiHash || apiHash.length < 16) {
    throw new Error('请填写有效的 API Hash');
  }
  if (!/^\+?[0-9\s-]{6,20}$/.test(phoneNumber)) {
    throw new Error('请填写带国际区号的手机号，例如 +8613800138000');
  }

  if (tgState.client) {
    try {
      await tgState.client.disconnect();
    } catch {
      // ignore
    }
    tgState.client = null;
  }

  tgState.lastError = '';
  const cleanPhone = phoneNumber.replace(/[\s-]+/g, '');
  let client: TelegramClient | null = null;
  try {
    client = await createAndConnectClient(apiId, apiHash, '');
    const res = await client.sendCode({ apiId, apiHash }, cleanPhone);
    tgState.client = client;
    tgState.apiId = apiId;
    tgState.apiHash = apiHash;
    tgState.phoneNumber = cleanPhone;
    tgState.phoneCodeHash = res.phoneCodeHash;
    tgState.stage = 'awaiting_code';
    return {
      ok: true,
      stage: tgState.stage,
      isCodeViaApp: Boolean(res.isCodeViaApp),
      phoneMasked: maskPhone(cleanPhone),
    };
  } catch (err) {
    if (client) {
      try {
        await client.disconnect();
      } catch {
        // ignore
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    tgState.lastError = msg;
    throw new Error(`发送验证码失败: ${msg}`);
  }
}

function persistTgSession(): void {
  if (!tgState.sessionString || !tgState.apiId || !tgState.apiHash) return;
  try {
    fs.writeFileSync(
      TG_SESSION_FILE,
      JSON.stringify(
        {
          apiId: tgState.apiId,
          apiHash: tgState.apiHash,
          phoneNumber: tgState.phoneNumber,
          sessionString: tgState.sessionString,
        },
        null,
        2,
      ),
      'utf-8',
    );
  } catch {
    // ignore disk write issues
  }
}

export async function restoreTgSessionFromDisk(): Promise<boolean> {
  const parsed = readSavedTgSessionMeta();
  if (!parsed) return false;
  let client: TelegramClient | null = null;
  try {
    client = await createAndConnectClient(parsed.apiId, parsed.apiHash, parsed.sessionString);
    if (await client.isUserAuthorized()) {
      tgState.client = client;
      tgState.apiId = parsed.apiId;
      tgState.apiHash = parsed.apiHash;
      tgState.phoneNumber = parsed.phoneNumber;
      await finalizeAuthorizedSession(client, { ignoreDialogError: true });
      return true;
    }
    await client.disconnect();
    return false;
  } catch {
    if (client && client !== tgState.client) {
      try {
        await client.disconnect();
      } catch {
        // ignore
      }
    }
    return false;
  }
}

let lastAutoRestoreAttemptAt = 0;
let autoRestorePromise: Promise<boolean> | null = null;

export async function tryAutoRestoreTgIfIdle(force = false): Promise<boolean> {
  if (tgState.stage !== 'idle' || tgState.client) return false;
  const now = Date.now();
  if (!force && now - lastAutoRestoreAttemptAt < 15000) return false;
  if (!readSavedTgSessionMeta()) return false;
  if (autoRestorePromise) return await autoRestorePromise;
  lastAutoRestoreAttemptAt = now;
  autoRestorePromise = (async () => {
    try {
      return await restoreTgSessionFromDisk();
    } finally {
      autoRestorePromise = null;
    }
  })();
  return await autoRestorePromise;
}

async function finalizeAuthorizedSession(
  client: TelegramClient,
  opts?: { ignoreDialogError?: boolean },
): Promise<{
  user: NonNullable<TgAuthState['user']>;
  dialogs: TgDialogItem[];
  folders: TgDialogFolder[];
}> {
  const me = await client.getMe();
  const userObj = me as Api.User;
  tgState.user = {
    id: String(userObj.id ?? ''),
    username: String(userObj.username || ''),
    firstName: String(userObj.firstName || userObj.username || 'Telegram 用户'),
  };
  const savedSession = (client.session as InstanceType<typeof StringSession>).save();
  tgState.sessionString = typeof savedSession === 'string' ? savedSession : '';
  tgState.stage = 'authorized';
  tgState.lastError = '';
  tgState.lastProxySig = getCurrentProxySig();
  persistTgSession();
  let dialogs: TgDialogItem[] = tgState.dialogs;
  if (opts?.ignoreDialogError) {
    try {
      dialogs = await refreshTgDialogs();
    } catch {
      // allow session auth to succeed even if initial dialog fetch times out
    }
  } else {
    dialogs = await refreshTgDialogs();
  }
  return { user: tgState.user, dialogs, folders: tgState.folders };
}

export async function loginTgWithSession(
  sessionStringRaw: string,
  apiIdRaw?: unknown,
  apiHashRaw?: string,
) {
  const sessClean = String(sessionStringRaw || '').replace(/\s+/g, '');
  if (!sessClean || sessClean.length < 40 || !/^[A-Za-z0-9+/_=-]{40,4096}$/.test(sessClean)) {
    throw new Error('StringSession 格式无效（请粘贴完整的 Telegram StringSession 字符串）');
  }

  const savedMeta = readSavedTgSessionMeta();
  const apiIdStr = apiIdRaw !== undefined && apiIdRaw !== null ? String(apiIdRaw).trim() : '';
  let apiId = 0;
  if (apiIdStr) {
    if (!/^\d+$/.test(apiIdStr) || Number(apiIdStr) <= 0) {
      throw new Error('API ID 必须是正整数（可在 my.telegram.org 申请）');
    }
    apiId = Number(apiIdStr);
  } else if (tgState.apiId && tgState.apiId > 0) {
    apiId = tgState.apiId;
  } else if (savedMeta) {
    apiId = savedMeta.apiId;
  } else {
    throw new Error('请填写 API ID（可在 my.telegram.org 申请）');
  }

  const apiHash = String(apiHashRaw || '').trim() || tgState.apiHash || savedMeta?.apiHash || '';
  if (apiHash.length < 16) {
    throw new Error('请填写有效的 API Hash');
  }

  if (tgState.client) {
    try {
      await tgState.client.disconnect();
    } catch {
      // ignore
    }
    tgState.client = null;
  }

  let client: TelegramClient | null = null;
  try {
    client = await createAndConnectClient(apiId, apiHash, sessClean);
    if (!(await client.isUserAuthorized())) {
      await client.disconnect();
      throw new Error('该 StringSession 未授权或已失效，请更换后重试');
    }
    tgState.client = client;
    tgState.apiId = apiId;
    tgState.apiHash = apiHash;
    tgState.phoneNumber = tgState.phoneNumber || savedMeta?.phoneNumber || '';
    tgState.phoneCodeHash = '';
    const { user, dialogs, folders } = await finalizeAuthorizedSession(client, { ignoreDialogError: true });
    return {
      ok: true,
      stage: tgState.stage,
      user,
      dialogs,
      folders,
    };
  } catch (err) {
    if (client && client !== tgState.client) {
      try {
        await client.disconnect();
      } catch {
        // ignore
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    tgState.lastError = msg;
    throw new Error(msg.includes('StringSession') ? msg : `StringSession 登录失败: ${msg}`);
  }
}

export function exportTgSessionBundle(includeSecrets = false): Record<string, unknown> | null {
  const saved = readSavedTgSessionMeta();
  const isAuth =
    tgState.stage === 'authorized' &&
    Boolean(tgState.sessionString) &&
    Boolean(tgState.apiId) &&
    Boolean(tgState.apiHash);
  if (!isAuth && !saved) return null;
  const apiId = isAuth && tgState.apiId ? tgState.apiId : saved!.apiId;
  const apiHash = isAuth ? tgState.apiHash : saved!.apiHash;
  const sess = isAuth ? tgState.sessionString : saved!.sessionString;
  const phone = tgState.phoneNumber || saved?.phoneNumber || '';
  const out: Record<string, unknown> = {
    hasSavedSession: true,
    api_id: apiId,
    phone_masked: phone ? maskPhone(phone) : '',
    user_id: tgState.user?.id || '',
    username: tgState.user?.username || '',
  };
  if (includeSecrets) {
    out.api_hash = apiHash;
    out.phone_number = phone;
    out.session_string = sess;
  }
  return out;
}

export async function importTgSessionBundle(
  bundle: unknown,
  tryConnect = true,
): Promise<{ imported: boolean; connected: boolean; reason?: string; error?: string }> {
  if (!bundle || typeof bundle !== 'object') {
    return { imported: false, connected: false, reason: 'empty' };
  }
  const b = bundle as Record<string, unknown>;
  const sessClean = String(b.session_string || b.sessionString || '').replace(/\s+/g, '');
  const rawApiId = b.api_id !== undefined ? b.api_id : b.apiId;
  const rawApiHash = String(b.api_hash || b.apiHash || '').trim();
  const phone = String(b.phone_number || b.phoneNumber || '').trim();
  if (!sessClean || sessClean.length < 40 || !/^[A-Za-z0-9+/_=-]{40,4096}$/.test(sessClean)) {
    return { imported: false, connected: false, reason: 'no_session_string' };
  }
  const apiId = Number(rawApiId || 0);
  if (!Number.isFinite(apiId) || apiId <= 0 || rawApiHash.length < 16) {
    return { imported: false, connected: false, reason: 'missing_api_credentials' };
  }

  try {
    fs.writeFileSync(
      TG_SESSION_FILE,
      JSON.stringify(
        {
          apiId,
          apiHash: rawApiHash,
          phoneNumber: phone,
          sessionString: sessClean,
        },
        null,
        2,
      ),
      'utf-8',
    );
  } catch {
    // ignore
  }

  if (!tryConnect) {
    return { imported: true, connected: false };
  }
  try {
    if (phone) tgState.phoneNumber = phone;
    await loginTgWithSession(sessClean, apiId, rawApiHash);
    return { imported: true, connected: true };
  } catch (err) {
    return {
      imported: true,
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function verifyTgLoginCode(code: string) {
  const cleanCode = (code || '').trim();
  if (!cleanCode) {
    throw new Error('请输入收到的登录验证码');
  }
  if (!tgState.client || !tgState.phoneCodeHash || !tgState.phoneNumber) {
    throw new Error('验证码会话已失效，请重新发送验证码');
  }

  try {
    await tgState.client.invoke(
      new Api.auth.SignIn({
        phoneNumber: tgState.phoneNumber,
        phoneCodeHash: tgState.phoneCodeHash,
        phoneCode: cleanCode,
      }),
    );
    const { user, dialogs, folders } = await finalizeAuthorizedSession(tgState.client);
    return {
      ok: true,
      stage: tgState.stage,
      needsPassword: false,
      user,
      dialogs,
      folders,
    };
  } catch (err: unknown) {
    const errMsg = (err as { errorMessage?: string; message?: string })?.errorMessage ||
      (err instanceof Error ? err.message : String(err));
    if (errMsg === 'SESSION_PASSWORD_NEEDED') {
      tgState.stage = 'awaiting_password';
      tgState.lastError = '';
      return {
        ok: true,
        stage: tgState.stage,
        needsPassword: true,
      };
    }
    tgState.lastError = errMsg;
    throw new Error(`验证码校验失败: ${errMsg}`);
  }
}

export async function verifyTgPassword(password: string) {
  if (!password) {
    throw new Error('请输入两步验证密码');
  }
  if (!tgState.client || !tgState.apiId || !tgState.apiHash) {
    throw new Error('登录会话不存在，请重新登录');
  }

  try {
    await tgState.client.signInWithPassword(
      { apiId: tgState.apiId, apiHash: tgState.apiHash },
      {
        password: async () => password,
        onError: (err) => {
          throw err;
        },
      },
    );
    const { user, dialogs, folders } = await finalizeAuthorizedSession(tgState.client);
    return {
      ok: true,
      stage: tgState.stage,
      user,
      dialogs,
      folders,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    tgState.lastError = msg;
    throw new Error(`两步验证失败: ${msg}`);
  }
}

export async function logoutTg(): Promise<void> {
  if (tgState.client) {
    try {
      await tgState.client.disconnect();
    } catch {
      // ignore
    }
  }
  tgState.stage = 'idle';
  tgState.apiId = null;
  tgState.apiHash = '';
  tgState.phoneNumber = '';
  tgState.phoneCodeHash = '';
  tgState.sessionString = '';
  tgState.client = null;
  tgState.user = null;
  tgState.dialogs = [];
  tgState.folders = [];
  tgState.lastError = '';
  tgState.lastProxySig = '';
  tgEntityMap.clear();
  if (fs.existsSync(TG_SESSION_FILE)) {
    try {
      fs.unlinkSync(TG_SESSION_FILE);
    } catch {
      // ignore
    }
  }
}

function extractPeerIdSafe(peer: Api.TypeInputPeer): string {
  try {
    return String(utils.getPeerId(peer) || '');
  } catch {
    return '';
  }
}

function extractFilterTitle(rawTitle: unknown): string {
  if (typeof rawTitle === 'string') return rawTitle.trim() || '未命名文件夹';
  if (rawTitle && typeof rawTitle === 'object' && 'text' in rawTitle) {
    return String((rawTitle as { text?: unknown }).text || '').trim() || '未命名文件夹';
  }
  return '未命名文件夹';
}

function isMinEntity(ent: unknown): boolean {
  return Boolean(ent && typeof ent === 'object' && (ent as { min?: unknown }).min);
}

function persistResolvedTgEntity(ent: unknown, cidHint = '', peerTypeHint = ''): string {
  if (!ent || isMinEntity(ent)) return cidHint;
  if (ent instanceof Api.ChannelForbidden || ent instanceof Api.ChatForbidden) return cidHint;
  const cid = extractPeerIdSafe(ent as Api.TypeInputPeer) || cidHint;
  if (!cid) return '';
  tgEntityMap.set(cid, ent as Api.TypeEntityLike);
  const entObj = ent as { accessHash?: unknown; megagroup?: boolean; username?: string; title?: string; firstName?: string };
  const accHash = entObj.accessHash !== undefined && entObj.accessHash !== null ? String(entObj.accessHash) : '';
  const isMegagroup = Boolean(entObj.megagroup);
  const ptype = peerTypeHint || (cid.startsWith('-100') ? (isMegagroup ? 'supergroup' : 'channel') : 'group');
  try {
    upsertTgPeerCache({
      chatId: cid,
      accessHash: accHash,
      peerType: ptype,
      username: String(entObj.username || ''),
      title: String(entObj.title || entObj.firstName || ''),
      tgUserId: getCurrentTgUserId(),
    });
  } catch {
    // ignore peer cache persistence errors
  }
  return cid;
}

let lastDialogsRefreshAtMs = 0;

async function withRpcTimeout<T>(promise: Promise<T>, timeoutMs = 25000, label = 'Telegram RPC'): Promise<T> {
  promise.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}超时 (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function resolveTgPeerEntity(
  target: unknown,
  clientArg?: TelegramClient,
  forceRefresh = false,
): Promise<Api.TypeEntityLike> {
  const client = clientArg && clientArg.connected ? clientArg : await ensureTgConnected();
  if (
    target &&
    (target instanceof Api.Channel || target instanceof Api.Chat || target instanceof Api.User) &&
    !isMinEntity(target)
  ) {
    persistResolvedTgEntity(target);
    return target;
  }

  const rawStr = String(target ?? '').trim();
  const isNumeric = /^-?\d+$/.test(rawStr);
  const cidStr = isNumeric ? rawStr : '';
  const uid = getCurrentTgUserId();

  if (cidStr && !forceRefresh) {
    const memEnt = tgEntityMap.get(cidStr);
    if (memEnt && !isMinEntity(memEnt)) {
      return memEnt;
    }
  }

  if (cidStr) {
    const cachedRow = getTgPeerCache(cidStr, uid);
    let accHashRaw = String(cachedRow?.access_hash || '').trim();
    if (!accHashRaw) {
      const presetRow = getAiTgPresetGroupByChatId(cidStr, uid);
      if (presetRow) accHashRaw = String(presetRow.access_hash || '').trim();
    }
    if (cidStr.startsWith('-100') && /^-?\d+$/.test(accHashRaw)) {
      try {
        const inpPeer = new Api.InputPeerChannel({
          channelId: helpers.returnBigInt(cidStr.slice(4)),
          accessHash: helpers.returnBigInt(accHashRaw),
        });
        const chk = await withRpcTimeout(client.invoke(new Api.channels.GetChannels({ id: [inpPeer] })), 25000, '解析频道');
        if (chk?.chats?.[0] && !isMinEntity(chk.chats[0])) {
          persistResolvedTgEntity(chk.chats[0], cidStr);
          return chk.chats[0];
        }
        const fullEnt = await withRpcTimeout(client.getEntity(inpPeer), 25000, '解析频道实体');
        if (fullEnt && !isMinEntity(fullEnt)) {
          persistResolvedTgEntity(fullEnt, cidStr);
          return fullEnt;
        }
      } catch {
        // fall through to standard resolution
      }
    } else if (cidStr.startsWith('-') && !cidStr.startsWith('-100')) {
      try {
        const chk = await withRpcTimeout(client.invoke(new Api.messages.GetChats({ id: [helpers.returnBigInt(cidStr.slice(1))] })), 25000, '解析群组');
        if (chk?.chats?.[0] && !isMinEntity(chk.chats[0])) {
          persistResolvedTgEntity(chk.chats[0], cidStr);
          return chk.chats[0];
        }
      } catch {
        // fall through to standard resolution
      }
    }
  }

  const queryVal = isNumeric ? helpers.returnBigInt(rawStr) : (rawStr || (target as string));
  let ent = await withRpcTimeout(client.getEntity(queryVal), 25000, '解析对话实体');
  if (isMinEntity(ent)) {
    const uname = String((ent as { username?: string }).username || '').trim();
    if (uname) {
      try {
        const ent2 = await withRpcTimeout(client.getEntity(uname), 25000, '解析用户名实体');
        if (ent2 && !isMinEntity(ent2)) ent = ent2;
      } catch {
        // ignore username fallback errors
      }
    }
    if (isMinEntity(ent) && cidStr) {
      const shouldRefresh = forceRefresh || Date.now() - lastDialogsRefreshAtMs > 45000;
      if (shouldRefresh) {
        try {
          await refreshTgDialogs();
        } catch {
          // ignore dialog refresh error
        }
      }
      const memEnt = tgEntityMap.get(cidStr);
      if (memEnt && !isMinEntity(memEnt)) {
        return memEnt;
      }
    }
  }
  if (!isMinEntity(ent)) {
    persistResolvedTgEntity(ent, cidStr);
  }
  return ent;
}

export async function refreshTgDialogs(): Promise<TgDialogItem[]> {
  const client = await ensureTgConnected();
  const rawDialogs = await client.getDialogs({});
  const list: TgDialogItem[] = [];
  const metaMap = new Map<
    string,
    {
      isGroup: boolean;
      isChannel: boolean;
      archived: boolean;
      unreadCount: number;
      muted: boolean;
    }
  >();
  const peerRows: Array<{
    chatId: string;
    accessHash: string;
    peerType: string;
    username: string;
    title: string;
  }> = [];
  tgEntityMap.clear();
  for (const dialog of rawDialogs) {
    if (!dialog.isGroup && !dialog.isChannel) continue;
    const idStr = String(dialog.id ?? '');
    const entity = dialog.entity as { username?: string; megagroup?: boolean; broadcast?: boolean; accessHash?: unknown; min?: boolean; title?: string } | undefined;
    let type: TgDialogItem['type'] = 'group';
    if (dialog.isChannel) {
      type = entity?.megagroup ? 'supergroup' : 'channel';
    }
    if (dialog.entity && idStr && !isMinEntity(dialog.entity)) {
      tgEntityMap.set(idStr, dialog.entity);
      peerRows.push({
        chatId: idStr,
        accessHash: entity?.accessHash !== undefined && entity?.accessHash !== null ? String(entity.accessHash) : '',
        peerType: type,
        username: String(entity?.username || ''),
        title: String(dialog.title || dialog.name || entity?.title || ''),
      });
    }
    const isGroupType = type === 'group' || type === 'supergroup';
    const isChannelType = type === 'channel';
    const rawDlg = dialog.dialog as { notifySettings?: { muteUntil?: number } } | undefined;
    const muteUntil = Number(rawDlg?.notifySettings?.muteUntil || 0);
    const muted = muteUntil > Math.floor(Date.now() / 1000);

    list.push({
      id: idStr,
      title: String(dialog.title || dialog.name || '未命名群组'),
      username: String(entity?.username || ''),
      type,
      unreadCount: Number(dialog.unreadCount || 0),
    });
    if (idStr) {
      metaMap.set(idStr, {
        isGroup: isGroupType,
        isChannel: isChannelType,
        archived: Boolean(dialog.archived),
        unreadCount: Number(dialog.unreadCount || 0),
        muted,
      });
    }
  }
  if (peerRows.length > 0) {
    try {
      upsertTgPeersBulk(peerRows, getCurrentTgUserId());
    } catch {
      // ignore peer cache persistence errors
    }
  }
  tgState.dialogs = list;

  // Fetch Telegram chat folders (DialogFilters)
  const folders: TgDialogFolder[] = [];
  try {
    const res = await client.invoke(new Api.messages.GetDialogFilters());
    const rawFilters = Array.isArray(res)
      ? res
      : res && 'filters' in res && Array.isArray(res.filters)
        ? res.filters
        : [];
    for (const f of rawFilters) {
      if (f instanceof Api.DialogFilterDefault) continue;
      if (f instanceof Api.DialogFilter || f instanceof Api.DialogFilterChatlist) {
        const pinnedIds = (f.pinnedPeers || []).map(extractPeerIdSafe).filter(Boolean);
        const includeIds = (f.includePeers || []).map(extractPeerIdSafe).filter(Boolean);
        const excludeSet = new Set(
          f instanceof Api.DialogFilter ? (f.excludePeers || []).map(extractPeerIdSafe).filter(Boolean) : [],
        );
        const explicitSet = new Set([...pinnedIds, ...includeIds]);
        const matchedOrdered: string[] = [];
        const addedSet = new Set<string>();

        const pushIfValid = (id: string) => {
          if (!id || addedSet.has(id) || !metaMap.has(id)) return;
          addedSet.add(id);
          matchedOrdered.push(id);
        };

        for (const id of pinnedIds) pushIfValid(id);
        for (const id of includeIds) pushIfValid(id);

        if (f instanceof Api.DialogFilter) {
          for (const item of list) {
            if (addedSet.has(item.id) || excludeSet.has(item.id)) continue;
            const meta = metaMap.get(item.id);
            if (!meta) continue;
            if (explicitSet.has(item.id)) {
              pushIfValid(item.id);
              continue;
            }
            const typeMatch = (Boolean(f.groups) && meta.isGroup) || (Boolean(f.broadcasts) && meta.isChannel);
            if (!typeMatch) continue;
            if (f.excludeArchived && meta.archived) continue;
            if (f.excludeRead && meta.unreadCount === 0) continue;
            if (f.excludeMuted && meta.muted) continue;
            pushIfValid(item.id);
          }
        }

        if (matchedOrdered.length > 0) {
          folders.push({
            id: String(f.id),
            title: extractFilterTitle(f.title),
            emoticon: typeof f.emoticon === 'string' ? f.emoticon : '',
            dialogIds: matchedOrdered,
          });
        }
      }
    }
  } catch {
    // Fallback gracefully if account has no custom folders or GetDialogFilters is unavailable
  }
  tgState.folders = folders;
  lastDialogsRefreshAtMs = Date.now();
  return list;
}

function buildTgMessageLink(chatUsername: string, chatIdStr: string, msgId: number): string {
  if (chatUsername) {
    return `https://t.me/${chatUsername}/${msgId}`;
  }
  const cleanId = chatIdStr.replace(/^-100/, '').replace(/^-/, '');
  if (cleanId) {
    return `https://t.me/c/${cleanId}/${msgId}`;
  }
  return '';
}

async function downloadTgMediaBufferWithRetry(
  client: TelegramClient,
  msg: Api.Message,
  thumbOpt?: Api.TypePhotoSize | number,
  signal?: AbortSignal,
  logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void,
): Promise<Buffer | null> {
  const attempt = async () => {
    const opts: { thumb?: Api.TypePhotoSize | number } = {};
    if (thumbOpt !== undefined) opts.thumb = thumbOpt;
    const res = await withRpcTimeout(client.downloadMedia(msg, opts) as Promise<Buffer | string | undefined>, 45000, '下载 TG 媒体');
    return Buffer.isBuffer(res) && res.length > 0 ? res : null;
  };
  let attempts = 0;
  while (!signal?.aborted) {
    attempts += 1;
    try {
      return await attempt();
    } catch (err) {
      const waitSec =
        err && typeof err === 'object' && 'seconds' in err
          ? Number((err as { seconds?: unknown }).seconds || 0)
          : 0;
      if (attempts <= 2 && waitSec > 0 && waitSec <= 120 && !signal?.aborted) {
        logCb?.(`[TG 限流] 下载媒体等待 ${waitSec + 1}s...`, 'warn');
        const ok = await sleepInterruptible((waitSec + 1) * 1000, signal);
        if (ok) continue;
      }
      throw err;
    }
  }
  return null;
}

async function fetchTgThumbBufferFromMsg(
  client: TelegramClient,
  msg: Api.Message,
  signal?: AbortSignal,
  logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void,
): Promise<Buffer | null> {
  if (msg.media instanceof Api.MessageMediaPhoto && msg.media.photo instanceof Api.Photo) {
    const sizes = msg.media.photo.sizes || [];
    const prefX = sizes.find((s) => 'type' in s && (s as { type?: string }).type === 'x');
    const prefM = sizes.find((s) => 'type' in s && (s as { type?: string }).type === 'm');
    for (const sz of [prefX, prefM]) {
      if (!sz) continue;
      try {
        const b = await downloadTgMediaBufferWithRetry(client, msg, sz, signal, logCb);
        if (b) return b;
      } catch {
        // fallback to next size or full photo
      }
    }
  } else if (msg.media instanceof Api.MessageMediaDocument && msg.media.document instanceof Api.Document) {
    const thumbs = msg.media.document.thumbs || [];
    if (thumbs.length > 0) {
      const largestThumb = thumbs[thumbs.length - 1];
      try {
        const b = await downloadTgMediaBufferWithRetry(client, msg, largestThumb, signal, logCb);
        if (b) return b;
      } catch {
        // fallback to full doc
      }
    }
  }
  return await downloadTgMediaBufferWithRetry(client, msg, undefined, signal, logCb);
}

export async function fetchTgMessageThumbBytes(chatIdStr: string, msgId: number): Promise<Buffer | null> {
  if (tgState.stage !== 'authorized' || !tgState.client) return null;
  const client = await ensureTgConnected();
  const ent = await resolveTgPeerEntity(chatIdStr, client);
  const list = await client.getMessages(ent, { ids: [msgId] });
  const msg = Array.isArray(list) ? list[0] : list;
  if (!msg) return null;
  return await fetchTgThumbBufferFromMsg(client, msg);
}

export async function downloadTgMessageOrigBytes(
  chatIdStr: string,
  msgId: number,
): Promise<{ bytes: Buffer; ext: string }> {
  if (tgState.stage !== 'authorized' || !tgState.client) {
    throw new Error('请先登录 Telegram 后再补下载 TG 图片');
  }
  const client = await ensureTgConnected();
  const ent = await resolveTgPeerEntity(chatIdStr, client);
  const list = await client.getMessages(ent, { ids: [msgId] });
  const msg = Array.isArray(list) ? list[0] : list;
  if (!msg) {
    throw new Error(`未找到 Telegram 消息 #${msgId}`);
  }
  const buf = await downloadTgMediaBufferWithRetry(client, msg);
  if (!buf || buf.length === 0) {
    throw new Error('Telegram 未返回有效图片数据');
  }
  const classified = classifyMessageMedia(msg);
  return { bytes: buf, ext: classified.ext || 'jpg' };
}

function runSandboxTgTask(
  taskManager: TaskManager,
  payload: TgRunPayload,
  targetLabel: string,
  tags: string[],
  tagLogic: 'and' | 'or',
  mediaType: 'all' | 'photos' | 'videos',
  displayDir: string,
  resolvedDir: string,
  aiCtx: TgAiVisionResolvedContext | null,
) {
  const folderMode = payload.folder_mode === 'chat' || payload.folder_mode === 'author' ? 'chat' : 'flat';
  const tpl = (payload.filename_template || payload.tg_filename_template || '').trim() || '{msg_id}_{num}.{extension}';
  const tagText = tags.length ? tags.join(tagLogic === 'or' ? ' OR ' : ' ') : '全部内容';
  const mediaLabel = mediaType === 'photos' ? '仅照片' : mediaType === 'videos' ? '仅视频' : '照片 + 视频';

  const rawLimit = payload.message_limit !== undefined ? payload.message_limit : payload.limit;
  const parsedSimLimit = parseTgCaptureLimit(rawLimit);
  const limitArg = aiCtx ? 'ai' : parsedSimLimit === 0 ? 'all' : String(parsedSimLimit);
  const headerCmd = `telegram-dl --target "${targetLabel}" --media ${mediaType} --tags "${tagText}" --limit ${limitArg}${aiCtx ? ' --ai-vision' : ''} --simulate`;
  const sampleMsgs = [
    { id: 4821, ext: mediaType === 'videos' ? 'mp4' : 'jpg', type: mediaType === 'videos' ? '视频' : '照片', kind: (mediaType === 'videos' ? 'video' : 'photo') as 'photo' | 'video' },
    { id: 4819, ext: mediaType === 'photos' ? 'jpg' : 'mp4', type: mediaType === 'photos' ? '照片' : '视频', kind: (mediaType === 'photos' ? 'photo' : 'video') as 'photo' | 'video' },
    { id: 4812, ext: mediaType === 'videos' ? 'mp4' : 'jpg', type: mediaType === 'videos' ? '视频' : '照片', kind: (mediaType === 'videos' ? 'video' : 'photo') as 'photo' | 'video' },
  ];

  const steps: Array<{
    delayMs: number;
    text: string;
    level: 'cmd' | 'success' | 'skip' | 'simulate' | 'warn' | 'error' | 'info';
    statDelta?: 'downloaded' | 'skipped' | 'errors' | 'none';
    onTrigger?: (mgr: TaskManager) => void;
  }> = [
    {
      delayMs: 120,
      text: '[沙箱预览] 未登录 Telegram，演练筛选与归档规则。',
      level: 'info',
    },
    {
      delayMs: 280,
      text: `规则: ${targetLabel} · ${mediaLabel} · ${tagText}`,
      level: 'info',
    },
  ];

  if (aiCtx) {
    const simCands = [
      { id: 4821, ext: 'jpg' },
      { id: 4819, ext: 'jpg' },
      { id: 4812, ext: 'jpg' },
    ];
    const prefetchSize = normalizeAiFilterPrefetchSize(aiCtx.prefetchSize);
    steps.push({
      delayMs: 360,
      text: `[AI 筛选] ${aiCtx.activePresetName} · ${aiCtx.visionModel || '未选模型'} (${aiCtx.visionEffortEffective}) · 并发 ${aiCtx.batchSize} · 预拉 ${prefetchSize} · 目标 ${aiCtx.maxImages}`,
      level: 'info',
      onTrigger: (mgr) => {
        mgr.setAiFilter({
          enabled: true,
          phase: 'collecting',
          model: aiCtx.visionModel || '未选模型',
          preset_id: aiCtx.activePresetId,
          preset_name: aiCtx.activePresetName,
          preset_folder: aiCtx.presetFolderName,
          batch_index: 0,
          total_batches: 0,
          batch_size: aiCtx.batchSize,
          prefetch_size: prefetchSize,
          max_images: aiCtx.maxImages,
          fetch_done: true,
          total_candidates: simCands.length + 1,
          queued_images: simCands.length,
          processed: 0,
          matched: 0,
          skipped: 0,
          dedup_skipped: 0,
          videos_filtered: 1,
          errors: 0,
          recent_items: [],
        });
      },
    });
    simCands.forEach((m, idx) => {
      const fileName = buildTgFilename(tpl, m.id, 1, m.ext, targetLabel, 'group_member', 1764840000, '', 'photo');
      const msgUrl = targetLabel.startsWith('@')
        ? `https://t.me/${targetLabel.slice(1)}/${m.id}`
        : `https://t.me/c/1984201024/${m.id}`;
      steps.push({
        delayMs: 520 + idx * 240,
        text: `# [模拟送审] ${fileName} -> ${aiCtx.presetFolderName}/ | ${msgUrl}`,
        level: 'simulate',
        statDelta: 'downloaded',
        onTrigger:
          idx === simCands.length - 1
            ? (mgr) => {
                mgr.setAiFilter({
                  enabled: true,
                  phase: 'done',
                  model: aiCtx.visionModel || '未选模型',
                  preset_id: aiCtx.activePresetId,
                  preset_name: aiCtx.activePresetName,
                  preset_folder: aiCtx.presetFolderName,
                  batch_index: 0,
                  total_batches: 0,
                  batch_size: aiCtx.batchSize,
                  prefetch_size: prefetchSize,
                  max_images: aiCtx.maxImages,
                  fetch_done: true,
                  total_candidates: simCands.length + 1,
                  queued_images: simCands.length,
                  processed: 0,
                  matched: 0,
                  skipped: 0,
                  dedup_skipped: 0,
                  videos_filtered: 1,
                  errors: 0,
                  recent_items: [],
                });
              }
            : undefined,
      });
    });
    if (aiCtx.tgPushOpts?.enabled) {
      const previewLabel = describeAiTgTargetPreview(
        aiCtx.activePresetId,
        aiCtx.activePresetName,
        { ...aiCtx.tgPushOpts, tagHint: tags.slice(0, 2).join(' ') },
      );
      steps.push({
        delayMs: 520 + simCands.length * 240 + 120,
        text: `[试跑预览] ${previewLabel}（转发优先，禁转发自动上传；预计同步通过图片）`,
        level: 'simulate',
      });
    }
    taskManager.startSimulatedTask('simulate', headerCmd, steps, 'telegram', targetLabel, resolvedDir);
    return;
  }

  sampleMsgs.forEach((m, idx) => {
    const fileName = buildTgFilename(tpl, m.id, 1, m.ext, targetLabel, 'group_member', 1764840000, '', m.kind);
    const outPath = folderMode === 'chat'
      ? `${displayDir}/telegram/${sanitizeFilenamePart(targetLabel)}/${fileName}`
      : `${displayDir}/${fileName}`;
    const msgUrl = targetLabel.startsWith('@')
      ? `https://t.me/${targetLabel.slice(1)}/${m.id}`
      : `https://t.me/c/1984201024/${m.id}`;

    steps.push({
      delayMs: 480 + idx * 450,
      text: `# [命中${m.type}] ${msgUrl} -> ${outPath}`,
      level: 'simulate',
      statDelta: 'downloaded',
    });
  });

  taskManager.startSimulatedTask('simulate', headerCmd, steps, 'telegram', targetLabel, displayDir);
}

function parseDateBoundSec(raw: unknown, endOfDay: boolean): number | null {
  const s = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  const sec = Math.floor(ms / 1000);
  return endOfDay ? sec + 86399 : sec;
}

function parseMbToBytes(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n * 1024 * 1024) : 0;
}

function parseTgCaptureLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 200;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 200;
    if (raw <= 0) return 0;
    return Math.min(Math.floor(raw), 50000);
  }
  const s = String(raw).trim();
  if (!s || s === '0') return 0;
  const rangeMatch = s.match(/^\d+\s*-\s*(\d+)$/);
  const num = rangeMatch ? Number(rangeMatch[1]) : Number(s);
  if (!Number.isFinite(num)) return 200;
  if (num <= 0) return 0;
  return Math.min(Math.floor(num), 50000);
}

export function startTelegramTask(taskManager: TaskManager, payload: TgRunPayload): {
  ok: true;
  task_type: string;
  command: string;
} {
  if (taskManager.isRunning()) {
    throw new Error('已有任务正在运行，请先停止当前任务。');
  }

  const sourceMode = payload.source_mode || 'dialog';
  const rawDialogId = (payload.dialog_id || '').trim();
  const rawScope = String(payload.dialog_scope || '').trim();
  const rawMultiIds = Array.isArray(payload.dialog_ids)
    ? payload.dialog_ids.map((x) => String(x || '').trim()).filter(Boolean)
    : [];

  const retryTargets: TgRetryTarget[] = Array.isArray(payload.retry_targets)
    ? payload.retry_targets
        .filter((rt) => rt && typeof rt === 'object' && String(rt.chat_id || '').trim() && Number(rt.message_id) > 0)
        .map((rt) => ({ chat_id: String(rt.chat_id).trim(), message_id: Math.floor(Number(rt.message_id)) }))
    : [];

  const explicitMessageIds: number[] = Array.isArray(payload.message_ids)
    ? payload.message_ids.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0)
    : [];

  const dialogScope: 'single' | 'all_chats' | 'folder' | 'multi' =
    sourceMode === 'link'
      ? 'single'
      : rawScope === 'multi' || (rawMultiIds.length > 0 && !rawDialogId && rawScope !== 'all_chats' && rawScope !== 'folder')
        ? 'multi'
        : rawScope === 'all_chats' || rawDialogId === '__ALL__'
          ? 'all_chats'
          : rawScope === 'folder' || rawDialogId.startsWith('__FOLDER__:')
            ? 'folder'
            : 'single';

  const rawTypeFilter = payload.type_filter || payload.dialog_type_filter;
  const typeFilter: 'all' | 'group' | 'channel' =
    rawTypeFilter === 'group' || rawTypeFilter === 'channel' ? rawTypeFilter : 'all';

  const rawTagsInput = String(payload.tags_input ?? payload.tags ?? '').trim();
  const tags = parseTelegramTags(rawTagsInput);
  const rawTagLogic = payload.tag_logic || payload.tag_mode;
  const tagLogic: 'and' | 'or' = rawTagLogic === 'or' ? 'or' : 'and';
  const tagAst = parseTgBooleanAst(rawTagsInput, tagLogic);
  const tgSearchQueries = tagAst ? extractTgSearchQueries(tagAst) : [];
  const mediaType: 'all' | 'photos' | 'videos' =
    payload.media_type === 'photos' || payload.media_type === 'videos' ? payload.media_type : 'all';

  const isAiFilter = Boolean(payload.ai_filter_enabled);
  const rawLimitVal = payload.message_limit !== undefined ? payload.message_limit : payload.limit;
  const parsedLimit = parseTgCaptureLimit(rawLimitVal);
  const messageLimit = isAiFilter ? 0 : parsedLimit;

  const sinceSec = parseDateBoundSec(payload.since_date, false);
  const untilSec = parseDateBoundSec(payload.until_date, true);
  const minSizeBytes = parseMbToBytes(payload.min_size_mb);
  const maxSizeBytes = parseMbToBytes(payload.max_size_mb);

  const simulate = Boolean(payload.simulate);
  const folderMode: 'flat' | 'chat' = payload.folder_mode === 'chat' || payload.folder_mode === 'author' ? 'chat' : 'flat';
  const captionMode: 'none' | 'txt' | 'json' =
    payload.caption_mode === 'none' || payload.caption_mode === 'json' ? payload.caption_mode : 'txt';
  const useArchive = payload.use_archive ?? true;
  const skipExistingByName = payload.skip_existing_by_name ?? true;
  const noSkip = Boolean(payload.no_skip);
  const filenameTemplate = (payload.filename_template || payload.tg_filename_template || '').trim() || '{msg_id}_{num}.{extension}';

  let targetQuery: string | number = '';
  let targetLabel = '';
  let targetDialogIds: string[] = [];
  let linkMsgId: number | undefined;
  let linkSingleOnly = false;

  if (retryTargets.length > 0) {
    targetLabel = `失败项重试（${retryTargets.length} 条消息）`;
  } else if (sourceMode === 'dialog') {
    if (dialogScope === 'all_chats') {
      targetLabel = '全部已加群组与频道（我的聊天）';
      targetDialogIds = tgState.dialogs
        .filter((d) => {
          if (typeFilter === 'group') return d.type === 'group' || d.type === 'supergroup';
          if (typeFilter === 'channel') return d.type === 'channel';
          return true;
        })
        .map((d) => d.id);
      if (tgState.stage === 'authorized' && !simulate && tags.length === 0 && targetDialogIds.length === 0) {
        throw new Error('群组列表尚未加载完成或暂无符合条件的群组，请先点击「刷新群组列表」后再试');
      }
    } else if (dialogScope === 'multi') {
      const dialogById = new Map(tgState.dialogs.map((d) => [d.id, d]));
      targetDialogIds = rawMultiIds.filter((id) => {
        const dlg = dialogById.get(id);
        if (!dlg) return true;
        if (typeFilter === 'group') return dlg.type === 'group' || dlg.type === 'supergroup';
        if (typeFilter === 'channel') return dlg.type === 'channel';
        return true;
      });
      if (!targetDialogIds.length && tgState.stage === 'authorized' && !simulate) {
        throw new Error('请至少勾选一个符合条件的群组或频道');
      }
      targetLabel = `多选群组/频道（${targetDialogIds.length || rawMultiIds.length} 个）`;
    } else if (dialogScope === 'folder') {
      const folderId = (payload.folder_id || rawDialogId.replace(/^__FOLDER__:/, '')).trim();
      const matchedFolder = tgState.folders.find((f) => f.id === folderId);
      const rawIds = matchedFolder
        ? matchedFolder.dialogIds
        : Array.isArray(payload.folder_dialog_ids)
          ? payload.folder_dialog_ids.map((x) => String(x || '').trim()).filter(Boolean)
          : [];
      const dialogById = new Map(tgState.dialogs.map((d) => [d.id, d]));
      targetDialogIds = rawIds.filter((id) => {
        const dlg = dialogById.get(id);
        if (!dlg) return true;
        if (typeFilter === 'group') return dlg.type === 'group' || dlg.type === 'supergroup';
        if (typeFilter === 'channel') return dlg.type === 'channel';
        return true;
      });
      targetLabel = `文件夹「${matchedFolder?.title || (payload.folder_title || '').trim() || '自定义文件夹'}」`;
      if (!targetDialogIds.length && tgState.stage === 'authorized' && !simulate) {
        throw new Error('该文件夹内暂无符合条件的已加群组或频道');
      }
    } else {
      const dialogId = rawDialogId;
      if (!dialogId && !simulate) {
        throw new Error('请先登录 Telegram 并选择「全部已加群组」、多选群组或文件夹中的具体群组/频道');
      }
      const matched = tgState.dialogs.find((d) => d.id === dialogId);
      targetQuery = dialogId;
      targetLabel = matched?.username
        ? `@${matched.username}`
        : matched?.title || (payload.dialog_title || '').trim() || '示例群组';
    }
  } else {
    const parsed = parseTelegramChatTarget(payload.chat_link || '');
    if (parsed.kind === 'invite_unsupported' && tgState.stage === 'authorized' && !simulate) {
      throw new Error('私有邀请链接请先在 Telegram 客户端加入该群组，再从「已加群组列表」中选择');
    }
    targetQuery = parsed.kind === 'numeric' ? Number(parsed.target) : parsed.target;
    linkMsgId = parsed.messageId;
    linkSingleOnly = parsed.singleOnly;
    targetLabel = parsed.messageId ? `${parsed.displayLabel}/${parsed.messageId}` : parsed.displayLabel;
  }

  const { resolvedDir, displayDir } = resolveConfinedOutputDir(payload.output_dir);

  let aiCtx: TgAiVisionResolvedContext | null = null;
  if (isAiFilter) {
    if (mediaType === 'videos') {
      throw new Error('AI 识图仅支持图片筛选，请将 TG 媒体类型设为「全部」或「仅照片」');
    }
    if (!activeTgAiVisionProvider) {
      throw new Error('AI 识图服务尚未初始化');
    }
    aiCtx = activeTgAiVisionProvider.resolveAiContext(payload, resolvedDir);
    if (!aiCtx.filterPrompt) {
      throw new Error('请先填写 AI 识图筛选提示词');
    }
    if (tgState.stage === 'authorized') {
      if (aiCtx.unboundMultiKey) {
        throw new Error(`AI 识图模型「${aiCtx.visionModel}」尚未在设置中绑定 API Key`);
      }
      if (!aiCtx.apiBase) {
        throw new Error('请先在「系统与代理设置 -> 模型与 API 密钥」中配置 API Base URL');
      }
      if (!aiCtx.apiKey) {
        throw new Error('请先在「系统与代理设置 -> 模型与 API 密钥」中配置 API Key');
      }
      if (!aiCtx.visionModel) {
        throw new Error('请先选择主模型或 AI 识图专用模型');
      }
    }
  }

  if (tgState.stage !== 'authorized' || !tgState.client) {
    if (!simulate) {
      throw new Error('尚未登录 Telegram 账号：请点击上方「手机号登录」授权后再下载，或先点「试运行预览」体验。');
    }
    runSandboxTgTask(taskManager, payload, targetLabel, tags, tagLogic, mediaType, displayDir, resolvedDir, aiCtx);
    return {
      ok: true,
      task_type: 'simulate',
      command: `telegram-dl --target "${targetLabel}"${aiCtx ? ' --ai-vision' : ''} --simulate`,
    };
  }

  const scanLimit: number | undefined = isAiFilter
    ? undefined
    : messageLimit > 0
      ? Math.min(50000, Math.max(messageLimit * 4, messageLimit + 100))
      : undefined;

  const headerCmd = `telegram-dl --target "${targetLabel}" --media ${mediaType} --tags "${rawTagsInput || 'ALL'}" --limit ${isAiFilter ? 'ai' : messageLimit === 0 ? 'all' : messageLimit}${isAiFilter ? ' --ai-vision' : ''}${simulate ? ' --simulate' : ''}`;

  taskManager.startAsyncTask(
    simulate ? 'simulate' : 'download',
    'telegram',
    headerCmd,
    async ({ signal, log, addArtifact }) => {
      const client = await ensureTgConnected();

      let aiState: AiFilterLiveState | null = null;
      let aiIdx: ReturnType<typeof loadAiFilterIndex> | null = null;
      if (aiCtx) {
        if (!simulate) {
          fs.mkdirSync(aiCtx.presetDir, { recursive: true });
        }
        const effPassedIds = aiCtx.skipPassed && !noSkip ? aiCtx.skipPassedPresetIds : [];
        const effRejectedIds = aiCtx.skipRejected && !noSkip ? aiCtx.skipRejectedPresetIds : [];
        aiIdx = loadAiFilterIndex({
          passedPresetIds: effPassedIds,
          rejectedPresetIds: effRejectedIds,
        });
        const folderIdx =
          skipExistingByName && !noSkip
            ? scanFolderMediaIndex(aiCtx.presetDir)
            : { count: 0, stems: new Set<string>(), xPairKeys: new Set<string>(), xTweetIds: new Set<string>() };
        const prefetchSize = normalizeAiFilterPrefetchSize(aiCtx.prefetchSize);
        aiCtx.prefetchSize = prefetchSize;
        aiState = {
          enabled: true,
          phase: 'collecting',
          model: aiCtx.visionModel,
          preset_id: aiCtx.activePresetId,
          preset_name: aiCtx.activePresetName,
          preset_folder: aiCtx.presetFolderName,
          batch_index: 0,
          total_batches: 0,
          batch_size: aiCtx.batchSize,
          prefetch_size: prefetchSize,
          max_images: aiCtx.maxImages,
          fetch_done: false,
          total_candidates: 0,
          queued_images: 0,
          processed: 0,
          matched: 0,
          skipped: 0,
          errors: 0,
          dedup_skipped: 0,
          videos_filtered: 0,
          recent_items: [],
        };
        taskManager.setAiFilter(aiState);
        log(
          `[AI 筛选] ${aiCtx.activePresetName} · ${aiCtx.visionModel} (${aiCtx.visionEffortEffective}) · 并发 ${aiCtx.batchSize} · 预拉 ${prefetchSize} · 目标 ${aiCtx.maxImages}`,
          'info',
        );
        if (!noSkip && (skipExistingByName || aiCtx.skipPassed || aiCtx.skipRejected)) {
          const pCnt = aiIdx.passedPairs.size + aiIdx.passedIds.size;
          const rCnt = aiIdx.rejectedPairs.size + aiIdx.rejectedIds.size;
          log(
            `去重: 预设「${aiCtx.activePresetName}」通过 ${pCnt} / 淘汰 ${rCnt} / 目录 ${folderIdx.count}`,
            'info',
          );
        }
      }

      let tlFilter: Api.TypeMessagesFilter = new Api.InputMessagesFilterPhotoVideo();
      if (mediaType === 'photos') tlFilter = new Api.InputMessagesFilterPhotos();
      else if (mediaType === 'videos') tlFilter = new Api.InputMessagesFilterVideo();

      const limitDesc = isAiFilter
        ? `AI 筛选目标 ${aiCtx?.maxImages || 100} 张`
        : messageLimit === 0
          ? '不限数量'
          : `最多保存 ${messageLimit} 个媒体`;

      interface CollectedTgItem {
        msg: Api.Message;
        chatIdStr: string;
        chatTitle: string;
        chatUsername: string;
      }

      const collectedMap = new Map<string, CollectedTgItem>();
      const albumCaptions = new Map<string, string>();

      const msgInDateRange = (m: Api.Message): boolean => {
        if (!sinceSec && !untilSec) return true;
        const mts = Number(m.date || 0);
        if (!mts) return true;
        if (sinceSec && mts < sinceSec) return false;
        if (untilSec && mts > untilSec) return false;
        return true;
      };

      if (isAiFilter && aiCtx && aiState && aiIdx && activeTgAiVisionProvider) {
        const provider = activeTgAiVisionProvider;
        const isSingleTargeted = retryTargets.length > 0 || linkMsgId !== undefined;
        const prefetchSize = Math.max(1, aiCtx.prefetchSize || DEFAULT_AI_FILTER_PREFETCH_SIZE);
        const maxImages = Math.max(1, aiCtx.maxImages || 100);
        const batchSize = Math.max(1, aiCtx.batchSize || 1);
        const maxBuffer = Math.max(prefetchSize * 2, batchSize * 4, 40);
        const PAGE_SIZE = 35;

        interface TgAiCandidate {
          msg: Api.Message;
          cid: string;
          mid: number;
          akey: string;
          pairKey: string;
          author: string;
          chatTitle: string;
          chatUsername: string;
          filename: string;
          fileStemOrig: string;
          fileStem: string;
          ts: number;
          text: string;
          mediaUrl: string;
          thumbUrl: string;
          origUrl: string;
          sourceUrl: string;
          ext: string;
        }

        const candQueue: TgAiCandidate[] = [];
        const seenMsgKeys = new Set<string>();
        const aiAlbumCaptions = new Map<string, string>();
        const aiDirStemsCache = new Map<string, Set<string>>();

        let downloadedCount = 0;
        let inFlightClean = 0;
        let producerDone = false;
        let readyResolved = false;
        let resolveReady!: () => void;
        const readyPromise = new Promise<void>((res) => {
          resolveReady = res;
        });
        const candWaiters: Array<() => void> = [];
        const spaceWaiters: Array<() => void> = [];

        const shouldStopFetch = () => signal.aborted || downloadedCount + inFlightClean >= maxImages;
        const notifyCandWaiters = () => {
          while (candWaiters.length > 0) {
            candWaiters.shift()?.();
          }
        };
        const notifySpaceWaiters = () => {
          while (spaceWaiters.length > 0) {
            spaceWaiters.shift()?.();
          }
        };
        const markReady = () => {
          if (!readyResolved) {
            readyResolved = true;
            resolveReady();
          }
        };

        const tgRpc = async <T>(fn: () => Promise<T>, label: string, timeoutMs = 25000): Promise<T> => {
          let attempts = 0;
          while (!signal.aborted) {
            attempts += 1;
            try {
              return await withRpcTimeout(fn(), timeoutMs, label);
            } catch (err) {
              const waitSec =
                err && typeof err === 'object' && 'seconds' in err
                  ? Number((err as { seconds?: unknown }).seconds || 0)
                  : 0;
              if (attempts <= 2 && waitSec > 0 && waitSec <= 120) {
                log(`[TG 限流] ${label}等待 ${waitSec + 1}s...`, 'warn');
                const ok = await sleepInterruptible((waitSec + 1) * 1000, signal);
                if (ok) continue;
              }
              throw err;
            }
          }
          throw new Error('任务已停止');
        };

        const tryEnqueueMessage = async (
          msg: Api.Message | undefined,
          chatIdStr: string,
          chatTitle: string,
          chatUsername: string,
        ): Promise<boolean> => {
          if (!msg || shouldStopFetch()) return false;
          const mid = Number(msg.id);
          if (!Number.isFinite(mid) || mid <= 0) return false;
          const ukey = `${chatIdStr}_${mid}`;
          if (seenMsgKeys.has(ukey)) return false;
          seenMsgKeys.add(ukey);

          const ownText = String(msg.message || '');
          const gidKey = msg.groupedId != null ? `${chatIdStr}_${String(msg.groupedId)}` : '';
          if (ownText.trim() && gidKey && !aiAlbumCaptions.has(gidKey)) {
            aiAlbumCaptions.set(gidKey, ownText.trim());
          }
          if (!isSingleTargeted && !msgInDateRange(msg)) return false;
          const text = ownText.trim() ? ownText : gidKey ? aiAlbumCaptions.get(gidKey) || '' : '';
          if (!isSingleTargeted && !(tagAst ? evalTgBooleanAst(text, tagAst) : matchesTagFilter(text, tags, tagLogic))) {
            return false;
          }
          const classified = classifyMessageMedia(msg);
          if (!classified.kind) return false;
          const mediaSizeBytes = getTgMediaSize(msg);
          if (!isSingleTargeted) {
            if (minSizeBytes > 0 && mediaSizeBytes < minSizeBytes) return false;
            if (maxSizeBytes > 0 && mediaSizeBytes > maxSizeBytes) return false;
          }

          aiState!.total_candidates += 1;
          if (classified.kind !== 'photo') {
            aiState!.videos_filtered += 1;
            return false;
          }

          const pairKey = `tg:${ukey}`;
          const murl = buildTgMessageLink(chatUsername, chatIdStr, mid);
          const origUri = `tg://${chatIdStr}/${mid}`;
          const cleanAuthor = sanitizeFilenamePart(chatTitle) || chatIdStr;
          const senderLabel = msg.senderId ? String(msg.senderId) : chatUsername || chatTitle;
          const origFn = extractOrigFilename(msg);
          const fileName = buildTgFilename(
            filenameTemplate,
            mid,
            1,
            classified.ext,
            chatTitle,
            senderLabel,
            Number(msg.date || 0),
            origFn,
            'photo',
          );
          const fileStemOrig = path.basename(fileName, path.extname(fileName));
          const fileStem = fileStemOrig.toLowerCase();

          const targetSaveDir = folderMode === 'chat' ? path.resolve(aiCtx!.presetDir, cleanAuthor) : aiCtx!.presetDir;
          let dirStems = aiDirStemsCache.get(targetSaveDir);
          if (!dirStems) {
            dirStems = skipExistingByName && !noSkip ? scanExistingStems(targetSaveDir) : new Set<string>();
            aiDirStemsCache.set(targetSaveDir, dirStems);
          }

          let isDup = false;
          if (!noSkip) {
            if (skipExistingByName && fileStem && dirStems.has(fileStem)) isDup = true;
            else if (aiCtx!.skipPassed && aiIdx!.passedPairs.has(pairKey)) isDup = true;
            else if (aiCtx!.skipRejected && aiIdx!.rejectedPairs.has(pairKey)) isDup = true;
          }
          if (isDup) {
            aiState!.dedup_skipped += 1;
            return false;
          }

          while (!shouldStopFetch() && candQueue.length >= maxBuffer) {
            await new Promise<void>((res) => {
              const t = setTimeout(res, 250);
              spaceWaiters.push(() => {
                clearTimeout(t);
                res();
              });
            });
          }
          if (shouldStopFetch()) return false;

          const safeKey = `tg_${chatIdStr}_${mid}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
          candQueue.push({
            msg,
            cid: chatIdStr,
            mid,
            akey: ukey,
            pairKey,
            author: cleanAuthor,
            chatTitle,
            chatUsername,
            filename: fileName,
            fileStemOrig,
            fileStem,
            ts: Number(msg.date || 0),
            text,
            mediaUrl: murl || origUri,
            thumbUrl: `tg-thumb://${safeKey}.jpg`,
            origUrl: origUri,
            sourceUrl: murl,
            ext: classified.ext || 'jpg',
          });
          aiState!.queued_images += 1;
          notifyCandWaiters();
          if (aiState!.queued_images >= prefetchSize) {
            markReady();
          }
          return true;
        };

        const expandAlbumSiblingsForAnchors = async (
          entity: Api.TypeEntityLike,
          chatIdStr: string,
          chatTitle: string,
          chatUsername: string,
          anchors: Array<{ id: number; gidKey: string }>,
        ) => {
          if (anchors.length === 0 || shouldStopFetch()) return;
          const matchedGids = new Set(anchors.map((a) => a.gidKey));
          const candSet = new Set<number>();
          for (const a of anchors) {
            for (let delta = -9; delta <= 9; delta++) {
              if (delta === 0) continue;
              const cid = a.id + delta;
              if (cid > 0 && !seenMsgKeys.has(`${chatIdStr}_${cid}`)) {
                candSet.add(cid);
              }
            }
          }
          const candArr = [...candSet];
          for (let offset = 0; offset < candArr.length; offset += 100) {
            if (shouldStopFetch()) break;
            try {
              const siblings = await tgRpc(
                () => client.getMessages(entity, { ids: candArr.slice(offset, offset + 100) }),
                '补全相册消息',
              );
              for (const sib of siblings) {
                if (shouldStopFetch()) break;
                if (!sib || sib.groupedId == null) continue;
                const sibGidKey = `${chatIdStr}_${String(sib.groupedId)}`;
                if (!matchedGids.has(sibGidKey)) continue;
                const sibText = String(sib.message || '').trim();
                if (sibText && !aiAlbumCaptions.has(sibGidKey)) {
                  aiAlbumCaptions.set(sibGidKey, sibText);
                }
                await tryEnqueueMessage(sib, chatIdStr, chatTitle, chatUsername);
              }
            } catch {
              // ignore sibling lookup error
            }
          }
        };

        let lastProgressLogMs = Date.now();
        const progressTicker = setInterval(() => {
          if (shouldStopFetch() || readyResolved) return;
          const nowMs = Date.now();
          if (nowMs - lastProgressLogMs >= 3500) {
            lastProgressLogMs = nowMs;
            log(
              `[预拉进度] 已收集 ${aiState!.queued_images}/${prefetchSize} 张候选（过滤去重 ${aiState!.dedup_skipped}）...`,
              'info',
            );
            taskManager.setAiFilter(aiState!);
          }
        }, 1200);

        const producerTask = (async () => {
          try {
            if (retryTargets.length > 0) {
              const byChat = new Map<string, number[]>();
              for (const rt of retryTargets) {
                const arr = byChat.get(rt.chat_id) || [];
                arr.push(rt.message_id);
                byChat.set(rt.chat_id, arr);
              }
              log(`正在精确拉取 ${retryTargets.length} 条待重试消息...`);
              for (const [cid, mids] of byChat.entries()) {
                if (shouldStopFetch()) break;
                const dlg = tgState.dialogs.find((d) => d.id === cid);
                try {
                  const entity = await resolveTgPeerEntity(cid, client);
                  const entObj = entity as { title?: string; username?: string };
                  const cTitle = String(entObj.title || dlg?.title || entObj.username || cid);
                  const cUser = String(entObj.username || dlg?.username || '');
                  const cleanIds = [...new Set(mids)].sort((a, b) => b - a);
                  for (let i = 0; i < cleanIds.length; i += 100) {
                    if (shouldStopFetch()) break;
                    const batch = await tgRpc(
                      () => client.getMessages(entity, { ids: cleanIds.slice(i, i + 100) }),
                      '读取重试消息',
                    );
                    for (const msg of batch) {
                      if (shouldStopFetch()) break;
                      await tryEnqueueMessage(msg, cid, cTitle, cUser);
                    }
                  }
                } catch (err) {
                  log(`[警告] 读取重试消息失败 [chat:${cid}]: ${err instanceof Error ? err.message : String(err)}`, 'warn');
                }
              }
            } else if (sourceMode === 'dialog' && dialogScope === 'all_chats' && tags.length > 0) {
              const searchQueries = tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]);
              log(`TG 全局检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}，预拉 ${prefetchSize}）`);
              for (const q of searchQueries) {
                if (shouldStopFetch()) break;
                const anchorsByChat = new Map<string, { entity?: Api.TypeEntityLike; cTitle: string; cUser: string; anchors: Array<{ id: number; gidKey: string }> }>();
                const iter = client.iterMessages(undefined, { search: q, filter: tlFilter })[Symbol.asyncIterator]();
                while (!shouldStopFetch()) {
                  let step: IteratorResult<Api.Message>;
                  try {
                    step = await tgRpc(() => iter.next(), 'TG 全局检索', 30000);
                  } catch (err) {
                    log(`[警告] TG 全局检索中断: ${err instanceof Error ? err.message : String(err)}`, 'warn');
                    break;
                  }
                  if (step.done) break;
                  const msg = step.value;
                  if (!msg) continue;
                  const mts = Number(msg.date || 0);
                  if (untilSec && mts && mts > untilSec) continue;
                  if (sinceSec && mts && mts < sinceSec) break;
                  if (!msg.isGroup && !msg.isChannel) continue;
                  const isChannelBroadcast = Boolean(msg.isChannel && !msg.isGroup);
                  if (typeFilter === 'group' && isChannelBroadcast) continue;
                  if (typeFilter === 'channel' && !isChannelBroadcast) continue;

                  const msgChat = msg.chat as { id?: unknown; title?: string; username?: string; min?: boolean } | undefined;
                  const cid = msg.chatId ? String(msg.chatId) : String(msgChat?.id ?? '');
                  if (!cid) continue;
                  if (msgChat && !isMinEntity(msgChat)) {
                    persistResolvedTgEntity(msgChat, cid);
                  }
                  const dlgMeta = tgState.dialogs.find((d) => d.id === cid);
                  const cTitle = String(msgChat?.title || dlgMeta?.title || msgChat?.username || cid);
                  const cUser = String(msgChat?.username || dlgMeta?.username || '');
                  if (msg.groupedId != null) {
                    const gidKey = `${cid}_${String(msg.groupedId)}`;
                    const msgText = String(msg.message || '').trim();
                    if (msgText && !aiAlbumCaptions.has(gidKey)) aiAlbumCaptions.set(gidKey, msgText);
                    const peerEnt = (!isMinEntity(msgChat) && !isMinEntity(msg.inputChat) ? msg.inputChat : undefined) || tgEntityMap.get(cid);
                    let bucket = anchorsByChat.get(cid);
                    if (!bucket) {
                      bucket = { entity: peerEnt, cTitle, cUser, anchors: [] };
                      anchorsByChat.set(cid, bucket);
                    }
                    bucket.anchors.push({ id: Number(msg.id), gidKey });
                  }
                  await tryEnqueueMessage(msg, cid, cTitle, cUser);
                }
                for (const [cid, info] of anchorsByChat.entries()) {
                  if (shouldStopFetch()) break;
                  let ent = info.entity && !isMinEntity(info.entity) ? info.entity : tgEntityMap.get(cid);
                  if (!ent) {
                    try {
                      ent = await resolveTgPeerEntity(cid, client);
                    } catch {
                      ent = undefined;
                    }
                  }
                  if (ent) {
                    await expandAlbumSiblingsForAnchors(ent, cid, info.cTitle, info.cUser, info.anchors);
                  }
                }
              }
            } else if (sourceMode === 'dialog' && (dialogScope === 'all_chats' || dialogScope === 'folder' || dialogScope === 'multi')) {
              const queryList = tags.length > 0
                ? (tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]))
                : [''];
              const scopeTitle = dialogScope === 'all_chats' ? '全部已加群组与频道' : targetLabel;
              log(`轮询 ${scopeTitle}（${targetDialogIds.length} 个对话 · ${limitDesc}，预拉 ${prefetchSize}）`);

              interface PagedCursor {
                dId: string;
                cTitle: string;
                cUser: string;
                q: string;
                offsetId: number;
                entity?: Api.TypeEntityLike;
              }
              const queueCursors: PagedCursor[] = [];
              for (const q of queryList) {
                for (const dId of targetDialogIds) {
                  const dlg = tgState.dialogs.find((d) => d.id === dId);
                  queueCursors.push({
                    dId,
                    cTitle: dlg?.title || dId,
                    cUser: dlg?.username || '',
                    q,
                    offsetId: 0,
                  });
                }
              }

              while (queueCursors.length > 0 && !shouldStopFetch()) {
                const cursor = queueCursors.shift()!;
                try {
                  if (!cursor.entity) {
                    cursor.entity = await resolveTgPeerEntity(cursor.dId, client);
                    const entObj = cursor.entity as { title?: string; username?: string };
                    if (entObj.title) cursor.cTitle = String(entObj.title);
                    if (entObj.username) cursor.cUser = String(entObj.username);
                  }
                  const params: {
                    limit: number;
                    offsetId?: number;
                    offsetDate?: number;
                    search?: string;
                    filter: Api.TypeMessagesFilter;
                  } = {
                    limit: PAGE_SIZE,
                    filter: tlFilter,
                  };
                  if (cursor.offsetId > 0) params.offsetId = cursor.offsetId;
                  else if (untilSec) params.offsetDate = untilSec;
                  if (cursor.q) params.search = cursor.q;

                  const msgs = await tgRpc(
                    () => client.getMessages(cursor.entity!, params),
                    `拉取《${cursor.cTitle}》`,
                  );
                  if (!msgs || msgs.length === 0) continue;

                  const prevOffset = cursor.offsetId;
                  let minIdSeen = prevOffset || Infinity;
                  let hitOldBound = false;
                  const pageAnchors: Array<{ id: number; gidKey: string }> = [];

                  for (const msg of msgs) {
                    if (!msg) continue;
                    const idNum = Number(msg.id);
                    if (Number.isFinite(idNum) && idNum > 0 && idNum < minIdSeen) {
                      minIdSeen = idNum;
                    }
                    const mts = Number(msg.date || 0);
                    if (untilSec && mts && mts > untilSec) continue;
                    if (sinceSec && mts && mts < sinceSec && !cursor.q) {
                      hitOldBound = true;
                      break;
                    }
                    if (msg.groupedId != null) {
                      const gidKey = `${cursor.dId}_${String(msg.groupedId)}`;
                      const msgText = String(msg.message || '').trim();
                      if (msgText && !aiAlbumCaptions.has(gidKey)) aiAlbumCaptions.set(gidKey, msgText);
                      if (cursor.q) pageAnchors.push({ id: idNum, gidKey });
                    }
                    await tryEnqueueMessage(msg, cursor.dId, cursor.cTitle, cursor.cUser);
                    if (shouldStopFetch()) break;
                  }
                  if (cursor.q && pageAnchors.length > 0 && !shouldStopFetch()) {
                    await expandAlbumSiblingsForAnchors(cursor.entity!, cursor.dId, cursor.cTitle, cursor.cUser, pageAnchors);
                  }
                  if (!hitOldBound && !shouldStopFetch() && msgs.length >= PAGE_SIZE && minIdSeen < Infinity && (prevOffset === 0 || minIdSeen < prevOffset)) {
                    cursor.offsetId = minIdSeen;
                    queueCursors.push(cursor);
                  }
                } catch (chatErr) {
                  log(`[警告] 读取群组「${cursor.cTitle}」失败: ${chatErr instanceof Error ? chatErr.message : String(chatErr)}`, 'warn');
                }
              }
            } else {
              log(`正在定位目标对话: ${targetLabel} ...`);
              const entity = await resolveTgPeerEntity(targetQuery, client);
              const entObj = entity as { id?: unknown; title?: string; username?: string };
              const cIdStr = extractPeerIdSafe(entity as Api.TypeInputPeer) || String(entObj.id ?? targetQuery);
              const cTitle = String(entObj.title || entObj.username || targetLabel);
              const cUser = String(entObj.username || '');

              if (explicitMessageIds.length > 0) {
                log(`正在精确拉取 ${explicitMessageIds.length} 条指定消息...`);
                const cleanIds = [...new Set(explicitMessageIds)].sort((a, b) => b - a);
                for (let i = 0; i < cleanIds.length; i += 100) {
                  if (shouldStopFetch()) break;
                  const batch = await tgRpc(() => client.getMessages(entity, { ids: cleanIds.slice(i, i + 100) }), '拉取指定消息');
                  for (const m of batch) {
                    if (shouldStopFetch()) break;
                    await tryEnqueueMessage(m, cIdStr, cTitle, cUser);
                  }
                }
              } else if (sourceMode === 'link' && linkMsgId !== undefined) {
                log(`检测到单条消息链接，正在精准获取消息 #${linkMsgId}${linkSingleOnly ? '（仅单条）' : '（含同组相册）'}...`);
                const batch = await tgRpc(() => client.getMessages(entity, { ids: [linkMsgId!] }), '获取链接消息');
                const anchors: Array<{ id: number; gidKey: string }> = [];
                for (const m of batch) {
                  if (!m) continue;
                  if (m.groupedId != null && !linkSingleOnly) {
                    const gidKey = `${cIdStr}_${String(m.groupedId)}`;
                    const msgText = String(m.message || '').trim();
                    if (msgText && !aiAlbumCaptions.has(gidKey)) aiAlbumCaptions.set(gidKey, msgText);
                    anchors.push({ id: Number(m.id), gidKey });
                  }
                  await tryEnqueueMessage(m, cIdStr, cTitle, cUser);
                }
                if (!linkSingleOnly && anchors.length > 0 && !shouldStopFetch()) {
                  await expandAlbumSiblingsForAnchors(entity, cIdStr, cTitle, cUser, anchors);
                }
              } else {
                const queryList = tags.length > 0
                  ? (tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]))
                  : [''];
                if (tags.length > 0) {
                  log(`检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}，预拉 ${prefetchSize}）`);
                } else {
                  log(`拉取「${cTitle}」媒体（${limitDesc}，预拉 ${prefetchSize}）`);
                }
                for (const q of queryList) {
                  let offsetId = 0;
                  while (!shouldStopFetch()) {
                    const params: {
                      limit: number;
                      offsetId?: number;
                      offsetDate?: number;
                      search?: string;
                      filter: Api.TypeMessagesFilter;
                    } = { limit: PAGE_SIZE, filter: tlFilter };
                    if (offsetId > 0) params.offsetId = offsetId;
                    else if (untilSec) params.offsetDate = untilSec;
                    if (q) params.search = q;

                    const msgs = await tgRpc(() => client.getMessages(entity, params), `拉取《${cTitle}》`);
                    if (!msgs || msgs.length === 0) break;
                    let minIdSeen = offsetId || Infinity;
                    let hitOldBound = false;
                    const pageAnchors: Array<{ id: number; gidKey: string }> = [];
                    for (const msg of msgs) {
                      if (!msg) continue;
                      const idNum = Number(msg.id);
                      if (Number.isFinite(idNum) && idNum > 0 && idNum < minIdSeen) minIdSeen = idNum;
                      const mts = Number(msg.date || 0);
                      if (untilSec && mts && mts > untilSec) continue;
                      if (sinceSec && mts && mts < sinceSec && !q) {
                        hitOldBound = true;
                        break;
                      }
                      if (msg.groupedId != null) {
                        const gidKey = `${cIdStr}_${String(msg.groupedId)}`;
                        const msgText = String(msg.message || '').trim();
                        if (msgText && !aiAlbumCaptions.has(gidKey)) aiAlbumCaptions.set(gidKey, msgText);
                        if (q) pageAnchors.push({ id: idNum, gidKey });
                      }
                      await tryEnqueueMessage(msg, cIdStr, cTitle, cUser);
                      if (shouldStopFetch()) break;
                    }
                    if (q && pageAnchors.length > 0 && !shouldStopFetch()) {
                      await expandAlbumSiblingsForAnchors(entity, cIdStr, cTitle, cUser, pageAnchors);
                    }
                    if (hitOldBound || msgs.length < PAGE_SIZE || minIdSeen >= (offsetId || Infinity)) break;
                    offsetId = minIdSeen;
                  }
                }
              }
            }
          } finally {
            producerDone = true;
            aiState!.fetch_done = true;
            clearInterval(progressTicker);
            markReady();
            notifyCandWaiters();
            taskManager.setAiFilter(aiState!);
          }
        })();

        await readyPromise;

        if (signal.aborted) {
          await producerTask.catch(() => undefined);
          return;
        }

        if (candQueue.length === 0 && producerDone) {
          aiState.phase = 'done';
          taskManager.setAiFilter(aiState);
          const extraStats: string[] = [];
          if (aiState.videos_filtered > 0) extraStats.push(`过滤视频 ${aiState.videos_filtered}`);
          if (aiState.dedup_skipped > 0) extraStats.push(`去重跳过 ${aiState.dedup_skipped}`);
          const note = extraStats.length ? `（${extraStats.join(' / ')}）` : '';
          log(`[AI 筛选] 无新增待审图片${note}`, 'info');
          await producerTask.catch(() => undefined);
          return;
        }

        if (simulate) {
          await producerTask.catch(() => undefined);
          aiState.phase = 'done';
          taskManager.setAiFilter(aiState);
          for (const c of candQueue.slice(0, 30)) {
            log(`# [模拟送审] ${c.filename} -> ${aiCtx.presetFolderName}/ | ${c.sourceUrl || c.origUrl}`, 'simulate', 'downloaded');
          }
          if (candQueue.length > 30) {
            log(`... 以及其余 ${candQueue.length - 30} 张待送审缩略图（模拟模式未调用视觉 API）。`, 'info');
          }
          if (aiCtx.tgPushOpts?.enabled) {
            const previewLabel = describeAiTgTargetPreview(
              aiCtx.activePresetId,
              aiCtx.activePresetName,
              { ...aiCtx.tgPushOpts, tagHint: tags.slice(0, 2).join(' ') },
            );
            log(`[试跑预览] ${previewLabel}（转发优先，禁转发自动上传；预计同步通过图片）`, 'simulate');
          }
          return;
        }

        aiState.phase = 'filtering';
        taskManager.setAiFilter(aiState);
        log(
          `[AI 开筛] 已预拉 ${aiState.queued_images} 张，启动 ${batchSize} 并发识图${producerDone ? '' : '（后台继续预拉）'}`,
          'info',
        );

        const recentItems: AiFilterLiveItemState[] = [];
        const pushRecent = (entry: AiFilterLiveItemState) => {
          recentItems.push(entry);
          if (recentItems.length > 80) recentItems.splice(0, recentItems.length - 80);
          aiState!.recent_items = [...recentItems];
        };

        let activeThumbDl = 0;
        const thumbWaiters: Array<() => void> = [];
        const withThumbSem = async <T>(fn: () => Promise<T>): Promise<T> => {
          const maxConc = Math.max(3, Math.min(8, batchSize));
          if (activeThumbDl >= maxConc) {
            await new Promise<void>((res) => thumbWaiters.push(res));
          }
          activeThumbDl += 1;
          try {
            return await fn();
          } finally {
            activeThumbDl = Math.max(0, activeThumbDl - 1);
            thumbWaiters.shift()?.();
          }
        };

        const recognizeOne = async (cand: TgAiCandidate) => {
          if (signal.aborted) return { cand, status: 'stopped' as const };
          try {
            const thumbBuf = await withThumbSem(() => fetchTgThumbBufferFromMsg(client, cand.msg, signal, (m, lvl) => log(m, lvl || 'warn')));
            if (!thumbBuf) throw new Error('Telegram 未返回缩略图数据');
            const aiRes = await provider.analyzeVisionImage({
              bytes: thumbBuf,
              mimeHint: cand.ext === 'png' ? 'image/png' : cand.ext === 'webp' ? 'image/webp' : 'image/jpeg',
              filterPrompt: aiCtx!.filterPrompt,
              chatTitle: cand.chatTitle,
              text: cand.text,
              visionModel: aiCtx!.visionModel,
              visionReasoningEffort: aiCtx!.visionReasoningEffort,
              visionParams: aiCtx!.visionParams,
            });
            const thumbSaveBytes = aiRes.thumbJpegBytes || thumbBuf;
            const savedUri = provider.saveTgThumbCache(cand.cid, cand.mid, thumbSaveBytes);
            if (savedUri) cand.thumbUrl = savedUri;
            return {
              cand,
              status: 'ok' as const,
              match: aiRes.match,
              reason: aiRes.reason,
              model: aiRes.model || aiCtx!.visionModel,
            };
          } catch (err) {
            return {
              cand,
              status: 'error' as const,
              error: err instanceof Error ? err.message : String(err),
              model: aiCtx!.visionModel,
            };
          }
        };

        const pushOpts: TgPushOpts | undefined = aiCtx.tgPushOpts
          ? { ...aiCtx.tgPushOpts, tagHint: aiCtx.tgPushOpts.tagHint || tags.slice(0, 2).join(' ') }
          : undefined;
        const tgPushEnabled = Boolean(pushOpts?.enabled);
        const tgAlbumBatch = pushOpts?.albumBatch !== false;
        const pendingTgDeliveries: TgDeliveryItem[] = [];
        let tgTargetInfo: TgTargetInfo | null = null;
        let tgSentTotal = 0;
        let tgSkippedDup = 0;
        let tgFailedTotal = 0;
        let tgDeletedLocal = 0;
        let tgPushAborted = false;
        let tgSendLock: Promise<void> = Promise.resolve();

        const runWithTgLock = async <T>(fn: () => Promise<T>): Promise<T> => {
          const prev = tgSendLock;
          let release!: () => void;
          tgSendLock = new Promise<void>((res) => {
            release = res;
          });
          await prev;
          try {
            return await fn();
          } finally {
            release();
          }
        };

        const flushTgDeliveriesLocked = async (
          forceAll = false,
          suppressSingleLog = false,
        ): Promise<{ sent: number; forwarded: number; uploaded: number; skippedDup: number; failed: number; targetTitle: string; error?: string }> => {
          if (!tgPushEnabled || !pushOpts || tgPushAborted || pendingTgDeliveries.length === 0) {
            return { sent: 0, forwarded: 0, uploaded: 0, skippedDup: 0, failed: 0, targetTitle: tgTargetInfo?.title || '' };
          }
          const threshold = tgAlbumBatch ? 10 : 1;
          if (!forceAll && pendingTgDeliveries.length < threshold) {
            return { sent: 0, forwarded: 0, uploaded: 0, skippedDup: 0, failed: 0, targetTitle: tgTargetInfo?.title || '' };
          }
          const batchCount = pendingTgDeliveries.length;
          try {
            if (!tgTargetInfo) {
              tgTargetInfo = await ensureAiTgTargetEntity(
                client,
                aiCtx!.activePresetId,
                aiCtx!.activePresetName,
                pushOpts,
                (m, lvl = 'info') => log(m, lvl),
              );
            }
            const toSend = pendingTgDeliveries.splice(0, pendingTgDeliveries.length);
            const summary = await deliverAiItemsToTg(client, toSend, tgTargetInfo, pushOpts, {
              logCb: (m, lvl = 'info') => log(m, lvl),
              signal,
              onDeletedLocal: () => provider.invalidateThumbCache(),
              suppressSuccessLog: suppressSingleLog,
            });
            tgSentTotal += summary.sent;
            tgSkippedDup += summary.skippedDup;
            tgFailedTotal += summary.failed;
            tgDeletedLocal += summary.deletedLocal;
            return {
              sent: summary.sent,
              forwarded: summary.forwarded,
              uploaded: summary.uploaded,
              skippedDup: summary.skippedDup,
              failed: summary.failed,
              targetTitle: summary.targetTitle || tgTargetInfo?.title || '',
              error: summary.failedItems?.[0]?.error,
            };
          } catch (pushErr) {
            tgPushAborted = true;
            tgFailedTotal += Math.max(batchCount, pendingTgDeliveries.length);
            pendingTgDeliveries.length = 0;
            const errTxt = pushErr instanceof Error ? pushErr.message : String(pushErr);
            log(`[TG 同步异常] 已停止本轮推送（本地已保留文件）: ${errTxt}`, 'warn');
            return { sent: 0, forwarded: 0, uploaded: 0, skippedDup: 0, failed: batchCount, targetTitle: tgTargetInfo?.title || '', error: errTxt };
          }
        };

        interface DlTaskItem {
          cand: TgAiCandidate;
          verdictClean: boolean;
          reasonText: string;
          modelUsed: string;
        }
        const dlQueue: DlTaskItem[] = [];
        const dlQueueWaiters: Array<() => void> = [];
        let aiWorkersDone = false;

        const popCand = async (): Promise<TgAiCandidate | null> => {
          while (true) {
            if (shouldStopFetch()) return null;
            if (candQueue.length > 0) {
              const item = candQueue.shift()!;
              notifySpaceWaiters();
              return item;
            }
            if (producerDone) return null;
            await new Promise<void>((res) => {
              const t = setTimeout(res, 250);
              candWaiters.push(() => {
                clearTimeout(t);
                res();
              });
            });
          }
        };

        const pushDl = (entry: DlTaskItem) => {
          dlQueue.push(entry);
          while (dlQueueWaiters.length > 0) dlQueueWaiters.shift()?.();
        };

        const popDl = async (): Promise<DlTaskItem | null> => {
          while (true) {
            if (signal.aborted || downloadedCount >= maxImages) return null;
            if (dlQueue.length > 0) return dlQueue.shift()!;
            if (aiWorkersDone) return null;
            await new Promise<void>((res) => {
              const t = setTimeout(res, 250);
              dlQueueWaiters.push(() => {
                clearTimeout(t);
                res();
              });
            });
          }
        };

        const aiWorkers = Array.from({ length: batchSize }, async () => {
          while (!shouldStopFetch()) {
            const cand = await popCand();
            if (!cand) break;
            if (shouldStopFetch()) break;
            const res = await recognizeOne(cand);
            if (signal.aborted || res.status === 'stopped') break;
            const srcSuffix = cand.sourceUrl ? ` | ${cand.sourceUrl}` : '';
            const modelUsed = res.model || aiCtx!.visionModel;

            if (res.status === 'ok') {
              aiState!.processed += 1;
              const reasonText = res.reason || '';
              if (res.match) {
                if (!shouldStopFetch()) {
                  pushDl({ cand, verdictClean: true, reasonText, modelUsed });
                }
              } else {
                aiState!.skipped += 1;
                upsertAiFilterRecord({
                  preset_id: aiCtx!.activePresetId,
                  preset_name: aiCtx!.activePresetName,
                  verdict: 'rejected',
                  x_pair_key: cand.pairKey,
                  x_tweet_id: '',
                  author: cand.author,
                  filename: cand.filename,
                  media_url: cand.mediaUrl,
                  thumb_url: cand.thumbUrl,
                  orig_url: cand.origUrl,
                  source_url: cand.sourceUrl,
                  reason: reasonText,
                  model: modelUsed,
                });
                pushRecent({
                  preset_id: aiCtx!.activePresetId,
                  preset_name: aiCtx!.activePresetName,
                  x_pair_key: cand.pairKey,
                  x_tweet_id: '',
                  author: cand.author,
                  filename: cand.filename,
                  media_url: cand.mediaUrl,
                  thumb_url: cand.thumbUrl,
                  orig_url: cand.origUrl,
                  source_url: cand.sourceUrl,
                  verdict: 'skip',
                  reason: reasonText,
                });
                log(`# [AI 跳过] ${cand.filename} | ${reasonText}${srcSuffix}`, 'skip', 'skipped');
              }
            } else {
              aiState!.processed += 1;
              aiState!.errors += 1;
              const errMsg = res.error || '未知错误';
              const reasonText = `识别异常: ${errMsg.slice(0, 36)}`;
              if (aiCtx!.errorPolicy === 'download') {
                log(`[AI 兜底保存] ${cand.filename} (${errMsg})${srcSuffix}`, 'warn', 'errors');
                if (!shouldStopFetch()) {
                  pushDl({ cand, verdictClean: false, reasonText, modelUsed });
                }
              } else {
                pushRecent({
                  preset_id: aiCtx!.activePresetId,
                  preset_name: aiCtx!.activePresetName,
                  x_pair_key: cand.pairKey,
                  x_tweet_id: '',
                  author: cand.author,
                  filename: cand.filename,
                  media_url: cand.mediaUrl,
                  thumb_url: cand.thumbUrl,
                  orig_url: cand.origUrl,
                  source_url: cand.sourceUrl,
                  verdict: 'error_skip',
                  reason: reasonText,
                });
                log(`[错误] [AI 异常跳过] ${cand.filename} | ${errMsg}${srcSuffix}`, 'error', 'errors');
              }
            }
            taskManager.setAiFilter(aiState!);
          }
        });

        const dlWorkersCount = Math.min(4, Math.max(2, batchSize));
        const dlWorkers = Array.from({ length: dlWorkersCount }, async () => {
          while (!signal.aborted) {
            const job = await popDl();
            if (!job) break;
            const { cand, verdictClean, reasonText, modelUsed } = job;
            const srcSuffix = cand.sourceUrl ? ` | ${cand.sourceUrl}` : '';

            let reservedClean = false;
            if (verdictClean) {
              if (downloadedCount + inFlightClean >= maxImages) {
                continue;
              }
              inFlightClean += 1;
              reservedClean = true;
            } else if (downloadedCount >= maxImages) {
              continue;
            }

            try {
              const hdBuf = await downloadTgMediaBufferWithRetry(client, cand.msg, undefined, signal, (m, lvl) => log(m, lvl || 'warn'));
              if (!hdBuf || hdBuf.length === 0) throw new Error('Telegram 未返回原图数据');
              const targetSaveDir = folderMode === 'chat' ? path.resolve(aiCtx!.presetDir, cand.author) : aiCtx!.presetDir;
              if (!targetSaveDir.startsWith(resolvedDir + path.sep) && targetSaveDir !== resolvedDir) {
                throw new Error('目标保存路径非法');
              }
              fs.mkdirSync(targetSaveDir, { recursive: true });
              const destPath = path.resolve(targetSaveDir, cand.filename);
              if (!destPath.startsWith(targetSaveDir + path.sep)) {
                throw new Error('生成文件名超出安全目录边界');
              }
              if (fs.existsSync(destPath) && !noSkip && skipExistingByName) {
                if (reservedClean) {
                  inFlightClean = Math.max(0, inFlightClean - 1);
                  reservedClean = false;
                }
                aiState!.skipped += 1;
                log(`# [已存在跳过] ${aiCtx!.presetFolderName}/${cand.filename}${srcSuffix}`, 'skip', 'skipped');
              } else {
                const partPath = path.join(targetSaveDir, `.${cand.filename}.part`);
                fs.writeFileSync(partPath, hdBuf);
                fs.renameSync(partPath, destPath);
                provider.invalidateThumbCache();
                const artifactRoot = IS_CLOUD_SANDBOX ? SANDBOX_DOWNLOADS_ROOT : resolvedDir;
                const rel = path.relative(artifactRoot, destPath).replace(/\\/g, '/');
                addArtifact({ name: cand.filename, relPath: rel, size: hdBuf.length, kind: 'image' });

                if (captionMode === 'txt') {
                  const txtName = `${cand.fileStemOrig}.txt`;
                  const txtPath = path.resolve(targetSaveDir, txtName);
                  const dateIso = cand.ts ? new Date(cand.ts * 1000).toISOString() : '';
                  const txtBody = [`群组: ${cand.chatTitle}`, `消息ID: ${cand.mid}`, `时间: ${dateIso}`, `链接: ${cand.sourceUrl}`, '', cand.text].join('\n');
                  fs.writeFileSync(txtPath, txtBody, 'utf-8');
                  addArtifact({ name: txtName, relPath: path.relative(artifactRoot, txtPath).replace(/\\/g, '/'), size: Buffer.byteLength(txtBody, 'utf-8'), kind: 'text' });
                } else if (captionMode === 'json') {
                  const jsonName = `${cand.fileStemOrig}.json`;
                  const jsonPath = path.resolve(targetSaveDir, jsonName);
                  const jsonBody = JSON.stringify(
                    {
                      chat_id: cand.cid,
                      chat_title: cand.chatTitle,
                      chat_username: cand.chatUsername,
                      message_id: cand.mid,
                      date: cand.ts,
                      link: cand.sourceUrl,
                      media_kind: 'photo',
                      text: cand.text,
                    },
                    null,
                    2,
                  );
                  fs.writeFileSync(jsonPath, jsonBody, 'utf-8');
                  addArtifact({ name: jsonName, relPath: path.relative(artifactRoot, jsonPath).replace(/\\/g, '/'), size: Buffer.byteLength(jsonBody, 'utf-8'), kind: 'json' });
                }

                appendHistoryEntry({ filename: cand.filename, platformId: cand.pairKey, url: cand.sourceUrl });

                if (verdictClean) {
                  if (reservedClean) {
                    inFlightClean = Math.max(0, inFlightClean - 1);
                    reservedClean = false;
                  }
                  downloadedCount += 1;
                  aiState!.matched = downloadedCount;
                  if (downloadedCount >= maxImages) {
                    notifyCandWaiters();
                    notifySpaceWaiters();
                  }
                  upsertAiFilterRecord({
                    preset_id: aiCtx!.activePresetId,
                    preset_name: aiCtx!.activePresetName,
                    verdict: 'passed',
                    x_pair_key: cand.pairKey,
                    x_tweet_id: '',
                    author: cand.author,
                    filename: cand.filename,
                    media_url: cand.mediaUrl,
                    thumb_url: cand.thumbUrl,
                    orig_url: cand.origUrl,
                    source_url: cand.sourceUrl,
                    reason: reasonText,
                    model: modelUsed,
                    local_path: destPath,
                  });
                  pushRecent({
                    preset_id: aiCtx!.activePresetId,
                    preset_name: aiCtx!.activePresetName,
                    x_pair_key: cand.pairKey,
                    x_tweet_id: '',
                    author: cand.author,
                    filename: cand.filename,
                    media_url: cand.mediaUrl,
                    thumb_url: cand.thumbUrl,
                    orig_url: cand.origUrl,
                    source_url: cand.sourceUrl,
                    verdict: 'match',
                    reason: reasonText,
                  });

                  let tgTag = '';
                  if (tgPushEnabled && !tgPushAborted) {
                    await runWithTgLock(async () => {
                      if (tgPushAborted) return;
                      pendingTgDeliveries.push({
                        mediaKey: cand.pairKey,
                        platform: 'telegram',
                        presetId: aiCtx!.activePresetId,
                        presetName: aiCtx!.activePresetName,
                        localPath: destPath,
                        sourceUrl: cand.sourceUrl,
                        author: cand.chatTitle || cand.author,
                        sourceChatId: cand.cid,
                        tgMsgId: cand.mid,
                        tgMsg: cand.msg,
                        allowDeleteLocal: true,
                      });
                      if (!tgAlbumBatch) {
                        const r = await flushTgDeliveriesLocked(true, true);
                        const title = r.targetTitle || '';
                        if (r.forwarded > 0) tgTag = title ? ` · TG已转发《${title}》` : ' · TG已转发';
                        else if (r.uploaded > 0) tgTag = title ? ` · TG已上传《${title}》` : ' · TG已上传';
                        else if (r.skippedDup > 0) tgTag = ' · TG已发跳过';
                        else if (r.failed > 0 && r.error) tgTag = ` · TG失败(${r.error.slice(0, 24)})`;
                      } else {
                        await flushTgDeliveriesLocked(false, false);
                      }
                    });
                  }
                  log(`[AI 命中] ${rel} | ${reasonText}${tgTag}${srcSuffix}`, 'success', 'downloaded');
                } else {
                  log(`[AI 兜底保存] ${rel}${srcSuffix}`, 'success', 'downloaded');
                }
              }
            } catch (dlErr) {
              if (reservedClean) {
                inFlightClean = Math.max(0, inFlightClean - 1);
                reservedClean = false;
              }
              aiState!.errors += 1;
              log(`[错误] 原图失败 (${cand.filename}): ${dlErr instanceof Error ? dlErr.message : String(dlErr)}`, 'error', 'errors');
            }
            taskManager.setAiFilter(aiState!);
          }
        });

        await Promise.all(aiWorkers);
        aiWorkersDone = true;
        while (dlQueueWaiters.length > 0) dlQueueWaiters.shift()?.();
        await Promise.all(dlWorkers);
        await producerTask.catch(() => undefined);

        if (tgPushEnabled && pendingTgDeliveries.length > 0 && !signal.aborted) {
          await runWithTgLock(() => flushTgDeliveriesLocked(true, !tgAlbumBatch));
        }

        aiState.phase = 'done';
        taskManager.setAiFilter(aiState);
        const tgNote =
          tgPushEnabled && (tgSentTotal || tgSkippedDup || tgFailedTotal)
            ? ` · TG 同步 ${tgSentTotal}（已发跳过 ${tgSkippedDup} / 失败 ${tgFailedTotal}${tgDeletedLocal ? ` / 删本地 ${tgDeletedLocal}` : ''}）`
            : '';
        log(`[AI 完成] 保存 ${downloadedCount}/${maxImages} · 跳过 ${aiState.skipped} · 异常 ${aiState.errors}${tgNote}`, 'info');
        return;
      }

      const fetchExactMessagesForEntity = async (
        entity: Api.TypeEntityLike,
        chatIdStr: string,
        chatTitle: string,
        chatUsername: string,
        msgIds: number[],
        includeAlbum = true,
      ) => {
        const cleanIds = [...new Set(msgIds.filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => b - a);
        const anchors: Array<{ id: number; gid: string }> = [];
        for (let offset = 0; offset < cleanIds.length; offset += 100) {
          if (signal.aborted) break;
          const batch = await client.getMessages(entity, { ids: cleanIds.slice(offset, offset + 100) });
          for (const msg of batch) {
            if (!msg) continue;
            const idNum = Number(msg.id);
            const ukey = `${chatIdStr}_${idNum}`;
            if (!collectedMap.has(ukey)) {
              collectedMap.set(ukey, { msg, chatIdStr, chatTitle, chatUsername });
            }
            const msgText = String(msg.message || '').trim();
            if (msg.groupedId != null) {
              const gidKey = `${chatIdStr}_${String(msg.groupedId)}`;
              if (msgText && !albumCaptions.has(gidKey)) {
                albumCaptions.set(gidKey, msgText);
              }
              if (includeAlbum) {
                anchors.push({ id: idNum, gid: gidKey });
              }
            }
          }
        }
        if (includeAlbum && anchors.length > 0 && !signal.aborted) {
          const matchedGids = new Set(anchors.map((a) => a.gid));
          const candSet = new Set<number>();
          for (const a of anchors) {
            for (let delta = -9; delta <= 9; delta++) {
              if (delta === 0) continue;
              const cid = a.id + delta;
              if (cid > 0 && !collectedMap.has(`${chatIdStr}_${cid}`)) {
                candSet.add(cid);
              }
            }
          }
          const candArr = [...candSet];
          for (let offset = 0; offset < candArr.length; offset += 100) {
            if (signal.aborted) break;
            try {
              const siblings = await client.getMessages(entity, { ids: candArr.slice(offset, offset + 100) });
              for (const sib of siblings) {
                if (!sib || sib.groupedId == null) continue;
                const sibGidKey = `${chatIdStr}_${String(sib.groupedId)}`;
                if (!matchedGids.has(sibGidKey)) continue;
                const sibId = Number(sib.id);
                const sibKey = `${chatIdStr}_${sibId}`;
                if (!collectedMap.has(sibKey)) {
                  collectedMap.set(sibKey, { msg: sib, chatIdStr, chatTitle, chatUsername });
                }
                const sibText = String(sib.message || '').trim();
                if (sibText && !albumCaptions.has(sibGidKey)) {
                  albumCaptions.set(sibGidKey, sibText);
                }
              }
            } catch {
              // Ignore sibling lookup errors
            }
          }
        }
      };

      const expandAndRecordForEntity = async (
        entity: Api.TypeEntityLike,
        chatIdStr: string,
        chatTitle: string,
        chatUsername: string,
        perChatLimit: number | undefined,
      ) => {
        const localById = new Map<number, Api.Message>();
        const albumAnchors: Array<{ id: number; gid: string }> = [];

        const recordLocal = (msg: Api.Message) => {
          const idNum = Number(msg.id);
          if (!Number.isFinite(idNum) || idNum <= 0) return;
          if (!localById.has(idNum)) {
            localById.set(idNum, msg);
          }
          const msgText = String(msg.message || '').trim();
          if (msg.groupedId != null) {
            const gidKey = `${chatIdStr}_${String(msg.groupedId)}`;
            if (msgText && !albumCaptions.has(gidKey)) {
              albumCaptions.set(gidKey, msgText);
            }
            if (tags.length > 0) {
              albumAnchors.push({ id: idNum, gid: gidKey });
            }
          }
        };

        if (tags.length > 0) {
          const searchQueries = tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]);
          for (const q of searchQueries) {
            if (signal.aborted) break;
            let qCount = 0;
            for await (const msg of client.iterMessages(entity, { search: q, limit: perChatLimit, filter: tlFilter })) {
              if (signal.aborted) break;
              const mts = Number(msg.date || 0);
              if (untilSec && mts && mts > untilSec) continue;
              if (sinceSec && mts && mts < sinceSec) break;
              recordLocal(msg);
              qCount += 1;
              if (perChatLimit && qCount >= perChatLimit) break;
            }
          }

          if (!signal.aborted && albumAnchors.length > 0) {
            const matchedGids = new Set(albumAnchors.map((a) => a.gid));
            const candidateIdsSet = new Set<number>();
            for (const anchor of albumAnchors) {
              for (let delta = -9; delta <= 9; delta++) {
                const cid = anchor.id + delta;
                if (cid > 0 && !localById.has(cid)) {
                  candidateIdsSet.add(cid);
                }
              }
            }
            const candidateIds = [...candidateIdsSet];
            for (let offset = 0; offset < candidateIds.length; offset += 100) {
              if (signal.aborted) break;
              const chunk = candidateIds.slice(offset, offset + 100);
              try {
                const siblings = await client.getMessages(entity, { ids: chunk });
                for (const sib of siblings) {
                  if (!sib || sib.groupedId == null) continue;
                  const sibGidKey = `${chatIdStr}_${String(sib.groupedId)}`;
                  if (!matchedGids.has(sibGidKey)) continue;
                  const sibId = Number(sib.id);
                  if (Number.isFinite(sibId) && sibId > 0 && !localById.has(sibId)) {
                    localById.set(sibId, sib);
                    const sibText = String(sib.message || '').trim();
                    if (sibText && !albumCaptions.has(sibGidKey)) {
                      albumCaptions.set(sibGidKey, sibText);
                    }
                  }
                }
              } catch {
                // Ignore sibling lookup failure
              }
            }
          }
        } else {
          for await (const msg of client.iterMessages(entity, { limit: perChatLimit, filter: tlFilter })) {
            if (signal.aborted) break;
            const mts = Number(msg.date || 0);
            if (untilSec && mts && mts > untilSec) continue;
            if (sinceSec && mts && mts < sinceSec) break;
            recordLocal(msg);
          }
        }

        const sorted = [...localById.values()].sort((a, b) => Number(b.id) - Number(a.id));
        for (const msg of sorted) {
          const uniqueKey = `${chatIdStr}_${Number(msg.id)}`;
          if (!collectedMap.has(uniqueKey)) {
            collectedMap.set(uniqueKey, { msg, chatIdStr, chatTitle, chatUsername });
          }
        }
      };

      if (retryTargets.length > 0) {
        const byChat = new Map<string, number[]>();
        for (const rt of retryTargets) {
          const arr = byChat.get(rt.chat_id) || [];
          arr.push(rt.message_id);
          byChat.set(rt.chat_id, arr);
        }
        log(`正在精确拉取 ${retryTargets.length} 条待重试消息...`);
        for (const [cid, mids] of byChat.entries()) {
          if (signal.aborted) break;
          const dlg = tgState.dialogs.find((d) => d.id === cid);
          try {
            const entity = await resolveTgPeerEntity(cid, client);
            const entObj = entity as { title?: string; username?: string };
            const chatTitle = String(entObj.title || dlg?.title || entObj.username || cid);
            const chatUsername = String(entObj.username || dlg?.username || '');
            await fetchExactMessagesForEntity(entity, cid, chatTitle, chatUsername, mids, false);
          } catch (chatErr) {
            log(`[警告] 读取重试消息失败 [chat:${cid}]: ${chatErr instanceof Error ? chatErr.message : String(chatErr)}`, 'warn');
          }
        }
      } else if (sourceMode === 'dialog' && dialogScope === 'all_chats') {
        if (tags.length > 0) {
          const searchQueries = tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]);
          log(`正在通过 Telegram「我的聊天」全局检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}）...`);
          const globalAlbumAnchors: Array<{ entity?: Api.TypeEntityLike; chatIdStr: string; id: number; gidKey: string; chatTitle: string; chatUsername: string }> = [];

          for (const q of searchQueries) {
            if (signal.aborted) break;
            let qCount = 0;
            for await (const msg of client.iterMessages(undefined, { search: q, limit: scanLimit, filter: tlFilter })) {
              if (signal.aborted) break;
              const mts = Number(msg.date || 0);
              if (untilSec && mts && mts > untilSec) continue;
              if (sinceSec && mts && mts < sinceSec) break;
              if (!msg.isGroup && !msg.isChannel) continue;
              const isChannelBroadcast = Boolean(msg.isChannel && !msg.isGroup);
              if (typeFilter === 'group' && isChannelBroadcast) continue;
              if (typeFilter === 'channel' && !isChannelBroadcast) continue;

              const msgChat = msg.chat as { id?: unknown; title?: string; username?: string; min?: boolean } | undefined;
              const chatIdStr = msg.chatId ? String(msg.chatId) : String(msgChat?.id ?? '');
              if (!chatIdStr) continue;
              if (msgChat && !isMinEntity(msgChat)) {
                persistResolvedTgEntity(msgChat, chatIdStr);
              }
              const dlgMeta = tgState.dialogs.find((d) => d.id === chatIdStr);
              const chatTitle = String(msgChat?.title || dlgMeta?.title || msgChat?.username || chatIdStr);
              const chatUsername = String(msgChat?.username || dlgMeta?.username || '');
              const idNum = Number(msg.id);
              const uniqueKey = `${chatIdStr}_${idNum}`;
              if (!collectedMap.has(uniqueKey)) {
                collectedMap.set(uniqueKey, { msg, chatIdStr, chatTitle, chatUsername });
              }
              qCount += 1;
              const msgText = String(msg.message || '').trim();
              if (msg.groupedId != null) {
                const gidKey = `${chatIdStr}_${String(msg.groupedId)}`;
                if (msgText && !albumCaptions.has(gidKey)) {
                  albumCaptions.set(gidKey, msgText);
                }
                const peerEntity =
                  (!isMinEntity(msgChat) && !isMinEntity(msg.inputChat) ? msg.inputChat : undefined) ||
                  tgEntityMap.get(chatIdStr);
                globalAlbumAnchors.push({ entity: peerEntity, chatIdStr, id: idNum, gidKey, chatTitle, chatUsername });
              }
              if (scanLimit && qCount >= scanLimit) break;
            }
          }

          if (!signal.aborted && globalAlbumAnchors.length > 0) {
            const byChat = new Map<string, typeof globalAlbumAnchors>();
            for (const a of globalAlbumAnchors) {
              const arr = byChat.get(a.chatIdStr) || [];
              arr.push(a);
              byChat.set(a.chatIdStr, arr);
            }
            for (const [cId, anchors] of byChat.entries()) {
              if (signal.aborted) break;
              const matchedGids = new Set(anchors.map((a) => a.gidKey));
              const candidateIds = new Set<number>();
              for (const a of anchors) {
                for (let delta = -9; delta <= 9; delta++) {
                  const cid = a.id + delta;
                  if (cid > 0 && !collectedMap.has(`${cId}_${cid}`)) candidateIds.add(cid);
                }
              }
              const idsArr = [...candidateIds];
              const ref = anchors[0];
              let albumEnt = ref.entity && !isMinEntity(ref.entity) ? ref.entity : tgEntityMap.get(cId);
              if (!albumEnt) {
                try {
                  albumEnt = await resolveTgPeerEntity(cId, client);
                } catch {
                  albumEnt = undefined;
                }
              }
              if (!albumEnt) continue;
              for (let offset = 0; offset < idsArr.length; offset += 100) {
                if (signal.aborted) break;
                try {
                  const siblings = await client.getMessages(albumEnt, { ids: idsArr.slice(offset, offset + 100) });
                  for (const sib of siblings) {
                    if (!sib || sib.groupedId == null) continue;
                    const sibGidKey = `${cId}_${String(sib.groupedId)}`;
                    if (!matchedGids.has(sibGidKey)) continue;
                    const sibId = Number(sib.id);
                    const sibKey = `${cId}_${sibId}`;
                    if (Number.isFinite(sibId) && sibId > 0 && !collectedMap.has(sibKey)) {
                      collectedMap.set(sibKey, {
                        msg: sib,
                        chatIdStr: cId,
                        chatTitle: ref.chatTitle,
                        chatUsername: ref.chatUsername,
                      });
                      const sibText = String(sib.message || '').trim();
                      if (sibText && !albumCaptions.has(sibGidKey)) {
                        albumCaptions.set(sibGidKey, sibText);
                      }
                    }
                  }
                } catch {
                  // Ignore batch failure
                }
              }
            }
          }
        } else {
          log(`未填写标签：开始遍历已加群组与频道（共 ${targetDialogIds.length} 个对话，${limitDesc}）...`);
          for (let idx = 0; idx < targetDialogIds.length; idx++) {
            const dId = targetDialogIds[idx];
            if (signal.aborted) break;
            if (scanLimit && collectedMap.size >= scanLimit) break;
            const remaining = scanLimit ? scanLimit - collectedMap.size : undefined;
            const remainingDialogs = Math.max(1, targetDialogIds.length - idx);
            const perDialogQuota =
              remaining !== undefined ? Math.max(1, Math.ceil(remaining / remainingDialogs)) : undefined;
            const dlg = tgState.dialogs.find((d) => d.id === dId);
            const entity = await resolveTgPeerEntity(dId, client);
            await expandAndRecordForEntity(
              entity,
              dId,
              dlg?.title || dId,
              dlg?.username || '',
              perDialogQuota,
            );
          }
        }
      } else if (sourceMode === 'dialog' && (dialogScope === 'folder' || dialogScope === 'multi')) {
        log(`正在检索${targetLabel}内的 ${targetDialogIds.length} 个群组/频道（${limitDesc}）...`);
        for (let idx = 0; idx < targetDialogIds.length; idx++) {
          const dId = targetDialogIds[idx];
          if (signal.aborted) break;
          if (scanLimit && collectedMap.size >= scanLimit) break;
          const remaining = scanLimit ? scanLimit - collectedMap.size : undefined;
          const remainingDialogs = Math.max(1, targetDialogIds.length - idx);
          const perDialogQuota =
            remaining !== undefined ? Math.max(1, Math.ceil(remaining / remainingDialogs)) : undefined;
          const dlg = tgState.dialogs.find((d) => d.id === dId);
          try {
            const entity = await resolveTgPeerEntity(dId, client);
            await expandAndRecordForEntity(entity, dId, dlg?.title || dId, dlg?.username || '', perDialogQuota);
          } catch (chatErr) {
            log(`[警告] 读取群组「${dlg?.title || dId}」失败: ${chatErr instanceof Error ? chatErr.message : String(chatErr)}`, 'warn');
          }
        }
      } else {
        log(`正在定位目标对话: ${targetLabel} ...`);
        const entity = await resolveTgPeerEntity(targetQuery, client);

        const entityObj = entity as { id?: unknown; title?: string; username?: string };
        const chatIdStr = extractPeerIdSafe(entity as Api.TypeInputPeer) || String(entityObj.id ?? targetQuery);
        const chatTitle = String(entityObj.title || entityObj.username || targetLabel);
        const chatUsername = String(entityObj.username || '');

        if (explicitMessageIds.length > 0) {
          log(`正在精确拉取 ${explicitMessageIds.length} 条指定消息...`);
          await fetchExactMessagesForEntity(entity, chatIdStr, chatTitle, chatUsername, explicitMessageIds, false);
        } else if (sourceMode === 'link' && linkMsgId !== undefined) {
          log(`检测到单条消息链接，正在精准获取消息 #${linkMsgId}${linkSingleOnly ? '（仅单条）' : '（含同组相册）'}...`);
          await fetchExactMessagesForEntity(entity, chatIdStr, chatTitle, chatUsername, [linkMsgId], !linkSingleOnly);
        } else {
          if (tags.length > 0) {
            log(`正在通过 Telegram「看此聊天」服务端检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}）...`);
          } else {
            log(`开始拉取群组「${chatTitle}」最新媒体消息（${limitDesc}）...`);
          }
          await expandAndRecordForEntity(entity, chatIdStr, chatTitle, chatUsername, scanLimit);
        }
      }

      const scannedItems = [...collectedMap.values()].sort((a, b) => Number(b.msg.date || 0) - Number(a.msg.date || 0) || Number(b.msg.id) - Number(a.msg.id));
      const scannedCount = scannedItems.length;
      if (!signal.aborted && tags.length > 0 && linkMsgId === undefined && retryTargets.length === 0) {
        log(`命中 ${scannedCount} 条候选消息`, 'info');
      }

      const isSingleTargeted = retryTargets.length > 0 || linkMsgId !== undefined;

      const archiveCache = new Map<string, { filePath: string; keys: Set<string> }>();
      const stemsCache = new Map<string, Set<string>>();
      const ensuredDirs = new Set<string>();

      const globalHistory = loadHistoryIndex();
      const rootFolderMedia = skipExistingByName ? scanFolderMediaIndex(resolvedDir) : null;
      if (useArchive || skipExistingByName) {
        const dedupNotes: string[] = [];
        if (useArchive) dedupNotes.push(`全局去重文本（${globalHistory.total} 条记录）`);
        if (skipExistingByName) dedupNotes.push(`保存目录已有媒体（${rootFolderMedia?.count || 0} 个）`);
        log(`已加载${dedupNotes.join('与')}，命中将自动跳过。`, 'info');
      }

      const getChatSaveContext = (itemChatTitle: string) => {
        const targetSaveDir =
          folderMode === 'chat'
            ? path.resolve(resolvedDir, 'telegram', sanitizeFilenamePart(itemChatTitle))
            : resolvedDir;
        if (!targetSaveDir.startsWith(resolvedDir + path.sep) && targetSaveDir !== resolvedDir) {
          throw new Error('目标保存路径非法');
        }
        if (!simulate && !ensuredDirs.has(targetSaveDir)) {
          fs.mkdirSync(targetSaveDir, { recursive: true });
          ensuredDirs.add(targetSaveDir);
        }
        let archiveCtx = archiveCache.get(targetSaveDir);
        if (!archiveCtx) {
          const archiveFile = path.join(targetSaveDir, 'tg_archive.json');
          const keys = new Set<string>();
          archiveCtx = { filePath: archiveFile, keys };
          archiveCache.set(targetSaveDir, archiveCtx);
        }
        let existingStems = stemsCache.get(targetSaveDir);
        if (!existingStems) {
          existingStems = skipExistingByName ? scanExistingStems(targetSaveDir) : new Set<string>();
          stemsCache.set(targetSaveDir, existingStems);
        }
        return { targetSaveDir, archiveCtx, existingStems };
      };

      let savedCount = 0;
      let simHitCount = 0;
      for (const item of scannedItems) {
        if (signal.aborted) break;
        if (!isSingleTargeted && messageLimit > 0) {
          const doneCount = simulate ? simHitCount : savedCount;
          if (doneCount >= messageLimit) {
            log(`已达单次抓图上限（${messageLimit} 个），停止继续抓取。`, 'info');
            break;
          }
        }
        const { msg, chatIdStr, chatTitle, chatUsername } = item;

        if (!isSingleTargeted && !msgInDateRange(msg)) {
          continue;
        }

        const ownText = String(msg.message || '');
        const gidKey = msg.groupedId != null ? `${chatIdStr}_${String(msg.groupedId)}` : '';
        const text = ownText.trim()
          ? ownText
          : gidKey
            ? albumCaptions.get(gidKey) || ''
            : '';
        if (!isSingleTargeted && !(tagAst ? evalTgBooleanAst(text, tagAst) : matchesTagFilter(text, tags, tagLogic))) {
          continue;
        }

        const classified = classifyMessageMedia(msg);
        if (!classified.kind) continue;
        if (mediaType === 'photos' && classified.kind !== 'photo') continue;
        if (mediaType === 'videos' && classified.kind !== 'video') continue;

        const mediaSizeBytes = getTgMediaSize(msg);
        if (!isSingleTargeted) {
          if (minSizeBytes > 0 && mediaSizeBytes < minSizeBytes) continue;
          if (maxSizeBytes > 0 && mediaSizeBytes > maxSizeBytes) continue;
        }

        const { targetSaveDir, archiveCtx, existingStems } = getChatSaveContext(chatTitle);
        const msgId = Number(msg.id);
        const archiveKey = `${chatIdStr}_${msgId}`;
        const msgUrl = buildTgMessageLink(chatUsername, chatIdStr, msgId);
        const checkGlobalHistory = useArchive;

        if (checkGlobalHistory && (globalHistory.tgKeys.has(archiveKey) || archiveCtx.keys.has(archiveKey))) {
          log(`# 消息 #${msgId} 命中全局去重文本，跳过 ${msgUrl}`, 'skip', 'skipped');
          continue;
        }

        const senderLabel = msg.senderId ? String(msg.senderId) : chatUsername || chatTitle;
        const origFn = extractOrigFilename(msg);
        const fileName = buildTgFilename(
          filenameTemplate,
          msgId,
          1,
          classified.ext,
          chatTitle,
          senderLabel,
          Number(msg.date || 0),
          origFn,
          classified.kind,
        );
        const fileStemOrig = path.basename(fileName, path.extname(fileName));
        const fileStem = fileStemOrig.toLowerCase();

        if (checkGlobalHistory && globalHistory.tgStems.has(fileStem)) {
          log(`# ${fileName} 命中全局去重文本同名记录，跳过 ${msgUrl}`, 'skip', 'skipped');
          continue;
        }

        if (skipExistingByName && existingStems.has(fileStem)) {
          log(`# ${fileName} 在当前保存目录已存在，跳过 ${msgUrl}`, 'skip', 'skipped');
          continue;
        }

        const displayOutPath =
          folderMode === 'chat'
            ? `${displayDir}/telegram/${sanitizeFilenamePart(chatTitle)}/${fileName}`
            : `${displayDir}/${fileName}`;

        if (simulate) {
          const kindLabel = classified.kind === 'photo' ? '照片' : '视频';
          log(`# [命中${kindLabel}] [${chatTitle}] ${msgUrl || `#${msgId}`} -> ${displayOutPath}`, 'simulate', 'downloaded');
          simHitCount += 1;
          continue;
        }

        const destPath = path.resolve(targetSaveDir, fileName);
        if (!destPath.startsWith(targetSaveDir + path.sep)) {
          throw new Error('生成文件名超出安全目录边界');
        }
        const partPath = path.join(targetSaveDir, `.${fileName}.part`);
        let lastMilestone = 0;

        const runStreamDownload = async () => {
          await client.downloadMedia(msg, {
            outputFile: partPath,
            progressCallback: (downloaded, total) => {
              if (signal.aborted) {
                throw new Error('__USER_ABORT__');
              }
              const totalBytes = Number(total) || mediaSizeBytes || 0;
              if (totalBytes <= 5 * 1024 * 1024) return;
              const dlNum = Number(downloaded);
              const pct = Math.floor((dlNum / totalBytes) * 100);
              for (const milestone of [25, 50, 75]) {
                if (pct >= milestone && lastMilestone < milestone) {
                  lastMilestone = milestone;
                  log(
                    `正在流式下载 #${msgId} ${fileName}: ${milestone}% (${(dlNum / (1024 * 1024)).toFixed(1)} / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`,
                    'info',
                  );
                }
              }
            },
          });
        };

        try {
          try {
            await runStreamDownload();
          } catch (innerErr) {
            const waitSec =
              innerErr && typeof innerErr === 'object' && 'seconds' in innerErr
                ? Number((innerErr as { seconds?: unknown }).seconds || 0)
                : 0;
            if (waitSec > 0 && waitSec <= 60 && !signal.aborted) {
              log(`[限流保护] Telegram 要求等待 ${waitSec} 秒后继续消息 #${msgId}...`, 'warn');
              await new Promise((resolve) => setTimeout(resolve, (waitSec + 1) * 1000));
              if (!signal.aborted) {
                await runStreamDownload();
              }
            } else {
              throw innerErr;
            }
          }

          if (signal.aborted) break;
          if (!fs.existsSync(partPath) || fs.statSync(partPath).size === 0) {
            log(`[警告] 消息 #${msgId} 未返回有效媒体数据，跳过`, 'warn');
            continue;
          }
          fs.renameSync(partPath, destPath);
          const savedSize = fs.statSync(destPath).size;
          existingStems.add(fileStem);

          const artifactRoot = IS_CLOUD_SANDBOX ? SANDBOX_DOWNLOADS_ROOT : resolvedDir;
          const relPath = path.relative(artifactRoot, destPath).replace(/\\/g, '/');
          addArtifact({
            name: fileName,
            relPath,
            size: savedSize,
            kind: classified.kind === 'photo' ? 'image' : 'video',
          });

          if (captionMode === 'txt') {
            const txtName = `${fileStemOrig}.txt`;
            const txtPath = path.resolve(targetSaveDir, txtName);
            const dateIso = msg.date ? new Date(msg.date * 1000).toISOString() : '';
            const txtBody = [
              `群组: ${chatTitle}`,
              `消息ID: ${msgId}`,
              `时间: ${dateIso}`,
              `链接: ${msgUrl}`,
              '',
              text,
            ].join('\n');
            fs.writeFileSync(txtPath, txtBody, 'utf-8');
            addArtifact({
              name: txtName,
              relPath: path.relative(artifactRoot, txtPath).replace(/\\/g, '/'),
              size: Buffer.byteLength(txtBody, 'utf-8'),
              kind: 'text',
            });
          } else if (captionMode === 'json') {
            const jsonName = `${fileStemOrig}.json`;
            const jsonPath = path.resolve(targetSaveDir, jsonName);
            const jsonBody = JSON.stringify(
              {
                chat_id: chatIdStr,
                chat_title: chatTitle,
                chat_username: chatUsername,
                message_id: msgId,
                date: msg.date,
                link: msgUrl,
                media_kind: classified.kind,
                text,
              },
              null,
              2,
            );
            fs.writeFileSync(jsonPath, jsonBody, 'utf-8');
            addArtifact({
              name: jsonName,
              relPath: path.relative(artifactRoot, jsonPath).replace(/\\/g, '/'),
              size: Buffer.byteLength(jsonBody, 'utf-8'),
              kind: 'json',
            });
          }

          if (useArchive) {
            archiveCtx.keys.add(archiveKey);
            globalHistory.tgKeys.add(archiveKey);
            globalHistory.tgStems.add(fileStem);
            globalHistory.stems.add(fileStem);
            appendHistoryEntry({
              filename: fileName,
              platformId: `tg:${archiveKey}`,
              url: msgUrl,
            });
          }

          savedCount += 1;
          log(`${displayOutPath}${msgUrl ? ` (来源: ${msgUrl})` : ''}`, 'success', 'downloaded');
        } catch (dlErr) {
          const msgErr = dlErr instanceof Error ? dlErr.message : String(dlErr);
          if (msgErr === '__USER_ABORT__') break;
          log(`[错误] 下载消息 #${msgId} 失败${msgUrl ? ` (${msgUrl})` : ''} [chat:${chatIdStr}]: ${msgErr}`, 'error', 'errors');
        } finally {
          if (fs.existsSync(partPath)) {
            try {
              fs.unlinkSync(partPath);
            } catch {
              // ignore cleanup failure
            }
          }
        }
      }

      if (!signal.aborted) {
        log(
          savedCount > 0
            ? `TG 完成: 候选 ${scannedCount} · 保存 ${savedCount}`
            : `TG 完成: 检查 ${scannedCount} 条消息`,
          'info',
        );
      }
    },
    targetLabel,
    resolvedDir,
  );

  return {
    ok: true,
    task_type: simulate ? 'simulate' : 'download',
    command: headerCmd,
  };
}

// ---------------- AI Filter Passed -> Telegram Group Delivery ----------------

export interface TgTargetInfo {
  chatId: string;
  title: string;
  entity: Api.TypeEntityLike;
  created: boolean;
}

export interface TgDeliveryItem {
  mediaKey: string;
  platform: 'telegram' | 'x';
  presetId: string;
  presetName: string;
  localPath?: string | null;
  sourceUrl?: string;
  author?: string;
  sourceChatId?: string;
  tgMsgId?: number;
  tgMsg?: Api.Message;
  sourceEntity?: Api.TypeEntityLike;
  allowDeleteLocal?: boolean;
  deleteTempAfter?: boolean;
  lazyFileLoader?: () => Promise<string | null>;
}

export function describeAiTgTargetPreview(
  _presetId: string,
  presetName: string,
  opts?: Partial<TgPushOpts>,
): string {
  const targetMode = opts?.targetMode === 'existing' ? 'existing' : 'auto_preset';
  if (targetMode === 'existing') {
    const cid = normalizeAiTgTargetChatId(opts?.targetChatId);
    if (cid === 'me') return '将发送至 TG「我的收藏 (Saved Messages)」';
    const title = String(opts?.targetTitle || '').trim() || cid || '未选群组';
    return `将发送至指定 TG 群组《${title}》`;
  }
  const tpl = normalizeAiTgGroupTemplate(opts?.groupTemplate || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE);
  const rendered = renderAiTgGroupTitle(tpl, presetName, opts?.tagHint || '');
  return `将创建或复用 TG 私有超级群《${rendered}》`;
}

function isTgMissingChatError(err: unknown): boolean {
  const up = String(err instanceof Error ? err.message : err || '').toUpperCase();
  return (
    up.includes('CHANNEL_INVALID') ||
    up.includes('CHANNEL_PRIVATE') ||
    up.includes('CHANNEL_LEFT_OR_DEACTIVATED') ||
    up.includes('PEER_ID_INVALID') ||
    up.includes('AN INVALID PEER WAS USED') ||
    up.includes('CHAT_ID_INVALID') ||
    up.includes('USER_NOT_PARTICIPANT') ||
    up.includes('CHAT_WRITE_FORBIDDEN')
  );
}

function isTgPeerInvalidError(err: unknown): boolean {
  const up = String(err instanceof Error ? err.message : err || '').toUpperCase();
  return (
    up.includes('PEER_ID_INVALID') ||
    up.includes('AN INVALID PEER WAS USED') ||
    up.includes('CHAT_ID_INVALID') ||
    up.includes('CHANNEL_INVALID') ||
    up.includes('MSG_ID_INVALID') ||
    up.includes('MESSAGE_ID_INVALID')
  );
}

function isTgForwardRestrictedError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toUpperCase();
  return (
    msg.includes('CHAT_FORWARDS_RESTRICTED') ||
    msg.includes('FORWARDS_RESTRICTED') ||
    msg.includes('NOFORWARDS') ||
    (msg.includes('FORWARD') && msg.includes('RESTRICT')) ||
    (msg.includes('PROTECTED') && msg.includes('CHAT'))
  );
}

async function sleepInterruptible(ms: number, signal?: AbortSignal): Promise<boolean> {
  let rem = Math.max(0, ms);
  while (rem > 0) {
    if (signal?.aborted) return false;
    const step = Math.min(250, rem);
    await new Promise((resolve) => setTimeout(resolve, step));
    rem -= step;
  }
  return true;
}

async function callTgWithFloodwait<T>(
  fn: () => Promise<T>,
  logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void,
  signal?: AbortSignal,
): Promise<T> {
  let attempts = 0;
  while (true) {
    attempts += 1;
    try {
      return await fn();
    } catch (err) {
      const waitSec =
        err && typeof err === 'object' && 'seconds' in err
          ? Number((err as { seconds?: unknown }).seconds || 0)
          : 0;
      if (attempts <= 2 && waitSec > 0 && waitSec <= 120) {
        logCb?.(`[限流保护] Telegram 触发 FloodWait，等待 ${waitSec + 1} 秒后继续发送...`, 'warn');
        const ok = await sleepInterruptible((waitSec + 1) * 1000, signal);
        if (!ok) throw new Error('任务已停止');
        continue;
      }
      throw err;
    }
  }
}

class TgTargetAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TgTargetAccessError';
  }
}

export function sentLedgerChatId(targetChatId: string, tgUserId = ''): string {
  const cid = String(targetChatId || '').trim();
  if (cid === 'me') {
    const uid = String(tgUserId || getCurrentTgUserId() || '').trim();
    if (uid) return `me:${uid}`;
  }
  return cid;
}

export function isTgPhotoConstraintError(err: unknown): boolean {
  const up = String(err instanceof Error ? err.message : err || '').toUpperCase();
  return [
    'PHOTO_INVALID_DIMENSIONS',
    'PHOTO_EXT_INVALID',
    'PHOTO_SAVE_FILE_INVALID',
    'IMAGE_PROCESS_FAILED',
    'MEDIA_EMPTY',
    'MEDIA_INVALID',
    'PHOTO_CROP_SIZE_SMALL',
  ].some((tok) => up.includes(tok));
}

function detectImageExtFromBuffer(buf: Buffer, fallbackExt = 'jpg'): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'gif';
  const clean = String(fallbackExt || '').replace(/^\./, '').toLowerCase();
  if (clean === 'jpeg') return 'jpg';
  if (clean === 'jpg' || clean === 'png' || clean === 'webp' || clean === 'gif') return clean;
  return 'jpg';
}

function checkTgTargetWriteRights(ent: unknown, titleHint = ''): void {
  if (ent instanceof Api.ChannelForbidden || ent instanceof Api.ChatForbidden) {
    throw new TgTargetAccessError(`无权访问目标群组《${titleHint || '目标群组'}》（已被封禁或无权限）`);
  }
  const chObj = ent as {
    left?: boolean;
    kicked?: boolean;
    deactivated?: boolean;
    creator?: boolean;
    broadcast?: boolean;
    megagroup?: boolean;
    adminRights?: { postMessages?: boolean };
    bannedRights?: { sendMessages?: boolean; sendMedia?: boolean };
    defaultBannedRights?: { sendMessages?: boolean; sendMedia?: boolean };
  };
  if (chObj.left || chObj.kicked || chObj.deactivated) {
    throw new TgTargetAccessError(`当前账号已退出、被移出目标群组《${titleHint || '目标群组'}》或该群组已停用`);
  }
  const isCreator = Boolean(chObj.creator);
  const adminRights = chObj.adminRights;
  const isBroadcast = ent instanceof Api.Channel && Boolean(chObj.broadcast) && !Boolean(chObj.megagroup);
  if (isBroadcast) {
    const canPost = isCreator || Boolean(adminRights?.postMessages);
    if (!canPost) {
      throw new TgTargetAccessError(`当前账号不是目标频道《${titleHint || '目标频道'}》的管理员或没有发帖权限`);
    }
  }
  if (!isCreator && !adminRights) {
    if (chObj.bannedRights?.sendMessages || chObj.bannedRights?.sendMedia) {
      throw new TgTargetAccessError(`当前账号在目标群组《${titleHint || '目标群组'}》中被禁言或禁止发送媒体`);
    }
    if (chObj.defaultBannedRights?.sendMessages || chObj.defaultBannedRights?.sendMedia) {
      throw new TgTargetAccessError(`目标群组《${titleHint || '目标群组'}》当前全员禁止普通成员发送消息或媒体`);
    }
  }
}

async function verifyAndUpdateTargetChat(
  client: TelegramClient,
  rawCid: string,
  titleHint = '',
): Promise<{ chatId: string; entity: Api.TypeEntityLike; title: string }> {
  let cidStr = String(rawCid || '').trim();
  let ent = await resolveTgPeerEntity(cidStr, client, true);

  const migrated1 = (ent as { migratedTo?: Api.TypeInputChannel })?.migratedTo;
  if (migrated1) {
    try {
      ent = await client.getEntity(migrated1);
      const newCid = extractPeerIdSafe(ent as unknown as Api.TypeInputPeer) || `-100${String((ent as { id?: unknown }).id || '')}`;
      if (newCid) cidStr = newCid;
    } catch {
      // ignore migration follow errors
    }
  }

  if (cidStr.startsWith('-100')) {
    const inpChan = await withRpcTimeout(client.getInputEntity(ent), 25000, '校验目标频道实体');
    const chk = await withRpcTimeout(client.invoke(new Api.channels.GetChannels({ id: [inpChan] })), 25000, '校验目标频道权限');
    if (chk?.chats?.[0]) {
      ent = chk.chats[0];
    }
  } else if (/^-\d+$/.test(cidStr)) {
    const chk = await withRpcTimeout(
      client.invoke(new Api.messages.GetChats({ id: [helpers.returnBigInt(cidStr.slice(1))] })),
      25000,
      '校验目标群组权限',
    );
    if (chk?.chats?.[0]) {
      ent = chk.chats[0];
      const migrated2 = (ent as { migratedTo?: Api.TypeInputChannel })?.migratedTo;
      if (migrated2) {
        ent = await withRpcTimeout(client.getEntity(migrated2), 25000, '校验迁移超级群');
        cidStr = extractPeerIdSafe(ent as unknown as Api.TypeInputPeer) || cidStr;
      }
    }
  }

  const actualTitle = String((ent as { title?: string })?.title || titleHint || cidStr);
  checkTgTargetWriteRights(ent, actualTitle);
  persistResolvedTgEntity(ent, cidStr);
  return { chatId: cidStr, entity: ent, title: actualTitle };
}

export async function ensureAiTgTargetEntity(
  clientArg: TelegramClient,
  presetId: string,
  presetName: string,
  opts?: Partial<TgPushOpts>,
  logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void,
): Promise<TgTargetInfo> {
  const client = clientArg && clientArg.connected ? clientArg : await ensureTgConnected();
  const uid = getCurrentTgUserId();
  const targetMode = opts?.targetMode === 'existing' ? 'existing' : 'auto_preset';
  if (targetMode === 'existing') {
    const rawCid = normalizeAiTgTargetChatId(opts?.targetChatId);
    if (!rawCid) {
      throw new Error('已选择「指定群组 / 收藏夹」，请先选择目标群组或 Saved Messages');
    }
    if (rawCid === 'me') {
      const ent = await client.getInputEntity('me');
      return { chatId: 'me', title: '我的收藏 (Saved Messages)', entity: ent, created: false };
    }
    const dlgMeta = tgState.dialogs.find((d) => d.id === rawCid);
    const titleHint = String(dlgMeta?.title || opts?.targetTitle || rawCid);
    try {
      const verified = await verifyAndUpdateTargetChat(client, rawCid, titleHint);
      return { chatId: verified.chatId, title: verified.title, entity: verified.entity, created: false };
    } catch (err) {
      if (isTgMissingChatError(err)) {
        throw new Error(
          `目标群组《${titleHint}》(${rawCid}) 当前账号不可用（可能切换了 TG 账号、已退群、被移出或无发送权限）: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      throw err;
    }
  }

  const desiredTitle = renderAiTgGroupTitle(
    opts?.groupTemplate || DEFAULT_AI_FILTER_TG_GROUP_TEMPLATE,
    presetName,
    opts?.tagHint || '',
  );
  const cached = getAiTgPresetGroup(presetId, uid);
  if (cached?.chat_id) {
    const cidStr = String(cached.chat_id);
    try {
      const verified = await verifyAndUpdateTargetChat(
        client,
        cidStr,
        String(cached.group_title || desiredTitle),
      );
      logCb?.(`[TG 同步] 复用预设群组《${verified.title}》 (${verified.chatId})`, 'info');
      return { chatId: verified.chatId, title: verified.title, entity: verified.entity, created: false };
    } catch (chkErr) {
      if (chkErr instanceof TgTargetAccessError || isTgMissingChatError(chkErr)) {
        logCb?.(
          `[TG 同步] 原映射群组不可用（${chkErr instanceof Error ? chkErr.message : String(chkErr)}），将自动重新创建私人群组`,
          'warn',
        );
        deleteAiTgPresetGroup(presetId, uid);
      } else {
        throw chkErr;
      }
    }
  }

  const aboutText = `AI 识图预设「${(presetName || '默认预设').slice(0, 40)}」自动同步图库`;
  const createdRes = await callTgWithFloodwait(
    () =>
      client.invoke(
        new Api.channels.CreateChannel({
          title: desiredTitle,
          about: aboutText.slice(0, 240),
          megagroup: true,
        }),
      ),
    logCb,
  );
  const chatsList = (createdRes as { chats?: Api.TypeChat[] })?.chats || [];
  if (chatsList.length === 0) {
    throw new Error('Telegram 创建私有超级群失败：未返回群组实体');
  }
  const chat = chatsList[0];
  const rawCid = extractPeerIdSafe(chat as unknown as Api.TypeInputPeer) || `-100${String((chat as { id?: unknown }).id || '')}`;
  const accHash = String((chat as { accessHash?: unknown }).accessHash ?? '');
  const actualTitle = String((chat as { title?: string }).title || desiredTitle);
  upsertAiTgPresetGroup({
    presetId,
    groupTitle: actualTitle,
    chatId: rawCid,
    accessHash: accHash,
    isMegagroup: true,
    tgUserId: uid,
  });
  persistResolvedTgEntity(chat, rawCid, 'supergroup');
  if (!tgState.dialogs.some((d) => d.id === rawCid)) {
    tgState.dialogs.unshift({
      id: rawCid,
      title: actualTitle,
      username: String((chat as { username?: string }).username || ''),
      type: 'supergroup',
      unreadCount: 0,
    });
  }
  logCb?.(`[TG 建群] 已为预设「${presetName}」创建私有超级群《${actualTitle}》 (${rawCid})`, 'success');
  return { chatId: rawCid, title: actualTitle, entity: chat, created: true };
}

function buildTgUploadCaption(items: TgDeliveryItem[], includeSource: boolean): string {
  if (!includeSource || items.length === 0) return '';
  if (items.length === 1) {
    const it = items[0];
    const parts: string[] = [];
    if (it.author?.trim()) parts.push(`来源: ${it.author.trim()}`);
    if (it.sourceUrl?.trim()) parts.push(it.sourceUrl.trim());
    if (it.presetName?.trim()) parts.push(`预设: ${it.presetName.trim()}`);
    return parts.join('\n').slice(0, 960);
  }
  const pname = String(items[0]?.presetName || '').trim();
  const seenUrls: string[] = [];
  for (const it of items) {
    const su = String(it.sourceUrl || '').trim();
    if (su && !seenUrls.includes(su)) seenUrls.push(su);
  }
  const header = pname ? `${pname} · 共 ${items.length} 张` : `AI 精选合集 · 共 ${items.length} 张`;
  const lines = [header, ...seenUrls.slice(0, 6)];
  if (seenUrls.length > 6) lines.push(`... 共 ${seenUrls.length} 条原帖链接`);
  return lines.join('\n').slice(0, 960);
}

export async function deliverAiItemsToTg(
  client: TelegramClient,
  items: TgDeliveryItem[],
  targetInfo: TgTargetInfo,
  opts?: Partial<TgPushOpts>,
  callbacks?: {
    logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void;
    signal?: AbortSignal;
    onDeletedLocal?: () => void;
    suppressSuccessLog?: boolean;
  },
): Promise<{
  sent: number;
  forwarded: number;
  uploaded: number;
  skippedDup: number;
  failed: number;
  failedItems: Array<{ media_key: string; error: string }>;
  deletedLocal: number;
  targetTitle: string;
}> {
  const logCb = callbacks?.logCb;
  const signal = callbacks?.signal;
  const albumBatch = opts?.albumBatch !== false;
  const includeSource = opts?.includeSource !== false;
  const deleteLocal = Boolean(opts?.deleteLocal);
  const batchCap = albumBatch ? 10 : 1;

  const ledgerChatId = sentLedgerChatId(targetInfo.chatId);
  const sentKeys = loadAiTgSentKeys(ledgerChatId);
  const pending: TgDeliveryItem[] = [];
  let skippedDup = 0;
  const seenInCall = new Set<string>();
  for (const it of items) {
    const mkey = String(it.mediaKey || '').trim();
    if (!mkey || seenInCall.has(mkey)) continue;
    seenInCall.add(mkey);
    const bareXKey = mkey.startsWith('x:') ? mkey.slice(2) : '';
    if (sentKeys.has(mkey) || (bareXKey && sentKeys.has(bareXKey))) {
      skippedDup += 1;
      continue;
    }
    pending.push(it);
  }

  if (pending.length === 0) {
    return { sent: 0, forwarded: 0, uploaded: 0, skippedDup, failed: 0, failedItems: [], deletedLocal: 0, targetTitle: targetInfo.title };
  }

  const forwardGroups = new Map<string, TgDeliveryItem[]>();
  const uploadQueue: TgDeliveryItem[] = [];

  for (const it of pending) {
    const srcCid = String(it.sourceChatId || '').trim();
    const tgMid = Number(it.tgMsgId || 0);
    const msgObj = it.tgMsg as (Api.Message & { noforwards?: boolean }) | undefined;
    const srcEnt = (it.sourceEntity || msgObj?.inputChat || tgEntityMap.get(srcCid)) as
      | (Api.TypeEntityLike & { noforwards?: boolean })
      | undefined;
    const msgNoForwards = Boolean(msgObj?.noforwards);
    const chatNoForwards = Boolean(srcEnt?.noforwards);
    if (srcCid && tgMid > 0 && !msgNoForwards && !chatNoForwards) {
      const grp = forwardGroups.get(srcCid) || [];
      grp.push(it);
      forwardGroups.set(srcCid, grp);
    } else {
      uploadQueue.push(it);
    }
  }

  let forwardedCnt = 0;
  let uploadedCnt = 0;
  let failedCnt = 0;
  const failedItems: Array<{ media_key: string; error: string }> = [];
  let deletedLocalCnt = 0;
  let batchCounter = 0;

  const recordFailed = (it: TgDeliveryItem, errText: string) => {
    failedCnt += 1;
    failedItems.push({ media_key: String(it.mediaKey || ''), error: String(errText || '发送失败') });
  };

  const cleanupItemLocal = (it: TgDeliveryItem, allowPersistentDelete: boolean) => {
    const lp = it.localPath ? String(it.localPath) : '';
    if (!lp) return;
    if (it.deleteTempAfter) {
      try {
        if (fs.existsSync(lp)) fs.unlinkSync(lp);
      } catch {
        // ignore temp cleanup failure
      }
      return;
    }
    if (allowPersistentDelete && deleteLocal) {
      try {
        if (fs.existsSync(lp)) {
          fs.unlinkSync(lp);
          callbacks?.onDeletedLocal?.();
          deletedLocalCnt += 1;
          try {
            markAiFilterLocalPruned({
              presetId: it.presetId,
              mediaKey: it.mediaKey,
              localPath: lp,
            });
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore cleanup failure
      }
    }
  };

  for (const [srcCid, groupItems] of forwardGroups.entries()) {
    if (signal?.aborted) break;
    const sampleMsg = groupItems[0]?.tgMsg;
    const sampleChat = sampleMsg?.chat;
    let srcEnt: Api.TypeEntityLike | undefined = groupItems[0]?.sourceEntity;
    if (srcEnt && isMinEntity(srcEnt)) srcEnt = undefined;
    if (!srcEnt && sampleChat && !isMinEntity(sampleChat)) {
      srcEnt = sampleMsg?.inputChat || sampleChat;
    }
    if (!srcEnt) {
      try {
        srcEnt = await resolveTgPeerEntity(srcCid, client);
      } catch {
        srcEnt = undefined;
      }
    }
    if (!srcEnt || Boolean((srcEnt as { noforwards?: boolean })?.noforwards)) {
      uploadQueue.push(...groupItems);
      continue;
    }

    const forwardChunkWithBisect = async (chunk: TgDeliveryItem[], activeSrcEnt: Api.TypeEntityLike): Promise<void> => {
      if (chunk.length === 0 || signal?.aborted) return;
      if (batchCounter > 0) {
        if (!(await sleepInterruptible(2000, signal))) return;
      }
      batchCounter += 1;
      const msgIds = chunk.map((c) => Number(c.tgMsgId || 0));
      try {
        const fwdRes = await callTgWithFloodwait(
          () => client.forwardMessages(targetInfo.entity, { messages: msgIds, fromPeer: activeSrcEnt }),
          logCb,
          signal,
        );
        const sentArr = Array.isArray(fwdRes) ? fwdRes : [];
        recordAiTgSentItems(
          ledgerChatId,
          chunk.map((it, iC) => ({
            mediaKey: it.mediaKey,
            presetId: it.presetId,
            platform: it.platform,
            sourceUrl: it.sourceUrl || '',
            tgMsgId: String((sentArr[iC] as { id?: unknown })?.id || ''),
            deliveryMode: 'forward',
          })),
        );
        for (const it of chunk) {
          cleanupItemLocal(it, it.allowDeleteLocal !== false);
        }
        forwardedCnt += chunk.length;
        if (!callbacks?.suppressSuccessLog) {
          logCb?.(`[TG 转发] 已转发 ${chunk.length} 张到《${targetInfo.title}》`, 'success');
        }
      } catch (fwdErr) {
        if (isTgForwardRestrictedError(fwdErr)) {
          logCb?.(`[TG 同步] 源群禁止转发/保存内容，自动改用本地原图上传 ${chunk.length} 张`, 'warn');
          uploadQueue.push(...chunk);
          return;
        }
        if (chunk.length > 1) {
          const midPt = Math.floor(chunk.length / 2);
          await forwardChunkWithBisect(chunk.slice(0, midPt), activeSrcEnt);
          await forwardChunkWithBisect(chunk.slice(midPt), activeSrcEnt);
          return;
        }

        const singleIt = chunk[0];
        if (isTgPeerInvalidError(fwdErr)) {
          let targetOk = true;
          if (targetInfo.chatId && targetInfo.chatId !== 'me') {
            try {
              const verified = await verifyAndUpdateTargetChat(client, targetInfo.chatId, targetInfo.title);
              targetInfo.chatId = verified.chatId;
              targetInfo.entity = verified.entity;
              targetInfo.title = verified.title;
            } catch (targetErr) {
              targetOk = false;
              const errMsg = `目标群组《${targetInfo.title}》校验失败: ${targetErr instanceof Error ? targetErr.message : String(targetErr)}`;
              recordFailed(singleIt, errMsg);
              logCb?.(`[TG 转发失败] ${errMsg}`, 'warn');
            }
          }
          if (targetOk) {
            let retried = false;
            try {
              const freshSrc = await resolveTgPeerEntity(srcCid, client, true);
              if (freshSrc) {
                const fwdRes = await callTgWithFloodwait(
                  () => client.forwardMessages(targetInfo.entity, { messages: [Number(singleIt.tgMsgId || 0)], fromPeer: freshSrc }),
                  logCb,
                  signal,
                );
                const sentArr = Array.isArray(fwdRes) ? fwdRes : [];
                recordAiTgSentItems(ledgerChatId, [
                  {
                    mediaKey: singleIt.mediaKey,
                    presetId: singleIt.presetId,
                    platform: singleIt.platform,
                    sourceUrl: singleIt.sourceUrl || '',
                    tgMsgId: String((sentArr[0] as { id?: unknown })?.id || ''),
                    deliveryMode: 'forward',
                  },
                ]);
                cleanupItemLocal(singleIt, singleIt.allowDeleteLocal !== false);
                forwardedCnt += 1;
                retried = true;
                if (!callbacks?.suppressSuccessLog) {
                  logCb?.(`[TG 转发] 刷新实体后已转发 1 张到《${targetInfo.title}》`, 'success');
                }
              }
            } catch {
              retried = false;
            }
            if (!retried) {
              const hasLocal = Boolean(singleIt.localPath && fs.existsSync(singleIt.localPath));
              const hasLoader = Boolean(singleIt.lazyFileLoader);
              if (hasLocal || hasLoader) {
                logCb?.(
                  `[TG 同步] 转发 Peer 校验异常（#${singleIt.tgMsgId}），自动改用本地原图上传到《${targetInfo.title}》`,
                  'warn',
                );
                uploadQueue.push(singleIt);
              } else {
                const errStr = fwdErr instanceof Error ? fwdErr.message : String(fwdErr);
                recordFailed(singleIt, errStr);
                logCb?.(`[TG 转发失败] 到《${targetInfo.title}》失败: ${errStr}`, 'warn');
              }
            }
          }
          return;
        }

        const hasLocal = Boolean(singleIt.localPath && fs.existsSync(singleIt.localPath));
        const hasLoader = Boolean(singleIt.lazyFileLoader);
        if (hasLocal || hasLoader) {
          logCb?.(
            `[TG 同步] 单条转发失败（${fwdErr instanceof Error ? fwdErr.message : String(fwdErr)}），改用本地原图上传`,
            'warn',
          );
          uploadQueue.push(singleIt);
        } else {
          const errStr = fwdErr instanceof Error ? fwdErr.message : String(fwdErr);
          recordFailed(singleIt, errStr);
          logCb?.(`[TG 转发失败] 到《${targetInfo.title}》失败: ${errStr}`, 'warn');
        }
      }
    };

    for (let idx = 0; idx < groupItems.length; idx += batchCap) {
      if (signal?.aborted) break;
      const chunk = groupItems.slice(idx, idx + batchCap);
      await forwardChunkWithBisect(chunk, srcEnt);
    }
  }

  const resolvedUploads: TgDeliveryItem[] = [];
  for (const it of uploadQueue) {
    if (signal?.aborted) break;
    if (it.localPath && fs.existsSync(it.localPath)) {
      resolvedUploads.push(it);
      continue;
    }
    if (it.lazyFileLoader) {
      try {
        const loadedPath = await it.lazyFileLoader();
        if (loadedPath && fs.existsSync(loadedPath)) {
          it.localPath = loadedPath;
          it.deleteTempAfter = true;
          resolvedUploads.push(it);
          continue;
        }
      } catch (loadErr) {
        const errStr = loadErr instanceof Error ? loadErr.message : String(loadErr);
        recordFailed(it, errStr);
        logCb?.(`[TG 上传跳过] 无法准备图片 (${it.mediaKey}): ${errStr}`, 'warn');
        continue;
      }
    }
    recordFailed(it, '本地图片已移除且无可用来源');
  }

  const sendUploadChunkOnce = async (chunk: TgDeliveryItem[], forceDocument = false) => {
    const filePaths = chunk.map((c) => String(c.localPath));
    const captionStr = buildTgUploadCaption(chunk, includeSource);
    return await callTgWithFloodwait(
      () =>
        client.sendFile(targetInfo.entity, {
          file: filePaths.length === 1 ? filePaths[0] : filePaths,
          caption: captionStr || undefined,
          forceDocument,
        }),
      logCb,
      signal,
    );
  };

  const uploadChunkWithBisect = async (chunk: TgDeliveryItem[]): Promise<void> => {
    if (chunk.length === 0 || signal?.aborted) return;
    if (batchCounter > 0) {
      if (!(await sleepInterruptible(2000, signal))) return;
    }
    batchCounter += 1;

    let singleOversized = false;
    if (chunk.length === 1 && chunk[0].localPath) {
      try {
        singleOversized = fs.statSync(chunk[0].localPath).size > Math.floor(9.5 * 1024 * 1024);
      } catch {
        singleOversized = false;
      }
    }

    try {
      const sentRes = await sendUploadChunkOnce(chunk, singleOversized);
      const sentArr = Array.isArray(sentRes) ? sentRes : sentRes ? [sentRes] : [];
      recordAiTgSentItems(
        ledgerChatId,
        chunk.map((it, iC) => ({
          mediaKey: it.mediaKey,
          presetId: it.presetId,
          platform: it.platform,
          sourceUrl: it.sourceUrl || '',
          tgMsgId: String((sentArr[iC] as { id?: unknown })?.id || ''),
          deliveryMode: 'upload',
        })),
      );
      for (const it of chunk) {
        cleanupItemLocal(it, it.allowDeleteLocal !== false);
      }
      uploadedCnt += chunk.length;
      const modeLbl = singleOversized ? '原图文件' : chunk.length > 1 ? '相册' : '图片';
      if (!callbacks?.suppressSuccessLog) {
        logCb?.(`[TG 上传] 已发送 ${chunk.length} 张${modeLbl}到《${targetInfo.title}》`, 'success');
      }
    } catch (upErr) {
      if (chunk.length > 1) {
        const midPt = Math.floor(chunk.length / 2);
        await uploadChunkWithBisect(chunk.slice(0, midPt));
        await uploadChunkWithBisect(chunk.slice(midPt));
        return;
      }

      const singleIt = chunk[0];
      let retriedOk = false;
      let lastSingleErr: unknown = upErr;

      if (isTgPeerInvalidError(upErr) && targetInfo.chatId && targetInfo.chatId !== 'me') {
        try {
          const verified = await verifyAndUpdateTargetChat(client, targetInfo.chatId, targetInfo.title);
          targetInfo.chatId = verified.chatId;
          targetInfo.entity = verified.entity;
          targetInfo.title = verified.title;
          const sentRes = await sendUploadChunkOnce([singleIt], singleOversized);
          const sentArr = Array.isArray(sentRes) ? sentRes : sentRes ? [sentRes] : [];
          recordAiTgSentItems(ledgerChatId, [
            {
              mediaKey: singleIt.mediaKey,
              presetId: singleIt.presetId,
              platform: singleIt.platform,
              sourceUrl: singleIt.sourceUrl || '',
              tgMsgId: String((sentArr[0] as { id?: unknown })?.id || ''),
              deliveryMode: 'upload',
            },
          ]);
          cleanupItemLocal(singleIt, singleIt.allowDeleteLocal !== false);
          uploadedCnt += 1;
          retriedOk = true;
          if (!callbacks?.suppressSuccessLog) {
            logCb?.(`[TG 上传] 刷新目标群后已发送 1 张到《${targetInfo.title}》`, 'success');
          }
        } catch (retryErr) {
          lastSingleErr = retryErr;
        }
      }

      if (!retriedOk && !singleOversized && isTgPhotoConstraintError(lastSingleErr)) {
        try {
          const sentRes = await sendUploadChunkOnce([singleIt], true);
          const sentArr = Array.isArray(sentRes) ? sentRes : sentRes ? [sentRes] : [];
          recordAiTgSentItems(ledgerChatId, [
            {
              mediaKey: singleIt.mediaKey,
              presetId: singleIt.presetId,
              platform: singleIt.platform,
              sourceUrl: singleIt.sourceUrl || '',
              tgMsgId: String((sentArr[0] as { id?: unknown })?.id || ''),
              deliveryMode: 'upload',
            },
          ]);
          cleanupItemLocal(singleIt, singleIt.allowDeleteLocal !== false);
          uploadedCnt += 1;
          retriedOk = true;
          if (!callbacks?.suppressSuccessLog) {
            logCb?.(`[TG 上传] 图片尺寸/体积受限，已改用原文件格式发送到《${targetInfo.title}》`, 'success');
          }
        } catch (docErr) {
          lastSingleErr = docErr;
        }
      }

      if (!retriedOk) {
        const errStr = lastSingleErr instanceof Error ? lastSingleErr.message : String(lastSingleErr);
        recordFailed(singleIt, errStr);
        if (singleIt.deleteTempAfter && singleIt.localPath) {
          try {
            if (fs.existsSync(singleIt.localPath)) fs.unlinkSync(singleIt.localPath);
          } catch {
            // ignore temp cleanup failure
          }
        }
        logCb?.(`[TG 上传失败] 到《${targetInfo.title}》失败: ${errStr}`, 'warn');
      }
    }
  };

  for (let idx = 0; idx < resolvedUploads.length; idx += batchCap) {
    if (signal?.aborted) break;
    const chunk = resolvedUploads.slice(idx, idx + batchCap);
    await uploadChunkWithBisect(chunk);
  }

  return {
    sent: forwardedCnt + uploadedCnt,
    forwarded: forwardedCnt,
    uploaded: uploadedCnt,
    skippedDup,
    failed: failedCnt,
    failedItems,
    deletedLocal: deletedLocalCnt,
    targetTitle: targetInfo.title,
  };
}

export async function deliverExternalItemsToTg(opts: {
  presetId: string;
  presetName: string;
  pushOpts: TgPushOpts;
  items: TgDeliveryItem[];
  logCb?: (msg: string, level?: 'info' | 'warn' | 'success' | 'error') => void;
  onDeletedLocal?: () => void;
}) {
  if (!opts.pushOpts.enabled || opts.items.length === 0) return null;
  if (tgState.stage !== 'authorized' || !tgState.client) {
    opts.logCb?.('[TG 同步跳过] 尚未登录 Telegram，已保留本地图片（可在 AI 通过库补推）', 'warn');
    return null;
  }
  const client = await ensureTgConnected();
  const targetInfo = await ensureAiTgTargetEntity(
    client,
    opts.presetId,
    opts.presetName,
    opts.pushOpts,
    opts.logCb,
  );
  return await deliverAiItemsToTg(client, opts.items, targetInfo, opts.pushOpts, {
    logCb: opts.logCb,
    onDeletedLocal: opts.onDeletedLocal,
  });
}

export async function pushAiRecordsToTg(
  payload: {
    record_ids?: unknown[];
    target_mode?: string;
    target_chat_id?: string;
    target_title?: string;
    group_template?: string;
    album_batch?: boolean;
    include_source?: boolean;
    output_dir?: string;
  },
  helpers: {
    presetFolderMap: Map<string, string>;
    defaultOpts: TgPushOpts;
    findLocalFile: (opts: {
      dir: string;
      filename: string;
      author: string;
      presetFolder: string;
      xPairKey: string;
      xTweetId: string;
    }) => string | null;
    downloadRemoteUrl: (urls: string[]) => Promise<{ bytes: Buffer; ext: string }>;
  },
) {
  if (tgState.stage !== 'authorized' || !tgState.client) {
    throw new Error('请先登录 Telegram 后再推送到群组');
  }
  const client = await ensureTgConnected();
  const rawIds = Array.isArray(payload.record_ids) ? payload.record_ids : [];
  const cleanIds = rawIds
    .map((x) => Math.floor(Number(x)))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (cleanIds.length === 0) {
    throw new Error('请先在 AI 通过库勾选至少一张图片');
  }
  const records = getAiFilterRecordsByIds(cleanIds);
  if (records.length === 0) {
    throw new Error('未找到选中的 AI 通过记录');
  }

  const effOpts: TgPushOpts = {
    enabled: true,
    targetMode:
      (payload.target_mode || helpers.defaultOpts.targetMode) === 'existing' ? 'existing' : 'auto_preset',
    targetChatId: normalizeAiTgTargetChatId(
      payload.target_chat_id !== undefined ? payload.target_chat_id : helpers.defaultOpts.targetChatId,
    ),
    targetTitle: String(payload.target_title || helpers.defaultOpts.targetTitle || '').trim(),
    groupTemplate: normalizeAiTgGroupTemplate(payload.group_template || helpers.defaultOpts.groupTemplate),
    albumBatch: payload.album_batch !== undefined ? Boolean(payload.album_batch) : helpers.defaultOpts.albumBatch,
    includeSource:
      payload.include_source !== undefined ? Boolean(payload.include_source) : helpers.defaultOpts.includeSource,
    deleteLocal: false, // manual push never deletes local user files
  };

  const { resolvedDir } = resolveConfinedOutputDir(payload.output_dir || './downloads');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdl-tg-push-'));
  const buckets = new Map<string, { presetId: string; presetName: string; items: TgDeliveryItem[] }>();

  try {
    for (const rec of records) {
      const pid = String(rec.preset_id || 'preset-default');
      const pname = String(rec.preset_name || pid);
      const pk = String(rec.x_pair_key || '').trim();
      const tid = String(rec.x_tweet_id || '').trim();
      const origU = String(rec.orig_url || '').trim();
      const mediaU = String(rec.media_url || '').trim();
      const author = String(rec.author || '').trim();
      const fname = String(rec.filename || '').trim() || `ai_${rec.id}.jpg`;
      const srcU = String(rec.source_url || '').trim();
      const presetFolder = helpers.presetFolderMap.get(pid) || pname;

      const localFile = helpers.findLocalFile({
        dir: resolvedDir,
        filename: fname,
        author,
        presetFolder,
        xPairKey: pk,
        xTweetId: tid,
      });

      const isTgRec = pk.startsWith('tg:') || origU.startsWith('tg://');
      let tgCid = '';
      let tgMid = 0;
      if (isTgRec) {
        const mUri = origU.match(/^tg:\/\/(-?\d+)\/(\d+)$/);
        if (mUri) {
          tgCid = mUri[1];
          tgMid = Number(mUri[2]);
        } else {
          const mPk = pk.match(/^tg:(-?\d+)_(\d+)$/);
          if (mPk) {
            tgCid = mPk[1];
            tgMid = Number(mPk[2]);
          }
        }
      }

      const mediaKey = isTgRec
        ? pk || (tgCid && tgMid ? `tg:${tgCid}_${tgMid}` : `rec:${rec.id}`)
        : pk
          ? pk.startsWith('x:')
            ? pk
            : `x:${pk}`
          : `rec:${rec.id}`;
      const itemObj: TgDeliveryItem = {
        mediaKey,
        platform: isTgRec ? 'telegram' : 'x',
        presetId: pid,
        presetName: pname,
        localPath: localFile,
        sourceUrl: srcU,
        author,
        sourceChatId: isTgRec ? tgCid : '',
        tgMsgId: isTgRec ? tgMid : 0,
        allowDeleteLocal: false,
        lazyFileLoader: async () => {
          if (isTgRec && tgCid && tgMid > 0) {
            const dl = await downloadTgMessageOrigBytes(tgCid, tgMid);
            const realExt = detectImageExtFromBuffer(dl.bytes, dl.ext);
            const stem = path.basename(sanitizeFilenamePart(fname), path.extname(fname)) || `tg_${rec.id}`;
            const outP = path.join(tmpDir, `${rec.id}_${stem}.${realExt}`);
            fs.writeFileSync(outP, dl.bytes);
            return outP;
          }
          const dlUrls = [origU, mediaU].filter((u) => /^https?:\/\//i.test(u));
          if (dlUrls.length === 0) {
            throw new Error('本地文件已移除且无可用原图链接');
          }
          const dl = await helpers.downloadRemoteUrl(dlUrls);
          const stem = path.basename(sanitizeFilenamePart(fname), path.extname(fname)) || `x_${rec.id}`;
          const outP = path.join(tmpDir, `${rec.id}_${stem}.${dl.ext}`);
          fs.writeFileSync(outP, dl.bytes);
          return outP;
        },
      };

      const bKey = effOpts.targetMode === 'existing' ? '__existing__' : pid;
      let bucket = buckets.get(bKey);
      if (!bucket) {
        bucket = { presetId: pid, presetName: pname, items: [] };
        buckets.set(bKey, bucket);
      }
      bucket.items.push(itemObj);
    }

    const targetsOut: Array<Record<string, unknown>> = [];
    const failedRecords: Array<{ key?: string; error: string }> = [];
    let totalSent = 0;
    let totalSkipped = 0;
    let totalFailed = 0;

    for (const bucket of buckets.values()) {
      try {
        const targetInfo = await ensureAiTgTargetEntity(client, bucket.presetId, bucket.presetName, effOpts);
        const res = await deliverAiItemsToTg(client, bucket.items, targetInfo, effOpts);
        totalSent += res.sent;
        totalSkipped += res.skippedDup;
        totalFailed += res.failed;
        for (const fi of res.failedItems || []) {
          failedRecords.push({ key: fi.media_key, error: fi.error });
        }
        targetsOut.push({
          chat_id: targetInfo.chatId,
          title: targetInfo.title,
          created: targetInfo.created,
          preset_id: bucket.presetId,
          preset_name: bucket.presetName,
          ...res,
        });
      } catch (bucketErr) {
        const errTxt = bucketErr instanceof Error ? bucketErr.message : String(bucketErr);
        for (const it of bucket.items) {
          failedRecords.push({ key: it.mediaKey, error: errTxt });
        }
        totalFailed += bucket.items.length;
        if (buckets.size === 1) {
          throw bucketErr;
        }
      }
    }

    return {
      ok: true,
      sentCount: totalSent,
      skippedDupCount: totalSkipped,
      failedCount: totalFailed,
      targets: targetsOut,
      failed: failedRecords,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export async function recallTgMessagesForCleanup(
  targets: TgRecallTargetGroup[],
): Promise<{
  attempted: number;
  deleted: number;
  failedChats: number;
  skippedOffline: boolean;
}> {
  const cleanTargets = Array.isArray(targets) ? targets : [];
  if (cleanTargets.length === 0) {
    return { attempted: 0, deleted: 0, failedChats: 0, skippedOffline: false };
  }
  if (tgState.stage !== 'authorized' || !tgState.client) {
    try {
      await tryAutoRestoreTgIfIdle();
    } catch {
      // ignore
    }
  }
  if (tgState.stage !== 'authorized' || !tgState.client) {
    return { attempted: 0, deleted: 0, failedChats: 0, skippedOffline: true };
  }

  let client: TelegramClient;
  try {
    client = await ensureTgConnected();
  } catch {
    return { attempted: 0, deleted: 0, failedChats: cleanTargets.length, skippedOffline: true };
  }

  let attempted = 0;
  let deleted = 0;
  let failedChats = 0;

  for (const item of cleanTargets) {
    const cid = String(item?.targetChatId || '').trim();
    const rawIds = Array.isArray(item?.msgIds) ? item.msgIds : [];
    const msgIds = Array.from(
      new Set(
        rawIds
          .map((x) => Math.floor(Number(x)))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    );
    if (!cid || msgIds.length === 0) continue;

    attempted += msgIds.length;
    try {
      let ent: Api.TypeEntityLike;
      if (cid === 'me') {
        ent = 'me';
      } else {
        const cached = tgEntityMap.get(cid);
        if (cached && !isMinEntity(cached)) {
          ent = cached;
        } else {
          const resolved = await resolveTgPeerEntity(cid, client, true);
          if (!resolved) {
            failedChats += 1;
            continue;
          }
          ent = resolved;
        }
      }
      for (let idx = 0; idx < msgIds.length; idx += 100) {
        const chunk = msgIds.slice(idx, idx + 100);
        try {
          await client.deleteMessages(ent, chunk, { revoke: true });
          deleted += chunk.length;
        } catch {
          for (const singleId of chunk) {
            try {
              await client.deleteMessages(ent, [singleId], { revoke: true });
              deleted += 1;
            } catch {
              // ignore already deleted / unrevocable single message
            }
          }
        }
      }
    } catch {
      failedChats += 1;
    }
  }

  return {
    attempted,
    deleted,
    failedChats,
    skippedOffline: false,
  };
}
