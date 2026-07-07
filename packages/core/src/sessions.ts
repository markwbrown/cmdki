import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { logsDir } from './config.js';

/**
 * Session history (M11) — a persistent thread across Claude Code sessions.
 * The record is an append-only JSONL file: plain text, human-owned,
 * greppable (Constitution art. 2 — no session data trapped in a database).
 */

export interface SessionRecord {
  id: string;
  projectId: string;
  task?: string;
  contextPackageId?: string;
  startedAt: string;
  endedAt?: string;
  startCommit?: string;
  /** Commits made during the session (filled in at end). */
  commits?: string[];
}

export class SessionLog {
  private file(): string {
    return path.join(logsDir(), 'sessions.jsonl');
  }

  start(opts: {
    projectId: string;
    projectPath: string;
    task?: string;
    contextPackageId?: string;
  }): SessionRecord {
    const record: SessionRecord = {
      id: crypto.randomUUID(),
      projectId: opts.projectId,
      task: opts.task,
      contextPackageId: opts.contextPackageId,
      startedAt: new Date().toISOString(),
      startCommit: headCommit(opts.projectPath),
    };
    this.append(record);
    return record;
  }

  end(record: SessionRecord, projectPath: string): SessionRecord {
    const ended: SessionRecord = {
      ...record,
      endedAt: new Date().toISOString(),
      commits: commitsSince(projectPath, record.startCommit),
    };
    this.append(ended);
    return ended;
  }

  /** Latest state per session id, newest first. */
  list(projectId?: string, limit = 50): SessionRecord[] {
    const file = this.file();
    if (!fs.existsSync(file)) return [];
    const byId = new Map<string, SessionRecord>();
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line) as SessionRecord;
        byId.set(record.id, record);
      } catch {
        // skip malformed lines — the log is append-only and human-editable
      }
    }
    return [...byId.values()]
      .filter((r) => !projectId || r.projectId === projectId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  }

  private append(record: SessionRecord): void {
    fs.mkdirSync(logsDir(), { recursive: true });
    fs.appendFileSync(this.file(), JSON.stringify(record) + '\n');
  }
}

function headCommit(repoPath: string): string | undefined {
  try {
    return execFileSync('git', ['-C', repoPath, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

function commitsSince(repoPath: string, since: string | undefined): string[] {
  try {
    const range = since ? `${since}..HEAD` : 'HEAD';
    const out = execFileSync('git', ['-C', repoPath, 'log', '--oneline', range], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out ? out.split('\n') : [];
  } catch {
    return [];
  }
}
