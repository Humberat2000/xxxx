import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_CLOUD_SANDBOX =
  process.platform !== 'win32' && (fs.existsSync('/.aistudio') || Boolean(process.env.K_SERVICE));
const SANDBOX_ROOT = '/tmp/gdl-downloads';
const HISTORY_HEADER = '# 全局下载去重台账 | 格式: 文件名 | 平台:ID | 来源链接 | 时间';

const MEDIA_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.mkv',
  '.avi',
  '.ts',
  '.flv',
  '.wmv',
]);

export interface HistoryEntry {
  lineIndex: number;
  filename: string;
  platformId: string;
  url: string;
  timestamp: string;
  raw: string;
}

export interface HistoryIndex {
  total: number;
  path: string;
  entries: HistoryEntry[];
  stems: Set<string>;
  xPairKeys: Set<string>;
  xTweetIds: Set<string>;
  tgKeys: Set<string>;
  urls: Set<string>;
}

export interface FolderMediaIndex {
  count: number;
  stems: Set<string>;
  xPairKeys: Set<string>;
  xTweetIds: Set<string>;
}

export function getHistoryFilePath(): string {
  if (IS_CLOUD_SANDBOX) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    return path.join(SANDBOX_ROOT, 'downloaded_history.txt');
  }
  return path.resolve(__dirname, 'downloaded_history.txt');
}

function formatNowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function stripExtLower(filename: string): string {
  const base = path.basename(filename.trim());
  const ext = path.extname(base);
  return (ext ? base.slice(0, -ext.length) : base).toLowerCase();
}

function extractXPairOrId(filename: string, rawPlatformId: string): { pair?: string; tweetId?: string } {
  const pairMatch = filename.match(/(?:^|[^0-9])(\d{15,20})_(\d{1,3})(?:[^0-9]|$)/);
  if (pairMatch) {
    return { pair: `${pairMatch[1]}_${pairMatch[2]}` };
  }
  if (rawPlatformId.startsWith('x:')) {
    const raw = rawPlatformId.slice(2).trim();
    if (/^\d{15,20}_\d{1,3}$/.test(raw)) {
      return { pair: raw };
    }
    if (/^\d{15,20}$/.test(raw)) {
      return { tweetId: raw };
    }
  }
  const tidMatch = filename.match(/(?:^|[^0-9])(\d{15,20})(?:[^0-9]|$)/);
  if (tidMatch) {
    return { tweetId: tidMatch[1] };
  }
  return {};
}

export function loadHistoryIndex(): HistoryIndex {
  const filePath = getHistoryFilePath();
  const entries: HistoryEntry[] = [];
  const stems = new Set<string>();
  const xPairKeys = new Set<string>();
  const xTweetIds = new Set<string>();
  const tgKeys = new Set<string>();
  const urls = new Set<string>();

  if (!fs.existsSync(filePath)) {
    return { total: 0, path: filePath, entries, stems, xPairKeys, xTweetIds, tgKeys, urls };
  }

  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return { total: 0, path: filePath, entries, stems, xPairKeys, xTweetIds, tgKeys, urls };
  }

  const lines = content.split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const parts = trimmed.includes(' | ')
      ? trimmed.split(' | ').map((s) => s.trim())
      : trimmed.split('\t').map((s) => s.trim());
    const filename = parts[0] || '';
    const platformId = parts[1] || '';
    const url = parts[2] || '';
    const timestamp = parts[3] || '';
    if (!filename && !platformId && !url) return;

    entries.push({
      lineIndex: idx,
      filename,
      platformId,
      url,
      timestamp,
      raw: trimmed,
    });

    if (filename) {
      const stem = stripExtLower(filename);
      if (stem) stems.add(stem);
    }
    if (url) {
      urls.add(url);
    }
    if (platformId.startsWith('tg:')) {
      const tgKey = platformId.slice(3).trim();
      if (tgKey) tgKeys.add(tgKey);
    } else {
      const parsedX = extractXPairOrId(filename, platformId);
      if (parsedX.pair) xPairKeys.add(parsedX.pair);
      else if (parsedX.tweetId) xTweetIds.add(parsedX.tweetId);
    }
  });

  return {
    total: entries.length,
    path: filePath,
    entries,
    stems,
    xPairKeys,
    xTweetIds,
    tgKeys,
    urls,
  };
}

export function scanFolderMediaIndex(dirPath: string): FolderMediaIndex {
  const stems = new Set<string>();
  const xPairKeys = new Set<string>();
  const xTweetIds = new Set<string>();
  let count = 0;

  if (!dirPath || !fs.existsSync(dirPath)) {
    return { count, stems, xPairKeys, xTweetIds };
  }

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MEDIA_EXTENSIONS.has(ext)) continue;
      count += 1;
      const stem = stripExtLower(entry.name);
      if (stem) stems.add(stem);
      const parsed = extractXPairOrId(entry.name, '');
      if (parsed.pair) xPairKeys.add(parsed.pair);
      else if (parsed.tweetId) xTweetIds.add(parsed.tweetId);
    }
  };

  walk(dirPath);
  return { count, stems, xPairKeys, xTweetIds };
}

export function appendHistoryEntry(params: {
  filename: string;
  platformId: string;
  url?: string;
  timestamp?: string;
}): boolean {
  const filePath = getHistoryFilePath();
  const filename = (params.filename || '').replace(/[\r\n|]+/g, '_').trim();
  const platformId = (params.platformId || '').replace(/[\r\n|]+/g, '_').trim();
  const url = (params.url || '').replace(/[\r\n|]+/g, ' ').trim();
  const timestamp = (params.timestamp || formatNowTimestamp()).trim();
  if (!filename && !platformId) return false;

  const current = loadHistoryIndex();
  const stem = filename ? stripExtLower(filename) : '';
  if (platformId.startsWith('tg:') && current.tgKeys.has(platformId.slice(3))) {
    return false;
  }
  if (stem && current.stems.has(stem)) {
    return false;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const needsHeader = !fs.existsSync(filePath) || fs.statSync(filePath).size === 0;
  const line = `${filename} | ${platformId} | ${url} | ${timestamp}\n`;
  if (needsHeader) {
    fs.writeFileSync(filePath, `${HISTORY_HEADER}\n${line}`, 'utf-8');
  } else {
    fs.appendFileSync(filePath, line, 'utf-8');
  }
  return true;
}

export function recordXDownloadLine(line: string): boolean {
  const stripped = (line || '').trim();
  if (!stripped || stripped.startsWith('#') || stripped.startsWith('[')) return false;
  const cleanPath = stripped.replace(/\s+\(来源:\s*https?:\/\/[^)]+\)\s*$/i, '').trim();
  const ext = path.extname(cleanPath).toLowerCase();
  if (!MEDIA_EXTENSIONS.has(ext)) return false;

  const fname = path.basename(cleanPath);
  const pairMatch = fname.match(/(\d{15,20})_(\d{1,3})(?=[._\s-]|$)/);
  const tidMatch = pairMatch || fname.match(/(\d{15,20})/);
  const urlMatch = stripped.match(/https?:\/\/(?:x|twitter)\.com\/[^\s)]+/i);
  const platformId = pairMatch
    ? `x:${pairMatch[1]}_${pairMatch[2]}`
    : tidMatch
      ? `x:${tidMatch[1]}`
      : `x:${stripExtLower(fname)}`;
  const url = urlMatch ? urlMatch[0] : tidMatch ? `https://x.com/i/web/status/${tidMatch[1]}` : '';
  return appendHistoryEntry({ filename: fname, platformId, url });
}

export function listHistoryEntries(query = ''): { total: number; path: string; entries: HistoryEntry[] } {
  const idx = loadHistoryIndex();
  const q = query.trim().toLowerCase();
  const filtered = q
    ? idx.entries.filter(
        (e) =>
          e.filename.toLowerCase().includes(q) ||
          e.platformId.toLowerCase().includes(q) ||
          e.url.toLowerCase().includes(q),
      )
    : idx.entries;
  return {
    total: idx.total,
    path: idx.path,
    entries: [...filtered].reverse().slice(0, 500),
  };
}

export function deleteHistoryEntry(opts: { lineIndex?: number; raw?: string; clearAll?: boolean }): {
  removed: number;
  total: number;
} {
  const filePath = getHistoryFilePath();
  if (opts.clearAll) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `${HISTORY_HEADER}\n`, 'utf-8');
    return { removed: 1, total: 0 };
  }
  if (!fs.existsSync(filePath)) {
    return { removed: 0, total: 0 };
  }
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  let removed = 0;
  const nextLines = lines.filter((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('#')) return true;
    if (
      removed === 0 &&
      ((typeof opts.lineIndex === 'number' && i === opts.lineIndex) ||
        (opts.raw && trimmed === opts.raw.trim()))
    ) {
      removed += 1;
      return false;
    }
    return true;
  });
  fs.writeFileSync(filePath, `${nextLines.join('\n')}\n`, 'utf-8');
  return { removed, total: loadHistoryIndex().total };
}
