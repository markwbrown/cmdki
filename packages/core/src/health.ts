import fs from 'node:fs';
import path from 'node:path';
import type { HealthCheck, HealthCheckContext } from '@cmdki/plugin-sdk';
import type { Index } from './db.js';
import type { EventBus } from './events.js';
import type { Indexer } from './indexer.js';
import type { HealthReport, HealthSignal, Project } from './types.js';

/**
 * Health Engine (Project Intelligence) — detection is deterministic
 * (mtime/content diffs, grep, graph analysis); a model would only ever be
 * used for judgment, and ADR-violation inference is explicitly out of scope
 * in v1 (Constitution art. 9, 15). Signals are advisory — awareness, not
 * enforcement. Nothing here gates anything.
 */

const TODO_PATTERN = /\b(TODO|FIXME|HACK|XXX)\b[:\s]/;
const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs',
  '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.cs', '.sh', '.sql',
]);
const STALE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

export class HealthEngine {
  private pluginChecks: HealthCheck[] = [];

  constructor(
    private index: Index,
    private bus: EventBus,
    private indexer: Indexer,
  ) {}

  /** Plugins add checks through the typed SDK interface (art. 10). */
  registerCheck(check: HealthCheck): void {
    this.pluginChecks.push(check);
  }

  compute(project: Project): HealthReport {
    const files = this.indexer.listFiles(project.id);
    const docs = this.indexer.listDocs(project.id);
    const fileSet = new Map(files.map((f) => [f.path, f]));
    const signals: HealthSignal[] = [];

    // --- broken references + stale docs (doc older than the code it cites)
    let staleDocs = 0;
    let brokenReferences = 0;
    for (const doc of docs) {
      let newestRef = 0;
      for (const link of doc.links) {
        const resolved = resolveFromDoc(doc.path, link);
        if (!resolved) continue;
        const target =
          fileSet.get(resolved) ??
          fileSet.get(resolved + '.md') ??
          fileSet.get(resolved.replace(/\/$/, '') + '/README.md');
        if (!target) {
          brokenReferences++;
          signals.push({
            check: 'broken-reference',
            severity: 'warn',
            message: `${doc.path} links to missing ${resolved}`,
            path: doc.path,
            detail: `Target "${link}" does not resolve to a tracked file.`,
          });
        } else if (!target.isMarkdown) {
          newestRef = Math.max(newestRef, target.mtime);
        }
      }
      if (newestRef && newestRef - doc.mtime > STALE_GRACE_MS) {
        staleDocs++;
        signals.push({
          check: 'stale-doc',
          severity: 'warn',
          message: `${doc.path} may be stale — referenced code changed ${daysBetween(doc.mtime, newestRef)}d after the doc`,
          path: doc.path,
          detail:
            'Deterministic mtime comparison between the doc and the code files it links to.',
        });
      }
    }

    // --- orphaned docs (no inbound links, not an entry-point kind)
    const inbound = this.indexer.linkTargets(project.id);
    let orphanedDocs = 0;
    for (const doc of docs) {
      if (doc.kind !== 'doc') continue;
      if (inbound.has(doc.path)) continue;
      orphanedDocs++;
      signals.push({
        check: 'orphaned-doc',
        severity: 'info',
        message: `${doc.path} has no inbound links from other docs`,
        path: doc.path,
      });
    }

    // --- TODO accumulation (grep, deterministic)
    let todoCount = 0;
    const todoFiles: string[] = [];
    for (const f of files) {
      if (!SOURCE_EXTENSIONS.has(path.extname(f.path)) || f.size > 512 * 1024) continue;
      let text: string;
      try {
        text = fs.readFileSync(path.join(project.path, f.path), 'utf8');
      } catch {
        continue;
      }
      const count = text.split('\n').filter((l) => TODO_PATTERN.test(l)).length;
      if (count > 0) {
        todoCount += count;
        todoFiles.push(`${f.path} (${count})`);
      }
    }
    if (todoCount > 0) {
      signals.push({
        check: 'todo-accumulation',
        severity: todoCount > 25 ? 'warn' : 'info',
        message: `${todoCount} TODO/FIXME markers across ${todoFiles.length} files`,
        detail: todoFiles.slice(0, 15).join(', '),
      });
    }

    // --- documentation coverage (entry-point docs present?)
    const summary = this.indexer.getSummary(project.id);
    const coverageChecks: Array<[string, boolean]> = [
      ['README', (summary?.readmes.length ?? 0) > 0],
      ['CLAUDE.md', (summary?.claudeMd.length ?? 0) > 0],
      ['ADRs', (summary?.adrs.length ?? 0) > 0],
      ['Changelog', (summary?.changelogs.length ?? 0) > 0],
    ];
    const covered = coverageChecks.filter(([, ok]) => ok).length;
    const docCoverage = covered / coverageChecks.length;
    for (const [label, ok] of coverageChecks) {
      if (!ok) {
        signals.push({
          check: 'doc-coverage',
          severity: 'info',
          message: `No ${label} detected`,
          detail: 'Presence check only — advisory.',
        });
      }
    }

    // --- dependency changes since the last snapshot (content hash diff)
    const depSignal = this.dependencyChange(project);
    if (depSignal) signals.push(depSignal);

    // --- plugin-contributed checks (typed interface)
    const ctx: HealthCheckContext = {
      projectId: project.id,
      projectPath: project.path,
      files: files.map((f) => ({ path: f.path, size: f.size, mtime: f.mtime })),
    };
    for (const check of this.pluginChecks) {
      try {
        for (const s of check.run(ctx)) {
          signals.push({ ...s, check: `${check.name}` });
        }
      } catch (err) {
        signals.push({
          check: check.name,
          severity: 'error',
          message: `Plugin check "${check.name}" failed: ${(err as Error).message}`,
        });
      }
    }

    const score = computeScore({ staleDocs, brokenReferences, orphanedDocs, todoCount, docCoverage });

    const report: HealthReport = {
      projectId: project.id,
      generatedAt: new Date().toISOString(),
      score,
      signals,
      stats: { staleDocs, brokenReferences, orphanedDocs, todoCount, docCoverage },
      outOfScope: [
        'ADR-violation inference (AI, code-inferable only) — not enabled in v1; would be advisory only',
        'Deployment / infrastructure / organizational decisions — never assessed automatically (evidence base: accuracy collapses)',
      ],
    };

    this.index.db
      .prepare('INSERT INTO health_snapshots (project_id, data, created_at) VALUES (?, ?, ?)')
      .run(project.id, JSON.stringify(report), report.generatedAt);
    this.bus.emit('health.computed', { projectId: project.id, report });
    return report;
  }

  /** Snapshot history, newest first (timeline/observability). */
  history(projectId: string, limit = 30): HealthReport[] {
    const rows = this.index.db
      .prepare('SELECT data FROM health_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT ?')
      .all(projectId, limit) as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as HealthReport);
  }

  latest(projectId: string): HealthReport | undefined {
    const row = this.index.db
      .prepare('SELECT data FROM health_snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 1')
      .get(projectId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as HealthReport) : undefined;
  }

  private dependencyChange(project: Project): HealthSignal | undefined {
    const manifests = ['package.json', 'Cargo.toml', 'pyproject.toml', 'go.mod'];
    const present = manifests.find((m) => fs.existsSync(path.join(project.path, m)));
    if (!present) return undefined;
    const content = fs.readFileSync(path.join(project.path, present), 'utf8');
    const hash = simpleHash(content);
    const key = `dep_hash:${project.id}`;
    const prev = this.index.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    this.index.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, hash);
    if (prev && prev.value !== hash) {
      return {
        check: 'dependency-change',
        severity: 'info',
        message: `${present} changed since the last health snapshot`,
        path: present,
        detail: 'Content-hash comparison; review whether docs mention the new dependencies.',
      };
    }
    return undefined;
  }
}

function computeScore(stats: {
  staleDocs: number;
  brokenReferences: number;
  orphanedDocs: number;
  todoCount: number;
  docCoverage: number;
}): number {
  let score = 100;
  score -= Math.min(25, stats.staleDocs * 5);
  score -= Math.min(25, stats.brokenReferences * 3);
  score -= Math.min(10, stats.orphanedDocs * 2);
  score -= Math.min(15, Math.floor(stats.todoCount / 5));
  score -= Math.round((1 - stats.docCoverage) * 25);
  return Math.max(0, score);
}

function resolveFromDoc(docPath: string, link: string): string | undefined {
  if (/^[a-z]+:\/\//i.test(link) || link.startsWith('#') || link.startsWith('mailto:')) {
    return undefined;
  }
  const clean = link.split('#')[0]!;
  if (!clean) return undefined;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(docPath), clean));
  if (resolved.startsWith('..')) return undefined;
  return resolved;
}

function daysBetween(a: number, b: number): number {
  return Math.round(Math.abs(b - a) / (24 * 60 * 60 * 1000));
}

function simpleHash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  }
  return String(h >>> 0);
}
