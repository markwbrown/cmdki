import './suppress-sqlite-warning.js';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { cmdkiHome, dbPath } from './config.js';

// Loaded via require *after* the warning suppressor above has run —
// a static `import` would hoist past it and print the ExperimentalWarning.
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: typeof DatabaseSyncType;
};

/**
 * SQLite index — a rebuildable cache, never a source of truth
 * (Constitution art. 3–4). Deleting this file is always safe;
 * `ck reindex` fully reconstructs it from git + vault + registry.
 */

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Mirror of the JSON registry (source of truth: projects.json).
CREATE TABLE IF NOT EXISTS projects_cache (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  project_id TEXT NOT NULL,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  is_markdown INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, path)
);

CREATE TABLE IF NOT EXISTS docs (
  project_id TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  headings TEXT NOT NULL,
  links TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (project_id, path)
);

CREATE TABLE IF NOT EXISTS links (
  project_id TEXT NOT NULL,
  source TEXT NOT NULL,
  target TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_links_target ON links (project_id, target);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
  project_id UNINDEXED,
  path UNINDEXED,
  title,
  body
);

CREATE TABLE IF NOT EXISTS summaries (
  project_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS health_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_health_project ON health_snapshots (project_id, id);

-- Context-package instrumentation (experiments H2 — measure, don't assume).
CREATE TABLE IF NOT EXISTS context_log (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export class Index {
  readonly db: DatabaseSyncType;

  constructor(file: string = dbPath()) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec(SCHEMA);
    this.db
      .prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`)
      .run(String(SCHEMA_VERSION));
  }

  close(): void {
    this.db.close();
  }

  /** Drop all derived rows for a project (before re-index). */
  clearProject(projectId: string): void {
    for (const table of ['files', 'docs', 'links']) {
      this.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(projectId);
    }
    this.db.prepare(`DELETE FROM docs_fts WHERE project_id = ?`).run(projectId);
  }

  /** Nuke every derived table. Safe by design (Constitution art. 4). */
  reset(): void {
    for (const table of [
      'files',
      'docs',
      'links',
      'docs_fts',
      'summaries',
      'health_snapshots',
      'projects_cache',
    ]) {
      this.db.exec(`DELETE FROM ${table}`);
    }
  }
}

let shared: Index | undefined;

export function openIndex(): Index {
  if (!shared) {
    fs.mkdirSync(cmdkiHome(), { recursive: true });
    shared = new Index();
  }
  return shared;
}

export function closeIndex(): void {
  shared?.close();
  shared = undefined;
}
