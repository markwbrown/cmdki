#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { Command } from 'commander';
import {
  Companion,
  WikiVaultAdapter,
  buildDocGraph,
  buildTimeline,
  getUsage,
  compileDecisionsToWiki,
  compileToVault,
  extractDecisions,
  renderDecisionDigest,
  cmdkiHome,
  configPath,
  dbPath,
  getConfigValue,
  loadConfig,
  registryPath,
  saveConfig,
  setConfigValue,
} from '@cmdki/core';
import {
  renderContext,
  renderHealth,
  renderNotes,
  renderProject,
  renderProjects,
  renderSearchHits,
  renderSkills,
  renderSummary,
} from './render.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

/**
 * `ck` — thin front-end over the Companion Core. Every command here calls
 * the same core functions the API exposes (Constitution art. 5–7): fully
 * scriptable, JSON output wherever a machine might consume it.
 */

const program = new Command('ck')
  .version(version)
  .description('cmdki — local-first developer operating environment for Claude Code');

const json = (value: unknown) => JSON.stringify(value, null, 2);

function companion(): Companion {
  return new Companion();
}

// ------------------------------------------------------------- config

const config = program.command('config').description('read/write local configuration');
config
  .command('list')
  .description('print the effective configuration')
  .action(() => {
    console.log(json(loadConfig()));
  });
config
  .command('get <key>')
  .description('get a value by dot path (e.g. vault.path)')
  .action((key: string) => {
    const value = getConfigValue(loadConfig(), key);
    console.log(typeof value === 'object' ? json(value) : String(value ?? ''));
  });
config
  .command('set <key> <value>')
  .description('set a value by dot path')
  .action((key: string, value: string) => {
    const next = setConfigValue(loadConfig(), key, value);
    saveConfig(next);
    console.log(`${key} = ${value}`);
  });
config
  .command('path')
  .description('print config/data file locations')
  .action(() => {
    console.log(json({ home: cmdkiHome(), config: configPath(), db: dbPath(), registry: registryPath() }));
  });

// ----------------------------------------------------------- projects

const projects = program.command('projects').description('manage registered repositories');
projects
  .command('add <path>')
  .description('register a git repository')
  .option('--name <name>', 'display name (defaults to directory name)')
  .option('--index', 'index immediately after registering')
  .action(async (repoPath: string, opts: { name?: string; index?: boolean }) => {
    const ck = companion();
    const project = ck.registry.add(repoPath, { name: opts.name });
    console.log(`Registered ${project.name} (${project.id})`);
    if (opts.index) {
      const summary = ck.indexer.indexProject(project);
      console.log(`Indexed ${summary.fileCount} files, ${summary.docCount} docs.`);
    }
  });
projects
  .command('list')
  .description('list registered projects')
  .option('--json', 'machine-readable output')
  .action((opts: { json?: boolean }) => {
    const list = companion().registry.list();
    console.log(opts.json ? json(list) : renderProjects(list));
  });
projects
  .command('show <project>')
  .description('show one project')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const project = companion().requireProject(ref);
    console.log(opts.json ? json(project) : renderProject(project));
  });
projects
  .command('remove <project>')
  .description('remove a project from the registry (repo itself is untouched)')
  .action((ref: string) => {
    const project = companion().registry.remove(ref);
    console.log(`Removed ${project.name} (${project.id}). The repository was not modified.`);
  });

// ------------------------------------------------------------ indexing

program
  .command('index <project>')
  .description('index (or re-index) a registered repository')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const summary = ck.indexer.indexProject(project);
    console.log(opts.json ? json(summary) : renderSummary(summary, project.name));
  });

program
  .command('reindex [project]')
  .description('rebuild the derived cache from source (safe by design)')
  .action((ref?: string) => {
    const ck = companion();
    if (ref) {
      const project = ck.requireProject(ref);
      const summary = ck.indexer.indexProject(project);
      ck.health.compute(project);
      console.log(`Reindexed ${project.name}: ${summary.fileCount} files, ${summary.docCount} docs.`);
    } else {
      const rebuilt = ck.reindexAll();
      console.log(`Rebuilt the entire index: ${rebuilt.length} project(s).`);
    }
  });

program
  .command('summary <project>')
  .description('show the repository summary (from the index)')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const summary = ck.indexer.getSummary(project.id);
    if (!summary) {
      console.error(`No summary yet — run \`ck index ${project.name}\` first.`);
      process.exitCode = 1;
      return;
    }
    console.log(opts.json ? json(summary) : renderSummary(summary, project.name));
  });

program
  .command('doc <project> <path>')
  .description('print a project markdown doc; with --write, replace its content from stdin')
  .option('--write', 'replace the file content with stdin (guarded, markdown-only, in-repo)')
  .option('--json', 'machine-readable output')
  .action((ref: string, relPath: string, opts: { write?: boolean; json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    if (opts.write) {
      const content = fs.readFileSync(0, 'utf8');
      const doc = ck.docs.write(project, relPath, content);
      console.log(opts.json ? json(doc) : `wrote ${doc.path} (${doc.size} bytes, re-indexed)`);
      return;
    }
    const doc = ck.docs.read(project, relPath);
    console.log(opts.json ? json(doc) : doc.content);
  });

program
  .command('search <query>')
  .description('full-text search across indexed docs')
  .option('-p, --project <project>', 'restrict to one project')
  .option('--json', 'machine-readable output')
  .action((query: string, opts: { project?: string; json?: boolean }) => {
    const ck = companion();
    const projectId = opts.project ? ck.requireProject(opts.project).id : undefined;
    const hits = ck.indexer.search(query, projectId);
    console.log(opts.json ? json(hits) : renderSearchHits(hits));
  });

// -------------------------------------------------------------- skills

const skills = program.command('skills').description('manage reusable skills (symlink-distributed)');
skills
  .command('create <name>')
  .description('author a new skill in the canonical skills directory')
  .option('-d, --description <text>', 'one-line description')
  .option('-t, --tags <tags>', 'comma-separated tags')
  .action((name: string, opts: { description?: string; tags?: string }) => {
    const skill = companion().skills.create(name, {
      description: opts.description,
      tags: opts.tags?.split(',').map((t) => t.trim()).filter(Boolean),
    });
    console.log(`Created skill ${skill.name} at ${skill.dir}`);
    console.log('Run `ck skills sync` to distribute it.');
  });
skills
  .command('list')
  .description('list all skills (managed + unmanaged)')
  .option('--json', 'machine-readable output')
  .action((opts: { json?: boolean }) => {
    const ck = companion();
    const list = ck.skills.list();
    const external = ck.skills.listExternal();
    if (opts.json) {
      console.log(json({ managed: list, external }));
      return;
    }
    console.log(renderSkills(list));
    if (external.length) {
      console.log('\nUnmanaged (visible to agents, not managed by cmdki — `ck skills adopt <name>`):');
      for (const e of external) {
        console.log(`  ${e.name}  [${e.location}]  ${e.description.slice(0, 70)}`);
      }
    }
  });
skills
  .command('adopt <name>')
  .description('adopt an unmanaged skill into the registry (original becomes a symlink)')
  .action((name: string) => {
    const skill = companion().skills.adopt(name);
    console.log(`Adopted ${skill.name} into ${skill.dir}; original replaced with a symlink.`);
  });
skills
  .command('show <name>')
  .description('print a skill (SKILL.md)')
  .action((name: string) => {
    console.log(companion().skills.readBody(name));
  });
skills
  .command('search <query>')
  .description('search skills by name/description/tags')
  .option('--json', 'machine-readable output')
  .action((query: string, opts: { json?: boolean }) => {
    const list = companion().skills.search(query);
    console.log(opts.json ? json(list) : renderSkills(list));
  });
skills
  .command('assign <name> <project>')
  .description('assign a skill to a project (symlinked into its .claude/skills)')
  .action((name: string, ref: string) => {
    const skill = companion().skills.assign(name, ref);
    console.log(`Assigned ${skill.name}; symlinks synced.`);
  });
skills
  .command('unassign <name> <project>')
  .description('remove a skill from a project')
  .action((name: string, ref: string) => {
    companion().skills.unassign(name, ref);
    console.log(`Unassigned ${name}.`);
  });
skills
  .command('sync')
  .description('re-create skill symlinks (global + assigned repos)')
  .option('--pick <names>', 'comma-separated skill names to sync (default: all)')
  .action((opts: { pick?: string }) => {
    const result = companion().skills.sync({
      pick: opts.pick?.split(',').map((s) => s.trim()).filter(Boolean),
    });
    console.log(`Linked ${result.global.length} skill(s) globally (~/.claude/skills).`);
    for (const [repo, names] of Object.entries(result.repos)) {
      console.log(`  ${repo}: ${names.join(', ')}`);
    }
  });
skills
  .command('remove <name>')
  .description('delete a skill and its symlinks')
  .action((name: string) => {
    companion().skills.remove(name);
    console.log(`Removed ${name}.`);
  });
skills
  .command('import <git-url>')
  .description('import skills (dirs containing SKILL.md) from a git repository')
  .option('--pick <names>', 'comma-separated skill names to import (default: all)')
  .option('--force', 'overwrite skills that already exist locally')
  .action((url: string, opts: { pick?: string; force?: boolean }) => {
    const result = companion().skills.importFromGit(url, {
      pick: opts.pick?.split(',').map((s) => s.trim()).filter(Boolean),
      force: opts.force,
    });
    console.log(`Upstream cloned to ${result.upstream}`);
    if (result.imported.length) console.log(`Imported: ${result.imported.join(', ')}`);
    if (result.skipped.length) {
      console.log(`Skipped (already exist, use --force): ${result.skipped.join(', ')}`);
    }
    if (!result.imported.length && !result.skipped.length) {
      console.log('No SKILL.md directories found in that repository.');
    } else if (result.imported.length) {
      console.log('Run `ck skills sync` to distribute them.');
    }
  });
skills
  .command('outdated')
  .description('imported skills whose upstream moved or that were modified locally')
  .option('--json', 'machine-readable output')
  .action((opts: { json?: boolean }) => {
    const list = companion().skills.outdated();
    if (opts.json) {
      console.log(json(list));
      return;
    }
    if (!list.length) {
      console.log('All imported skills are current.');
      return;
    }
    for (const s of list) {
      const flags = [s.upstreamChanged && 'upstream changed', s.localModified && 'modified locally']
        .filter(Boolean)
        .join(', ');
      console.log(`${s.name}  (${s.upstream})  — ${flags}`);
    }
  });
skills
  .command('update <name>')
  .description('re-copy a skill from its upstream (refuses to clobber local edits)')
  .option('--force', 'overwrite local modifications')
  .action((name: string, opts: { force?: boolean }) => {
    companion().skills.updateFromUpstream(name, { force: opts.force });
    console.log(`Updated ${name} from upstream.`);
  });

// ------------------------------------------------------------- context

program
  .command('context <project>')
  .description('assemble an inspectable, provenance-tagged context package')
  .option('-t, --task <text>', 'task description (drives doc/skill matching)')
  .option('--exclude <ids>', 'comma-separated item ids to exclude')
  .option('--summarize', 'condense large items with the configured local model (logged)')
  .option('--json', 'machine-readable output')
  .option('--markdown', 'print the package as markdown (what Claude Code receives)')
  .option('--out <file>', 'write the markdown package to a file')
  .action(
    async (
      ref: string,
      opts: {
        task?: string;
        exclude?: string;
        summarize?: boolean;
        json?: boolean;
        markdown?: boolean;
        out?: string;
      },
    ) => {
      const ck = companion();
      const project = ck.requireProject(ref);
      if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
      const pkg = await ck.context.assemble(project, {
        task: opts.task,
        exclude: opts.exclude?.split(',').map((s) => s.trim()).filter(Boolean),
        summarize: opts.summarize,
      });
      if (opts.out) {
        fs.writeFileSync(opts.out, ck.context.renderMarkdown(pkg, project.name));
        console.log(`Wrote ${pkg.items.length} items (~${pkg.totalTokens} tokens) to ${opts.out}`);
      } else if (opts.markdown) {
        console.log(ck.context.renderMarkdown(pkg, project.name));
      } else if (opts.json) {
        console.log(json(pkg));
      } else {
        console.log(renderContext(pkg));
      }
    },
  );

// -------------------------------------------------------------- health

program
  .command('health <project>')
  .description('compute advisory project-health signals (never a gate)')
  .option('--json', 'machine-readable output')
  .action(async (ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    await ck.init(); // plugins may contribute health checks
    const project = ck.requireProject(ref);
    if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
    const report = ck.health.compute(project);
    console.log(opts.json ? json(report) : renderHealth(report));
  });

// --------------------------------------------------------------- vault

const vault = program.command('vault').description('Obsidian vault (via the configured adapter)');
vault
  .command('notes <project>')
  .description('vault notes related to a project')
  .option('--json', 'machine-readable output')
  .action(async (ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const notes = await ck.vault.related(project.name);
    console.log(opts.json ? json(notes) : renderNotes(notes));
  });
vault
  .command('search <query>')
  .description('search the vault')
  .option('--json', 'machine-readable output')
  .action(async (query: string, opts: { json?: boolean }) => {
    const notes = await companion().vault.search(query);
    console.log(opts.json ? json(notes) : renderNotes(notes));
  });

// ----------------------------------------------------------- workflows

program
  .command('up <project>')
  .description('run the built-in workflow: index → health → context')
  .option('-t, --task <text>', 'task for the context step')
  .option('--json', 'machine-readable output')
  .action(async (ref: string, opts: { task?: string; json?: boolean }) => {
    const ck = companion();
    await ck.init();
    const project = ck.requireProject(ref);
    const result = await ck.workflows.run('up', project);
    if (opts.json) {
      console.log(json(result));
      return;
    }
    for (const step of result.steps) {
      console.log(`${step.ok ? '✓' : '✗'} ${step.name} (${step.durationMs.toFixed(0)}ms)${step.error ? ` — ${step.error}` : ''}`);
    }
    for (const line of result.logs) console.log(`  ${line}`);
  });

program
  .command('workflows')
  .description('list registered workflows and steps')
  .option('--json', 'machine-readable output')
  .action(async (opts: { json?: boolean }) => {
    const ck = companion();
    await ck.init(); // plugins may register steps/workflows
    const workflows = ck.workflows.listWorkflows();
    const steps = ck.workflows.listSteps();
    if (opts.json) {
      console.log(json({ workflows, steps: steps.map((s) => ({ name: s.name, description: s.description })) }));
      return;
    }
    console.log('Workflows:');
    for (const w of workflows) console.log(`  ${w.name}: ${w.steps.join(' → ')}`);
    console.log('Steps:');
    for (const s of steps) console.log(`  ${s.name} — ${s.description}`);
  });

program
  .command('launch <project>')
  .description('assemble context and launch Claude Code with it')
  .option('-t, --task <text>', 'task description')
  .option('--dry-run', 'write the package but do not launch')
  .action(async (ref: string, opts: { task?: string; dryRun?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
    const pkg = await ck.context.assemble(project, { task: opts.task });
    const outDir = path.join(project.path, '.cmdki');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'context.md');
    fs.writeFileSync(outFile, ck.context.renderMarkdown(pkg, project.name));
    console.log(`Context package (~${pkg.totalTokens} tokens) → ${outFile}`);

    const hasClaude = spawnSync('which', ['claude'], { stdio: 'ignore' }).status === 0;
    if (opts.dryRun || !hasClaude) {
      if (!hasClaude) console.log('`claude` not found on PATH — launch skipped.');
      console.log(`Start manually with: claude "Read .cmdki/context.md for assembled project context${opts.task ? `, then: ${opts.task}` : ''}"`);
      return;
    }
    // Claude Code remains the implementation engine (Constitution art. 11–12).
    const session = ck.sessions.start({
      projectId: project.id,
      projectPath: project.path,
      task: opts.task,
      contextPackageId: pkg.id,
    });
    const prompt = `Read .cmdki/context.md for assembled project context${opts.task ? `, then work on: ${opts.task}` : ''}.`;
    const child = spawn('claude', [prompt], { cwd: project.path, stdio: 'inherit' });
    child.on('exit', (code) => {
      const ended = ck.sessions.end(session, project.path);
      console.log(
        `Session ${ended.id.slice(0, 8)} recorded — ${ended.commits?.length ?? 0} commit(s) made.`,
      );
      process.exit(code ?? 0);
    });
  });

// ------------------------------------------------- decisions & sessions

program
  .command('decisions <project>')
  .description('list decisions captured as git trailers (Decision:/Lore:)')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const decisions = extractDecisions(project);
    if (opts.json) {
      console.log(json(decisions));
      return;
    }
    if (!decisions.length) {
      console.log('No decision trailers in git history. Commit with `-m "Decision: …"` to record one.');
      return;
    }
    for (const d of decisions) {
      console.log(`${d.date.slice(0, 10)}  ${d.hash}  ${d.decision}  (${d.subject})`);
    }
  });

program
  .command('compile <project>')
  .description('compile git decision trailers into the vault (Ingest→Pull→Merge→Schema)')
  .action((ref: string) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const decisions = extractDecisions(project);
    if (ck.vault instanceof WikiVaultAdapter && ck.vault.available()) {
      const result = compileDecisionsToWiki(project, decisions, ck.vault);
      console.log(
        `Compiled ${result.total} decision(s) (${result.added} new) → ${result.page}`,
      );
      console.log('wiki/index.md and wiki/log.md updated.');
      return;
    }
    const digest = renderDecisionDigest(project, decisions);
    const written = compileToVault(project, digest, ck.config.vault.path);
    if (written) console.log(`Compiled decision digest → ${written}`);
    else {
      console.log('No writable vault configured — printing digest:\n');
      console.log(digest);
    }
  });

program
  .command('sessions <project>')
  .description('show the session timeline for a project')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const sessions = ck.sessions.list(project.id);
    if (opts.json) {
      console.log(json(sessions));
      return;
    }
    if (!sessions.length) {
      console.log('No sessions recorded yet — `ck launch` records them.');
      return;
    }
    for (const s of sessions) {
      const status = s.endedAt ? `ended ${s.endedAt}` : 'in progress';
      console.log(`${s.startedAt}  ${s.id.slice(0, 8)}  ${s.task ?? '(no task)'}  — ${status}, ${s.commits?.length ?? 0} commit(s)`);
    }
  });

// --------------------------------------------------------------- serve

program
  .command('serve')
  .description('start the local API + dashboard (localhost only)')
  .option('--port <port>', 'port (default from config)')
  .action(async (opts: { port?: string }) => {
    const { startServer } = await import('@cmdki/api');
    const ck = companion();
    await ck.init();
    const port = opts.port ? Number(opts.port) : ck.config.port;
    const url = await startServer(ck, port);
    console.log(`cmdki dashboard: ${url}  (Ctrl-C to stop)`);
  });

// ------------------------------------------------------------ insights

program
  .command('graph <project>')
  .description('doc/link graph: nodes, edges, orphans (data behind the Graph view)')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
    const graph = buildDocGraph(ck.indexer, project);
    if (opts.json) {
      console.log(json(graph));
      return;
    }
    console.log(`${graph.nodes.length} docs, ${graph.edges.length} doc→doc links`);
    const byDegree = [...graph.nodes].sort(
      (a, b) => b.inDegree + b.outDegree - (a.inDegree + a.outDegree),
    );
    for (const n of byDegree) {
      console.log(
        `  ${n.orphan ? '◌' : '●'} [${n.kind}] ${n.id}  in:${n.inDegree} out:${n.outDegree}${n.orphan ? '  (orphan)' : ''}`,
      );
    }
  });

program
  .command('timeline <project>')
  .description('activity timeline: sessions, context assemblies, health, indexing')
  .option('--json', 'machine-readable output')
  .action((ref: string, opts: { json?: boolean }) => {
    const ck = companion();
    const project = ck.requireProject(ref);
    const events = buildTimeline(ck, project);
    if (opts.json) {
      console.log(json(events));
      return;
    }
    if (!events.length) {
      console.log('No activity recorded yet.');
      return;
    }
    for (const e of events) {
      console.log(`${e.at.slice(0, 16).replace('T', ' ')}  [${e.type}]  ${e.label} — ${e.detail}`);
    }
  });

program
  .command('usage')
  .description('token/cost burn via ccusage (display-only; integrates, does not reimplement)')
  .option('--json', 'machine-readable output')
  .action(async (opts: { json?: boolean }) => {
    const report = await getUsage();
    if (opts.json) {
      console.log(json(report));
      return;
    }
    if (!report.available) {
      console.log(report.hint);
      return;
    }
    for (const d of report.days) {
      const bar = '█'.repeat(Math.max(1, Math.round((d.totalTokens / Math.max(...report.days.map((x) => x.totalTokens), 1)) * 40)));
      console.log(`${d.date}  ${bar}  ${(d.totalTokens / 1e6).toFixed(1)}M tok  $${d.totalCost.toFixed(2)}`);
    }
    console.log(`\nTotal (${report.days.length}d): ${(report.totals.tokens / 1e6).toFixed(1)}M tokens · $${report.totals.cost.toFixed(2)}`);
    if (report.activeBlock) {
      const mins = report.activeBlock.remainingMinutes;
      console.log(
        `Active 5h block: ${(report.activeBlock.totalTokens / 1e6).toFixed(1)}M tokens · $${report.activeBlock.costUSD.toFixed(2)}${mins != null ? ` · resets in ${Math.floor(mins / 60)}h${Math.round(mins % 60)}m` : ''}`,
      );
    }
  });

// -------------------------------------------------------------- models

program
  .command('models')
  .description('show local (Ollama) and Claude model availability and routing')
  .option('--json', 'machine-readable output')
  .action(async (opts: { json?: boolean }) => {
    const ck = companion();
    const available = await ck.models.ollamaAvailable();
    const models = available ? await ck.models.listOllamaModels() : [];
    const claude = ck.models.claudeAvailable();
    if (opts.json) {
      console.log(
        json({
          ollama: { url: ck.config.models.ollamaUrl, available, models },
          claude: { available: claude },
          routes: { summarize: ck.config.models.summarize },
        }),
      );
      return;
    }
    console.log(`Ollama @ ${ck.config.models.ollamaUrl}: ${available ? 'available' : 'not running'}`);
    for (const m of models) {
      console.log(
        `  ${m.name}  (${(m.sizeBytes / 1e9).toFixed(1)} GB${m.capabilities?.length ? `, ${m.capabilities.join('/')}` : ''})`,
      );
    }
    console.log(`Claude CLI: ${claude ? 'available' : 'not found'}`);
    console.log(`Routing — summarize: ${ck.config.models.summarize}`);
    console.log('Set with: ck config set models.summarize ollama:<model>   (or claude, or none)');
  });

// -------------------------------------------------------------- doctor

program
  .command('doctor')
  .description('diagnose the environment and integrations')
  .action(async () => {
    const ck = companion();
    await ck.init();
    const checks: Array<[string, boolean, string]> = [];
    const nodeOk = Number(process.versions.node.split('.')[0]) >= 22;
    checks.push(['node >= 22', nodeOk, process.versions.node]);
    checks.push(['git on PATH', spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0, '']);
    checks.push(['claude on PATH', spawnSync('which', ['claude'], { stdio: 'ignore' }).status === 0, 'optional — needed for `ck launch`']);
    checks.push(['gh on PATH', spawnSync('which', ['gh'], { stdio: 'ignore' }).status === 0, 'optional — GitHub integration']);
    checks.push(['data dir', fs.existsSync(cmdkiHome()), cmdkiHome()]);
    checks.push(['SQLite index', fs.existsSync(dbPath()), 'rebuildable via `ck reindex`']);
    checks.push(['registry', fs.existsSync(registryPath()), `${ck.registry.list().length} project(s)`]);
    checks.push(['vault adapter', ck.vault.available(), `${ck.vault.name}${ck.config.vault.path ? ` @ ${ck.config.vault.path}` : ' (set vault.adapter=wiki|filesystem and vault.path)'}`]);
    checks.push(['ollama', await ck.models.ollamaAvailable(), `${ck.config.models.ollamaUrl} — optional, local model routing`]);
    checks.push(['skills dir', fs.existsSync(ck.config.skillsDir), `${ck.skills.list().length} skill(s)`]);
    for (const p of ck.pluginStatus) {
      checks.push([`plugin ${p.name}`, !p.error, p.error ?? p.version]);
    }
    for (const [name, ok, detail] of checks) {
      console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `  — ${detail}` : ''}`);
    }
  });

program.parseAsync().catch((err: Error) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
