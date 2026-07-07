import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { logsDir } from './config.js';
import type { Index } from './db.js';
import type { EventBus } from './events.js';
import type { Indexer } from './indexer.js';
import { estimateTokens, excerpt, parseMarkdown } from './markdown.js';
import type { ModelRouter } from './models.js';
import type { SkillEngine } from './skills.js';
import type {
  ContextItem,
  ContextPackage,
  ContextTier,
  Project,
  VaultAdapter,
} from './types.js';

/**
 * Context Engine — assembles tiered, provenance-tagged, token-estimated
 * context packages on top of Claude Code's native memory (it references
 * CLAUDE.md; it never duplicates it — Constitution art. 14, 16).
 *
 * Assembly is deterministic: git working set, doc-graph matches, tag/keyword
 * skill matches. No model is invoked here (Constitution art. 9).
 *
 * Every assembled package is logged — H2 (experiments) says the value of
 * this engine is unproven, so instrumentation is not optional.
 */

const DOC_CONTENT_LIMIT = 6000;

export interface AssembleOptions {
  task?: string;
  /** Item ids to exclude (Context Explorer pruning). */
  exclude?: string[];
  /**
   * Condense large knowledge-tier items with the configured local model
   * (config `models.summarize`, e.g. "ollama:qwen3"). Opt-in; if the model
   * is unreachable the original text is kept. Every invocation is logged.
   */
  summarize?: boolean;
}

export class ContextEngine {
  constructor(
    private index: Index,
    private bus: EventBus,
    private indexer: Indexer,
    private skills: SkillEngine,
    private vault: VaultAdapter,
    private models: ModelRouter,
  ) {}

  async assemble(project: Project, opts: AssembleOptions = {}): Promise<ContextPackage> {
    const items: ContextItem[] = [];
    const push = (
      tier: ContextTier,
      type: ContextItem['type'],
      label: string,
      content: string,
      reason: string,
      filePath?: string,
    ) => {
      if (!content.trim()) return;
      items.push({
        id: `${type}:${filePath ?? label}`.toLowerCase().replace(/\s+/g, '-'),
        tier,
        type,
        label,
        path: filePath,
        content,
        reason,
        tokens: estimateTokens(content),
      });
    };

    // ---- Tier: core — native memory root + derived summary
    for (const claudeMdPath of this.claudeMdPaths(project)) {
      const abs = path.join(project.path, claudeMdPath);
      if (fs.existsSync(abs)) {
        push(
          'core',
          'claude-md',
          claudeMdPath,
          truncate(fs.readFileSync(abs, 'utf8')),
          'Native Claude Code memory root — always included',
          claudeMdPath,
        );
      }
    }
    const summary = this.indexer.getSummary(project.id);
    if (summary) {
      push(
        'core',
        'repo-summary',
        'Repository summary',
        renderSummaryText(summary),
        'Derived repository summary from the indexer (rebuildable)',
      );
    }

    // ---- Tier: working — git working set (deterministic, from git)
    const status = git(project.path, ['status', '--porcelain=v1', '-b']);
    if (status) {
      push('working', 'git-status', 'git status', status, 'Current git working set');
    }
    const log = git(project.path, ['log', '--oneline', '-n', '10']);
    if (log) {
      push('working', 'git-log', 'Recent commits', log, 'Last 10 commits — recent work');
    }
    const diffstat = git(project.path, ['diff', '--stat', 'HEAD']);
    if (diffstat) {
      push('working', 'git-diffstat', 'Uncommitted changes', diffstat, 'Diff stat vs HEAD');
    }

    // ---- Tier: knowledge — ADRs, specs, task-matched docs, vault notes
    const adrs = this.indexer.listDocs(project.id, 'adr');
    const specs = this.indexer.listDocs(project.id, 'spec');
    for (const doc of [...adrs, ...specs].slice(0, 12)) {
      const abs = path.join(project.path, doc.path);
      if (!fs.existsSync(abs)) continue;
      push(
        'knowledge',
        doc.kind === 'adr' ? 'adr' : 'spec',
        doc.title,
        truncate(fs.readFileSync(abs, 'utf8')),
        doc.kind === 'adr'
          ? 'Architecture decision record — decisions and their rationale'
          : 'Specification detected in the repo',
        doc.path,
      );
    }
    if (opts.task) {
      for (const hit of this.indexer.search(opts.task, project.id, 5)) {
        if (items.some((i) => i.path === hit.path)) continue;
        const abs = path.join(project.path, hit.path);
        if (!fs.existsSync(abs)) continue;
        push(
          'knowledge',
          'doc',
          hit.title,
          truncate(fs.readFileSync(abs, 'utf8')),
          `Full-text match for task "${opts.task}"`,
          hit.path,
        );
      }
    }
    if (this.vault.available()) {
      const terms = [project.name, ...(opts.task ? [opts.task] : [])];
      const seen = new Set<string>();
      for (const term of terms) {
        for (const note of await this.vault.related(term)) {
          if (seen.has(note.path)) continue;
          seen.add(note.path);
          if (seen.size > 8) break;
          push(
            'knowledge',
            'vault-note',
            note.title,
            `# ${note.title}\n\n${note.excerpt}`,
            `Obsidian note linking to or mentioning "${term}"`,
            note.path,
          );
        }
      }
    }

    // ---- Tier: skills — assigned + activation-keyword matches
    const taskLower = (opts.task ?? '').toLowerCase();
    for (const skill of this.skills.list()) {
      const assigned = skill.projects.includes(project.id);
      const activated =
        taskLower &&
        [...skill.activation, ...skill.tags].some((k) => k && taskLower.includes(k.toLowerCase()));
      if (!assigned && !activated) continue;
      const body = this.skills.readBody(skill.name);
      const parsed = parseMarkdown(body, skill.name);
      push(
        'skills',
        'skill',
        skill.name,
        `Skill: ${skill.name} — ${skill.description}\n${excerpt(parsed.body, 400)}`,
        assigned
          ? 'Skill assigned to this project'
          : `Skill activated by task keyword match (${skill.activation.join(', ')})`,
        skill.dir,
      );
    }

    // Optional local-model condensation (art. 9: judgment only, logged).
    if (opts.summarize) {
      const route = this.models.routeFor('summarize');
      for (const item of items) {
        if (item.tier !== 'knowledge' || item.tokens < 700 || !route) continue;
        const result = await this.models.summarize(item.content, opts.task ?? '');
        if (result) {
          item.content = result.text;
          item.tokens = estimateTokens(result.text);
          item.reason += ` · condensed by ${route.provider}:${route.model} (invocation logged)`;
        }
      }
    }

    const excluded = new Set(opts.exclude ?? []);
    const finalItems = items.filter((i) => !excluded.has(i.id));

    const pkg: ContextPackage = {
      id: crypto.randomUUID(),
      projectId: project.id,
      task: opts.task,
      createdAt: new Date().toISOString(),
      items: finalItems,
      totalTokens: finalItems.reduce((sum, i) => sum + i.tokens, 0),
    };

    this.logPackage(pkg, excluded.size);
    this.bus.emit('context.assembled', {
      projectId: project.id,
      packageId: pkg.id,
      totalTokens: pkg.totalTokens,
    });
    return pkg;
  }

  /** Render a package as markdown — the artifact handed to Claude Code. */
  renderMarkdown(pkg: ContextPackage, projectName: string): string {
    const lines: string[] = [
      `# Context package — ${projectName}`,
      '',
      `> Assembled ${pkg.createdAt}${pkg.task ? ` for task: **${pkg.task}**` : ''} · ~${pkg.totalTokens} tokens`,
      `> Every item lists why it was selected. Generated by cmdki; rebuildable, disposable.`,
      '',
    ];
    for (const tier of ['core', 'working', 'knowledge', 'skills'] as ContextTier[]) {
      const tierItems = pkg.items.filter((i) => i.tier === tier);
      if (!tierItems.length) continue;
      lines.push(`## ${tier[0]!.toUpperCase()}${tier.slice(1)}`, '');
      for (const item of tierItems) {
        lines.push(
          `### ${item.label}${item.path ? ` (\`${item.path}\`)` : ''}`,
          `*Why: ${item.reason} · ~${item.tokens} tokens*`,
          '',
          '```',
          item.content.trim(),
          '```',
          '',
        );
      }
    }
    return lines.join('\n');
  }

  history(projectId: string, limit = 20): ContextPackage[] {
    const rows = this.index.db
      .prepare('SELECT data FROM context_log WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit) as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as ContextPackage);
  }

  private claudeMdPaths(project: Project): string[] {
    const summary = this.indexer.getSummary(project.id);
    if (summary?.claudeMd.length) return summary.claudeMd;
    return ['CLAUDE.md'];
  }

  /** Instrumentation (H2): SQLite history + append-only JSONL for analysis. */
  private logPackage(pkg: ContextPackage, excludedCount: number): void {
    this.index.db
      .prepare('INSERT INTO context_log (id, project_id, data, created_at) VALUES (?, ?, ?, ?)')
      .run(pkg.id, pkg.projectId, JSON.stringify(pkg), pkg.createdAt);
    try {
      fs.mkdirSync(logsDir(), { recursive: true });
      const record = {
        id: pkg.id,
        projectId: pkg.projectId,
        task: pkg.task ?? null,
        createdAt: pkg.createdAt,
        totalTokens: pkg.totalTokens,
        itemCount: pkg.items.length,
        excludedCount,
        tiers: Object.fromEntries(
          (['core', 'working', 'knowledge', 'skills'] as ContextTier[]).map((t) => [
            t,
            pkg.items.filter((i) => i.tier === t).length,
          ]),
        ),
      };
      fs.appendFileSync(path.join(logsDir(), 'context.jsonl'), JSON.stringify(record) + '\n');
    } catch {
      // instrumentation must never break assembly
    }
  }
}

function git(repoPath: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', repoPath, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 1024 * 1024,
    }).trim();
  } catch {
    return '';
  }
}

function truncate(text: string, limit = DOC_CONTENT_LIMIT): string {
  return text.length > limit ? text.slice(0, limit) + '\n…(truncated)' : text;
}

function renderSummaryText(summary: {
  fileCount: number;
  markdownCount: number;
  topLevelDirs: string[];
  languages: Record<string, number>;
  adrs: { path: string; title: string }[];
  specs: { path: string; title: string }[];
  claudeMd: string[];
  readmes: string[];
  changelogs: string[];
  defaultBranch?: string;
  remote?: string;
}): string {
  return [
    `Files: ${summary.fileCount} (${summary.markdownCount} markdown)`,
    `Branch: ${summary.defaultBranch ?? 'unknown'}${summary.remote ? ` · remote: ${summary.remote}` : ''}`,
    `Top-level dirs: ${summary.topLevelDirs.join(', ') || '(flat)'}`,
    `File types: ${Object.entries(summary.languages)
      .map(([ext, n]) => `${ext}:${n}`)
      .join(' ')}`,
    `CLAUDE.md: ${summary.claudeMd.join(', ') || 'none'}`,
    `ADRs: ${summary.adrs.length ? summary.adrs.map((a) => a.path).join(', ') : 'none'}`,
    `Specs: ${summary.specs.length ? summary.specs.map((s) => s.path).join(', ') : 'none'}`,
    `Readmes: ${summary.readmes.join(', ') || 'none'} · Changelogs: ${summary.changelogs.join(', ') || 'none'}`,
  ].join('\n');
}
