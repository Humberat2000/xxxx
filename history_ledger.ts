import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { sanitizePresetFolderName } from './ai_model_params.ts';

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
  '.avif',
  '.jfif',
  '.bmp',
  '.heic',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.mkv',
  '.avi',
  '.ts',
  '.flv',
  '.wmv',
  '.3gp',
  '.ogv',
  '.gifv',
  '.m3u8',
  '.mpd',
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
  xStems: Set<string>;
  tgStems: Set<string>;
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

const LEGACY_ARCHIVE_PRESET_ID = 'preset-legacy-archive';
const LEGACY_ARCHIVE_PRESET_NAME = '历史默认预设';

function normalizeRecordPresetId(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || LEGACY_ARCHIVE_PRESET_ID;
}

function normalizeRecordPresetName(raw: unknown, presetId: string): string {
  const cleaned = String(raw ?? '').trim().slice(0, 60);
  if (cleaned) return cleaned;
  return presetId === LEGACY_ARCHIVE_PRESET_ID ? LEGACY_ARCHIVE_PRESET_NAME : presetId;
}

function normalizeTgUserId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/[^0-9-]/g, '')
    .slice(0, 32);
}

function migrateAiTgPresetGroupsTable(db: DatabaseSync): void {
  const cols = (db.prepare('PRAGMA table_info(ai_tg_preset_groups)').all() as Array<{ name: string }>).map(
    (c) => c.name,
  );
  if (cols.includes('tg_user_id')) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE ai_tg_preset_groups_migrated (
        tg_user_id TEXT NOT NULL DEFAULT '',
        preset_id TEXT NOT NULL,
        group_title TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        access_hash TEXT DEFAULT '',
        is_megagroup INTEGER DEFAULT 1,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tg_user_id, preset_id)
      );
      INSERT OR IGNORE INTO ai_tg_preset_groups_migrated (
        tg_user_id, preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at
      )
      SELECT '', preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at
      FROM ai_tg_preset_groups;
      DROP TABLE ai_tg_preset_groups;
      ALTER TABLE ai_tg_preset_groups_migrated RENAME TO ai_tg_preset_groups;
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

function migrateAiFilterRecordsTable(db: DatabaseSync): void {
  const cols = (db.prepare('PRAGMA table_info(ai_filter_records)').all() as Array<{ name: string }>).map(
    (c) => c.name,
  );
  const hasPresetCols = cols.includes('preset_id') && cols.includes('preset_name');
  let hasPresetUniqueIdx = false;
  if (hasPresetCols) {
    const indexes = db.prepare('PRAGMA index_list(ai_filter_records)').all() as Array<{
      name: string;
      unique: number;
    }>;
    for (const idx of indexes) {
      if (!idx.unique) continue;
      const idxCols = (
        db.prepare(`PRAGMA index_info("${String(idx.name).replace(/"/g, '""')}")`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      if (
        idxCols.length === 3 &&
        idxCols[0] === 'preset_id' &&
        idxCols[1] === 'verdict' &&
        idxCols[2] === 'x_pair_key'
      ) {
        hasPresetUniqueIdx = true;
        break;
      }
    }
  }

  if (hasPresetCols && hasPresetUniqueIdx) {
    if (!cols.includes('local_path')) {
      db.exec("ALTER TABLE ai_filter_records ADD COLUMN local_path TEXT DEFAULT ''");
    }
    if (!cols.includes('local_pruned')) {
      db.exec('ALTER TABLE ai_filter_records ADD COLUMN local_pruned INTEGER DEFAULT 0');
    }
    db.prepare(
      `UPDATE ai_filter_records
       SET preset_id = '${LEGACY_ARCHIVE_PRESET_ID}',
           preset_name = CASE WHEN TRIM(preset_name) = '' THEN '${LEGACY_ARCHIVE_PRESET_NAME}' ELSE preset_name END
       WHERE TRIM(preset_id) = ''`,
    ).run();
    return;
  }

  const selPresetId = cols.includes('preset_id')
    ? `COALESCE(NULLIF(TRIM(preset_id), ''), '${LEGACY_ARCHIVE_PRESET_ID}')`
    : `'${LEGACY_ARCHIVE_PRESET_ID}'`;
  const selPresetName = cols.includes('preset_name')
    ? `COALESCE(NULLIF(TRIM(preset_name), ''), '${LEGACY_ARCHIVE_PRESET_NAME}')`
    : `'${LEGACY_ARCHIVE_PRESET_NAME}'`;
  const selLocalPath = cols.includes('local_path') ? "COALESCE(local_path, '')" : "''";
  const selLocalPruned = cols.includes('local_pruned') ? 'COALESCE(local_pruned, 0)' : '0';

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE ai_filter_records_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        preset_id TEXT NOT NULL DEFAULT '${LEGACY_ARCHIVE_PRESET_ID}',
        preset_name TEXT NOT NULL DEFAULT '${LEGACY_ARCHIVE_PRESET_NAME}',
        verdict TEXT NOT NULL,
        x_pair_key TEXT DEFAULT '',
        x_tweet_id TEXT DEFAULT '',
        author TEXT DEFAULT '',
        filename TEXT DEFAULT '',
        media_url TEXT DEFAULT '',
        thumb_url TEXT DEFAULT '',
        orig_url TEXT DEFAULT '',
        source_url TEXT DEFAULT '',
        reason TEXT DEFAULT '',
        model TEXT DEFAULT '',
        local_path TEXT DEFAULT '',
        local_pruned INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(preset_id, verdict, x_pair_key)
      );
      INSERT OR IGNORE INTO ai_filter_records_migrated (
        id, preset_id, preset_name, verdict, x_pair_key, x_tweet_id, author, filename,
        media_url, thumb_url, orig_url, source_url, reason, model, local_path, local_pruned, created_at
      )
      SELECT
        id,
        ${selPresetId},
        ${selPresetName},
        verdict,
        x_pair_key,
        x_tweet_id,
        author,
        filename,
        media_url,
        thumb_url,
        orig_url,
        source_url,
        reason,
        model,
        ${selLocalPath},
        ${selLocalPruned},
        created_at
      FROM ai_filter_records;
      DROP TABLE ai_filter_records;
      ALTER TABLE ai_filter_records_migrated RENAME TO ai_filter_records;
      CREATE INDEX IF NOT EXISTS idx_ai_filter_preset_verdict_tid ON ai_filter_records(preset_id, verdict, x_tweet_id);
      CREATE INDEX IF NOT EXISTS idx_ai_filter_verdict_tid ON ai_filter_records(verdict, x_tweet_id);
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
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

    CREATE TABLE IF NOT EXISTS custom_lexicon (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_key TEXT NOT NULL,
      source_display TEXT DEFAULT '',
      source_lang TEXT NOT NULL DEFAULT '',
      target_lang TEXT NOT NULL,
      terms_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(source_key, target_lang)
    );
    CREATE INDEX IF NOT EXISTS idx_custom_lexicon_key ON custom_lexicon(source_key);

    CREATE TABLE IF NOT EXISTS ai_filter_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      preset_id TEXT NOT NULL DEFAULT 'preset-legacy-archive',
      preset_name TEXT NOT NULL DEFAULT '历史默认预设',
      verdict TEXT NOT NULL,
      x_pair_key TEXT DEFAULT '',
      x_tweet_id TEXT DEFAULT '',
      author TEXT DEFAULT '',
      filename TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      thumb_url TEXT DEFAULT '',
      orig_url TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      model TEXT DEFAULT '',
      local_path TEXT DEFAULT '',
      local_pruned INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(preset_id, verdict, x_pair_key)
    );
    CREATE INDEX IF NOT EXISTS idx_ai_filter_verdict_tid ON ai_filter_records(verdict, x_tweet_id);

    CREATE TABLE IF NOT EXISTS ai_tg_preset_groups (
      tg_user_id TEXT NOT NULL DEFAULT '',
      preset_id TEXT NOT NULL,
      group_title TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      access_hash TEXT DEFAULT '',
      is_megagroup INTEGER DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (tg_user_id, preset_id)
    );

    CREATE TABLE IF NOT EXISTS tg_peer_cache (
      tg_user_id TEXT NOT NULL DEFAULT '',
      chat_id TEXT NOT NULL,
      access_hash TEXT DEFAULT '',
      peer_type TEXT DEFAULT '',
      username TEXT DEFAULT '',
      title TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (tg_user_id, chat_id)
    );
    CREATE INDEX IF NOT EXISTS idx_tg_peer_cache_chat ON tg_peer_cache(chat_id);

    CREATE TABLE IF NOT EXISTS ai_tg_sent_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_chat_id TEXT NOT NULL,
      media_key TEXT NOT NULL,
      preset_id TEXT DEFAULT '',
      platform TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      tg_msg_id TEXT DEFAULT '',
      delivery_mode TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(target_chat_id, media_key)
    );
    CREATE INDEX IF NOT EXISTS idx_ai_tg_sent_chat ON ai_tg_sent_records(target_chat_id);
  `);

  migrateAiFilterRecordsTable(db);
  migrateAiTgPresetGroupsTable(db);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_ai_filter_preset_verdict_tid ON ai_filter_records(preset_id, verdict, x_tweet_id);`);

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
    .prepare('SELECT id, filename, stem, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at FROM history_records ORDER BY id ASC')
    .all() as Array<{
    id: number;
    filename: string;
    stem: string;
    platform: string;
    platform_id: string;
    x_pair_key: string;
    x_tweet_id: string;
    tg_key: string;
    url: string;
    created_at: string;
  }>;

  const entries: HistoryEntry[] = [];
  const stems = new Set<string>();
  const xStems = new Set<string>();
  const tgStems = new Set<string>();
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
    if (r.stem) {
      stems.add(r.stem);
      if (r.platform === 'telegram' || r.platform_id.startsWith('tg:')) tgStems.add(r.stem);
      else xStems.add(r.stem);
    }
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
    xStems,
    tgStems,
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
    const hitStem = db
      .prepare('SELECT 1 FROM history_records WHERE stem = ? AND platform = ? LIMIT 1')
      .get(parsed.stem, parsed.platform);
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

export interface TgRecallTargetGroup {
  targetChatId: string;
  msgIds: number[];
}

function expandTgMediaKeys(rawKeys: string[]): string[] {
  const out = new Set<string>();
  for (const raw of rawKeys) {
    const k = String(raw || '').trim();
    if (!k) continue;
    out.add(k);
    if (k.startsWith('tg:')) {
      continue;
    }
    if (k.startsWith('x:')) {
      const bare = k.slice(2).trim();
      if (bare) out.add(bare);
    } else {
      out.add(`x:${k}`);
    }
  }
  return Array.from(out);
}

function consumeAiTgSentRecords(
  db: DatabaseSync,
  items: Array<{ presetId?: string; mediaKeys: string[] }>,
  clearAll = false,
): { removed: number; tgRecallTargets: TgRecallTargetGroup[] } {
  const chatMsgMap = new Map<string, Set<number>>();
  const addRecall = (chatIdRaw: unknown, msgIdRaw: unknown) => {
    const cid = String(chatIdRaw || '').trim();
    if (!cid) return;
    for (const part of String(msgIdRaw || '').split(/[\s,]+/)) {
      if (!part) continue;
      const mid = Number.parseInt(part, 10);
      if (!Number.isSafeInteger(mid) || mid <= 0) continue;
      let set = chatMsgMap.get(cid);
      if (!set) {
        set = new Set<number>();
        chatMsgMap.set(cid, set);
      }
      set.add(mid);
    }
  };

  let removed = 0;
  if (clearAll) {
    const rows = db
      .prepare('SELECT target_chat_id, tg_msg_id FROM ai_tg_sent_records')
      .all() as Array<{ target_chat_id: string; tg_msg_id: string }>;
    for (const r of rows) {
      addRecall(r.target_chat_id, r.tg_msg_id);
    }
    const delInfo = db.prepare('DELETE FROM ai_tg_sent_records').run();
    removed = Number(delInfo.changes || 0);
  } else if (items.length > 0) {
    const seenRowIds = new Set<number>();
    for (const item of items) {
      const keys = expandTgMediaKeys(item.mediaKeys || []);
      if (keys.length === 0) continue;
      const placeholders = keys.map(() => '?').join(', ');
      const pid = String(item.presetId || '').trim();
      let matchedRows: Array<{ id: number; target_chat_id: string; tg_msg_id: string }>;
      if (pid) {
        matchedRows = db
          .prepare(
            `SELECT id, target_chat_id, tg_msg_id
             FROM ai_tg_sent_records
             WHERE media_key IN (${placeholders}) AND (preset_id = ? OR preset_id = '' OR preset_id IS NULL)`,
          )
          .all(...keys, normalizeRecordPresetId(pid)) as Array<{
          id: number;
          target_chat_id: string;
          tg_msg_id: string;
        }>;
      } else {
        matchedRows = db
          .prepare(
            `SELECT id, target_chat_id, tg_msg_id
             FROM ai_tg_sent_records
             WHERE media_key IN (${placeholders})`,
          )
          .all(...keys) as Array<{
          id: number;
          target_chat_id: string;
          tg_msg_id: string;
        }>;
      }
      for (const r of matchedRows) {
        if (!seenRowIds.has(r.id)) {
          seenRowIds.add(r.id);
          addRecall(r.target_chat_id, r.tg_msg_id);
        }
      }
    }
    const rowIds = Array.from(seenRowIds);
    for (let i = 0; i < rowIds.length; i += 200) {
      const chunk = rowIds.slice(i, i + 200);
      const ph = chunk.map(() => '?').join(', ');
      const delInfo = db.prepare(`DELETE FROM ai_tg_sent_records WHERE id IN (${ph})`).run(...chunk);
      removed += Number(delInfo.changes || 0);
    }
  }

  const tgRecallTargets: TgRecallTargetGroup[] = [];
  for (const [targetChatId, idSet] of chatMsgMap.entries()) {
    const msgIds = Array.from(idSet).sort((a, b) => a - b);
    if (msgIds.length > 0) {
      tgRecallTargets.push({ targetChatId, msgIds });
    }
  }
  return { removed, tgRecallTargets };
}

export function deleteHistoryEntry(opts: { id?: number; lineIndex?: number; raw?: string; clearAll?: boolean }): {
  removed: number;
  total: number;
  tgSentRemoved: number;
  tgRecallTargets: TgRecallTargetGroup[];
} {
  const db = getDb();
  if (opts.clearAll) {
    let removed = 0;
    let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };
    db.exec('BEGIN IMMEDIATE');
    try {
      const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
      removed = Number(cntRow?.cnt || 0);
      tgCleanup = consumeAiTgSentRecords(db, [], true);
      db.exec('DELETE FROM history_records');
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
    syncHistoryTxtFromDb(db);
    return {
      removed,
      total: 0,
      tgSentRemoved: tgCleanup.removed,
      tgRecallTargets: tgCleanup.tgRecallTargets,
    };
  }

  let removed = 0;
  let targetRow:
    | { id: number; platform: string; platform_id: string; x_pair_key: string; x_tweet_id: string; tg_key: string }
    | undefined;

  if (typeof opts.id === 'number') {
    targetRow = db
      .prepare('SELECT id, platform, platform_id, x_pair_key, x_tweet_id, tg_key FROM history_records WHERE id = ?')
      .get(opts.id) as typeof targetRow;
  } else {
    const rows = db
      .prepare('SELECT id, filename, platform, platform_id, x_pair_key, x_tweet_id, tg_key, url, created_at FROM history_records ORDER BY id ASC')
      .all() as Array<{
      id: number;
      filename: string;
      platform: string;
      platform_id: string;
      x_pair_key: string;
      x_tweet_id: string;
      tg_key: string;
      url: string;
      created_at: string;
    }>;
    for (let idx = 0; idx < rows.length; idx += 1) {
      const r = rows[idx];
      const rRaw = `${r.filename} | ${r.platform_id} | ${r.url} | ${r.created_at}`;
      if ((typeof opts.lineIndex === 'number' && idx === opts.lineIndex) || (opts.raw && rRaw.trim() === opts.raw.trim())) {
        targetRow = r;
        break;
      }
    }
  }

  let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };
  if (targetRow) {
    const mediaKeys: string[] = [];
    if (targetRow.platform_id) mediaKeys.push(String(targetRow.platform_id));
    if (targetRow.tg_key) mediaKeys.push(`tg:${targetRow.tg_key}`);
    if (targetRow.x_pair_key) mediaKeys.push(String(targetRow.x_pair_key));
    else if (targetRow.x_tweet_id) mediaKeys.push(String(targetRow.x_tweet_id));

    db.exec('BEGIN IMMEDIATE');
    try {
      const res = db.prepare('DELETE FROM history_records WHERE id = ?').run(targetRow.id);
      removed = Number(res.changes || 0);
      if (mediaKeys.length > 0) {
        tgCleanup = consumeAiTgSentRecords(db, [{ mediaKeys }], false);
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  if (removed > 0) {
    syncHistoryTxtFromDb(db);
  }
  const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  return {
    removed,
    total: Number(totalRow?.cnt || 0),
    tgSentRemoved: tgCleanup.removed,
    tgRecallTargets: tgCleanup.tgRecallTargets,
  };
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

// ---------------- Personal Lexicon Persistence ----------------
export interface CustomLexiconRecord {
  id: number;
  source_key: string;
  source_display: string;
  source_lang: string;
  target_lang: string;
  terms: string[];
  updated_at: string;
}

export function normalizeLexiconSourceKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/^"+|"+$/g, '')
    .trim()
    .toLowerCase();
}

function cleanCustomLexiconTerms(terms: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of terms) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/^"+|"+$/g, '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function getCustomLexiconForSource(rawSource: string): Record<string, string[]> {
  const sourceKey = normalizeLexiconSourceKey(rawSource);
  if (!sourceKey) return {};
  const db = getDb();
  const rows = db
    .prepare('SELECT target_lang, terms_json FROM custom_lexicon WHERE source_key = ?')
    .all(sourceKey) as Array<{ target_lang: string; terms_json: string }>;
  const map: Record<string, string[]> = {};
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.terms_json);
      if (Array.isArray(parsed)) {
        const cleaned = cleanCustomLexiconTerms(parsed.map((x) => String(x || '')));
        if (cleaned.length > 0) map[r.target_lang] = cleaned;
      }
    } catch {
      // ignore malformed json
    }
  }
  return map;
}

export function upsertCustomLexiconEntry(params: {
  sourceText: string;
  sourceLang?: string;
  targetLang: string;
  terms: string[];
}): CustomLexiconRecord | null {
  const sourceDisplay = String(params.sourceText || '').trim();
  const sourceKey = normalizeLexiconSourceKey(sourceDisplay);
  const targetLang = String(params.targetLang || '').trim().toLowerCase();
  const sourceLang = String(params.sourceLang || '').trim().toLowerCase();
  const cleanedTerms = cleanCustomLexiconTerms(params.terms || []);
  if (!sourceKey || !targetLang || cleanedTerms.length === 0) {
    return null;
  }

  const db = getDb();
  const now = formatNowTimestamp();
  const termsJson = JSON.stringify(cleanedTerms);
  db.prepare(
    `INSERT INTO custom_lexicon (source_key, source_display, source_lang, target_lang, terms_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_key, target_lang) DO UPDATE SET
       source_display = excluded.source_display,
       source_lang = CASE WHEN excluded.source_lang != '' THEN excluded.source_lang ELSE custom_lexicon.source_lang END,
       terms_json = excluded.terms_json,
       updated_at = excluded.updated_at`,
  ).run(sourceKey, sourceDisplay || sourceKey, sourceLang, targetLang, termsJson, now);

  const row = db
    .prepare(
      'SELECT id, source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon WHERE source_key = ? AND target_lang = ?',
    )
    .get(sourceKey, targetLang) as
    | {
        id: number;
        source_key: string;
        source_display: string;
        source_lang: string;
        target_lang: string;
        terms_json: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: Number(row.id),
    source_key: row.source_key,
    source_display: row.source_display,
    source_lang: row.source_lang,
    target_lang: row.target_lang,
    terms: cleanedTerms,
    updated_at: row.updated_at,
  };
}

export function deleteCustomLexiconEntry(opts: {
  id?: number;
  sourceText?: string;
  sourceKey?: string;
  targetLang?: string;
  clearAll?: boolean;
}): { removed: number; total: number } {
  const db = getDb();
  let removed = 0;
  if (opts.clearAll) {
    const res = db.prepare('DELETE FROM custom_lexicon').run();
    removed = Number(res.changes || 0);
  } else if (typeof opts.id === 'number') {
    const res = db.prepare('DELETE FROM custom_lexicon WHERE id = ?').run(opts.id);
    removed = Number(res.changes || 0);
  } else {
    const sk = normalizeLexiconSourceKey(opts.sourceKey || opts.sourceText || '');
    const tl = String(opts.targetLang || '').trim().toLowerCase();
    if (sk && tl) {
      const res = db.prepare('DELETE FROM custom_lexicon WHERE source_key = ? AND target_lang = ?').run(sk, tl);
      removed = Number(res.changes || 0);
    } else if (sk) {
      const res = db.prepare('DELETE FROM custom_lexicon WHERE source_key = ?').run(sk);
      removed = Number(res.changes || 0);
    }
  }
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM custom_lexicon').get() as { cnt: number } | undefined;
  return { removed, total: Number(cntRow?.cnt || 0) };
}

export function listCustomLexiconEntries(query = ''): { total: number; entries: CustomLexiconRecord[] } {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon ORDER BY updated_at DESC, id DESC',
    )
    .all() as Array<{
    id: number;
    source_key: string;
    source_display: string;
    source_lang: string;
    target_lang: string;
    terms_json: string;
    updated_at: string;
  }>;

  const allEntries: CustomLexiconRecord[] = rows.map((r) => {
    let terms: string[] = [];
    try {
      const parsed = JSON.parse(r.terms_json);
      if (Array.isArray(parsed)) terms = cleanCustomLexiconTerms(parsed.map((x) => String(x || '')));
    } catch {
      terms = [];
    }
    return {
      id: Number(r.id),
      source_key: r.source_key,
      source_display: r.source_display || r.source_key,
      source_lang: r.source_lang || '',
      target_lang: r.target_lang,
      terms,
      updated_at: r.updated_at,
    };
  });

  const q = query.trim().toLowerCase();
  const filtered = q
    ? allEntries.filter(
        (e) =>
          e.source_key.includes(q) ||
          e.source_display.toLowerCase().includes(q) ||
          e.terms.some((t) => t.toLowerCase().includes(q)),
      )
    : allEntries;

  return {
    total: allEntries.length,
    entries: filtered.slice(0, 500),
  };
}

export function exportAllCustomLexiconEntries(): Array<{
  source_key: string;
  source_display: string;
  source_lang: string;
  target_lang: string;
  terms: string[];
  updated_at: string;
}> {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT source_key, source_display, source_lang, target_lang, terms_json, updated_at FROM custom_lexicon ORDER BY id ASC',
    )
    .all() as Array<{
    source_key: string;
    source_display: string;
    source_lang: string;
    target_lang: string;
    terms_json: string;
    updated_at: string;
  }>;

  const out: Array<{
    source_key: string;
    source_display: string;
    source_lang: string;
    target_lang: string;
    terms: string[];
    updated_at: string;
  }> = [];

  for (const r of rows) {
    let terms: string[] = [];
    try {
      const parsed = JSON.parse(r.terms_json);
      if (Array.isArray(parsed)) terms = cleanCustomLexiconTerms(parsed.map((x) => String(x || '')));
    } catch {
      terms = [];
    }
    if (terms.length === 0) continue;
    out.push({
      source_key: r.source_key,
      source_display: r.source_display || r.source_key,
      source_lang: r.source_lang || '',
      target_lang: r.target_lang,
      terms,
      updated_at: r.updated_at,
    });
  }
  return out;
}

export function replaceCustomLexiconEntries(
  entries: Array<{
    source_key?: string;
    source_display?: string;
    source_text?: string;
    source_lang?: string;
    target_lang?: string;
    terms?: unknown[];
    updated_at?: string;
  }>,
  mode: 'merge' | 'overwrite' = 'merge',
): { imported: number; total: number; importedCount: number; totalCount: number } {
  const db = getDb();
  const now = formatNowTimestamp();
  let imported = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (mode === 'overwrite') {
      db.prepare('DELETE FROM custom_lexicon').run();
    }
    const upsertStmt = db.prepare(
      `INSERT INTO custom_lexicon (source_key, source_display, source_lang, target_lang, terms_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_key, target_lang) DO UPDATE SET
         source_display = excluded.source_display,
         source_lang = CASE WHEN excluded.source_lang != '' THEN excluded.source_lang ELSE custom_lexicon.source_lang END,
         terms_json = excluded.terms_json,
         updated_at = excluded.updated_at`,
    );
    for (const item of entries || []) {
      if (!item || typeof item !== 'object') continue;
      const sourceDisplay = String(item.source_display || item.source_text || item.source_key || '').trim();
      const sourceKey = normalizeLexiconSourceKey(String(item.source_key || sourceDisplay));
      const tl = String(item.target_lang || '').trim().toLowerCase();
      const sl = String(item.source_lang || '').trim().toLowerCase();
      const rawTerms = Array.isArray(item.terms) ? item.terms : [];
      const cleanedTerms = cleanCustomLexiconTerms(rawTerms.map((x) => String(x || '')));
      if (!sourceKey || !['zh', 'en', 'ja', 'ko'].includes(tl) || cleanedTerms.length === 0) {
        continue;
      }
      upsertStmt.run(
        sourceKey,
        sourceDisplay || sourceKey,
        sl,
        tl,
        JSON.stringify(cleanedTerms),
        String(item.updated_at || now),
      );
      imported += 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }

  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM custom_lexicon').get() as { cnt: number } | undefined;
  const total = Number(cntRow?.cnt || 0);
  return { imported, total, importedCount: imported, totalCount: total };
}

export interface AiFilterRecordRow {
  id: number;
  preset_id: string;
  preset_name: string;
  verdict: 'passed' | 'rejected';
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
  local_path?: string;
  local_pruned?: number;
  created_at: string;
}

export interface AiFilterPresetCounts {
  preset_id: string;
  preset_name: string;
  passed: number;
  rejected: number;
}

export interface AiFilterCountsSummary {
  passed: number;
  rejected: number;
  byPreset: Record<string, AiFilterPresetCounts>;
}

export function getAiFilterCounts(): AiFilterCountsSummary {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT preset_id, MAX(preset_name) AS preset_name, verdict, COUNT(*) AS cnt
       FROM ai_filter_records
       GROUP BY preset_id, verdict`,
    )
    .all() as Array<{
    preset_id: string;
    preset_name: string;
    verdict: string;
    cnt: number;
  }>;
  const counts: AiFilterCountsSummary = { passed: 0, rejected: 0, byPreset: {} };
  for (const r of rows) {
    const pid = normalizeRecordPresetId(r.preset_id);
    const pname = normalizeRecordPresetName(r.preset_name, pid);
    const v = String(r.verdict || '').trim().toLowerCase();
    const cnt = Number(r.cnt || 0);
    if (!counts.byPreset[pid]) {
      counts.byPreset[pid] = {
        preset_id: pid,
        preset_name: pname,
        passed: 0,
        rejected: 0,
      };
    } else if (pname && counts.byPreset[pid].preset_name === pid) {
      counts.byPreset[pid].preset_name = pname;
    }
    if (v === 'passed') {
      counts.passed += cnt;
      counts.byPreset[pid].passed += cnt;
    } else if (v === 'rejected') {
      counts.rejected += cnt;
      counts.byPreset[pid].rejected += cnt;
    }
  }
  return counts;
}

export function loadAiFilterIndex(opts?: {
  passedPresetIds?: string[];
  rejectedPresetIds?: string[];
}): {
  passedPairs: Set<string>;
  passedIds: Set<string>;
  rejectedPairs: Set<string>;
  rejectedIds: Set<string>;
  counts: AiFilterCountsSummary;
} {
  const db = getDb();
  const passedPairs = new Set<string>();
  const passedIds = new Set<string>();
  const rejectedPairs = new Set<string>();
  const rejectedIds = new Set<string>();

  const loadForVerdict = (
    verdict: 'passed' | 'rejected',
    presetIds: string[] | undefined,
    pairTarget: Set<string>,
    idTarget: Set<string>,
  ) => {
    if (Array.isArray(presetIds)) {
      const cleanIds = presetIds.map((x) => normalizeRecordPresetId(x)).filter(Boolean);
      if (cleanIds.length === 0) return;
      const placeholders = cleanIds.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT x_pair_key, x_tweet_id FROM ai_filter_records WHERE verdict = ? AND preset_id IN (${placeholders})`,
        )
        .all(verdict, ...cleanIds) as Array<{ x_pair_key: string; x_tweet_id: string }>;
      for (const r of rows) {
        const pk = String(r.x_pair_key || '').trim();
        const tid = String(r.x_tweet_id || '').trim();
        if (pk) pairTarget.add(pk);
        else if (tid) idTarget.add(tid);
      }
      return;
    }
    const rows = db
      .prepare('SELECT x_pair_key, x_tweet_id FROM ai_filter_records WHERE verdict = ?')
      .all(verdict) as Array<{ x_pair_key: string; x_tweet_id: string }>;
    for (const r of rows) {
      const pk = String(r.x_pair_key || '').trim();
      const tid = String(r.x_tweet_id || '').trim();
      if (pk) pairTarget.add(pk);
      else if (tid) idTarget.add(tid);
    }
  };

  loadForVerdict('passed', opts?.passedPresetIds, passedPairs, passedIds);
  loadForVerdict('rejected', opts?.rejectedPresetIds, rejectedPairs, rejectedIds);

  return {
    passedPairs,
    passedIds,
    rejectedPairs,
    rejectedIds,
    counts: getAiFilterCounts(),
  };
}

export function upsertAiFilterRecord(input: {
  preset_id?: string;
  preset_name?: string;
  verdict: 'passed' | 'rejected';
  x_pair_key: string;
  x_tweet_id?: string;
  author?: string;
  filename?: string;
  media_url?: string;
  thumb_url?: string;
  orig_url?: string;
  source_url?: string;
  reason?: string;
  model?: string;
  local_path?: string;
  local_pruned?: number | boolean;
  created_at?: string;
}): void {
  const db = getDb();
  const presetId = normalizeRecordPresetId(input.preset_id);
  const presetName = normalizeRecordPresetName(input.preset_name, presetId);
  const v = input.verdict === 'passed' ? 'passed' : 'rejected';
  const pk = String(input.x_pair_key || input.x_tweet_id || input.filename || input.media_url || '')
    .trim()
    .slice(0, 160);
  if (!pk) return;
  const tid = String(input.x_tweet_id || '').trim().slice(0, 64);
  const ts = String(input.created_at || formatNowTimestamp()).trim();
  const localPath = v === 'passed' ? String(input.local_path || '').trim().slice(0, 1024) : '';
  const localPruned = input.local_pruned ? 1 : 0;

  if (v === 'passed') {
    db.prepare(
      "DELETE FROM ai_filter_records WHERE preset_id = ? AND verdict = 'rejected' AND x_pair_key = ?",
    ).run(presetId, pk);
  }
  db.prepare(
    `INSERT INTO ai_filter_records (
       preset_id, preset_name, verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, local_path, local_pruned, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(preset_id, verdict, x_pair_key) DO UPDATE SET
       preset_name = CASE WHEN excluded.preset_name != '' THEN excluded.preset_name ELSE ai_filter_records.preset_name END,
       x_tweet_id = CASE WHEN excluded.x_tweet_id != '' THEN excluded.x_tweet_id ELSE ai_filter_records.x_tweet_id END,
       author = CASE WHEN excluded.author != '' THEN excluded.author ELSE ai_filter_records.author END,
       filename = CASE WHEN excluded.filename != '' THEN excluded.filename ELSE ai_filter_records.filename END,
       media_url = CASE WHEN excluded.media_url != '' THEN excluded.media_url ELSE ai_filter_records.media_url END,
       thumb_url = CASE WHEN excluded.thumb_url != '' THEN excluded.thumb_url ELSE ai_filter_records.thumb_url END,
       orig_url = CASE WHEN excluded.orig_url != '' THEN excluded.orig_url ELSE ai_filter_records.orig_url END,
       source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE ai_filter_records.source_url END,
       reason = excluded.reason,
       model = excluded.model,
       local_path = CASE WHEN excluded.local_path != '' THEN excluded.local_path ELSE ai_filter_records.local_path END,
       local_pruned = CASE WHEN excluded.local_path != '' THEN excluded.local_pruned ELSE ai_filter_records.local_pruned END,
       created_at = excluded.created_at`,
  ).run(
    presetId,
    presetName,
    v,
    pk,
    tid,
    String(input.author || '').trim().slice(0, 120),
    String(input.filename || '').trim().slice(0, 255),
    String(input.media_url || '').trim().slice(0, 600),
    String(input.thumb_url || '').trim().slice(0, 600),
    String(input.orig_url || '').trim().slice(0, 600),
    String(input.source_url || '').trim().slice(0, 400),
    String(input.reason || '').trim().slice(0, 300),
    String(input.model || '').trim().slice(0, 120),
    localPath,
    localPruned,
    ts,
  );
}

export function markAiFilterLocalPruned(opts: {
  presetId?: string;
  mediaKey?: string;
  localPath?: string;
}): number {
  const db = getDb();
  const lp = String(opts.localPath || '').trim();
  const rawMk = String(opts.mediaKey || '').trim();
  const barePk = rawMk.startsWith('x:') ? rawMk.slice(2).trim() : rawMk;
  const pid = opts.presetId ? normalizeRecordPresetId(opts.presetId) : '';
  let changes = 0;

  if (lp) {
    const resolvedLp = path.resolve(lp);
    const info = db
      .prepare(
        "UPDATE ai_filter_records SET local_pruned = 1 WHERE verdict = 'passed' AND (local_path = ? OR local_path = ?)",
      )
      .run(lp, resolvedLp);
    changes += Number(info.changes || 0);
  }

  if (rawMk || barePk) {
    const keys = expandTgMediaKeys([rawMk, barePk].filter(Boolean));
    if (keys.length > 0) {
      const ph = keys.map(() => '?').join(', ');
      if (pid) {
        const info = db
          .prepare(
            `UPDATE ai_filter_records SET local_pruned = 1
             WHERE preset_id = ? AND verdict = 'passed' AND x_pair_key IN (${ph})`,
          )
          .run(pid, ...keys);
        changes += Number(info.changes || 0);
      } else {
        const info = db
          .prepare(
            `UPDATE ai_filter_records SET local_pruned = 1
             WHERE verdict = 'passed' AND x_pair_key IN (${ph})`,
          )
          .run(...keys);
        changes += Number(info.changes || 0);
      }
    }
  }
  return changes;
}

export function listAiFilterRecords(
  verdict: 'all' | 'passed' | 'rejected' = 'all',
  query = '',
  presetId = '',
): { counts: AiFilterCountsSummary; records: AiFilterRecordRow[] } {
  const db = getDb();
  const v = String(verdict || 'all').trim().toLowerCase();
  const pid = String(presetId || '').trim();
  const whereClauses: string[] = [];
  const params: Array<string> = [];
  if (v === 'passed' || v === 'rejected') {
    whereClauses.push('verdict = ?');
    params.push(v);
  }
  if (pid && pid !== 'all') {
    whereClauses.push('preset_id = ?');
    params.push(normalizeRecordPresetId(pid));
  }
  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, preset_id, preset_name, verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, local_path, local_pruned, created_at
       FROM ai_filter_records
       ${whereSql}
       ORDER BY id DESC`,
    )
    .all(...params) as unknown as AiFilterRecordRow[];

  const counts = getAiFilterCounts();
  const ql = query.trim().toLowerCase();
  const filtered = ql
    ? rows.filter(
        (r) =>
          (r.preset_name || '').toLowerCase().includes(ql) ||
          (r.preset_id || '').toLowerCase().includes(ql) ||
          (r.x_pair_key || '').toLowerCase().includes(ql) ||
          (r.x_tweet_id || '').toLowerCase().includes(ql) ||
          (r.author || '').toLowerCase().includes(ql) ||
          (r.filename || '').toLowerCase().includes(ql) ||
          (r.reason || '').toLowerCase().includes(ql) ||
          (r.source_url || '').toLowerCase().includes(ql) ||
          (r.model || '').toLowerCase().includes(ql),
      )
    : rows;
  return { counts, records: filtered.slice(0, 500) };
}

export function deleteAiFilterRecords(opts: {
  id?: number;
  verdict?: 'passed' | 'rejected';
  presetId?: string;
  clearAll?: boolean;
}): {
  removed: number;
  tgSentRemoved: number;
  tgRecallTargets: TgRecallTargetGroup[];
  counts: AiFilterCountsSummary;
} {
  const db = getDb();
  let removed = 0;
  let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };

  if (opts.clearAll) {
    const whereClauses: string[] = [];
    const params: Array<string> = [];
    const v = opts.verdict === 'passed' || opts.verdict === 'rejected' ? opts.verdict : '';
    if (v) {
      whereClauses.push('verdict = ?');
      params.push(v);
    }
    const pid = String(opts.presetId || '').trim();
    if (pid && pid !== 'all') {
      whereClauses.push('preset_id = ?');
      params.push(normalizeRecordPresetId(pid));
    }
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const passedRows = db
      .prepare(`SELECT preset_id, verdict, x_pair_key, x_tweet_id FROM ai_filter_records ${whereSql}`)
      .all(...params) as Array<{ preset_id: string; verdict: string; x_pair_key: string; x_tweet_id: string }>;
    const cleanupItems = passedRows
      .filter((r) => String(r.verdict || '').toLowerCase() === 'passed')
      .map((r) => ({
        presetId: String(r.preset_id || ''),
        mediaKeys: [String(r.x_pair_key || ''), String(r.x_tweet_id || '')].filter(Boolean),
      }))
      .filter((x) => x.mediaKeys.length > 0);

    db.exec('BEGIN IMMEDIATE');
    try {
      if (cleanupItems.length > 0) {
        tgCleanup = consumeAiTgSentRecords(db, cleanupItems, false);
      }
      const info = db.prepare(`DELETE FROM ai_filter_records ${whereSql}`).run(...params);
      removed = Number(info.changes || 0);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  } else if (typeof opts.id === 'number') {
    const targetRow = db
      .prepare('SELECT id, preset_id, verdict, x_pair_key, x_tweet_id FROM ai_filter_records WHERE id = ?')
      .get(opts.id) as
      | { id: number; preset_id: string; verdict: string; x_pair_key: string; x_tweet_id: string }
      | undefined;
    if (targetRow) {
      const cleanupItems =
        String(targetRow.verdict || '').toLowerCase() === 'passed'
          ? [
              {
                presetId: String(targetRow.preset_id || ''),
                mediaKeys: [String(targetRow.x_pair_key || ''), String(targetRow.x_tweet_id || '')].filter(Boolean),
              },
            ].filter((x) => x.mediaKeys.length > 0)
          : [];
      db.exec('BEGIN IMMEDIATE');
      try {
        if (cleanupItems.length > 0) {
          tgCleanup = consumeAiTgSentRecords(db, cleanupItems, false);
        }
        const info = db.prepare('DELETE FROM ai_filter_records WHERE id = ?').run(opts.id);
        removed = Number(info.changes || 0);
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    }
  }
  return {
    removed,
    tgSentRemoved: tgCleanup.removed,
    tgRecallTargets: tgCleanup.tgRecallTargets,
    counts: getAiFilterCounts(),
  };
}

export function renameAiFilterPresetRecords(presetId: string, newPresetName: string): number {
  const db = getDb();
  const pid = normalizeRecordPresetId(presetId);
  const pname = normalizeRecordPresetName(newPresetName, pid);
  const info = db
    .prepare('UPDATE ai_filter_records SET preset_name = ? WHERE preset_id = ?')
    .run(pname, pid);
  return Number(info.changes || 0);
}

export function lookupAiRecordMediaUrls(opts: {
  xPairKey?: string;
  xTweetId?: string;
  filename?: string;
}): { thumb_url: string; orig_url: string; media_url: string } | null {
  const db = getDb();
  const pk = String(opts.xPairKey || '').trim();
  const tid = String(opts.xTweetId || '').trim();
  const fname = String(opts.filename || '').trim();
  type RowT = { thumb_url: string; orig_url: string; media_url: string };
  let row: RowT | undefined;
  if (pk) {
    row = db
      .prepare(
        `SELECT thumb_url, orig_url, media_url
         FROM ai_filter_records
         WHERE x_pair_key = ? AND (thumb_url != '' OR orig_url != '' OR media_url != '')
         ORDER BY id DESC LIMIT 1`,
      )
      .get(pk) as RowT | undefined;
  }
  if (!row && tid) {
    row = db
      .prepare(
        `SELECT thumb_url, orig_url, media_url
         FROM ai_filter_records
         WHERE x_tweet_id = ? AND (thumb_url != '' OR orig_url != '' OR media_url != '')
         ORDER BY id DESC LIMIT 1`,
      )
      .get(tid) as RowT | undefined;
  }
  if (!row && fname) {
    row = db
      .prepare(
        `SELECT thumb_url, orig_url, media_url
         FROM ai_filter_records
         WHERE filename = ? AND (thumb_url != '' OR orig_url != '' OR media_url != '')
         ORDER BY id DESC LIMIT 1`,
      )
      .get(fname) as RowT | undefined;
  }
  if (!row) return null;
  return {
    thumb_url: String(row.thumb_url || ''),
    orig_url: String(row.orig_url || ''),
    media_url: String(row.media_url || ''),
  };
}

export function getAiFilterRecordById(recordId: number): AiFilterRecordRow | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, preset_id, preset_name, verdict, x_pair_key, x_tweet_id, author, filename, media_url, thumb_url, orig_url, source_url, reason, model, local_path, local_pruned, created_at
       FROM ai_filter_records
       WHERE id = ?`,
    )
    .get(recordId) as AiFilterRecordRow | undefined;
  return row || null;
}

export function rejectPassedAiFilterRecord(
  recordId: number,
  reason = '',
): {
  moved: number;
  alreadyRejected: boolean;
  historyRemoved: number;
  historyTotal: number;
  tgSentRemoved: number;
  tgRecallTargets: TgRecallTargetGroup[];
  counts: AiFilterCountsSummary;
} {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, preset_id, verdict, x_pair_key, x_tweet_id, filename
       FROM ai_filter_records
       WHERE id = ?`,
    )
    .get(recordId) as
    | {
        id: number;
        preset_id: string;
        verdict: string;
        x_pair_key: string;
        x_tweet_id: string;
        filename: string;
      }
    | undefined;

  if (!row) {
    throw new Error('未找到对应 AI 记录');
  }

  const verdict = String(row.verdict || '').trim().toLowerCase();
  const pid = normalizeRecordPresetId(row.preset_id);
  const pk = String(row.x_pair_key || '').trim();
  const tid = String(row.x_tweet_id || '').trim();
  const fname = String(row.filename || '').trim();

  if (verdict === 'rejected') {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    return {
      moved: 0,
      alreadyRejected: true,
      historyRemoved: 0,
      historyTotal: Number(cntRow?.cnt || 0),
      tgSentRemoved: 0,
      tgRecallTargets: [],
      counts: getAiFilterCounts(),
    };
  }

  let histRemoved = 0;
  let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };
  const isTgRec = pk.startsWith('tg:');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (pk) {
      if (isTgRec) {
        const r1 = db
          .prepare('DELETE FROM history_records WHERE platform_id = ? OR tg_key = ?')
          .run(pk, pk.slice(3));
        histRemoved += Number(r1.changes || 0);
      } else {
        const r1 = db
          .prepare('DELETE FROM history_records WHERE x_pair_key = ? OR platform_id = ?')
          .run(pk, `x:${pk}`);
        histRemoved += Number(r1.changes || 0);
      }
    }
    if (fname) {
      const targetPlat = isTgRec ? 'telegram' : 'x';
      const r2 = db
        .prepare('DELETE FROM history_records WHERE filename = ? AND platform = ?')
        .run(fname, targetPlat);
      histRemoved += Number(r2.changes || 0);
    }
    if (tid && !pk) {
      const r3 = db
        .prepare("DELETE FROM history_records WHERE x_tweet_id = ? AND x_pair_key = ''")
        .run(tid);
      histRemoved += Number(r3.changes || 0);
    }

    const mediaKeys = [pk, tid].filter(Boolean);
    if (mediaKeys.length > 0) {
      tgCleanup = consumeAiTgSentRecords(db, [{ presetId: pid, mediaKeys }], false);
    }

    db.prepare(
      "DELETE FROM ai_filter_records WHERE preset_id = ? AND verdict = 'rejected' AND x_pair_key = ? AND id != ?",
    ).run(pid, pk, recordId);

    const newReason = String(reason || '').trim().slice(0, 300) || '人工移入淘汰';
    db.prepare(
      "UPDATE ai_filter_records SET verdict = 'rejected', reason = ?, local_pruned = 0, created_at = ? WHERE id = ?",
    ).run(newReason, formatNowTimestamp(), recordId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }

  if (histRemoved > 0) {
    syncHistoryTxtFromDb(db);
  }
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  return {
    moved: 1,
    alreadyRejected: false,
    historyRemoved: histRemoved,
    historyTotal: Number(cntRow?.cnt || 0),
    tgSentRemoved: tgCleanup.removed,
    tgRecallTargets: tgCleanup.tgRecallTargets,
    counts: getAiFilterCounts(),
  };
}

export function syncDeletedFilesWithLedgers(relPaths: string[]): {
  historyRemoved: number;
  historyTotal: number;
  aiMovedToRejected: number;
  tgSentRemoved: number;
  tgRecallTargets: TgRecallTargetGroup[];
  counts: AiFilterCountsSummary;
} {
  const db = getDb();
  const cleanPaths = (Array.isArray(relPaths) ? relPaths : [])
    .map((p) => String(p || '').trim())
    .filter(Boolean);

  if (cleanPaths.length === 0) {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    return {
      historyRemoved: 0,
      historyTotal: Number(cntRow?.cnt || 0),
      aiMovedToRejected: 0,
      tgSentRemoved: 0,
      tgRecallTargets: [],
      counts: getAiFilterCounts(),
    };
  }

  let historyRemoved = 0;
  let aiMovedToRejected = 0;
  let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };
  const cleanupItems: Array<{ presetId?: string; mediaKeys: string[] }> = [];
  const nowTs = formatNowTimestamp();

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const relPath of cleanPaths) {
      const base = path.posix.basename(relPath.replace(/\\/g, '/')).trim();
      const pairMatch = base.match(/(\d{15,20}_\d{1,3})/) || relPath.match(/(\d{15,20}_\d{1,3})/);
      const pairKey = pairMatch ? pairMatch[1] : '';
      const tidMatch = pairKey ? null : base.match(/^(\d{15,20})/);
      const tweetId = pairKey ? pairKey.split('_')[0] : tidMatch ? tidMatch[1] : '';

      if (pairKey) {
        const r1 = db
          .prepare('DELETE FROM history_records WHERE x_pair_key = ? OR platform_id = ?')
          .run(pairKey, `x:${pairKey}`);
        historyRemoved += Number(r1.changes || 0);
      }
      if (base) {
        const r2 = db.prepare('DELETE FROM history_records WHERE filename = ?').run(base);
        historyRemoved += Number(r2.changes || 0);
      }
      if (tweetId && !pairKey) {
        const r3 = db
          .prepare("DELETE FROM history_records WHERE x_tweet_id = ? AND x_pair_key = ''")
          .run(tweetId);
        historyRemoved += Number(r3.changes || 0);
      }

      const matchedAiRows: Array<{ id: number; preset_id: string; x_pair_key: string; x_tweet_id: string }> = [];
      const seenIds = new Set<number>();
      const pushRows = (
        rows: Array<{ id: number; preset_id: string; x_pair_key: string; x_tweet_id: string }>,
      ) => {
        for (const r of rows) {
          if (!seenIds.has(r.id)) {
            seenIds.add(r.id);
            matchedAiRows.push(r);
          }
        }
      };

      if (pairKey) {
        pushRows(
          db
            .prepare("SELECT id, preset_id, x_pair_key, x_tweet_id FROM ai_filter_records WHERE verdict = 'passed' AND x_pair_key = ?")
            .all(pairKey) as Array<{ id: number; preset_id: string; x_pair_key: string; x_tweet_id: string }>,
        );
      }
      if (base) {
        pushRows(
          db
            .prepare("SELECT id, preset_id, x_pair_key, x_tweet_id FROM ai_filter_records WHERE verdict = 'passed' AND filename = ?")
            .all(base) as Array<{ id: number; preset_id: string; x_pair_key: string; x_tweet_id: string }>,
        );
      }
      if (tweetId && !pairKey) {
        pushRows(
          db
            .prepare("SELECT id, preset_id, x_pair_key, x_tweet_id FROM ai_filter_records WHERE verdict = 'passed' AND x_tweet_id = ? AND x_pair_key = ''")
            .all(tweetId) as Array<{ id: number; preset_id: string; x_pair_key: string; x_tweet_id: string }>,
        );
      }

      for (const aiRow of matchedAiRows) {
        const aiPk = String(aiRow.x_pair_key || '').trim();
        const aiTid = String(aiRow.x_tweet_id || '').trim();
        if (aiPk.startsWith('tg:')) {
          const rTg = db
            .prepare('DELETE FROM history_records WHERE platform_id = ? OR tg_key = ?')
            .run(aiPk, aiPk.slice(3));
          historyRemoved += Number(rTg.changes || 0);
        }
        const mkeys = [aiPk, aiTid].filter(Boolean);
        if (mkeys.length > 0) {
          cleanupItems.push({ presetId: String(aiRow.preset_id || ''), mediaKeys: mkeys });
        }
        db.prepare(
          "DELETE FROM ai_filter_records WHERE preset_id = ? AND verdict = 'rejected' AND x_pair_key = ? AND id != ?",
        ).run(aiRow.preset_id, aiPk, aiRow.id);
        const upd = db
          .prepare(
            "UPDATE ai_filter_records SET verdict = 'rejected', reason = '图库已删除', local_pruned = 0, created_at = ? WHERE id = ?",
          )
          .run(nowTs, aiRow.id);
        aiMovedToRejected += Number(upd.changes || 0);
      }

      if (matchedAiRows.length === 0 && pairKey) {
        cleanupItems.push({ mediaKeys: [pairKey] });
      }
    }
    if (cleanupItems.length > 0) {
      tgCleanup = consumeAiTgSentRecords(db, cleanupItems, false);
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }

  if (historyRemoved > 0) {
    syncHistoryTxtFromDb(db);
  }
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  return {
    historyRemoved,
    historyTotal: Number(cntRow?.cnt || 0),
    aiMovedToRejected,
    tgSentRemoved: tgCleanup.removed,
    tgRecallTargets: tgCleanup.tgRecallTargets,
    counts: getAiFilterCounts(),
  };
}

function scanDirFilesQuick(dirPath: string): {
  byName: Map<string, string>;
  byPair: Map<string, string>;
} {
  const byName = new Map<string, string>();
  const byPair = new Map<string, string>();
  if (!dirPath || !fs.existsSync(dirPath)) return { byName, byPair };
  const walk = (cur: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full);
        continue;
      }
      if (!ent.isFile() || ent.isSymbolicLink()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!MEDIA_EXTENSIONS.has(ext)) continue;
      const nl = ent.name.toLowerCase();
      if (!byName.has(nl)) byName.set(nl, full);
      const pm = ent.name.match(/(?:^|[^0-9])(\d{15,20}_\d{1,3})(?:[^0-9]|$)/);
      if (pm && !byPair.has(pm[1])) byPair.set(pm[1], full);
    }
  };
  walk(dirPath);
  return { byName, byPair };
}

export function reconcileLocallyDeletedAiFiles(opts: {
  outputDir: string;
  presets?: Array<{ id?: string; name?: string; folderName?: string }>;
  deleteLocalEnabled?: boolean;
}): {
  movedToRejected: number;
  historyRemoved: number;
  historyTotal: number;
  tgSentRemoved: number;
  tgRecallTargets: TgRecallTargetGroup[];
  counts: AiFilterCountsSummary;
} {
  const db = getDb();
  const rootRaw = String(opts.outputDir || '').trim();
  if (!rootRaw) {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    return {
      movedToRejected: 0,
      historyRemoved: 0,
      historyTotal: Number(cntRow?.cnt || 0),
      tgSentRemoved: 0,
      tgRecallTargets: [],
      counts: getAiFilterCounts(),
    };
  }
  const resolvedRoot = path.resolve(rootRaw);
  try {
    if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
      const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
      return {
        movedToRejected: 0,
        historyRemoved: 0,
        historyTotal: Number(cntRow?.cnt || 0),
        tgSentRemoved: 0,
        tgRecallTargets: [],
        counts: getAiFilterCounts(),
      };
    }
  } catch {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    return {
      movedToRejected: 0,
      historyRemoved: 0,
      historyTotal: Number(cntRow?.cnt || 0),
      tgSentRemoved: 0,
      tgRecallTargets: [],
      counts: getAiFilterCounts(),
    };
  }

  const passedRows = db
    .prepare(
      `SELECT id, preset_id, preset_name, x_pair_key, x_tweet_id, filename, local_path, COALESCE(local_pruned, 0) AS local_pruned
       FROM ai_filter_records
       WHERE verdict = 'passed' AND COALESCE(local_pruned, 0) = 0`,
    )
    .all() as Array<{
    id: number;
    preset_id: string;
    preset_name: string;
    x_pair_key: string;
    x_tweet_id: string;
    filename: string;
    local_path: string;
    local_pruned: number;
  }>;

  if (passedRows.length === 0) {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
    return {
      movedToRejected: 0,
      historyRemoved: 0,
      historyTotal: Number(cntRow?.cnt || 0),
      tgSentRemoved: 0,
      tgRecallTargets: [],
      counts: getAiFilterCounts(),
    };
  }

  const presetFolderLookup = new Map<string, string>();
  for (const p of opts.presets || []) {
    const pid = normalizeRecordPresetId(p?.id);
    const folderRaw = String(p?.folderName || p?.name || '').trim();
    if (pid && folderRaw) {
      presetFolderLookup.set(pid, sanitizePresetFolderName(folderRaw, undefined, pid));
    }
  }

  const resolvePresetDirForRow = (row: { preset_id: string; preset_name: string }): string => {
    const pid = normalizeRecordPresetId(row.preset_id);
    const safeFolder =
      presetFolderLookup.get(pid) ||
      sanitizePresetFolderName(String(row.preset_name || '').trim() || pid, undefined, pid);
    const candidate = path.resolve(resolvedRoot, safeFolder);
    if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
      return '';
    }
    return candidate;
  };

  let sentMediaKeysSet: Set<string> | null = null;
  const getSentMediaKeysSet = () => {
    if (sentMediaKeysSet) return sentMediaKeysSet;
    const s = new Set<string>();
    const sRows = db.prepare('SELECT media_key FROM ai_tg_sent_records').all() as Array<{ media_key: string }>;
    for (const r of sRows) {
      const k = String(r.media_key || '').trim();
      if (k) s.add(k);
    }
    sentMediaKeysSet = s;
    return s;
  };

  const presetScanCache = new Map<string, { exists: boolean; byName: Map<string, string>; byPair: Map<string, string> }>();
  const getPresetScan = (presetDir: string) => {
    let cached = presetScanCache.get(presetDir);
    if (cached) return cached;
    let exists = false;
    try {
      exists = Boolean(presetDir) && fs.existsSync(presetDir) && fs.statSync(presetDir).isDirectory();
    } catch {
      exists = false;
    }
    const scanned = exists ? scanDirFilesQuick(presetDir) : { byName: new Map<string, string>(), byPair: new Map<string, string>() };
    cached = { exists, ...scanned };
    presetScanCache.set(presetDir, cached);
    return cached;
  };

  const missingRows: typeof passedRows = [];
  const repairPathUpdates: Array<{ id: number; localPath: string }> = [];
  const pruneMarkIds: number[] = [];

  for (const row of passedRows) {
    const lp = String(row.local_path || '').trim();
    const fname = row.filename ? path.basename(String(row.filename).trim()) : '';
    const pk = String(row.x_pair_key || '').trim();
    const presetDir = resolvePresetDirForRow(row);

    if (lp) {
      const lpResolved = path.resolve(lp);
      if (lpResolved !== resolvedRoot && !lpResolved.startsWith(resolvedRoot + path.sep)) {
        // File lives under a different root output_dir; do not false-positive
        continue;
      }
      try {
        if (fs.existsSync(lpResolved) && fs.statSync(lpResolved).isFile()) {
          continue;
        }
      } catch {
        // treat as missing below unless found in current presetDir
      }
      if (presetDir) {
        const pScan = getPresetScan(presetDir);
        const foundAlternative =
          (fname ? pScan.byName.get(fname.toLowerCase()) : undefined) ||
          (pk && !pk.startsWith('tg:') ? pScan.byPair.get(pk) : undefined);
        if (foundAlternative) {
          repairPathUpdates.push({ id: row.id, localPath: foundAlternative });
          continue;
        }
      }
      missingRows.push(row);
      continue;
    }

    // Legacy row without recorded local_path: be conservative to avoid false positives
    if (opts.deleteLocalEnabled) {
      const sentSet = getSentMediaKeysSet();
      const variants = expandTgMediaKeys([pk, String(row.x_tweet_id || '').trim()].filter(Boolean));
      if (variants.some((v) => sentSet.has(v))) {
        pruneMarkIds.push(row.id);
        continue;
      }
    }
    if (!presetDir) continue;
    const pScan = getPresetScan(presetDir);
    if (!pScan.exists) continue;
    const found =
      (fname ? pScan.byName.get(fname.toLowerCase()) : undefined) ||
      (pk && !pk.startsWith('tg:') ? pScan.byPair.get(pk) : undefined);
    if (found) {
      repairPathUpdates.push({ id: row.id, localPath: found });
    } else if (fname) {
      missingRows.push(row);
    }
  }

  let movedToRejected = 0;
  let historyRemoved = 0;
  let tgCleanup = { removed: 0, tgRecallTargets: [] as TgRecallTargetGroup[] };
  const nowTs = formatNowTimestamp();

  if (repairPathUpdates.length > 0 || pruneMarkIds.length > 0 || missingRows.length > 0) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const upd of repairPathUpdates) {
        db.prepare("UPDATE ai_filter_records SET local_path = ? WHERE id = ? AND verdict = 'passed'").run(
          upd.localPath,
          upd.id,
        );
      }
      for (const pidMark of pruneMarkIds) {
        db.prepare("UPDATE ai_filter_records SET local_pruned = 1 WHERE id = ? AND verdict = 'passed'").run(pidMark);
      }

      const cleanupItems: Array<{ presetId?: string; mediaKeys: string[] }> = [];
      for (const row of missingRows) {
        const pid = normalizeRecordPresetId(row.preset_id);
        const pk = String(row.x_pair_key || '').trim();
        const tid = String(row.x_tweet_id || '').trim();
        const fname = String(row.filename || '').trim();
        const isTgRec = pk.startsWith('tg:');

        if (pk) {
          if (isTgRec) {
            const r1 = db
              .prepare('DELETE FROM history_records WHERE platform_id = ? OR tg_key = ?')
              .run(pk, pk.slice(3));
            historyRemoved += Number(r1.changes || 0);
          } else {
            const r1 = db
              .prepare('DELETE FROM history_records WHERE x_pair_key = ? OR platform_id = ?')
              .run(pk, `x:${pk}`);
            historyRemoved += Number(r1.changes || 0);
          }
        }
        if (fname) {
          const r2 = db
            .prepare('DELETE FROM history_records WHERE filename = ? AND platform = ?')
            .run(fname, isTgRec ? 'telegram' : 'x');
          historyRemoved += Number(r2.changes || 0);
        }
        if (tid && !pk) {
          const r3 = db
            .prepare("DELETE FROM history_records WHERE x_tweet_id = ? AND x_pair_key = ''")
            .run(tid);
          historyRemoved += Number(r3.changes || 0);
        }

        const mkeys = [pk, tid].filter(Boolean);
        if (mkeys.length > 0) {
          cleanupItems.push({ presetId: pid, mediaKeys: mkeys });
        }

        db.prepare(
          "DELETE FROM ai_filter_records WHERE preset_id = ? AND verdict = 'rejected' AND x_pair_key = ? AND id != ?",
        ).run(pid, pk, row.id);
        const upd = db
          .prepare(
            "UPDATE ai_filter_records SET verdict = 'rejected', reason = '本地文件已删除', local_pruned = 0, created_at = ? WHERE id = ?",
          )
          .run(nowTs, row.id);
        movedToRejected += Number(upd.changes || 0);
      }
      if (cleanupItems.length > 0) {
        tgCleanup = consumeAiTgSentRecords(db, cleanupItems, false);
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  if (historyRemoved > 0) {
    syncHistoryTxtFromDb(db);
  }
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM history_records').get() as { cnt: number } | undefined;
  return {
    movedToRejected,
    historyRemoved,
    historyTotal: Number(cntRow?.cnt || 0),
    tgSentRemoved: tgCleanup.removed,
    tgRecallTargets: tgCleanup.tgRecallTargets,
    counts: getAiFilterCounts(),
  };
}

export interface AiTgPresetGroupRow {
  tg_user_id: string;
  preset_id: string;
  group_title: string;
  chat_id: string;
  access_hash: string;
  is_megagroup: boolean;
  updated_at: string;
}

export interface TgPeerCacheRow {
  tg_user_id: string;
  chat_id: string;
  access_hash: string;
  peer_type: string;
  username: string;
  title: string;
  updated_at: string;
}

export function getAiTgPresetGroup(presetId: string, tgUserId = ''): AiTgPresetGroupRow | null {
  const db = getDb();
  const pid = normalizeRecordPresetId(presetId);
  const uid = normalizeTgUserId(tgUserId);
  let row = db
    .prepare(
      'SELECT tg_user_id, preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at FROM ai_tg_preset_groups WHERE tg_user_id = ? AND preset_id = ?',
    )
    .get(uid, pid) as
    | {
        tg_user_id: string;
        preset_id: string;
        group_title: string;
        chat_id: string;
        access_hash: string;
        is_megagroup: number;
        updated_at: string;
      }
    | undefined;
  if (!row && uid) {
    row = db
      .prepare(
        "SELECT tg_user_id, preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at FROM ai_tg_preset_groups WHERE tg_user_id = '' AND preset_id = ?",
      )
      .get(pid) as typeof row;
  }
  if (!row) return null;
  return {
    tg_user_id: String(row.tg_user_id || ''),
    preset_id: String(row.preset_id || ''),
    group_title: String(row.group_title || ''),
    chat_id: String(row.chat_id || ''),
    access_hash: String(row.access_hash || ''),
    is_megagroup: Boolean(row.is_megagroup),
    updated_at: String(row.updated_at || ''),
  };
}

export function getAiTgPresetGroupByChatId(chatId: string, tgUserId = ''): AiTgPresetGroupRow | null {
  const db = getDb();
  const cid = String(chatId || '').trim().slice(0, 64);
  if (!cid) return null;
  const uid = normalizeTgUserId(tgUserId);
  const row = db
    .prepare(
      `SELECT tg_user_id, preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at
       FROM ai_tg_preset_groups
       WHERE chat_id = ? AND (tg_user_id = ? OR tg_user_id = '')
       ORDER BY CASE WHEN tg_user_id = ? THEN 0 ELSE 1 END, updated_at DESC
       LIMIT 1`,
    )
    .get(cid, uid, uid) as
    | {
        tg_user_id: string;
        preset_id: string;
        group_title: string;
        chat_id: string;
        access_hash: string;
        is_megagroup: number;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    tg_user_id: String(row.tg_user_id || ''),
    preset_id: String(row.preset_id || ''),
    group_title: String(row.group_title || ''),
    chat_id: String(row.chat_id || ''),
    access_hash: String(row.access_hash || ''),
    is_megagroup: Boolean(row.is_megagroup),
    updated_at: String(row.updated_at || ''),
  };
}

export function upsertAiTgPresetGroup(params: {
  presetId: string;
  groupTitle: string;
  chatId: string;
  accessHash?: string;
  isMegagroup?: boolean;
  tgUserId?: string;
}): void {
  const db = getDb();
  const pid = normalizeRecordPresetId(params.presetId);
  const uid = normalizeTgUserId(params.tgUserId || '');
  const cleanTitle = String(params.groupTitle || '').trim().slice(0, 128) || pid;
  const cleanChatId = String(params.chatId || '').trim().slice(0, 64);
  if (!cleanChatId) return;
  const cleanHash = String(params.accessHash || '').trim().slice(0, 64);
  const megaFlag = params.isMegagroup !== false ? 1 : 0;
  db.prepare(
    `INSERT INTO ai_tg_preset_groups (tg_user_id, preset_id, group_title, chat_id, access_hash, is_megagroup, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tg_user_id, preset_id) DO UPDATE SET
       group_title = excluded.group_title,
       chat_id = excluded.chat_id,
       access_hash = excluded.access_hash,
       is_megagroup = excluded.is_megagroup,
       updated_at = excluded.updated_at`,
  ).run(uid, pid, cleanTitle, cleanChatId, cleanHash, megaFlag, formatNowTimestamp());
  if (uid) {
    db.prepare("DELETE FROM ai_tg_preset_groups WHERE tg_user_id = '' AND preset_id = ?").run(pid);
  }
}

export function deleteAiTgPresetGroup(presetId: string, tgUserId = ''): void {
  const db = getDb();
  const pid = normalizeRecordPresetId(presetId);
  const uid = normalizeTgUserId(tgUserId);
  if (uid) {
    db.prepare("DELETE FROM ai_tg_preset_groups WHERE (tg_user_id = ? OR tg_user_id = '') AND preset_id = ?").run(uid, pid);
  } else {
    db.prepare('DELETE FROM ai_tg_preset_groups WHERE preset_id = ?').run(pid);
  }
}

export function upsertTgPeerCache(params: {
  chatId: string;
  accessHash?: string;
  peerType?: string;
  username?: string;
  title?: string;
  tgUserId?: string;
}): void {
  const db = getDb();
  const cid = String(params.chatId || '').trim().slice(0, 64);
  if (!cid) return;
  const uid = normalizeTgUserId(params.tgUserId || '');
  db.prepare(
    `INSERT INTO tg_peer_cache (tg_user_id, chat_id, access_hash, peer_type, username, title, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tg_user_id, chat_id) DO UPDATE SET
       access_hash = CASE WHEN excluded.access_hash != '' THEN excluded.access_hash ELSE tg_peer_cache.access_hash END,
       peer_type = CASE WHEN excluded.peer_type != '' THEN excluded.peer_type ELSE tg_peer_cache.peer_type END,
       username = CASE WHEN excluded.username != '' THEN excluded.username ELSE tg_peer_cache.username END,
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE tg_peer_cache.title END,
       updated_at = excluded.updated_at`,
  ).run(
    uid,
    cid,
    String(params.accessHash || '').trim().slice(0, 64),
    String(params.peerType || '').trim().slice(0, 32),
    String(params.username || '').trim().slice(0, 128),
    String(params.title || '').trim().slice(0, 128),
    formatNowTimestamp(),
  );
}

export function upsertTgPeersBulk(
  peers: Array<{
    chatId: string;
    accessHash?: string;
    peerType?: string;
    username?: string;
    title?: string;
  }>,
  tgUserId = '',
): number {
  const db = getDb();
  if (!Array.isArray(peers) || peers.length === 0) return 0;
  const uid = normalizeTgUserId(tgUserId);
  const ts = formatNowTimestamp();
  const stmt = db.prepare(
    `INSERT INTO tg_peer_cache (tg_user_id, chat_id, access_hash, peer_type, username, title, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tg_user_id, chat_id) DO UPDATE SET
       access_hash = CASE WHEN excluded.access_hash != '' THEN excluded.access_hash ELSE tg_peer_cache.access_hash END,
       peer_type = CASE WHEN excluded.peer_type != '' THEN excluded.peer_type ELSE tg_peer_cache.peer_type END,
       username = CASE WHEN excluded.username != '' THEN excluded.username ELSE tg_peer_cache.username END,
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE tg_peer_cache.title END,
       updated_at = excluded.updated_at`,
  );
  let count = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of peers) {
      const cid = String(p.chatId || '').trim().slice(0, 64);
      if (!cid) continue;
      stmt.run(
        uid,
        cid,
        String(p.accessHash || '').trim().slice(0, 64),
        String(p.peerType || '').trim().slice(0, 32),
        String(p.username || '').trim().slice(0, 128),
        String(p.title || '').trim().slice(0, 128),
        ts,
      );
      count += 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
  return count;
}

export function getTgPeerCache(chatId: string, tgUserId = ''): TgPeerCacheRow | null {
  const db = getDb();
  const cid = String(chatId || '').trim().slice(0, 64);
  if (!cid) return null;
  const uid = normalizeTgUserId(tgUserId);
  const row = db
    .prepare(
      `SELECT tg_user_id, chat_id, access_hash, peer_type, username, title, updated_at
       FROM tg_peer_cache
       WHERE chat_id = ? AND (tg_user_id = ? OR tg_user_id = '')
       ORDER BY CASE WHEN tg_user_id = ? THEN 0 ELSE 1 END, updated_at DESC
       LIMIT 1`,
    )
    .get(cid, uid, uid) as TgPeerCacheRow | undefined;
  if (!row) return null;
  return {
    tg_user_id: String(row.tg_user_id || ''),
    chat_id: String(row.chat_id || ''),
    access_hash: String(row.access_hash || ''),
    peer_type: String(row.peer_type || ''),
    username: String(row.username || ''),
    title: String(row.title || ''),
    updated_at: String(row.updated_at || ''),
  };
}

export function loadAiTgSentKeys(targetChatId: string): Set<string> {
  const db = getDb();
  const cid = String(targetChatId || '').trim().slice(0, 64);
  if (!cid) return new Set();
  const rows = db
    .prepare('SELECT media_key FROM ai_tg_sent_records WHERE target_chat_id = ?')
    .all(cid) as Array<{ media_key: string }>;
  const out = new Set<string>();
  for (const r of rows) {
    const k = String(r.media_key || '').trim();
    if (k) out.add(k);
  }
  return out;
}

export function recordAiTgSentItems(
  targetChatId: string,
  items: Array<{
    mediaKey: string;
    presetId?: string;
    platform?: string;
    sourceUrl?: string;
    tgMsgId?: string;
    deliveryMode?: string;
  }>,
): number {
  const db = getDb();
  const cid = String(targetChatId || '').trim().slice(0, 64);
  if (!cid || !Array.isArray(items) || items.length === 0) return 0;
  const ts = formatNowTimestamp();
  const stmt = db.prepare(
    `INSERT INTO ai_tg_sent_records
       (target_chat_id, media_key, preset_id, platform, source_url, tg_msg_id, delivery_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(target_chat_id, media_key) DO UPDATE SET
       preset_id = CASE WHEN excluded.preset_id != '' THEN excluded.preset_id ELSE ai_tg_sent_records.preset_id END,
       tg_msg_id = CASE WHEN excluded.tg_msg_id != '' THEN excluded.tg_msg_id ELSE ai_tg_sent_records.tg_msg_id END,
       delivery_mode = CASE WHEN excluded.delivery_mode != '' THEN excluded.delivery_mode ELSE ai_tg_sent_records.delivery_mode END,
       created_at = excluded.created_at`,
  );
  let count = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const item of items) {
      const mkey = String(item.mediaKey || '').trim().slice(0, 200);
      if (!mkey) continue;
      const pid = normalizeRecordPresetId(item.presetId || '');
      const plat = String(item.platform || '').trim().slice(0, 32);
      const srcUrl = String(item.sourceUrl || '').trim().slice(0, 500);
      const tgMsgId = String(item.tgMsgId || '').trim().slice(0, 64);
      const deliveryMode = String(item.deliveryMode || '').trim().slice(0, 32);
      const r = stmt.run(cid, mkey, pid, plat, srcUrl, tgMsgId, deliveryMode, ts);
      count += Number(r.changes || 0);
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
  return count;
}

export function getAiFilterRecordsByIds(recordIds: number[]): AiFilterRecordRow[] {
  const db = getDb();
  const cleanIds: number[] = [];
  const seen = new Set<number>();
  for (const raw of recordIds || []) {
    const rid = Math.floor(Number(raw));
    if (Number.isFinite(rid) && rid > 0 && !seen.has(rid)) {
      seen.add(rid);
      cleanIds.push(rid);
    }
  }
  if (cleanIds.length === 0) return [];
  const placeholders = cleanIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT id, preset_id, preset_name, verdict, x_pair_key, x_tweet_id, author, filename,
              media_url, thumb_url, orig_url, source_url, reason, model, local_path, local_pruned, created_at
       FROM ai_filter_records
       WHERE id IN (${placeholders})
       ORDER BY id DESC`,
    )
    .all(...cleanIds) as unknown as AiFilterRecordRow[];
}

