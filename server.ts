import express, { type Request, type Response } from 'express';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatTimeNow, TaskManager, type LogEntry, type TaskStats } from './task_manager.ts';
import {
  deleteHistoryEntry,
  getHistoryFilePath,
  listHistoryEntries,
  loadHistoryIndex,
  recordXDownloadLine,
  scanFolderMediaIndex,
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
}

interface RunTaskPayload {
  mode?: 'search' | 'links';
  keyword?: string;
  author?: string;
  lang?: string;
  langs?: string[];
  media_filter?: string;
  search_tab?: 'top' | 'live' | 'media' | 'list';
  exclude_replies?: boolean;
  exclude_retweets?: boolean;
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
      return {
        auth_token: String(parsed.auth_token || '').trim(),
        proxy: String(parsed.proxy || '').trim(),
      };
    } catch {
      // ignore malformed settings file
    }
  }
  return { auth_token: '', proxy: '' };
}

function saveLocalUserSettings(next: UserSettings): void {
  if (IS_CLOUD_SANDBOX) return;
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // ignore write error
  }
}

let userSettings: UserSettings = loadLocalUserSettings();

const xBrowserState = {
  mode: 'split_windows' as 'split_windows' | 'dual_tabs',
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
  if (payload.keyword?.trim()) parts.push(payload.keyword.trim());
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
  if (payload.media_filter?.trim()) parts.push(payload.media_filter.trim());
  if (payload.exclude_replies ?? true) parts.push('-filter:replies');
  if (payload.exclude_retweets ?? true) parts.push('-filter:nativeretweets');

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

function resolveEffectiveMediaMode(payload: RunTaskPayload): { imagesOnly: boolean; videosOnly: boolean } {
  const isLinks = payload.mode === 'links';
  const tabMedia = String(isLinks ? payload.links_media_filter || '' : payload.media_filter || '').trim();
  const advMedia = String(payload.media_type_filter || 'all').trim();
  const videosChecked = payload.videos ?? true;
  const imagesOnly = tabMedia === 'filter:images' || advMedia === 'images' || !videosChecked;
  const videosOnly = !imagesOnly && (tabMedia === 'filter:videos' || advMedia === 'videos');
  return { imagesOnly, videosOnly };
}

function buildGalleryDlFilterExpr(
  payload: RunTaskPayload,
  dedup?: { xPairKeys: Set<string>; xTweetIds: Set<string> },
): string {
  const clauses: string[] = [];
  const { imagesOnly, videosOnly } = resolveEffectiveMediaMode(payload);
  if (imagesOnly) {
    clauses.push("(extension or '').lower() not in ('mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv')");
  } else if (videosOnly) {
    clauses.push("(extension or '').lower() in ('mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'flv', 'wmv')");
  }
  if (payload.mode === 'links') {
    const lkw = (payload.links_keyword || '').trim();
    if (lkw) {
      const tokens = lkw
        .replace(/^\(|\)$/g, '')
        .split(/[\s,，]+/)
        .map((t) => t.trim().replace(/^"|"$/g, ''))
        .filter((t) => t && t.toUpperCase() !== 'OR' && t.toUpperCase() !== 'AND');
      if (tokens.length > 0) {
        const isOr = /\bOR\b/i.test(lkw);
        const checks = tokens.map((tok) => `(${JSON.stringify(tok.toLowerCase())} in (content or '').lower())`);
        clauses.push(`(${checks.join(isOr ? ' or ' : ' and ')})`);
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
  const { imagesOnly } = resolveEffectiveMediaMode(payload);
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
    videos: imagesOnly ? false : (payload.videos ?? true),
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
    const bin = findGalleryDlBinary();
    const hist = loadHistoryIndex();
    res.json({
      ok: true,
      app_id: 'x-gallery-dl-console',
      exe_found: IS_CLOUD_SANDBOX ? true : Boolean(bin),
      exe_path: bin || (IS_CLOUD_SANDBOX ? 'built-in-node-runner (cloud-sandbox)' : ''),
      proxy: userSettings.proxy,
      has_proxy: Boolean(userSettings.proxy),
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

  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json(userSettings);
  });

  app.post('/api/settings', (req: Request, res: Response) => {
    try {
      const authToken = String(req.body?.auth_token || '').trim();
      const proxy = normalizeProxyUrl(String(req.body?.proxy || ''));
      userSettings = { auth_token: authToken, proxy };
      saveLocalUserSettings(userSettings);
      res.json({
        ok: true,
        has_token: Boolean(userSettings.auth_token),
        has_proxy: Boolean(userSettings.proxy),
        proxy: userSettings.proxy,
      });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/system-proxy', (_req: Request, res: Response) => {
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
          let rawProxy = serverMatch[1].trim();
          if (rawProxy.includes('=') && rawProxy.includes(';')) {
            const httpsPart = rawProxy.split(';').find((p) => p.toLowerCase().startsWith('https='));
            const httpPart = rawProxy.split(';').find((p) => p.toLowerCase().startsWith('http='));
            rawProxy = (httpsPart || httpPart || rawProxy.split(';')[0]).split('=')[1] || rawProxy;
          }
          const normalized = normalizeProxyUrl(rawProxy);
          res.json({ enabled: true, proxy: normalized, detail: `已读取 Windows 系统代理: ${normalized}` });
          return;
        }
        res.json({ enabled: false, proxy: '', detail: 'Windows 系统代理当前未开启' });
        return;
      } catch {
        // fall through to env vars
      }
    }
    const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
    if (envProxy.trim()) {
      const normalized = normalizeProxyUrl(envProxy);
      res.json({ enabled: true, proxy: normalized, detail: `已读取环境代理: ${normalized}` });
      return;
    }
    res.json({
      enabled: false,
      proxy: '',
      detail: '未检测到开启的系统代理，请手动填写（如 http://127.0.0.1:7890）',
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
        taskManager.startRealProcess(
          realCmd,
          taskType,
          Boolean(payload.simulate),
          displayCmd,
          preLogs,
          process.cwd(),
          !payload.simulate && useArchive ? (line) => { recordXDownloadLine(line); } : undefined,
        );
      } else {
        const steps = buildSimulatedSteps(payload, urls, displayDir, configData, userSettings);
        taskManager.startSimulatedTask(taskType, displayCmd, steps);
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
    const bin = findGalleryDlBinary();
    const cmd = [bin || 'gallery-dl', '-U'];
    if (userSettings.proxy) {
      cmd.push('--proxy', normalizeProxyUrl(userSettings.proxy));
    }
    const displayCmd = cmd.join(' ');
    if (bin) {
      taskManager.startRealProcess(cmd, 'update', false, displayCmd);
    } else {
      taskManager.startSimulatedTask('update', displayCmd, [
        { delayMs: 150, text: '正在检查 gallery-dl 内核版本...', level: 'info' },
        { delayMs: 450, text: '当前运行于 Node.js 云端兼容模式，内置规则与配置生成器已是最新状态。', level: 'success' },
      ]);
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

  // ---------------- Confined Downloads Browser ----------------
  app.get('/api/downloads/list', (_req: Request, res: Response) => {
    res.json({ ok: true, files: listDownloadedFiles() });
  });

  app.get('/api/downloads/file', (req: Request, res: Response) => {
    try {
      const relPath = String(req.query.path || '');
      const fullPath = resolveConfinedFilePath(relPath);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        res.status(404).json({ detail: '文件不存在' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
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
      entries: data.entries,
    });
  });

  app.post('/api/history/delete', (req: Request, res: Response) => {
    const body = (req.body || {}) as { lineIndex?: number; raw?: string; clearAll?: boolean };
    const result = deleteHistoryEntry({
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

  await restoreTgSessionFromDisk();
  app.listen(PORT, HOST, () => {
    console.log(`Console server listening on http://${HOST}:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
