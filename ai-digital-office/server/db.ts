import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'artifacts'), { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'office.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, title TEXT, instruction TEXT, mode TEXT, status TEXT,
  scenario_id TEXT, started_at TEXT, finished_at TEXT, plan_json TEXT,
  total_cost REAL DEFAULT 0, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
  endpoint_is_mock INTEGER DEFAULT 0, models TEXT
);
CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY, run_id TEXT, seq INTEGER, ts TEXT, json TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY, run_id TEXT, agent_id TEXT, subtask_id TEXT, title TEXT, kind TEXT,
  version INTEGER, path TEXT, created_at TEXT, mode TEXT
);
CREATE TABLE IF NOT EXISTS memory (
  id TEXT PRIMARY KEY, scope TEXT, agent_id TEXT, project_id TEXT, kind TEXT,
  content TEXT, created_at TEXT, updated_at TEXT, source TEXT
);
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY, name TEXT UNIQUE, description TEXT, json TEXT, version INTEGER,
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, run_id TEXT, kind TEXT, title TEXT, detail TEXT, status TEXT,
  created_at TEXT, resolved_at TEXT, comment TEXT, payload TEXT
);
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, agent_id TEXT, model TEXT, ts TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read INTEGER, cache_write INTEGER,
  web_searches INTEGER, cost REAL, cached_result INTEGER, endpoint_is_mock INTEGER
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, actor TEXT, action TEXT, target TEXT, detail TEXT, approved_by TEXT
);
CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY, response TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT, updated_at TEXT
);
`);

/** Small non-secret office settings (e.g. the display names of the AI employees). Never store keys here. */
export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}
export function setSetting(key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, value, new Date().toISOString());
}

export const nowIso = () => new Date().toISOString();
let seq = 0;
export const newId = (p: string) => `${p}_${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 7)}`;

export function audit(actor: string, action: string, target: string, detail = '', approvedBy: string | null = null) {
  db.prepare('INSERT INTO audit (ts, actor, action, target, detail, approved_by) VALUES (?,?,?,?,?,?)').run(nowIso(), actor, action, target, detail.slice(0, 2000), approvedBy);
}

/** Store artifact content on disk under data/artifacts and index it in the DB. */
export function saveArtifact(a: { run_id: string; agent_id: string; subtask_id: string | null; title: string; kind: string; content: string; mode: string }) {
  const prev = db.prepare('SELECT MAX(version) as v FROM artifacts WHERE run_id = ? AND subtask_id IS ?').get(a.run_id, a.subtask_id) as { v: number | null };
  const version = (prev?.v ?? 0) + 1;
  const id = newId('art');
  const dir = path.join(config.dataDir, 'artifacts', a.run_id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.${a.kind === 'json' ? 'json' : 'md'}`);
  fs.writeFileSync(file, a.content, 'utf8');
  db.prepare('INSERT INTO artifacts (id, run_id, agent_id, subtask_id, title, kind, version, path, created_at, mode) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, a.run_id, a.agent_id, a.subtask_id, a.title, a.kind, version, file, nowIso(), a.mode);
  return { id, version, path: file };
}

export function readArtifact(id: string) {
  const row = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  let content = '';
  try { content = fs.readFileSync(String(row.path), 'utf8'); } catch { content = '(파일을 찾을 수 없음)'; }
  return { ...row, content };
}

export function spentSince(iso: string) {
  const r = db.prepare('SELECT COALESCE(SUM(cost),0) as c FROM usage WHERE ts >= ? AND endpoint_is_mock = 0').get(iso) as { c: number };
  return r.c;
}
