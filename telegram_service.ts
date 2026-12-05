import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Api, TelegramClient, sessions, utils } from 'telegram';
import {
  appendHistoryEntry,
  loadHistoryIndex,
  scanFolderMediaIndex,
} from './history_ledger.ts';
import type { DownloadedFileItem, TaskManager } from './task_manager.ts';

const { StringSession } = sessions;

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

export interface TgRunPayload {
  source_mode?: 'dialog' | 'link';
  dialog_scope?: 'single' | 'all_chats' | 'folder';
  dialog_id?: string;
  dialog_title?: string;
  folder_id?: string;
  folder_title?: string;
  folder_dialog_ids?: string[];
  type_filter?: 'all' | 'group' | 'channel';
  chat_link?: string;
  tags_input?: string;
  tag_logic?: 'and' | 'or';
  media_type?: 'all' | 'photos' | 'videos';
  message_limit?: number;
  output_dir?: string;
  folder_mode?: 'flat' | 'chat';
  caption_mode?: 'none' | 'txt' | 'json';
  use_archive?: boolean;
  skip_existing_by_name?: boolean;
  filename_template?: string;
  simulate?: boolean;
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

export function listDownloadedFiles(customDir?: string): DownloadedFileItem[] {
  const root = customDir && customDir.trim()
    ? resolveConfinedOutputDir(customDir).resolvedDir
    : IS_CLOUD_SANDBOX
      ? SANDBOX_DOWNLOADS_ROOT
      : activeDownloadsRoot;
  if (!fs.existsSync(root)) {
    return [];
  }
  const collected: Array<DownloadedFileItem & { mtimeMs: number }> = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        if (entry.name === 'tg_archive.json' || entry.name === 'archive.sqlite3') continue;
        const stat = fs.statSync(fullPath);
        const relPath = path.relative(root, fullPath).replace(/\\/g, '/');
        const ext = path.extname(entry.name).toLowerCase();
        let kind: DownloadedFileItem['kind'] = 'other';
        if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) kind = 'image';
        else if (['.mp4', '.mov', '.m4v', '.webm'].includes(ext)) kind = 'video';
        else if (ext === '.txt') kind = 'text';
        else if (ext === '.json') kind = 'json';
        collected.push({ name: entry.name, relPath, size: stat.size, kind, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk(root);
  collected.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return collected.slice(0, 300).map(({ mtimeMs: _m, ...rest }) => rest);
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

type TgBooleanNode =
  | { type: 'term'; value: string }
  | { type: 'and' | 'or'; children: TgBooleanNode[] };

function tokenizeTgBooleanQuery(rawInput: string | undefined): Array<{ kind: 'LPAREN' | 'RPAREN' | 'OR' | 'AND' | 'TERM'; value: string }> {
  const s = (rawInput || '').trim();
  if (!s) return [];
  const tokens: Array<{ kind: 'LPAREN' | 'RPAREN' | 'OR' | 'AND' | 'TERM'; value: string }> = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (/\s/.test(ch) || ch === ',' || ch === '，') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', value: '(' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', value: ')' });
      i += 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && s[j] !== '"') j += 1;
      const val = s.slice(i + 1, j).trim();
      if (val) tokens.push({ kind: 'TERM', value: val });
      i = j < n ? j + 1 : n;
      continue;
    }
    let j = i;
    while (
      j < n &&
      !/\s/.test(s[j]) &&
      s[j] !== ',' &&
      s[j] !== '，' &&
      s[j] !== '(' &&
      s[j] !== ')' &&
      s[j] !== '"' &&
      !(j > i && s[j] === '#')
    ) {
      j += 1;
    }
    const word = s.slice(i, j).trim();
    if (word) {
      const up = word.toUpperCase();
      if (up === 'OR') tokens.push({ kind: 'OR', value: 'OR' });
      else if (up === 'AND') tokens.push({ kind: 'AND', value: 'AND' });
      else tokens.push({ kind: 'TERM', value: word });
    }
    i = j;
  }
  return tokens;
}

function parseTgBooleanAst(rawInput: string | undefined, defaultLogic: 'and' | 'or' = 'and'): TgBooleanNode | null {
  const tokens = tokenizeTgBooleanQuery(rawInput);
  if (!tokens.length) return null;
  const hasExplicitOr = tokens.some((t) => t.kind === 'OR');
  const lparenCount = tokens.filter((t) => t.kind === 'LPAREN').length;
  const implicitOp: 'and' | 'or' = defaultLogic === 'or' && !hasExplicitOr && lparenCount <= 1 ? 'or' : 'and';
  let pos = 0;

  const makeGroup = (kind: 'and' | 'or', items: Array<TgBooleanNode | null>): TgBooleanNode | null => {
    const flat: TgBooleanNode[] = [];
    for (const it of items) {
      if (!it) continue;
      if (it.type === kind) flat.push(...it.children);
      else flat.push(it);
    }
    if (!flat.length) return null;
    if (flat.length === 1) return flat[0];
    return { type: kind, children: flat };
  };

  const parsePrimary = (): TgBooleanNode | null => {
    if (pos >= tokens.length) return null;
    const tok = tokens[pos];
    if (tok.kind === 'LPAREN') {
      pos += 1;
      const inner = parseOr();
      if (pos < tokens.length && tokens[pos].kind === 'RPAREN') pos += 1;
      return inner;
    }
    if (tok.kind === 'TERM') {
      pos += 1;
      return { type: 'term', value: tok.value };
    }
    if (tok.kind === 'RPAREN') return null;
    pos += 1;
    return null;
  };

  const parseAnd = (): TgBooleanNode | null => {
    const items: Array<TgBooleanNode | null> = [];
    let explicitAnd = false;
    items.push(parsePrimary());
    while (pos < tokens.length) {
      const k = tokens[pos].kind;
      if (k === 'OR' || k === 'RPAREN') break;
      if (k === 'AND') {
        explicitAnd = true;
        pos += 1;
        items.push(parsePrimary());
        continue;
      }
      const nxt = parsePrimary();
      if (nxt) items.push(nxt);
      else break;
    }
    return makeGroup(explicitAnd ? 'and' : implicitOp, items);
  };

  const parseOr = (): TgBooleanNode | null => {
    const items: Array<TgBooleanNode | null> = [];
    items.push(parseAnd());
    while (pos < tokens.length && tokens[pos].kind === 'OR') {
      pos += 1;
      items.push(parseAnd());
    }
    return makeGroup('or', items);
  };

  const top: Array<TgBooleanNode | null> = [];
  while (pos < tokens.length) {
    if (tokens[pos].kind === 'RPAREN') {
      pos += 1;
      continue;
    }
    const sub = parseOr();
    if (sub) top.push(sub);
    else pos += 1;
  }
  return makeGroup(implicitOp, top);
}

function extractTgSearchQueries(node: TgBooleanNode | null, maxQueries = 8): string[] {
  if (!node) return [];
  const expand = (cur: TgBooleanNode): string[][] => {
    if (cur.type === 'term') {
      const v = cur.value.trim();
      return v ? [[v]] : [];
    }
    if (cur.type === 'or') {
      const out: string[][] = [];
      for (const ch of cur.children) out.push(...expand(ch));
      return out;
    }
    const childGroups = cur.children.map((ch) => expand(ch)).filter((g) => g.length > 0);
    if (!childGroups.length) return [];
    let acc: string[][] = [[]];
    let overflowed = false;
    for (const cg of childGroups) {
      if (acc.length * cg.length <= maxQueries) {
        const next: string[][] = [];
        for (const a of acc) {
          for (const b of cg) next.push([...a, ...b]);
        }
        acc = next;
      } else {
        overflowed = true;
        break;
      }
    }
    if (overflowed) {
      let best = childGroups[0];
      for (const cg of childGroups) {
        if (cg.length < best.length) best = cg;
      }
      return best.slice(0, maxQueries);
    }
    return acc;
  };

  const rawGroups = expand(node);
  const queries: string[] = [];
  const seen = new Set<string>();
  for (const grp of rawGroups) {
    const parts: string[] = [];
    for (const t of grp) {
      const cleanT = t.trim();
      if (cleanT && !parts.includes(cleanT)) parts.push(cleanT);
    }
    const q = parts.join(' ').trim();
    if (q && !seen.has(q.toLowerCase())) {
      seen.add(q.toLowerCase());
      queries.push(q);
    }
  }
  return queries;
}

function evalTgBooleanAst(text: string, node: TgBooleanNode | null): boolean {
  if (!node) return true;
  const norm = (text || '').toLowerCase();
  if (!norm) return false;
  const walk = (cur: TgBooleanNode): boolean => {
    if (cur.type === 'term') {
      const v = cur.value.toLowerCase();
      return v ? norm.includes(v) : true;
    }
    if (!cur.children.length) return true;
    return cur.type === 'or' ? cur.children.some(walk) : cur.children.every(walk);
  };
  return walk(node);
}

function parseTelegramTags(rawInput: string | undefined): string[] {
  return tokenizeTgBooleanQuery(rawInput)
    .filter((t) => t.kind === 'TERM' && t.value)
    .map((t) => t.value);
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
} {
  const cleaned = (rawLinkOrId || '').trim();
  if (!cleaned) {
    throw new Error('请输入有效的 Telegram 群组/频道链接、@用户名或群组 ID');
  }
  if (/^-?\d+$/.test(cleaned)) {
    return { kind: 'numeric', target: cleaned, displayLabel: `ID ${cleaned}` };
  }
  if (cleaned.startsWith('@') && cleaned.length > 1) {
    const uname = cleaned.slice(1).split(/[/?#]/)[0];
    return { kind: 'username', target: uname, displayLabel: `@${uname}` };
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
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    throw new Error('链接中缺少群组或频道标识');
  }
  if (parts[0].startsWith('+') || parts[0] === 'joinchat') {
    return {
      kind: 'invite_unsupported',
      target: cleaned,
      displayLabel: cleaned,
    };
  }
  if (parts[0] === 'c' && parts[1] && /^\d+$/.test(parts[1])) {
    const channelNumeric = `-100${parts[1]}`;
    return { kind: 'numeric', target: channelNumeric, displayLabel: `私密群/频道 ${channelNumeric}` };
  }
  return {
    kind: 'username',
    target: parts[0],
    displayLabel: `@${parts[0]}`,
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
    if (isVideoAttr || mime.startsWith('video/')) {
      const extFromMime = mime.split('/')[1]?.split(';')[0] || 'mp4';
      const safeExt = extFromMime === 'quicktime' ? 'mov' : extFromMime.replace(/[^a-z0-9]/g, '') || 'mp4';
      return { kind: 'video', ext: safeExt };
    }
    if (mime.startsWith('image/')) {
      const extFromMime = mime.split('/')[1]?.split(';')[0] || 'jpg';
      const safeExt = extFromMime === 'jpeg' ? 'jpg' : extFromMime.replace(/[^a-z0-9]/g, '') || 'jpg';
      return { kind: 'photo', ext: safeExt };
    }
  }
  return { kind: null, ext: '' };
}

function buildTgFilename(
  template: string,
  msgId: number,
  num: number,
  ext: string,
  chatLabel: string,
  senderLabel: string,
  unixTs: number,
): string {
  const tpl = (template || '{msg_id}_{num}.{extension}').trim() || '{msg_id}_{num}.{extension}';
  const d = unixTs ? new Date(unixTs * 1000) : new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const replaced = tpl
    .replace(/\{msg_id\}/g, String(msgId))
    .replace(/\{tweet_id\}/g, String(msgId))
    .replace(/\{num\}/g, String(num))
    .replace(/\{extension\}/g, ext)
    .replace(/\{chat\[title\]\}/g, sanitizeFilenamePart(chatLabel))
    .replace(/\{chat\}/g, sanitizeFilenamePart(chatLabel))
    .replace(/\{sender\}/g, sanitizeFilenamePart(senderLabel))
    .replace(/\{author\[name\]\}/g, sanitizeFilenamePart(senderLabel))
    .replace(/\{date:[^}]+\}/g, ymd);

  let safeName = sanitizeFilenamePart(replaced);
  if (ext && !path.extname(safeName)) {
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

async function createAndConnectClient(apiId: number, apiHash: string, sessionStr = ''): Promise<TelegramClient> {
  const client = new TelegramClient(new StringSession(sessionStr), apiId, apiHash, {
    connectionRetries: 3,
    useWSS: true,
  });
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
  const folderMode = payload.folder_mode || 'flat';
  const captionMode = payload.caption_mode || 'txt';
  const tpl = payload.filename_template?.trim() || '{msg_id}_{num}.{extension}';
  const tagText = tags.length ? tags.join(tagLogic === 'or' ? ' OR ' : ' ') : '全部内容';
  const mediaLabel = mediaType === 'photos' ? '仅照片' : mediaType === 'videos' ? '仅视频' : '照片 + 视频';

  const limitArg = payload.message_limit === 0 ? 'all' : String(payload.message_limit || 200);
  const headerCmd = `telegram-dl --target "${targetLabel}" --media ${mediaType} --tags "${tagText}" --limit ${limitArg} --simulate`;
  const sampleMsgs = [
    { id: 4821, ext: mediaType === 'videos' ? 'mp4' : 'jpg', type: mediaType === 'videos' ? '视频' : '照片' },
    { id: 4819, ext: mediaType === 'photos' ? 'jpg' : 'mp4', type: mediaType === 'photos' ? '照片' : '视频' },
    { id: 4812, ext: mediaType === 'videos' ? 'mp4' : 'jpg', type: mediaType === 'videos' ? '视频' : '照片' },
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
    const fileName = buildTgFilename(tpl, m.id, 1, m.ext, targetLabel, 'group_member', 1764840000);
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
  const dialogScope: 'single' | 'all_chats' | 'folder' =
    sourceMode === 'link'
      ? 'single'
      : payload.dialog_scope === 'all_chats' || rawDialogId === '__ALL__'
        ? 'all_chats'
        : payload.dialog_scope === 'folder' || rawDialogId.startsWith('__FOLDER__:')
          ? 'folder'
          : 'single';
  const typeFilter: 'all' | 'group' | 'channel' =
    payload.type_filter === 'group' || payload.type_filter === 'channel' ? payload.type_filter : 'all';

  const rawTagsInput = (payload.tags_input || '').trim();
  const tags = parseTelegramTags(rawTagsInput);
  const tagLogic: 'and' | 'or' = payload.tag_logic === 'or' ? 'or' : 'and';
  const tagAst = parseTgBooleanAst(rawTagsInput, tagLogic);
  const tgSearchQueries = tagAst ? extractTgSearchQueries(tagAst) : [];
  const mediaType: 'all' | 'photos' | 'videos' =
    payload.media_type === 'photos' || payload.media_type === 'videos' ? payload.media_type : 'all';
  const limitRaw = payload.message_limit !== undefined ? Number(payload.message_limit) : 200;
  const messageLimit =
    Number.isFinite(limitRaw) && limitRaw === 0
      ? 0
      : Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(Math.floor(limitRaw), 50000)
        : 200;
  const iterLimit = messageLimit === 0 ? undefined : messageLimit;
  const simulate = Boolean(payload.simulate);
  const folderMode: 'flat' | 'chat' = payload.folder_mode === 'chat' ? 'chat' : 'flat';
  const captionMode: 'none' | 'txt' | 'json' =
    payload.caption_mode === 'none' || payload.caption_mode === 'json' ? payload.caption_mode : 'txt';
  const useArchive = payload.use_archive ?? true;
  const skipExistingByName = payload.skip_existing_by_name ?? true;
  const filenameTemplate = payload.filename_template?.trim() || '{msg_id}_{num}.{extension}';

  let targetQuery: string | number = '';
  let targetLabel = '';
  let targetDialogIds: string[] = [];

  if (sourceMode === 'dialog') {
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
        throw new Error('请先登录 Telegram 并选择「全部已加群组」或文件夹中的具体群组/频道');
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
    targetLabel = parsed.displayLabel;
  }

  const { resolvedDir, displayDir } = resolveConfinedOutputDir(payload.output_dir);

  // If not authorized: allow sandbox dry-run preview when simulate=true, block real download with actionable guidance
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

      if (sourceMode === 'dialog' && dialogScope === 'all_chats') {
        if (tags.length > 0) {
          const searchQueries = tgSearchQueries.length ? tgSearchQueries : (tagLogic === 'or' && tags.length > 1 ? tags : [tags.join(' ')]);
          log(`正在通过 Telegram「我的聊天」全局检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}）...`);
          const globalAlbumAnchors: Array<{ entity: Api.TypeEntityLike; chatIdStr: string; id: number; gidKey: string; chatTitle: string; chatUsername: string }> = [];

          for (const q of searchQueries) {
            if (signal.aborted) break;
            let qCount = 0;
            for await (const msg of client.iterMessages(undefined, { search: q, limit: iterLimit, filter: tlFilter })) {
              if (signal.aborted) break;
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

          // Expand albums grouped by chat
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
          for (const dId of targetDialogIds) {
            if (signal.aborted) break;
            if (messageLimit > 0 && collectedMap.size >= messageLimit) break;
            const remaining = messageLimit > 0 ? messageLimit - collectedMap.size : undefined;
            const dlg = tgState.dialogs.find((d) => d.id === dId);
            const entity = tgEntityMap.get(dId) || (await client.getEntity(/^-?\d+$/.test(dId) ? Number(dId) : dId));
            await expandAndRecordForEntity(
              entity,
              dId,
              dlg?.title || dId,
              dlg?.username || '',
              remaining,
            );
          }
        }
      } else if (sourceMode === 'dialog' && dialogScope === 'folder') {
        log(`正在检索${targetLabel}内的 ${targetDialogIds.length} 个群组/频道（${limitDesc}）...`);
        for (const dId of targetDialogIds) {
          if (signal.aborted) break;
          if (messageLimit > 0 && collectedMap.size >= messageLimit) break;
          const remaining = messageLimit > 0 ? messageLimit - collectedMap.size : undefined;
          const dlg = tgState.dialogs.find((d) => d.id === dId);
          try {
            const entity = tgEntityMap.get(dId) || (await client.getEntity(/^-?\d+$/.test(dId) ? Number(dId) : dId));
            await expandAndRecordForEntity(entity, dId, dlg?.title || dId, dlg?.username || '', remaining);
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
        const chatIdStr = String(entityObj.id ?? targetQuery);
        const chatTitle = String(entityObj.title || entityObj.username || targetLabel);
        const chatUsername = String(entityObj.username || '');

        if (tags.length > 0) {
          log(`正在通过 Telegram「看此聊天」服务端检索「${rawTagsInput || tags.join(tagLogic === 'or' ? ' OR ' : ' ')}」（${limitDesc}）...`);
        } else {
          log(`开始拉取群组「${chatTitle}」最新媒体消息（${limitDesc}）...`);
        }
        await expandAndRecordForEntity(entity, chatIdStr, chatTitle, chatUsername, iterLimit);
      }

      const scannedItems = [...collectedMap.values()].sort((a, b) => Number(b.msg.date || 0) - Number(a.msg.date || 0) || Number(b.msg.id) - Number(a.msg.id));
      const scannedCount = scannedItems.length;
      if (!signal.aborted && tags.length > 0) {
        log(`服务端直搜完成，共命中 ${scannedCount} 条候选媒体消息。`, 'info');
      }

      const archiveCache = new Map<string, { filePath: string; keys: Set<string> }>();
      const stemsCache = new Map<string, Set<string>>();
      const ensuredDirs = new Set<string>();

      const globalHistory = loadHistoryIndex();
      const rootFolderMedia = skipExistingByName ? scanFolderMediaIndex(resolvedDir) : null;
      if (useArchive || skipExistingByName) {
        log(
          `已加载全局去重文本（${globalHistory.total} 条记录）${skipExistingByName ? `与保存目录已有媒体（${rootFolderMedia?.count || 0} 个）` : ''}，命中将自动跳过。`,
          'info',
        );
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
      for (const item of scannedItems) {
        if (signal.aborted) break;
        const { msg, chatIdStr, chatTitle, chatUsername } = item;
        const ownText = String(msg.message || '');
        const gidKey = msg.groupedId != null ? `${chatIdStr}_${String(msg.groupedId)}` : '';
        const text = ownText.trim()
          ? ownText
          : gidKey
            ? albumCaptions.get(gidKey) || ''
            : '';
        if (!(tagAst ? evalTgBooleanAst(text, tagAst) : matchesTagFilter(text, tags, tagLogic))) {
          continue;
        }

        const classified = classifyMessageMedia(msg);
        if (!classified.kind) continue;
        if (mediaType === 'photos' && classified.kind !== 'photo') continue;
        if (mediaType === 'videos' && classified.kind !== 'video') continue;

        const { targetSaveDir, archiveCtx, existingStems } = getChatSaveContext(chatTitle);
        const msgId = Number(msg.id);
        const archiveKey = `${chatIdStr}_${msgId}`;
        const msgUrl = buildTgMessageLink(chatUsername, chatIdStr, msgId);
        const checkGlobalHistory = useArchive || skipExistingByName;

        if (checkGlobalHistory && (globalHistory.tgKeys.has(archiveKey) || archiveCtx.keys.has(archiveKey))) {
          log(`# 消息 #${msgId} 命中全局去重文本，跳过 ${msgUrl}`, 'skip', 'skipped');
          continue;
        }

        const senderLabel = msg.senderId ? String(msg.senderId) : chatUsername || chatTitle;
        const fileName = buildTgFilename(
          filenameTemplate,
          msgId,
          1,
          classified.ext,
          chatTitle,
          senderLabel,
          Number(msg.date || 0),
        );
        const fileStem = path.basename(fileName, path.extname(fileName)).toLowerCase();

        if (checkGlobalHistory && globalHistory.stems.has(fileStem)) {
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

        try {
          const buffer = await client.downloadMedia(msg, {});
          if (signal.aborted) break;
          if (!buffer || !(buffer instanceof Buffer)) {
            log(`[警告] 消息 #${msgId} 未返回有效媒体数据，跳过`, 'warn');
            continue;
          }

          const destPath = path.resolve(targetSaveDir, fileName);
          if (!destPath.startsWith(targetSaveDir + path.sep)) {
            throw new Error('生成文件名超出安全目录边界');
          }
          fs.writeFileSync(destPath, buffer);
          existingStems.add(fileStem);

          const artifactRoot = IS_CLOUD_SANDBOX ? SANDBOX_DOWNLOADS_ROOT : activeDownloadsRoot;
          const relPath = path.relative(artifactRoot, destPath).replace(/\\/g, '/');
          addArtifact({
            name: fileName,
            relPath,
            size: buffer.length,
            kind: classified.kind === 'photo' ? 'image' : 'video',
          });

          if (captionMode === 'txt') {
            const txtName = `${fileStem}.txt`;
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
            const jsonName = `${fileStem}.json`;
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
          log(`[错误] 下载消息 #${msgId} 失败: ${msgErr}`, 'error', 'errors');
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
