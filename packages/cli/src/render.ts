import type {
  ContextPackage,
  HealthReport,
  Project,
  RepoSummary,
  SearchHit,
  Skill,
  VaultNote,
} from '@cmdki/core';

/** Plain-text renderers for the terminal. `--json` bypasses all of this. */

const TIER_ORDER = ['core', 'working', 'knowledge', 'skills'] as const;

export function renderProjects(projects: Project[]): string {
  if (!projects.length) return 'No projects registered. Add one with `ck projects add <path>`.';
  const rows = projects.map((p) => [p.id, p.name, p.path, p.skills.length ? p.skills.join(',') : '-']);
  return table(['ID', 'NAME', 'PATH', 'SKILLS'], rows);
}

export function renderProject(p: Project): string {
  return [
    `${p.name}  (${p.id})`,
    `  path:       ${p.path}`,
    `  remote:     ${p.remote ?? '-'}`,
    `  registered: ${p.registeredAt}`,
    `  skills:     ${p.skills.join(', ') || '-'}`,
    `  vault:      ${p.vaultLinks.join(', ') || '-'}`,
  ].join('\n');
}

export function renderSummary(s: RepoSummary, name: string): string {
  const lines = [
    `Repository summary — ${name}`,
    `  generated:  ${s.generatedAt}`,
    `  files:      ${s.fileCount} (${s.markdownCount} markdown, ${(s.totalSize / 1024).toFixed(0)} KB)`,
    `  branch:     ${s.defaultBranch ?? '-'}${s.remote ? `  remote: ${s.remote}` : ''}`,
    `  dirs:       ${s.topLevelDirs.join(', ') || '(flat)'}`,
    `  types:      ${Object.entries(s.languages).map(([e, n]) => `${e}:${n}`).join('  ')}`,
    `  CLAUDE.md:  ${s.claudeMd.join(', ') || 'none'}`,
    `  readmes:    ${s.readmes.join(', ') || 'none'}`,
    `  changelogs: ${s.changelogs.join(', ') || 'none'}`,
  ];
  if (s.adrs.length) {
    lines.push(`  ADRs (${s.adrs.length}):`);
    for (const adr of s.adrs) lines.push(`    - ${adr.path} — ${adr.title}`);
  } else lines.push('  ADRs:       none');
  if (s.specs.length) {
    lines.push(`  Specs (${s.specs.length}):`);
    for (const spec of s.specs) lines.push(`    - ${spec.path} — ${spec.title}`);
  } else lines.push('  specs:      none');
  return lines.join('\n');
}

export function renderSearchHits(hits: SearchHit[]): string {
  if (!hits.length) return 'No matches.';
  return hits
    .map((h) => `${h.path}  [${h.title}]\n    ${h.snippet.replace(/\n/g, ' ')}`)
    .join('\n');
}

export function renderSkills(skills: Skill[]): string {
  if (!skills.length) return 'No skills yet. Create one with `ck skills create <name>`.';
  const rows = skills.map((s) => [
    s.name,
    s.version,
    s.tags.join(',') || '-',
    s.projects.length ? String(s.projects.length) : 'global',
    s.description.slice(0, 60),
  ]);
  return table(['NAME', 'VERSION', 'TAGS', 'ASSIGNED', 'DESCRIPTION'], rows);
}

export function renderContext(pkg: ContextPackage): string {
  const lines = [
    `Context package ${pkg.id}`,
    `  created: ${pkg.createdAt}${pkg.task ? `  task: ${pkg.task}` : ''}`,
    `  items:   ${pkg.items.length}   total: ~${pkg.totalTokens} tokens`,
    '',
  ];
  for (const tier of TIER_ORDER) {
    const items = pkg.items.filter((i) => i.tier === tier);
    if (!items.length) continue;
    lines.push(`  [${tier}]`);
    for (const item of items) {
      lines.push(`    ${pad(`~${item.tokens}t`, 8)} ${item.label}${item.path ? `  (${item.path})` : ''}`);
      lines.push(`             why: ${item.reason}`);
      lines.push(`             id:  ${item.id}`);
    }
    lines.push('');
  }
  lines.push('  Prune with --exclude <id,id,…>; export with --out <file> or --markdown.');
  return lines.join('\n');
}

export function renderHealth(report: HealthReport): string {
  const lines = [
    `Health — score ${report.score}/100 (advisory only; never a gate)`,
    `  generated: ${report.generatedAt}`,
    `  stale docs: ${report.stats.staleDocs}  broken refs: ${report.stats.brokenReferences}  orphaned: ${report.stats.orphanedDocs}  TODOs: ${report.stats.todoCount}  doc coverage: ${(report.stats.docCoverage * 100).toFixed(0)}%`,
    '',
  ];
  if (report.signals.length) {
    for (const s of report.signals) {
      lines.push(`  ${pad(s.severity.toUpperCase(), 5)} [${s.check}] ${s.message}`);
      if (s.detail) lines.push(`         ${s.detail}`);
    }
  } else {
    lines.push('  No signals — clean.');
  }
  lines.push('');
  lines.push('  Out of scope for automation:');
  for (const o of report.outOfScope) lines.push(`    - ${o}`);
  return lines.join('\n');
}

export function renderNotes(notes: VaultNote[]): string {
  if (!notes.length) return 'No related notes found (is vault.path configured?).';
  return notes.map((n) => `${n.path}\n    ${n.title} — ${n.excerpt.slice(0, 100)}`).join('\n');
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
  );
  const line = (cells: string[]) =>
    cells.map((c, i) => pad(c, widths[i]!)).join('  ').trimEnd();
  return [line(headers), ...rows.map(line)].join('\n');
}
