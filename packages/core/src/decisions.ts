import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Project } from './types.js';
import type { WikiVaultAdapter } from './vault.js';

/**
 * Decision capture ("Lore") — decisions live as git commit trailers
 * (`Decision:` / `Lore:`), so the source of truth is git itself
 * (architecture §5 step 8). Extraction is a deterministic git-log read;
 * `compile` produces a derived markdown digest for the vault.
 */

export interface Decision {
  hash: string;
  date: string;
  subject: string;
  decision: string;
}

const TRAILER_KEYS = ['Decision', 'Lore'];

export function extractDecisions(project: Project, limit = 200): Decision[] {
  let raw: string;
  try {
    raw = execFileSync(
      'git',
      ['-C', project.path, 'log', `-n`, String(limit), '--format=%H%x1f%aI%x1f%s%x1f%(trailers:only,unfold)%x1e'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 },
    );
  } catch {
    return [];
  }
  const decisions: Decision[] = [];
  for (const record of raw.split('\x1e')) {
    const [hash, date, subject, trailers] = record.trim().split('\x1f');
    if (!hash || !trailers) continue;
    for (const line of trailers.split('\n')) {
      const m = /^([A-Za-z-]+):\s*(.+)$/.exec(line.trim());
      if (m && TRAILER_KEYS.includes(m[1]!)) {
        decisions.push({ hash: hash.slice(0, 10), date: date!, subject: subject!, decision: m[2]! });
      }
    }
  }
  return decisions;
}

/** Render the derived decision digest (rebuildable from git at any time). */
export function renderDecisionDigest(project: Project, decisions: Decision[]): string {
  const lines = [
    `# Decisions — ${project.name}`,
    '',
    `> Compiled by cmdki from git commit trailers (\`Decision:\` / \`Lore:\`).`,
    `> Derived and disposable — regenerate with \`ck compile ${project.name}\`.`,
    '',
  ];
  if (!decisions.length) {
    lines.push('_No decision trailers found in git history yet._');
    lines.push('');
    lines.push('Record one by committing with a trailer, e.g.:');
    lines.push('```');
    lines.push('git commit -m "Switch to SSE" -m "Decision: SSE over WebSockets — one-way push is sufficient"');
    lines.push('```');
  }
  for (const d of decisions) {
    lines.push(`- **${d.decision}**  \n  ${d.date.slice(0, 10)} · \`${d.hash}\` · ${d.subject}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Karpathy-model compile (evidence base F4) — the four-stage lifecycle,
 * every stage deterministic:
 *
 *   Ingest — decisions extracted from git trailers (done by the caller)
 *   Pull   — read the existing wiki page and collect known commit hashes
 *   Merge  — union by commit hash; user prose outside the managed
 *            markers is preserved by upsertPage
 *   Schema — page frontmatter + wiki/index.md entry + wiki/log.md append
 */
export function compileDecisionsToWiki(
  project: Project,
  decisions: Decision[],
  wiki: WikiVaultAdapter,
): { page: string; added: number; total: number } {
  const title = `${project.name} Decisions`;
  const relPath = `synthesis/${slugify(project.name)}-decisions.md`;

  // Pull: which decisions does the wiki already know about?
  const pageAbs = path.join(wiki.wikiDir(), relPath);
  const known = new Set<string>();
  if (fs.existsSync(pageAbs)) {
    for (const m of fs.readFileSync(pageAbs, 'utf8').matchAll(/`([0-9a-f]{10})`/g)) {
      known.add(m[1]!);
    }
  }
  const added = decisions.filter((d) => !known.has(d.hash)).length;

  // Merge: the managed block is always the full, deduped, newest-first list.
  const body = [
    `> Compiled by cmdki from git commit trailers (\`Decision:\` / \`Lore:\`) in [[${project.name}]].`,
    `> Regenerate with \`ck compile ${project.name}\`. Notes outside these markers are yours.`,
    '',
    ...(decisions.length
      ? decisions.map(
          (d) => `- **${d.decision}**  \n  ${d.date.slice(0, 10)} · \`${d.hash}\` · ${d.subject}`,
        )
      : ['_No decision trailers found in git history yet._']),
  ].join('\n');

  // Schema: frontmatter, catalog entry, chronological record.
  const page = wiki.upsertPage({
    relPath,
    title,
    tags: ['decisions', 'cmdki', slugify(project.name)],
    sources: [`git:${project.remote ?? project.path}`],
    body,
  });
  wiki.updateIndex(title, `architecture decisions compiled from ${project.name} git trailers`);
  if (added > 0) {
    wiki.appendLog(`cmdki compiled ${added} new decision(s) from ${project.name} → [[${title}]]`);
  }
  return { page, added, total: decisions.length };
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Compile the digest into the vault (when a plain filesystem vault is
 * configured) under `cmdki/<project>-decisions.md`. Returns the path
 * written, or undefined when no writable vault exists.
 */
export function compileToVault(
  project: Project,
  digest: string,
  vaultPath: string | undefined,
): string | undefined {
  if (!vaultPath || !fs.existsSync(vaultPath)) return undefined;
  const dir = path.join(vaultPath, 'cmdki');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${project.name}-decisions.md`);
  fs.writeFileSync(file, digest);
  return file;
}
