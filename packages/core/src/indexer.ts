import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Index } from './db.js';
import type { EventBus } from './events.js';
import { parseMarkdown } from './markdown.js';
import type { DocInfo, DocKind, Project, RepoSummary, SearchHit } from './types.js';

/**
 * Repository Indexer — scans a registered repo and builds a rebuildable
 * picture of it: file tree, parsed markdown, doc/link graph, FTS index,
 * repository summary. All output is derived (Constitution art. 4).
 */

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  '.next',
  '.turbo',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  '.idea',
  '.vscode',
  '.cmdki',
  '.DS_Store',
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;

interface ScannedFile {
  path: string;
  size: number;
  mtime: number;
  isMarkdown: boolean;
}

export class Indexer {
  constructor(
    private index: Index,
    private bus: EventBus,
  ) {}

  indexProject(project: Project): RepoSummary {
    const files = scanTree(project.path);
    const db = this.index.db;

    this.index.clearProject(project.id);

    const fileStmt = db.prepare(
      'INSERT INTO files (project_id, path, size, mtime, is_markdown) VALUES (?, ?, ?, ?, ?)',
    );
    const docStmt = db.prepare(
      'INSERT INTO docs (project_id, path, title, kind, headings, links, mtime, size) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const linkStmt = db.prepare('INSERT INTO links (project_id, source, target) VALUES (?, ?, ?)');
    const ftsStmt = db.prepare(
      'INSERT INTO docs_fts (project_id, path, title, body) VALUES (?, ?, ?, ?)',
    );

    const docs: DocInfo[] = [];
    db.exec('BEGIN');
    try {
      for (const f of files) {
        fileStmt.run(project.id, f.path, f.size, f.mtime, f.isMarkdown ? 1 : 0);
        if (!f.isMarkdown || f.size > MAX_FILE_BYTES) continue;

        const raw = fs.readFileSync(path.join(project.path, f.path), 'utf8');
        const parsed = parseMarkdown(raw, path.basename(f.path, '.md'));
        const kind = classifyDoc(f.path);
        const doc: DocInfo = {
          path: f.path,
          title: parsed.title,
          kind,
          headings: parsed.headings,
          links: parsed.links,
          mtime: f.mtime,
          size: f.size,
        };
        docs.push(doc);
        docStmt.run(
          project.id,
          f.path,
          doc.title,
          doc.kind,
          JSON.stringify(doc.headings),
          JSON.stringify(doc.links),
          f.mtime,
          f.size,
        );
        for (const target of parsed.links) {
          const resolved = resolveRepoLink(f.path, target);
          if (resolved) linkStmt.run(project.id, f.path, resolved);
        }
        ftsStmt.run(project.id, f.path, parsed.title, parsed.body);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const summary = buildSummary(project, files, docs);
    db.prepare(
      'INSERT OR REPLACE INTO summaries (project_id, data, created_at) VALUES (?, ?, ?)',
    ).run(project.id, JSON.stringify(summary), summary.generatedAt);

    this.bus.emit('repo.indexed', { projectId: project.id, summary });
    return summary;
  }

  getSummary(projectId: string): RepoSummary | undefined {
    const row = this.index.db
      .prepare('SELECT data FROM summaries WHERE project_id = ?')
      .get(projectId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as RepoSummary) : undefined;
  }

  listDocs(projectId: string, kind?: DocKind): DocInfo[] {
    const rows = (
      kind
        ? this.index.db
            .prepare('SELECT * FROM docs WHERE project_id = ? AND kind = ? ORDER BY path')
            .all(projectId, kind)
        : this.index.db.prepare('SELECT * FROM docs WHERE project_id = ? ORDER BY path').all(projectId)
    ) as Array<{
      path: string;
      title: string;
      kind: DocKind;
      headings: string;
      links: string;
      mtime: number;
      size: number;
    }>;
    return rows.map((r) => ({
      path: r.path,
      title: r.title,
      kind: r.kind,
      headings: JSON.parse(r.headings) as string[],
      links: JSON.parse(r.links) as string[],
      mtime: r.mtime,
      size: r.size,
    }));
  }

  /** All resolved doc links (source → target, repo-relative). */
  listLinks(projectId: string): Array<{ source: string; target: string }> {
    return this.index.db
      .prepare('SELECT source, target FROM links WHERE project_id = ?')
      .all(projectId) as Array<{ source: string; target: string }>;
  }

  /** Inbound-link targets for orphan detection. */
  linkTargets(projectId: string): Set<string> {
    const rows = this.index.db
      .prepare('SELECT DISTINCT target FROM links WHERE project_id = ?')
      .all(projectId) as Array<{ target: string }>;
    return new Set(rows.map((r) => r.target));
  }

  listFiles(projectId: string): ScannedFile[] {
    const rows = this.index.db
      .prepare('SELECT path, size, mtime, is_markdown FROM files WHERE project_id = ?')
      .all(projectId) as Array<{ path: string; size: number; mtime: number; is_markdown: number }>;
    return rows.map((r) => ({
      path: r.path,
      size: r.size,
      mtime: r.mtime,
      isMarkdown: r.is_markdown === 1,
    }));
  }

  search(query: string, projectId?: string, limit = 20): SearchHit[] {
    const ftsQuery = query
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => `"${t.replace(/"/g, '""')}"`)
      .join(' ');
    if (!ftsQuery) return [];
    const sql = `
      SELECT project_id, path, title,
             snippet(docs_fts, 3, '»', '«', '…', 12) AS snip,
             rank
      FROM docs_fts
      WHERE docs_fts MATCH ?${projectId ? ' AND project_id = ?' : ''}
      ORDER BY rank LIMIT ?`;
    const params: (string | number)[] = [ftsQuery];
    if (projectId) params.push(projectId);
    params.push(limit);
    const rows = this.index.db.prepare(sql).all(...params) as Array<{
      project_id: string;
      path: string;
      title: string;
      snip: string;
      rank: number;
    }>;
    return rows.map((r) => ({
      projectId: r.project_id,
      path: r.path,
      title: r.title,
      snippet: r.snip,
      rank: r.rank,
    }));
  }
}

export function classifyDoc(relPath: string): DocKind {
  const base = path.basename(relPath).toLowerCase();
  const dir = relPath.toLowerCase();
  if (base === 'claude.md') return 'claude-md';
  if (/(^|\/)(adr|adrs|decisions)\//.test(dir)) return 'adr';
  if (/(^|\/)(spec|specs|specifications)\//.test(dir) || /\.spec\.md$/.test(base)) return 'spec';
  if (base.startsWith('changelog')) return 'changelog';
  if (base.startsWith('readme')) return 'readme';
  return 'doc';
}

function scanTree(root: string): ScannedFile[] {
  const results: ScannedFile[] = [];
  const gitignore = readGitignorePrefixes(root);

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs);
      if (gitignore.some((p) => rel === p || rel.startsWith(p + '/'))) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        let stat: fs.Stats;
        try {
          stat = fs.statSync(abs);
        } catch {
          continue;
        }
        results.push({
          path: rel,
          size: stat.size,
          mtime: Math.floor(stat.mtimeMs),
          isMarkdown: entry.name.toLowerCase().endsWith('.md'),
        });
      }
    }
  };
  walk(root);
  return results;
}

/** Cheap .gitignore support: literal dir/file prefixes only (no globs). */
function readGitignorePrefixes(root: string): string[] {
  const file = path.join(root, '.gitignore');
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('!') && !l.includes('*'))
    .map((l) => l.replace(/^\//, '').replace(/\/$/, ''));
}

function resolveRepoLink(sourceRel: string, target: string): string | undefined {
  if (/^[a-z]+:\/\//i.test(target) || target.startsWith('#') || target.startsWith('mailto:')) {
    return undefined;
  }
  const clean = target.split('#')[0]!;
  if (!clean) return undefined;
  const resolved = path.posix.normalize(
    path.posix.join(path.posix.dirname(sourceRel.split(path.sep).join('/')), clean),
  );
  if (resolved.startsWith('..')) return undefined;
  return resolved;
}

function buildSummary(project: Project, files: ScannedFile[], docs: DocInfo[]): RepoSummary {
  const languages: Record<string, number> = {};
  let totalSize = 0;
  const topLevel = new Set<string>();
  for (const f of files) {
    totalSize += f.size;
    const ext = path.extname(f.path).toLowerCase() || '(none)';
    languages[ext] = (languages[ext] ?? 0) + 1;
    const first = f.path.split(path.sep)[0]!;
    if (f.path.includes(path.sep)) topLevel.add(first);
  }
  const topLanguages = Object.fromEntries(
    Object.entries(languages)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10),
  );

  return {
    projectId: project.id,
    generatedAt: new Date().toISOString(),
    fileCount: files.length,
    markdownCount: files.filter((f) => f.isMarkdown).length,
    totalSize,
    languages: topLanguages,
    topLevelDirs: [...topLevel].sort(),
    claudeMd: docs.filter((d) => d.kind === 'claude-md').map((d) => d.path),
    adrs: docs.filter((d) => d.kind === 'adr'),
    specs: docs.filter((d) => d.kind === 'spec'),
    changelogs: docs.filter((d) => d.kind === 'changelog').map((d) => d.path),
    readmes: docs.filter((d) => d.kind === 'readme').map((d) => d.path),
    docCount: docs.length,
    remote: project.remote,
    defaultBranch: detectBranch(project.path),
  };
}

function detectBranch(repoPath: string): string | undefined {
  try {
    return (
      execFileSync('git', ['-C', repoPath, 'branch', '--show-current'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
}
