import express, { type Request, type Response } from 'express';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { formatTimeNow, TaskManager, type LogEntry, type TaskStats } from './task_manager.ts';
import {
  deleteCustomLexiconEntry,
  deleteHistoryEntry,
  getCustomLexiconForSource,
  getHistoryFilePath,
  getTaskLogsDb,
  listCustomLexiconEntries,
  listHistoryEntries,
  listTaskRuns,
  loadHistoryIndex,
  recordXDownloadLine,
  scanFolderMediaIndex,
  upsertCustomLexiconEntry,
} from './history_ledger.ts';
import {
  getTgDialogsCached,
  getTgFoldersCached,
  getTgStatus,
  IS_CLOUD_SANDBOX,
  listDownloadedFiles,
  logoutTg,
  refreshTgDialogs,
  resolveConfinedFilePath,
  resolveConfinedOutputDir,
  restoreTgSessionFromDisk,
  sendTgLoginCode,
  startTelegramTask,
  type TgRunPayload,
  verifyTgLoginCode,
  verifyTgPassword,
} from './telegram_service.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DEFAULT_SIZES = ['orig', '4096x4096', 'large', 'medium'];

interface UserSettings {
  auth_token: string;
  proxy: string;
  proxy_mode: 'auto' | 'manual';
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
  filename_template?: string;
  sync_mtime?: boolean;
  abort_after?: number;
  no_skip?: boolean;
  windows_filenames?: boolean;
  sleep_request?: string;
  sleep?: string;
  rate_limit?: string;
  ratelimit_strategy?: 'wait' | 'abort';
  simulate?: boolean;
}

const SETTINGS_FILE = path.resolve(__dirname, 'user_settings.json');

function loadLocalUserSettings(): UserSettings {
  if (!IS_CLOUD_SANDBOX && fs.existsSync(SETTINGS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8')) as Partial<UserSettings>;
      const rawMode = String(parsed.proxy_mode || '').trim().toLowerCase();
      return {
        auth_token: String(parsed.auth_token || '').trim(),
        proxy: String(parsed.proxy || '').trim(),
        proxy_mode: rawMode === 'manual' ? 'manual' : 'auto',
      };
    } catch {
      // ignore malformed settings file
    }
  }
  return { auth_token: '', proxy: '', proxy_mode: 'auto' };
}

function saveLocalUserSettings(next: UserSettings): void {
  if (IS_CLOUD_SANDBOX) return;
  try {
    const payload: UserSettings = {
      auth_token: String(next.auth_token || '').trim(),
      proxy: String(next.proxy || '').trim(),
      proxy_mode: next.proxy_mode === 'manual' ? 'manual' : 'auto',
    };
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  } catch {
    // ignore write error
  }
}

let userSettings: UserSettings = loadLocalUserSettings();

const proxySyncState = {
  auto_synced: false,
  last_sync_at: '',
  detail: '',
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
  if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(parsed.protocol)) {
    throw new Error('代理仅支持 http / https / socks4 / socks5 协议');
  }
  return normalized;
}

interface SystemProxyProbeResult {
  enabled: boolean;
  proxy: string;
  detail: string;
}

function parseWindowsProxyServer(rawServer: string): string {
  const raw = (rawServer || '').trim();
  if (!raw) return '';
  if (raw.includes('=')) {
    const parts = new Map<string, string>();
    for (const item of raw.split(';')) {
      const eqIdx = item.indexOf('=');
      if (eqIdx === -1) continue;
      const key = item.slice(0, eqIdx).trim().toLowerCase();
      const val = item.slice(eqIdx + 1).trim();
      if (key && val) parts.set(key, val);
    }
    let chosenKey = '';
    let chosenVal = '';
    for (const pref of ['https', 'http', 'socks', 'socks5', 'socks4']) {
      if (parts.has(pref)) {
        chosenKey = pref;
        chosenVal = parts.get(pref) || '';
        break;
      }
    }
    if (!chosenVal && parts.size > 0) {
      const first = parts.entries().next().value as [string, string];
      chosenKey = first[0];
      chosenVal = first[1];
    }
    if (chosenVal) {
      if (!chosenVal.includes('://') && chosenKey.startsWith('socks')) {
        const scheme = chosenKey === 'socks4' ? 'socks4' : 'socks5';
        chosenVal = `${scheme}://${chosenVal}`;
      }
      return normalizeProxyUrl(chosenVal);
    }
  }
  return normalizeProxyUrl(raw);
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
        const normalized = parseWindowsProxyServer(serverMatch[1]);
        if (normalized) {
          result = { enabled: true, proxy: normalized, detail: `已读取 Windows 系统代理: ${normalized}` };
        }
      }
      if (!result) {
        result = { enabled: false, proxy: '', detail: 'Windows 系统代理当前未开启' };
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
        result = { enabled: true, proxy: normalized, detail: `已读取环境代理: ${normalized}` };
      } catch {
        // ignore invalid env proxy
      }
    }
  }

  if (!result) {
    result = {
      enabled: false,
      proxy: '',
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

  if (forceEnableAuto) {
    saveLocalUserSettings(userSettings);
  }
  proxySyncState.auto_synced = false;
  proxySyncState.detail = detected.detail;
  return {
    enabled: false,
    synced: false,
    proxy: userSettings.proxy,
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
  const rawTab = String(payload.search_tab || 'live').trim().toLowerCase();
  const searchTab = rawTab === 'top' || rawTab === 'live' || rawTab === 'media' || rawTab === 'list' ? rawTab : 'live';
  return `https://x.com/search?q=${encodeURIComponent(query)}&f=${searchTab}`;
}

function resolveTargetUrls(payload: RunTaskPayload): string[] {
  if ((payload.mode || 'search') === 'search') {
    return [buildSearchUrl(payload)];
  }
  const cleaned = (payload.urls || []).map((u) => u.trim()).filter(Boolean);
  if (cleaned.length === 0) {
    throw new Error('请至少粘贴一条 X / Twitter 链接');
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

type BooleanQueryNode =
  | { type: 'term'; value: string }
  | { type: 'and' | 'or'; children: BooleanQueryNode[] };

function tokenizeBooleanQuery(rawInput: string | undefined): Array<{ kind: 'LPAREN' | 'RPAREN' | 'OR' | 'AND' | 'TERM'; value: string }> {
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

function parseBooleanQueryAst(rawInput: string | undefined, defaultLogic: 'and' | 'or' = 'and'): BooleanQueryNode | null {
  const tokens = tokenizeBooleanQuery(rawInput);
  if (!tokens.length) return null;
  const hasExplicitOr = tokens.some((t) => t.kind === 'OR');
  const lparenCount = tokens.filter((t) => t.kind === 'LPAREN').length;
  const implicitOp: 'and' | 'or' = defaultLogic === 'or' && !hasExplicitOr && lparenCount <= 1 ? 'or' : 'and';
  let pos = 0;

  const makeGroup = (kind: 'and' | 'or', items: Array<BooleanQueryNode | null>): BooleanQueryNode | null => {
    const flat: BooleanQueryNode[] = [];
    for (const it of items) {
      if (!it) continue;
      if (it.type === kind) flat.push(...it.children);
      else flat.push(it);
    }
    if (!flat.length) return null;
    if (flat.length === 1) return flat[0];
    return { type: kind, children: flat };
  };

  const parsePrimary = (): BooleanQueryNode | null => {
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

  const parseAnd = (): BooleanQueryNode | null => {
    const items: Array<BooleanQueryNode | null> = [];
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

  const parseOr = (): BooleanQueryNode | null => {
    const items: Array<BooleanQueryNode | null> = [];
    items.push(parseAnd());
    while (pos < tokens.length && tokens[pos].kind === 'OR') {
      pos += 1;
      items.push(parseAnd());
    }
    return makeGroup('or', items);
  };

  const top: Array<BooleanQueryNode | null> = [];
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

function compileGalleryDlContentExpr(node: BooleanQueryNode | null): string {
  if (!node) return '';
  if (node.type === 'term') {
    const v = node.value.toLowerCase();
    return v ? `(${JSON.stringify(v)} in (content or '').lower())` : '';
  }
  const parts = node.children.map((c) => compileGalleryDlContentExpr(c)).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return `(${parts.join(node.type === 'or' ? ' or ' : ' and ')})`;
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
      const lkwAst = parseBooleanQueryAst(lkw, /\bOR\b/i.test(lkw) ? 'or' : 'and');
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
  const abortAfter = Number(payload.abort_after || 0);
  if (Number.isInteger(abortAfter) && abortAfter > 0 && abortAfter <= 100000) {
    args.push('-A', String(abortAfter));
  }
  if (payload.no_skip) args.push('--no-skip');
  if (payload.windows_filenames ?? true) args.push('--windows-filenames');
  const minSize = safeSimpleToken(payload.filesize_min, /^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$/);
  const maxSize = safeSimpleToken(payload.filesize_max, /^[0-9]+(?:\.[0-9]+)?[kKmMgGtT]?$/);
  const rangeLimit = safeSimpleToken(payload.range_limit, /^[0-9]+(?:-[0-9]+)?$/);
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

function buildSimulatedSteps(
  payload: RunTaskPayload,
  urls: string[],
  outputDir: string,
  configData: Record<string, unknown>,
  settings: UserSettings,
): Array<{ delayMs: number; text: string; level: LogEntry['level']; statDelta?: keyof TaskStats | 'none' }> {
  const simulate = Boolean(payload.simulate);
  const steps: Array<{ delayMs: number; text: string; level: LogEntry['level']; statDelta?: keyof TaskStats | 'none' }> = [];

  steps.push({
    delayMs: 120,
    text: '[云端沙箱模式] 当前运行在 Node.js 云端容器，已生成等效 gallery-dl 配置并执行任务流演练。',
    level: 'info',
  });

  if (!settings.auth_token) {
    steps.push({
      delayMs: 260,
      text: '[warning] 未配置 X auth_token，真实环境中搜索与年龄限制推文可能被限制。',
      level: 'warn',
    });
  }

  steps.push({
    delayMs: 380,
    text: `已加载 twitter 提取器配置 (${payload.folder_mode === 'author' ? '按作者分目录' : '平铺目录'} · 文案模式: ${payload.caption_mode || 'txt'})`,
    level: 'info',
  });

  const authorHandle = (payload.author || '').trim().replace(/^@+/, '') || 'x_creator';
  const { videosOnly } = resolveEffectiveMediaMode(payload);
  const ext = videosOnly ? 'mp4' : 'jpg';
  const tpl = payload.filename_template?.trim() || '{tweet_id}_{num}.{extension}';

  const sampleIds = ['1897421583019241472', '1897420911243890688', '1897419442018230272'];
  urls.slice(0, 3).forEach((targetUrl, uIdx) => {
    steps.push({
      delayMs: 520 + uIdx * 650,
      text: `正在解析目标: ${targetUrl}`,
      level: 'info',
    });

    const tweetId = sampleIds[uIdx % sampleIds.length];
    const resolvedName = tpl
      .replace(/\{tweet_id\}/g, tweetId)
      .replace(/\{num\}/g, '1')
      .replace(/\{extension\}/g, ext)
      .replace(/\{author\[name\]\}/g, authorHandle)
      .replace(/\{date:[^}]+\}/g, '20261204');

    const fullFilePath =
      payload.folder_mode === 'author'
        ? `${outputDir}/twitter/${authorHandle}/${resolvedName}`
        : `${outputDir}/${resolvedName}`;

    if (simulate) {
      steps.push({
        delayMs: 740 + uIdx * 650,
        text: `# https://x.com/${authorHandle}/status/${tweetId} -> ${fullFilePath}`,
        level: 'simulate',
        statDelta: 'downloaded',
      });
    } else {
      steps.push({
        delayMs: 740 + uIdx * 650,
        text: `${fullFilePath} (来源: https://x.com/${authorHandle}/status/${tweetId})`,
        level: 'success',
        statDelta: 'downloaded',
      });
      if (uIdx === 1 && (payload.use_archive ?? true)) {
        const skippedId = '1897415022310891520';
        steps.push({
          delayMs: 920 + uIdx * 650,
          text: `# ${outputDir}/${skippedId}_1.${ext} (已在本地去重记录中，自动跳过)`,
          level: 'skip',
          statDelta: 'skipped',
        });
      }
    }
  });

  steps.push({
    delayMs: 1100 + Math.min(urls.length, 3) * 650,
    text: `生成配置摘要: ${JSON.stringify(configData).slice(0, 180)}...`,
    level: 'info',
  });

  return steps;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    autoSyncSystemProxy();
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
      res.json({ ok: true, synced: false, detail: '未收到有效 auth_token' });
      return;
    }
    userSettings = { ...userSettings, auth_token: token };
    saveLocalUserSettings(userSettings);
    xBrowserState.token_synced = true;
    xBrowserState.last_sync_at = formatTimeNow();
    res.json({
      ok: true,
      synced: true,
      has_token: true,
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
      try {
        const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
        const { stdout } = await execFileAsync(
          curlBin,
          ['-sS', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code}', '-I', '-m', String(Math.ceil(timeoutMs / 1000)), '--proxy', proxyUrl, '-A', ua, url],
          { timeout: timeoutMs + 2000, maxBuffer: 64 * 1024 },
        );
        const code = parseInt(String(stdout || '').trim(), 10) || 0;
        return {
          reachable: code >= 200 && code < 500,
          status: code,
          latencyMs: Date.now() - started,
          error: code === 0 ? '代理无响应' : '',
        };
      } catch (err) {
        return {
          reachable: false,
          status: 0,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : String(err),
        };
      }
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

  app.post('/api/test-proxy', async (req: Request, res: Response) => {
    try {
      const rawProxy = req.body?.proxy !== undefined ? String(req.body.proxy) : userSettings.proxy;
      const proxyUrl = normalizeProxyUrl(rawProxy);
      const tokenVal = String(req.body?.auth_token !== undefined ? req.body.auth_token : userSettings.auth_token).trim();

      const [xProbe, trProbe] = await Promise.all([
        probeEndpointStatus('https://x.com', proxyUrl, 5500),
        probeEndpointStatus('https://translate.googleapis.com/generate_204', proxyUrl, 5500),
      ]);

      const tokenStatus = !tokenVal
        ? '未填写 auth_token'
        : /^[a-fA-F0-9]{32,64}$/.test(tokenVal)
          ? 'auth_token 格式正常'
          : tokenVal.length >= 20
            ? 'auth_token 已填写'
            : 'auth_token 长度偏短，请确认复制完整';

      const ok = xProbe.reachable || trProbe.reachable;
      const parts: string[] = [];
      parts.push(
        xProbe.reachable
          ? `X 连通正常 (${xProbe.latencyMs}ms)`
          : `X 连接失败 (${xProbe.error || `HTTP ${xProbe.status || '超时'}`})`,
      );
      parts.push(
        trProbe.reachable
          ? `翻译服务正常 (${trProbe.latencyMs}ms)`
          : `翻译服务不可达 (${trProbe.error || `HTTP ${trProbe.status || '超时'}`})`,
      );
      parts.push(tokenStatus);

      res.json({
        ok,
        proxy: proxyUrl,
        x_reachable: xProbe.reachable,
        translate_reachable: trProbe.reachable,
        latency_ms: xProbe.reachable ? xProbe.latencyMs : trProbe.latencyMs,
        token_status: tokenStatus,
        detail: parts.join(' · '),
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/settings', (_req: Request, res: Response) => {
    autoSyncSystemProxy({ forceProbe: true });
    res.json({
      ...userSettings,
      proxy_auto_synced: proxySyncState.auto_synced,
      proxy_last_sync_at: proxySyncState.last_sync_at,
    });
  });

  app.post('/api/settings', (req: Request, res: Response) => {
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

      userSettings = { auth_token: authToken, proxy, proxy_mode: proxyMode };
      saveLocalUserSettings(userSettings);
      if (proxyMode === 'auto') {
        autoSyncSystemProxy({ forceProbe: true });
      } else {
        proxySyncState.auto_synced = false;
      }
      res.json({
        ok: true,
        has_token: Boolean(userSettings.auth_token),
        has_proxy: Boolean(userSettings.proxy),
        proxy: userSettings.proxy,
        proxy_mode: userSettings.proxy_mode,
        proxy_auto_synced: proxySyncState.auto_synced,
      });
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
  const TRANSLATE_LANG_META: Record<TranslateLangCode, { label: string; google: string; mymemory: string }> = {
    zh: { label: '中文', google: 'zh-CN', mymemory: 'zh-CN' },
    en: { label: '英文', google: 'en', mymemory: 'en' },
    ja: { label: '日文', google: 'ja', mymemory: 'ja' },
    ko: { label: '韩文', google: 'ko', mymemory: 'ko' },
  };

  interface LexiconEntry {
    zh: string[];
    en: string[];
    ja: string[];
    ko: string[];
  }

  function getLexiconFilePath(): string {
    return path.join(__dirname, 'translation_lexicon.json');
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
          entries = parsed.filter((x) => x && typeof x === 'object') as LexiconEntry[];
        }
      }
    } catch {
      entries = [];
    }

    for (const entry of entries) {
      for (const lc of TRANSLATE_LANG_ORDER) {
        const list = Array.isArray(entry[lc]) ? entry[lc] : [];
        for (const rawTerm of list) {
          const k = String(rawTerm || '').trim().toLowerCase();
          if (!k) continue;
          if (!exactByLang.has(`${lc}:${k}`)) exactByLang.set(`${lc}:${k}`, entry);
          if (!exactAny.has(k)) exactAny.set(k, entry);
        }
      }
    }
    return { entries, exactByLang, exactAny };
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

  const MT_LITERAL_FIXES: Record<TranslateLangCode, Array<[RegExp, string]>> = {
    en: [
      [/\bblack silk\b/gi, 'black pantyhose'],
      [/\bwhite silk\b/gi, 'white stockings'],
      [/\b(?:meat|flesh)\s*silk\b/gi, 'nude pantyhose'],
      [/\bgray silk\b/gi, 'grey pantyhose'],
      [/\bgrey silk\b/gi, 'grey pantyhose'],
      [/\boriginal flavor\b/gi, 'worn'],
      [/\boriginal taste\b/gi, 'worn'],
      [/\bsweat feet\b/gi, 'sweaty feet'],
      [/\bsmell socks\b/gi, 'sock sniffing'],
      [/\bsmell shoes\b/gi, 'shoe sniffing'],
      [/\bsmell feet\b/gi, 'foot sniffing'],
      [/\bfemale\s*s\b/gi, 'femdom'],
      [/\bmale\s*m\b/gi, 'male sub'],
      [/\bfoot control\b/gi, 'foot fetish'],
      [/\blove feet\b/gi, 'foot fetish'],
    ],
    ja: [
      [/黒シルク/g, '黒スト'],
      [/白シルク/g, '白タイツ'],
      [/肉シルク/g, '肌スト'],
      [/オリジナル味/g, '使用済み'],
      [/元の味/g, '使用済み'],
      [/元の風味/g, '使用済み'],
      [/女性S/g, '女王様'],
      [/男性M/g, 'M男'],
      [/足のコントロール/g, '足フェチ'],
      [/足を愛する/g, '足フェチ'],
    ],
    ko: [
      [/검은\s*실크/g, '검스'],
      [/블랙\s*실크/g, '검스'],
      [/흰\s*실크/g, '흰스'],
      [/화이트\s*실크/g, '흰스'],
      [/살\s*실크/g, '살스'],
      [/원래\s*맛/g, '신던거'],
      [/오리지널\s*맛/g, '신던거'],
      [/여성\s*S/g, '여왕님'],
      [/남성\s*M/g, '마조남'],
    ],
    zh: [],
  };

  function postProcessMtText(text: string, targetLang: TranslateLangCode): string {
    let out = String(text || '').trim();
    if (!out) return '';
    for (const [pattern, replacement] of MT_LITERAL_FIXES[targetLang] || []) {
      out = out.replace(pattern, replacement);
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  function lookupLexiconExact(query: string, sourceLang: TranslateLangCode): LexiconEntry | null {
    const k = query.trim().replace(/^#+/, '').trim().toLowerCase();
    if (!k) return null;
    return LEXICON.exactByLang.get(`${sourceLang}:${k}`) || LEXICON.exactAny.get(k) || null;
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

  async function httpGetJsonWithOptionalProxy(url: string, proxyUrl = '', timeoutMs = 6000): Promise<unknown> {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    if (proxyUrl) {
      const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
      const { stdout } = await execFileAsync(
        curlBin,
        ['-sS', '-m', String(Math.ceil(timeoutMs / 1000)), '--proxy', proxyUrl, '-A', ua, url],
        { timeout: timeoutMs + 2000, maxBuffer: 1024 * 1024 },
      );
      return JSON.parse(stdout);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': ua, Accept: 'application/json, text/plain, */*' },
        signal: ctrl.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function translateSingleTerm(
    query: string,
    sourceLang: TranslateLangCode,
    targetLang: TranslateLangCode,
    proxyUrl: string,
    explicitSource = false,
  ): Promise<{ text: string; provider: string }> {
    const exactHit = lookupLexiconExact(query, sourceLang);
    if (exactHit && Array.isArray(exactHit[targetLang]) && exactHit[targetLang].length > 0) {
      return {
        text: exactHit[targetLang][0],
        provider: 'lexicon',
      };
    }

    const cacheKey = `${query.trim().toLowerCase()}|${sourceLang}|${targetLang}`;
    const cached = translateCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { text: cached.value.text, provider: cached.value.provider };
    }
    if (cached) translateCache.delete(cacheKey);

    const storeCache = (val: { text: string; provider: string }) => {
      if (translateCache.size >= TRANSLATE_CACHE_MAX) {
        const firstKey = translateCache.keys().next().value;
        if (firstKey !== undefined) translateCache.delete(firstKey);
      }
      translateCache.set(cacheKey, {
        value: { text: val.text, alternatives: [], provider: val.provider },
        expiresAt: Date.now() + TRANSLATE_CACHE_TTL_MS,
      });
      return val;
    };

    const tlMeta = TRANSLATE_LANG_META[targetLang];
    const slMeta = TRANSLATE_LANG_META[sourceLang];
    const gSl = explicitSource ? slMeta.google : 'auto';
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gSl)}&tl=${encodeURIComponent(tlMeta.google)}&dt=t&q=${encodeURIComponent(query)}`;

    const candidates = proxyUrl ? [proxyUrl, ''] : [''];
    for (const pxy of candidates) {
      try {
        const data = (await httpGetJsonWithOptionalProxy(gUrl, pxy, 5500)) as unknown[];
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const rawTranslated = (data[0] as unknown[])
            .map((seg) => (Array.isArray(seg) && seg[0] ? String(seg[0]) : ''))
            .join('')
            .trim();
          const translated = postProcessMtText(rawTranslated, targetLang);
          if (translated) return storeCache({ text: translated, provider: 'google' });
        }
      } catch {
        // try next candidate or fallback
      }
    }

    if (slMeta.mymemory !== tlMeta.mymemory) {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(query)}&langpair=${encodeURIComponent(`${slMeta.mymemory}|${tlMeta.mymemory}`)}`;
      for (const pxy of proxyUrl ? ['', proxyUrl] : ['']) {
        try {
          const data = (await httpGetJsonWithOptionalProxy(mmUrl, pxy, 6000)) as {
            responseData?: { translatedText?: string };
          };
          const translated = postProcessMtText(String(data?.responseData?.translatedText || '').trim(), targetLang);
          if (translated && !translated.toUpperCase().includes('MYMEMORY WARNING')) {
            return storeCache({ text: translated, provider: 'mymemory' });
          }
        } catch {
          // ignore
        }
      }
    }

    throw new Error(`无法翻译至${tlMeta.label}，请检查网络连接或代理设置`);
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
    const proxyUrl = userSettings.proxy.trim();

    const primarySourceLang = parsedTerms[0].source_lang;
    const rawTargets = Array.isArray(req.body?.targets) ? req.body.targets : [];
    const filteredTargets: TranslateLangCode[] = [];
    for (const t of rawTargets) {
      const code = String(t || '').trim().toLowerCase() as TranslateLangCode;
      if (TRANSLATE_LANG_ORDER.includes(code) && !filteredTargets.includes(code)) {
        filteredTargets.push(code);
      }
    }
    const targets: TranslateLangCode[] =
      filteredTargets.length > 0 ? filteredTargets : TRANSLATE_LANG_ORDER.filter((l) => l !== primarySourceLang);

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
        const translations = await Promise.all(
          targets.map(async (tl) => {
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
              return {
                lang: tl,
                label: TRANSLATE_LANG_META[tl].label,
                text: primaryText,
                token: kwTok,
                keyword_token: kwTok,
                alternatives: allAlts,
                alternative_tokens: allAlts
                  .map((a) => formatTranslatedToken(a, termInfo.has_hash))
                  .filter(Boolean),
                active_alternatives: customAlts,
                active_alternative_tokens: customAlts
                  .map((a) => formatTranslatedToken(a, termInfo.has_hash))
                  .filter(Boolean),
                provider: 'custom',
                ok: true,
              };
            }

            if (tl === termInfo.source_lang) {
              const primaryText = termInfo.clean_query;
              const primaryNorm = primaryText.replace(/^#+/, '').toLowerCase();
              const builtInExtras = builtInList.filter(
                (x) => x.replace(/^#+/, '').toLowerCase() !== primaryNorm,
              );
              const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
              return {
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
              };
            }

            if (builtInList.length > 0) {
              const primaryText = builtInList[0];
              const builtInExtras = builtInList.slice(1);
              const kwTok = formatTranslatedToken(primaryText, termInfo.has_hash);
              return {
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
              };
            }

            try {
              const out = await translateSingleTerm(termInfo.clean_query, termInfo.source_lang, tl, proxyUrl);
              const kwTok = formatTranslatedToken(out.text, termInfo.has_hash);
              return {
                lang: tl,
                label: TRANSLATE_LANG_META[tl].label,
                text: out.text,
                token: kwTok,
                keyword_token: kwTok,
                alternatives: [],
                alternative_tokens: [],
                active_alternatives: [],
                active_alternative_tokens: [],
                provider: out.provider,
                ok: true,
              };
            } catch (err) {
              return {
                lang: tl,
                label: TRANSLATE_LANG_META[tl].label,
                text: '',
                token: '',
                keyword_token: '',
                alternatives: [],
                alternative_tokens: [],
                active_alternatives: [],
                active_alternative_tokens: [],
                error: err instanceof Error ? err.message : String(err),
                ok: false,
              };
            }
          }),
        );
        return { ...termInfo, translations };
      }),
    );

    const allTranslations = termOutputs.flatMap((t) => t.translations);
    if (!allTranslations.some((r) => r.ok)) {
      const firstErr = allTranslations.find((r) => r.error)?.error || '翻译服务暂时不可用，请检查网络或代理设置';
      res.status(502).json({ detail: firstErr });
      return;
    }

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

    autoSyncSystemProxy();
    const current = reloadTranslationLexicon();
    const lowerKey = rawWord.toLowerCase();
    const existingIdx = current.entries.findIndex((e) =>
      TRANSLATE_LANG_ORDER.some((lc) =>
        (Array.isArray(e[lc]) ? e[lc] : []).some((w) => String(w || '').trim().toLowerCase() === lowerKey),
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
      });
      return;
    }

    const newEntry: LexiconEntry = { zh: [], en: [], ja: [], ko: [] };
    newEntry[srcLang] = [rawWord];

    const otherLangs = TRANSLATE_LANG_ORDER.filter((l) => l !== srcLang);
    const warnings: string[] = [];
    await Promise.all(
      otherLangs.map(async (tl) => {
        try {
          const tr = await translateSingleTerm(rawWord, srcLang, tl, userSettings.proxy, explicitSource);
          const text = String(tr.text || '').trim();
          if (text) {
            newEntry[tl] = [text];
          }
        } catch (err) {
          warnings.push(`${TRANSLATE_LANG_META[tl].label}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }),
    );

    if (newEntry.zh.length === 0) {
      newEntry.zh = [rawWord];
      warnings.push('中文未自动译出，已暂用原词展示，可点击「修改词条」调整中文写法');
    }

    const nextEntries = [...current.entries, newEntry];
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
    };
    const nextEntry: LexiconEntry = {
      zh: normalizeLexiconTermList(body.zh),
      en: normalizeLexiconTermList(body.en),
      ja: normalizeLexiconTermList(body.ja),
      ko: normalizeLexiconTermList(body.ko),
    };
    if (nextEntry.zh.length === 0) {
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

  app.post('/api/run', (req: Request, res: Response) => {
    if (taskManager.isRunning()) {
      res.status(409).json({ detail: '已有任务正在运行，请先停止当前任务。' });
      return;
    }

    autoSyncSystemProxy({ forceProbe: true });
    const payload = (req.body || {}) as RunTaskPayload;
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
    const hist = loadHistoryIndex();
    const folderIdx = skipByName ? scanFolderMediaIndex(resolvedDir) : { count: 0, stems: new Set<string>(), xPairKeys: new Set<string>(), xTweetIds: new Set<string>() };
    const mergedXPairKeys = new Set<string>();
    const mergedXTweetIds = new Set<string>();
    if ((useArchive || skipByName) && !payload.no_skip) {
      hist.xPairKeys.forEach((k) => mergedXPairKeys.add(k));
      hist.xTweetIds.forEach((k) => mergedXTweetIds.add(k));
    }
    if (skipByName && !payload.no_skip) {
      folderIdx.xPairKeys.forEach((k) => mergedXPairKeys.add(k));
      folderIdx.xTweetIds.forEach((k) => mergedXTweetIds.add(k));
    }

    const configData = buildTwitterConfig(payload, userSettings, {
      xPairKeys: mergedXPairKeys,
      xTweetIds: mergedXTweetIds,
    });
    const bin = findGalleryDlBinary();
    const exeLabel = bin || 'gallery-dl';
    const cmd = buildCliPreview(exeLabel, payload, userSettings, urls, displayDir);
    const displayCmd = cmd.join(' ');
    const taskType = payload.simulate ? 'simulate' : 'download';
    const preLogs: string[] = [];
    if (useArchive || skipByName) {
      preLogs.push(
        `已加载全局去重文本（${hist.total} 条记录）${skipByName ? `与保存目录已有媒体（${folderIdx.count} 个）` : ''}，命中将自动跳过。`,
      );
    }

    try {
      if (bin) {
        fs.mkdirSync(resolvedDir, { recursive: true });
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdl-run-'));
        const cfgPath = path.join(tmpDir, 'runtime_config.json');
        fs.writeFileSync(cfgPath, JSON.stringify(configData, null, 2), 'utf-8');
        const realCmd = buildCliPreview(bin, payload, userSettings, urls, resolvedDir);
        const cfgIdx = realCmd.indexOf('runtime_config.json');
        if (cfgIdx !== -1) realCmd[cfgIdx] = cfgPath;
        if (payload.batch_mode || urls.length > 1) {
          const urlsPath = path.join(tmpDir, 'runtime_urls.txt');
          fs.writeFileSync(urlsPath, `${urls.join('\n')}\n`, 'utf-8');
          const urlIdx = realCmd.indexOf('runtime_urls.txt');
          if (urlIdx !== -1) realCmd[urlIdx] = urlsPath;
        }
        const targetSummary = urls.length === 1 ? urls[0] : `${urls[0]} (+${urls.length - 1})`;
        taskManager.startRealProcess(
          realCmd,
          taskType,
          Boolean(payload.simulate),
          displayCmd,
          preLogs,
          process.cwd(),
          !payload.simulate && useArchive ? (line) => { recordXDownloadLine(line); } : undefined,
          targetSummary,
          resolvedDir,
        );
      } else {
        const targetSummary = urls.length === 1 ? urls[0] : `${urls[0]} (+${urls.length - 1})`;
        const steps = buildSimulatedSteps(payload, urls, displayDir, configData, userSettings);
        taskManager.startSimulatedTask(taskType, displayCmd, steps, 'x', targetSummary, resolvedDir);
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
  app.get('/api/tg/status', (_req: Request, res: Response) => {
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

  app.post('/api/tg/run', (req: Request, res: Response) => {
    try {
      const payload = (req.body || {}) as TgRunPayload;
      const result = startTelegramTask(taskManager, payload);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.includes('已有任务正在运行') ? 409 : 400;
      res.status(code).json({ detail: msg });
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

  app.get('/api/downloads/list', (req: Request, res: Response) => {
    try {
      const customDir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
      const rootInfo = customDir ? resolveConfinedOutputDir(customDir) : null;
      res.json({
        ok: true,
        root: rootInfo ? rootInfo.resolvedDir : undefined,
        files: listDownloadedFiles(customDir || undefined),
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

  app.post('/api/downloads/delete', (req: Request, res: Response) => {
    try {
      const relPath = String(req.body?.path || '');
      const customDir = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
      const fullPath = resolveConfinedFilePath(relPath, customDir || undefined);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      fs.unlinkSync(fullPath);
      res.json({ ok: true, deleted: relPath, message: '已删除文件' });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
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
      const safeInlineExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.mov', '.m4v', '.webm', '.txt', '.json']);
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
  app.get('/api/history', (req: Request, res: Response) => {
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

  app.post('/api/history/delete', (req: Request, res: Response) => {
    const body = (req.body || {}) as { id?: number; lineIndex?: number; raw?: string; clearAll?: boolean };
    const result = deleteHistoryEntry({
      id: typeof body.id === 'number' ? body.id : undefined,
      lineIndex: typeof body.lineIndex === 'number' ? body.lineIndex : undefined,
      raw: typeof body.raw === 'string' ? body.raw : undefined,
      clearAll: Boolean(body.clearAll),
    });
    res.json({ ok: true, ...result });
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

  if (process.env.NODE_ENV !== 'production') {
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

  autoSyncSystemProxy({ forceProbe: true });
  await restoreTgSessionFromDisk();
  app.listen(PORT, HOST, () => {
    console.log(`Console server listening on http://${HOST}:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
