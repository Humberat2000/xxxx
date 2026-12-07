import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { Api, TelegramClient, extensions, sessions, utils } from 'telegram';
import {
  evalBooleanQueryAst,
  extractTgSearchQueries,
  parseBooleanQueryAst,
  splitQueryTermsPreserveQuotes,
  type BooleanQueryNode,
} from './boolean_query.ts';
import {
  appendHistoryEntry,
  loadHistoryIndex,
  scanFolderMediaIndex,
} from './history_ledger.ts';
import type { DownloadedFileItem, TaskManager } from './task_manager.ts';

const { StringSession } = sessions;

let activeTgProxyProvider: (() => string) | null = null;
export function configureTgProxyProvider(provider: () => string): void {
  activeTgProxyProvider = provider;
}

export const IS_CLOUD_SANDBOX =
  process.platform !== 'win32' && (fs.existsSync('/.aistudio') || Boolean(process.env.K_SERVICE));
export const SANDBOX_DOWNLOADS_ROOT = path.resolve(os.tmpdir(), 'gdl-downloads');
const TG_SESSION_FILE = path.resolve(process.cwd(), 'tg_session.json');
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
  filename_template?: string;
  tg_filename_template?: string;
  simulate?: boolean;
  retry_targets?: TgRetryTarget[];
  message_ids?: number[];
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

export function getTgStatus() {
  return {
    ok: true,
    stage: tgState.stage,
    isAuthorized: tgState.stage === 'authorized',
    apiIdConfigured: Boolean(tgState.apiId && tgState.apiHash),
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

function buildTgClientOptions(): {
  connectionRetries: number;
  useWSS: boolean;
  proxy?: { ip: string; port: number; socksType: 4 | 5; timeout?: number; username?: string; password?: string };
  networkSocket?: typeof extensions.PromisedNetSockets;
} {
  const rawProxy = String(activeTgProxyProvider?.() || '').trim();
  if (!rawProxy) {
    return { connectionRetries: 3, useWSS: true };
  }
  try {
    const parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawProxy) ? rawProxy : `http://${rawProxy}`);
    const proto = parsed.protocol.toLowerCase();
    const host = parsed.hostname;
    const port = Number(parsed.port || 0);
    if (!host || !port) {
      return { connectionRetries: 3, useWSS: true };
    }
    if (proto.startsWith('socks')) {
      return {
        connectionRetries: 3,
        useWSS: false,
        proxy: {
          ip: host,
          port,
          socksType: proto.startsWith('socks4') ? 4 : 5,
          timeout: 10,
          username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
          password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        },
      };
    }
    if (proto === 'http:' || proto === 'https:') {
      return {
        connectionRetries: 3,
        useWSS: false,
        networkSocket: buildHttpConnectSocketClass(parsed),
      };
    }
  } catch {
    // fallback cleanly if proxy string is invalid
  }
  return { connectionRetries: 3, useWSS: true };
}

async function createAndConnectClient(apiId: number, apiHash: string, sessionStr = ''): Promise<TelegramClient> {
  const client = new TelegramClient(new StringSession(sessionStr), apiId, apiHash, buildTgClientOptions());
  await client.connect();
  return client;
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
  if (IS_CLOUD_SANDBOX || !tgState.sessionString || !tgState.apiId || !tgState.apiHash) return;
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

export async function restoreTgSessionFromDisk(): Promise<void> {
  if (IS_CLOUD_SANDBOX || !fs.existsSync(TG_SESSION_FILE)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(TG_SESSION_FILE, 'utf-8')) as {
      apiId?: number;
      apiHash?: string;
      phoneNumber?: string;
      sessionString?: string;
    };
    const apiId = Number(parsed.apiId || 0);
    const apiHash = String(parsed.apiHash || '').trim();
    const sessionStr = String(parsed.sessionString || '').trim();
    if (!apiId || !apiHash || !sessionStr) return;
    const client = await createAndConnectClient(apiId, apiHash, sessionStr);
    if (await client.isUserAuthorized()) {
      tgState.client = client;
      tgState.apiId = apiId;
      tgState.apiHash = apiHash;
      tgState.phoneNumber = String(parsed.phoneNumber || '').trim();
      await finalizeAuthorizedSession(client);
    } else {
      await client.disconnect();
    }
  } catch {
    // ignore corrupt/expired saved session
  }
}

async function finalizeAuthorizedSession(client: TelegramClient): Promise<{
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
  persistTgSession();
  const dialogs = await refreshTgDialogs();
  return { user: tgState.user, dialogs, folders: tgState.folders };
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
  tgEntityMap.clear();
  if (!IS_CLOUD_SANDBOX && fs.existsSync(TG_SESSION_FILE)) {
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

export async function refreshTgDialogs(): Promise<TgDialogItem[]> {
  if (!tgState.client || tgState.stage !== 'authorized') {
    throw new Error('请先完成 Telegram 手机号登录');
  }
  if (!tgState.client.connected) {
    await tgState.client.connect();
  }
  const rawDialogs = await tgState.client.getDialogs({ limit: 500 });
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
  tgEntityMap.clear();
  for (const dialog of rawDialogs) {
    if (!dialog.isGroup && !dialog.isChannel) continue;
    const idStr = String(dialog.id ?? '');
    const entity = dialog.entity as { username?: string; megagroup?: boolean; broadcast?: boolean } | undefined;
    if (dialog.entity && idStr) {
      tgEntityMap.set(idStr, dialog.entity);
    }
    let type: TgDialogItem['type'] = 'group';
    if (dialog.isChannel) {
      type = entity?.megagroup ? 'supergroup' : 'channel';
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
  tgState.dialogs = list;

  // Fetch Telegram chat folders (DialogFilters)
  const folders: TgDialogFolder[] = [];
  try {
    const res = await tgState.client.invoke(new Api.messages.GetDialogFilters());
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

function runSandboxTgTask(
  taskManager: TaskManager,
  payload: TgRunPayload,
  targetLabel: string,
  tags: string[],
  tagLogic: 'and' | 'or',
  mediaType: 'all' | 'photos' | 'videos',
  displayDir: string,
) {
  const folderMode = payload.folder_mode === 'chat' || payload.folder_mode === 'author' ? 'chat' : 'flat';
  const captionMode = payload.caption_mode || 'txt';
  const tpl = (payload.filename_template || payload.tg_filename_template || '').trim() || '{msg_id}_{num}.{extension}';
  const tagText = tags.length ? tags.join(tagLogic === 'or' ? ' OR ' : ' ') : '全部内容';
  const mediaLabel = mediaType === 'photos' ? '仅照片' : mediaType === 'videos' ? '仅视频' : '照片 + 视频';

  const rawLimit = payload.message_limit ?? payload.limit ?? 200;
  const limitArg = rawLimit === 0 ? 'all' : String(rawLimit);
  const headerCmd = `telegram-dl --target "${targetLabel}" --media ${mediaType} --tags "${tagText}" --limit ${limitArg} --simulate`;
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
  }> = [
    {
      delayMs: 120,
      text: '[沙箱预览模式] 当前未登录 Telegram 账号，正在演练群组筛选与归档规则（不连接真实会话）。',
      level: 'info',
    },
    {
      delayMs: 280,
      text: `筛选规则: 目标=${targetLabel} | 标签=${tagText} | 媒体=${mediaLabel} | 目录=${folderMode === 'chat' ? '按群组建目录' : '平铺'} | 文案=${captionMode}`,
      level: 'info',
    },
  ];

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

  const rawLimitVal = payload.message_limit !== undefined ? payload.message_limit : payload.limit;
  const limitRaw = rawLimitVal !== undefined ? Number(rawLimitVal) : 200;
  const messageLimit =
    Number.isFinite(limitRaw) && limitRaw === 0
      ? 0
      : Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(Math.floor(limitRaw), 50000)
        : 200;
  const iterLimit = messageLimit === 0 ? undefined : messageLimit;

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

  if (tgState.stage !== 'authorized' || !tgState.client) {
    if (!simulate) {
      throw new Error('尚未登录 Telegram 账号：请点击上方「手机号登录」授权后再下载，或先点「试运行预览」体验。');
    }
    runSandboxTgTask(taskManager, payload, targetLabel, tags, tagLogic, mediaType, displayDir);
    return {
      ok: true,
      task_type: 'simulate',
      command: `telegram-dl --target "${targetLabel}" --simulate`,
    };
  }

  const client = tgState.client;
  const headerCmd = `telegram-dl --target "${targetLabel}" --media ${mediaType} --tags "${rawTagsInput || 'ALL'}" --limit ${messageLimit === 0 ? 'all' : messageLimit}${simulate ? ' --simulate' : ''}`;

  taskManager.startAsyncTask(
    simulate ? 'simulate' : 'download',
    'telegram',
    headerCmd,
    async ({ signal, log, addArtifact }) => {
      if (!client.connected) {
        log('正在恢复 Telegram 安全连接...');
        await client.connect();
      }

      let tlFilter: Api.TypeMessagesFilter = new Api.InputMessagesFilterPhotoVideo();
      if (mediaType === 'photos') tlFilter = new Api.InputMessagesFilterPhotos();
      else if (mediaType === 'videos') tlFilter = new Api.InputMessagesFilterVideo();

      const limitDesc = messageLimit === 0 ? '不限数量' : `最多获取 ${messageLimit} 条`;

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
            const entity = tgEntityMap.get(cid) || (await client.getEntity(/^-?\d+$/.test(cid) ? Number(cid) : cid));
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
          const globalAlbumAnchors: Array<{ entity: Api.TypeEntityLike; chatIdStr: string; id: number; gidKey: string; chatTitle: string; chatUsername: string }> = [];

          for (const q of searchQueries) {
            if (signal.aborted) break;
            let qCount = 0;
            for await (const msg of client.iterMessages(undefined, { search: q, limit: iterLimit, filter: tlFilter })) {
              if (signal.aborted) break;
              const mts = Number(msg.date || 0);
              if (untilSec && mts && mts > untilSec) continue;
              if (sinceSec && mts && mts < sinceSec) break;
              if (!msg.isGroup && !msg.isChannel) continue;
              const isChannelBroadcast = Boolean(msg.isChannel && !msg.isGroup);
              if (typeFilter === 'group' && isChannelBroadcast) continue;
              if (typeFilter === 'channel' && !isChannelBroadcast) continue;

              const msgChat = msg.chat as { id?: unknown; title?: string; username?: string } | undefined;
              const chatIdStr = msg.chatId ? String(msg.chatId) : String(msgChat?.id ?? '');
              if (!chatIdStr) continue;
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
                const peerEntity = msg.inputChat || tgEntityMap.get(chatIdStr);
                if (peerEntity) {
                  globalAlbumAnchors.push({ entity: peerEntity, chatIdStr, id: idNum, gidKey, chatTitle, chatUsername });
                }
              }
              if (messageLimit > 0 && qCount >= messageLimit) break;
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
              for (let offset = 0; offset < idsArr.length; offset += 100) {
                if (signal.aborted) break;
                try {
                  const siblings = await client.getMessages(ref.entity, { ids: idsArr.slice(offset, offset + 100) });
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
            if (messageLimit > 0 && collectedMap.size >= messageLimit) break;
            const remaining = messageLimit > 0 ? messageLimit - collectedMap.size : undefined;
            const remainingDialogs = Math.max(1, targetDialogIds.length - idx);
            const perDialogQuota =
              remaining !== undefined ? Math.max(1, Math.ceil(remaining / remainingDialogs)) : undefined;
            const dlg = tgState.dialogs.find((d) => d.id === dId);
            const entity = tgEntityMap.get(dId) || (await client.getEntity(/^-?\d+$/.test(dId) ? Number(dId) : dId));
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
          if (messageLimit > 0 && collectedMap.size >= messageLimit) break;
          const remaining = messageLimit > 0 ? messageLimit - collectedMap.size : undefined;
          const remainingDialogs = Math.max(1, targetDialogIds.length - idx);
          const perDialogQuota =
            remaining !== undefined ? Math.max(1, Math.ceil(remaining / remainingDialogs)) : undefined;
          const dlg = tgState.dialogs.find((d) => d.id === dId);
          try {
            const entity = tgEntityMap.get(dId) || (await client.getEntity(/^-?\d+$/.test(dId) ? Number(dId) : dId));
            await expandAndRecordForEntity(entity, dId, dlg?.title || dId, dlg?.username || '', perDialogQuota);
          } catch (chatErr) {
            log(`[警告] 读取群组「${dlg?.title || dId}」失败: ${chatErr instanceof Error ? chatErr.message : String(chatErr)}`, 'warn');
          }
        }
      } else {
        log(`正在定位目标对话: ${targetLabel} ...`);
        const cachedEntity = sourceMode === 'dialog' ? tgEntityMap.get(String(targetQuery)) : undefined;
        const entity =
          cachedEntity ||
          (await client.getEntity(
            sourceMode === 'dialog' && /^-?\d+$/.test(String(targetQuery))
              ? Number(targetQuery)
              : targetQuery,
          ));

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
          await expandAndRecordForEntity(entity, chatIdStr, chatTitle, chatUsername, iterLimit);
        }
      }

      const scannedItems = [...collectedMap.values()].sort((a, b) => Number(b.msg.date || 0) - Number(a.msg.date || 0) || Number(b.msg.id) - Number(a.msg.id));
      const scannedCount = scannedItems.length;
      if (!signal.aborted && tags.length > 0 && linkMsgId === undefined && retryTargets.length === 0) {
        log(`服务端直搜完成，共命中 ${scannedCount} 条候选媒体消息。`, 'info');
      }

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

      const isSingleTargeted = retryTargets.length > 0 || linkMsgId !== undefined;
      let savedCount = 0;
      for (const item of scannedItems) {
        if (signal.aborted) break;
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
            ? `任务结束，共处理 ${scannedCount} 条媒体消息，成功保存 ${savedCount} 个文件（可在第 2 步点「查看已下文件」下载到本地）。`
            : `任务结束，共检查 ${scannedCount} 条媒体消息。`,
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
