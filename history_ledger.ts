import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
  id: number;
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
  dbPath: string;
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

export function getHistoryFilePath(): string {
  if (IS_CLOUD_SANDBOX) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    return path.join(SANDBOX_ROOT, 'downloaded_history.txt');
  }
  return path.resolve(__dirname, 'downloaded_history.txt');
}

export function getDbFilePath(): string {
  if (IS_CLOUD_SANDBOX) {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    return path.join(SANDBOX_ROOT, 'console_data.sqlite3');
  }
  return path.resolve(__dirname, 'console_data.sqlite3');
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

let dbInstance: DatabaseSync | null = null;

function parseHistoryParts(filename: string, platformId: string) {
  const stem = filename ? stripExtLower(filename) : '';
  if (platformId.startsWith('tg:')) {
    return {
      stem,
      platform: 'telegram',
      pair: '',
      tid: '',
      tgKey: platformId.slice(3).trim(),
    };
  }
  const parsedX = extractXPairOrId(filename, platformId);
  return {
    stem,
    platform: 'x',
    pair: parsedX.pair || '',
    tid: parsedX.tweetId || '',
    tgKey: '',
  };
}

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = getDbFilePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS history_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      stem TEXT NOT NULL,
      platform TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      x_pair_key TEXT DEFAULT '',
      x_tweet_id TEXT DEFAULT '',
      tg_key TEXT DEFAULT '',
      url TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_history_stem ON history_records(stem);
    CREATE INDEX IF NOT EXISTS idx_history_pid ON history_records(platform_id);
    CREATE INDEX IF NOT EXISTS idx_history_tg_key ON history_records(tg_key);

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform TEXT NOT NULL,
      task_type TEXT NOT NULL,
      status TEXT NOT NULL,
      command TEXT DEFAULT '',
      target_summary TEXT DEFAULT '',
      output_dir TEXT DEFAULT '',
      downloaded_count INTEGER DEFAULT 0,
      skipped_count INTEGER DEFAULT 0,
      error_count INTEGER DEFAULT 0,
      exit_code INTEGER,
      started_at TEXT NOT NULL,
      finished_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS task_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      ts TEXT NOT NULL,
      level TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_logs_task_id ON task_logs(task_id);
  `);

  // One-time import from legacy downloaded_history.txt if SQLite table is empty
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  const txtPath = getHistoryFilePath();
  if ((!cntRow || Number(cntRow.cnt) === 0) && fs.existsSync(txtPath)) {
    try {
      const lines = fs.readFileSync(txtPath, 'utf-8').split(/\r?\n/);
      const seenStems = new Set<string>();
      const seenTg = new Set<string>();
      const insertStmt = db.prepare(`
        INSERT INTO history_records (
          filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const parts = trimmed.includes(' | ')
          ? trimmed.split(' | ').map((s) => s.trim())
          : trimmed.split('\t').map((s) => s.trim());
        const filename = parts[0] || '';
        const platformId = parts[1] || '';
        const url = parts[2] || '';
        const timestamp = parts[3] || formatNowTimestamp();
        if (!filename && !platformId && !url) continue;
        const parsed = parseHistoryParts(filename, platformId);
        if (parsed.tgKey && seenTg.has(parsed.tgKey)) continue;
        if (parsed.stem && seenStems.has(parsed.stem)) continue;
        if (parsed.tgKey) seenTg.add(parsed.tgKey);
        if (parsed.stem) seenStems.add(parsed.stem);
        insertStmt.run(filename, parsed.stem, parsed.platform, platformId, parsed.pair, parsed.tid, parsed.tgKey, url, timestamp);
      }
    } catch {
      // ignore malformed legacy txt
    }
  }

  dbInstance = db;
  return db;
}

function syncHistoryTxtFromDb(db: DatabaseSync): void {
  const filePath = getHistoryFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rows = db.prepare('SELECT filename, platform_id, url, created_at FROM history_records ORDER BY id ASC').all() as Array<{
    filename: string;
    platform_id: string;
    url: string;
    created_at: string;
  }>;
  const lines = [HISTORY_HEADER, ...rows.map((r) => `${r.filename} | ${r.platform_id} | ${r.url} | ${r.created_at}`)];
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf-8');
}

export function loadHistoryIndex(): HistoryIndex {
  const db = getDb();
  const filePath = getHistoryFilePath();
  const dbPath = getDbFilePath();
  const rows = db
    .prepare('SELECT id, filename, stem, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at FROM history_records ORDER BY id ASC')
    .all() as Array<{
    id: number;
    filename: string;
    stem: string;
    platform_id: string;
    x_pair_key: string;
    x_tweet_id: string;
    tg_key: string;
    url: string;
    created_at: string;
  }>;

  const entries: HistoryEntry[] = [];
  const stems = new Set<string>();
  const xPairKeys = new Set<string>();
  const xTweetIds = new Set<string>();
  const tgKeys = new Set<string>();
  const urls = new Set<string>();

  rows.forEach((r, idx) => {
    const raw = `${r.filename} | ${r.platform_id} | ${r.url} | ${r.created_at}`;
    entries.push({
      id: Number(r.id),
      lineIndex: idx,
      filename: r.filename,
      platformId: r.platform_id,
      url: r.url,
      timestamp: r.created_at,
      raw,
    });
    if (r.stem) stems.add(r.stem);
    if (r.url) urls.add(r.url);
    if (r.tg_key) tgKeys.add(r.tg_key);
    if (r.x_pair_key) xPairKeys.add(r.x_pair_key);
    else if (r.x_tweet_id) xTweetIds.add(r.x_tweet_id);
  });

  return {
    total: entries.length,
    path: filePath,
    dbPath,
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
  const db = getDb();
  const filePath = getHistoryFilePath();
  const filename = (params.filename || '').replace(/[\r\n|]+/g, '_').trim();
  const platformId = (params.platformId || '').replace(/[\r\n|]+/g, '_').trim();
  const url = (params.url || '').replace(/[\r\n|]+/g, ' ').trim();
  const timestamp = (params.timestamp || formatNowTimestamp()).trim();
  if (!filename && !platformId) return false;

  const parsed = parseHistoryParts(filename, platformId);
  if (parsed.tgKey) {
    const hitTg = db.prepare('SELECT 1 FROM history_records WHERE tg_key = ? LIMIT 1').get(parsed.tgKey);
    if (hitTg) return false;
  }
  if (parsed.stem) {
    const hitStem = db.prepare('SELECT 1 FROM history_records WHERE stem = ? LIMIT 1').get(parsed.stem);
    if (hitStem) return false;
  }

  db.prepare(`
    INSERT INTO history_records (
      filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(filename, parsed.stem, parsed.platform, platformId, parsed.pair, parsed.tid, parsed.tgKey, url, timestamp);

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

export function listHistoryEntries(query = ''): { total: number; path: string; dbPath: string; entries: HistoryEntry[] } {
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
    dbPath: idx.dbPath,
    entries: [...filtered].reverse().slice(0, 500),
  };
}

export function deleteHistoryEntry(opts: { id?: number; lineIndex?: number; raw?: string; clearAll?: boolean }): {
  removed: number;
  total: number;
} {
  const db = getDb();
  if (opts.clearAll) {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    const removed = Number(cntRow?.cnt || 0);
    db.exec('DELETE FROM history_records');
    syncHistoryTxtFromDb(db);
    return { removed, total: 0 };
  }

  let removed = 0;
  if (typeof opts.id === 'number') {
    const res = db.prepare('DELETE FROM history_records WHERE id = ?').run(opts.id);
    removed = Number(res.changes || 0);
  } else {
    const rows = db
      .prepare('SELECT id, filename, platform_id, url, created_at FROM history_records ORDER BY id ASC')
      .all() as Array<{ id: number; filename: string; platform_id: string; url: string; created_at: string }>;
    let targetId: number | null = null;
    rows.forEach((r, idx) => {
      if (targetId !== null) return;
      const rRaw = `${r.filename} | ${r.platform_id} | ${r.url} | ${r.created_at}`;
      if ((typeof opts.lineIndex === 'number' && idx === opts.lineIndex) || (opts.raw && rRaw.trim() === opts.raw.trim())) {
        targetId = Number(r.id);
      }
    });
    if (targetId !== null) {
      const res = db.prepare('DELETE FROM history_records WHERE id = ?').run(targetId);
      removed = Number(res.changes || 0);
    }
  }

  if (removed > 0) {
    syncHistoryTxtFromDb(db);
  }
  const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  return { removed, total: Number(totalRow?.cnt || 0) };
}

// ---------------- Unified SQLite Tasks & Logs Persistence ----------------
export function createTaskRun(params: {
  platform: string;
  taskType: string;
  command?: string;
  targetSummary?: string;
  outputDir?: string;
}): number {
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO tasks (platform, task_type, status, command, target_summary, output_dir, started_at)
       VALUES (?, ?, 'running', ?, ?, ?, ?)`,
    )
    .run(
      params.platform,
      params.taskType,
      params.command || '',
      params.targetSummary || '',
      params.outputDir || '',
      formatNowTimestamp(),
    );
  return Number(res.lastInsertRowid);
}

export function appendTaskLogDb(taskId: number | null, ts: string, level: string, text: string): void {
  if (!taskId) return;
  try {
    const db = getDb();
    db.prepare('INSERT INTO task_logs (task_id, ts, level, text) VALUES (?, ?, ?, ?)').run(taskId, ts, level, text);
  } catch {
    // ignore log persistence failure
  }
}

export function finishTaskRun(params: {
  taskId: number | null;
  status: string;
  downloaded: number;
  skipped: number;
  errors: number;
  exitCode: number | null;
}): void {
  if (!params.taskId) return;
  try {
    const db = getDb();
    db.prepare(
      `UPDATE tasks
       SET status = ?, downloaded_count = ?, skipped_count = ?, error_count = ?, exit_code = ?, finished_at = ?
       WHERE id = ?`,
    ).run(
      params.status,
      params.downloaded,
      params.skipped,
      params.errors,
      params.exitCode,
      formatNowTimestamp(),
      params.taskId,
    );
  } catch {
    // ignore task update failure
  }
}

export function listTaskRuns(limit = 50): TaskRunRecord[] {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 200));
  return db
    .prepare(
      `SELECT id, platform, task_type, status, command, target_summary, output_dir,
              downloaded_count, skipped_count, error_count, exit_code, started_at, finished_at
       FROM tasks
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(safeLimit) as unknown as TaskRunRecord[];
}

export function getTaskLogsDb(taskId: number, limit = 500): Array<{ id: number; ts: string; level: string; text: string }> {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 2000));
  return db
    .prepare('SELECT id, ts, level, text FROM task_logs WHERE task_id = ? ORDER BY id ASC LIMIT ?')
    .all(taskId, safeLimit) as unknown as Array<{ id: number; ts: string; level: string; text: string }>;
}
