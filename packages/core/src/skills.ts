import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cmdkiHome, type CmdkiConfig } from './config.js';
import type { EventBus } from './events.js';
import { splitFrontmatter } from './markdown.js';
import type { ProjectRegistry } from './registry.js';
import type { Skill } from './types.js';

/**
 * Skill Engine — skills as first-class objects. Canonical source of truth
 * is a single skills directory; distribution is by symlink into
 * `~/.claude/skills/` (global) and `<repo>/.claude/skills/` (assigned repos),
 * so a skill is authored once and every agent sees it (architecture §2).
 * Local and git-based — an npm-like experience, not a marketplace.
 */
export class SkillEngine {
  constructor(
    private config: CmdkiConfig,
    private bus: EventBus,
    private registry: ProjectRegistry,
  ) {}

  get root(): string {
    return this.config.skillsDir;
  }

  list(): Skill[] {
    if (!fs.existsSync(this.root)) return [];
    const skills: Skill[] = [];
    for (const entry of fs.readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skill = this.read(entry.name);
      if (skill) skills.push(skill);
    }
    return skills.sort((a, b) => a.name.localeCompare(b.name));
  }

  read(name: string): Skill | undefined {
    const dir = path.join(this.root, name);
    const file = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(file)) return undefined;
    const raw = fs.readFileSync(file, 'utf8');
    const { frontmatter } = splitFrontmatter(raw);
    const stat = fs.statSync(file);
    return {
      name: (frontmatter['name'] as string) ?? name,
      description: (frontmatter['description'] as string) ?? '',
      version: (frontmatter['version'] as string) ?? '0.1.0',
      tags: asStringArray(frontmatter['tags']),
      activation: asStringArray(frontmatter['activation']),
      projects: asStringArray(frontmatter['projects']),
      dir,
      updatedAt: new Date(stat.mtimeMs).toISOString(),
    };
  }

  readBody(name: string): string {
    const file = path.join(this.root, name, 'SKILL.md');
    return fs.readFileSync(file, 'utf8');
  }

  create(name: string, opts: { description?: string; tags?: string[] } = {}): Skill {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) throw new Error(`Invalid skill name: ${name}`);
    const dir = path.join(this.root, slug);
    if (fs.existsSync(dir)) throw new Error(`Skill already exists: ${slug}`);
    fs.mkdirSync(dir, { recursive: true });
    const description = opts.description ?? '';
    const tags = opts.tags ?? [];
    fs.writeFileSync(
      path.join(dir, 'SKILL.md'),
      [
        '---',
        `name: ${slug}`,
        `description: ${description}`,
        'version: 0.1.0',
        `tags: [${tags.join(', ')}]`,
        'activation: []',
        'projects: []',
        '---',
        '',
        `# ${slug}`,
        '',
        description,
        '',
        '## Instructions',
        '',
        '<!-- What the agent should do when this skill activates. -->',
        '',
        '## Examples',
        '',
        '<!-- Worked examples; `ck skills test` will look here. -->',
        '',
      ].join('\n'),
    );
    this.bus.emit('skill.changed', { name: slug, action: 'created' });
    return this.read(slug)!;
  }

  remove(name: string): void {
    const skill = this.read(name);
    if (!skill) throw new Error(`Unknown skill: ${name}`);
    this.unlinkEverywhere(name);
    fs.rmSync(skill.dir, { recursive: true, force: true });
    this.bus.emit('skill.changed', { name, action: 'removed' });
  }

  search(query: string): Skill[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.list().filter((s) => {
      const hay = [s.name, s.description, ...s.tags, ...s.activation].join(' ').toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  /** Assign a skill to a project (recorded in frontmatter, then re-synced). */
  assign(name: string, projectRef: string): Skill {
    const skill = this.read(name);
    if (!skill) throw new Error(`Unknown skill: ${name}`);
    const project = this.registry.get(projectRef);
    if (!project) throw new Error(`Unknown project: ${projectRef}`);

    this.updateFrontmatterList(name, 'projects', (list) =>
      list.includes(project.id) ? list : [...list, project.id],
    );
    if (!project.skills.includes(skill.name)) {
      project.skills.push(skill.name);
      this.registry.update(project);
    }
    this.sync();
    return this.read(name)!;
  }

  unassign(name: string, projectRef: string): void {
    const project = this.registry.get(projectRef);
    if (!project) throw new Error(`Unknown project: ${projectRef}`);
    this.updateFrontmatterList(name, 'projects', (list) => list.filter((p) => p !== project.id));
    project.skills = project.skills.filter((s) => s !== name);
    this.registry.update(project);
    const repoLink = path.join(project.path, '.claude', 'skills', name);
    removeIfSymlink(repoLink);
    this.bus.emit('skill.changed', { name, action: 'synced' });
  }

  /**
   * Symlink distribution: every skill → ~/.claude/skills/<name>;
   * assigned skills → <repo>/.claude/skills/<name>.
   */
  sync(opts: { pick?: string[] } = {}): { global: string[]; repos: Record<string, string[]> } {
    const globalDir = path.join(os.homedir(), '.claude', 'skills');
    fs.mkdirSync(globalDir, { recursive: true });
    const linkedGlobal: string[] = [];
    const linkedRepos: Record<string, string[]> = {};

    const selected = opts.pick?.length
      ? this.list().filter((s) => opts.pick!.includes(s.name))
      : this.list();
    for (const skill of selected) {
      const globalLink = path.join(globalDir, skill.name);
      ensureSymlink(skill.dir, globalLink);
      linkedGlobal.push(skill.name);

      for (const projectId of skill.projects) {
        const project = this.registry.get(projectId);
        if (!project) continue;
        const repoDir = path.join(project.path, '.claude', 'skills');
        fs.mkdirSync(repoDir, { recursive: true });
        ensureSymlink(skill.dir, path.join(repoDir, skill.name));
        (linkedRepos[project.name] ??= []).push(skill.name);
      }
      this.bus.emit('skill.changed', { name: skill.name, action: 'synced' });
    }
    return { global: linkedGlobal, repos: linkedRepos };
  }

  // ---------------------------------------------- external skills
  // Skills dropped into ~/.claude/skills or a repo's .claude/skills by
  // other tools (or by hand) are visible to agents but invisible to the
  // registry. Detection is read-only; adoption is explicit (art. 15).

  listExternal(): Array<{ name: string; dir: string; location: string; description: string }> {
    const results: Array<{ name: string; dir: string; location: string; description: string }> = [];
    const scan = (dir: string, location: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const abs = path.join(dir, entry.name);
        try {
          // Symlinks are managed by cmdki (→ canonical root) or by some
          // other tool's own source of truth — either way, not adoptable.
          if (fs.lstatSync(abs).isSymbolicLink() || !fs.lstatSync(abs).isDirectory()) continue;
        } catch {
          continue;
        }
        const skillFile = path.join(abs, 'SKILL.md');
        if (!fs.existsSync(skillFile)) continue;
        const { frontmatter } = splitFrontmatter(fs.readFileSync(skillFile, 'utf8'));
        results.push({
          name: entry.name,
          dir: abs,
          location,
          description: typeof frontmatter['description'] === 'string' ? (frontmatter['description'] as string) : '',
        });
      }
    };
    scan(path.join(os.homedir(), '.claude', 'skills'), 'global');
    for (const project of this.registry.list()) {
      scan(path.join(project.path, '.claude', 'skills'), project.name);
    }
    return results;
  }

  /**
   * Adopt an external skill into the canonical root: verified copy, then
   * the original is replaced with a symlink so there is exactly one source
   * of truth again. Refuses to overwrite an existing managed skill.
   */
  adopt(name: string): Skill {
    const external = this.listExternal().filter((e) => e.name === name);
    if (!external.length) throw new Error(`No unmanaged skill named "${name}" found.`);
    const source = external[0]!;
    const dest = path.join(this.root, name);
    if (fs.existsSync(dest)) {
      throw new Error(`A managed skill named "${name}" already exists — remove or rename first.`);
    }
    fs.mkdirSync(this.root, { recursive: true });
    fs.cpSync(source.dir, dest, { recursive: true });
    if (dirDigest(dest) !== dirDigest(source.dir)) {
      fs.rmSync(dest, { recursive: true, force: true });
      throw new Error('Copy verification failed — nothing was changed.');
    }
    stampOrigin(path.join(dest, 'SKILL.md'), name, `external:${source.location}`);
    // Swap the (verified-copied) original for a symlink to the managed copy.
    fs.rmSync(source.dir, { recursive: true, force: true });
    fs.symlinkSync(dest, source.dir, 'dir');
    this.bus.emit('skill.changed', { name, action: 'created' });
    return this.read(name)!;
  }

  // ------------------------------------------------- git import (M6)
  // "Distribution is git-based and local — an npm-like *experience*,
  // not a hosted marketplace" (architecture §2). Upstream repos are
  // cloned under ~/.cmdki/upstreams and skills are copied (not linked)
  // into the canonical root, stamped with their provenance.

  private upstreamsRoot(): string {
    return path.join(cmdkiHome(), 'upstreams');
  }

  importFromGit(
    url: string,
    opts: { pick?: string[]; force?: boolean } = {},
  ): { upstream: string; imported: string[]; skipped: string[] } {
    const slug = repoSlug(url);
    const upstreamDir = path.join(this.upstreamsRoot(), slug);
    if (fs.existsSync(path.join(upstreamDir, '.git'))) {
      git(upstreamDir, ['fetch', '--depth', '1', 'origin']);
      git(upstreamDir, ['reset', '--hard', 'FETCH_HEAD']);
    } else {
      fs.mkdirSync(this.upstreamsRoot(), { recursive: true });
      execFileSync('git', ['clone', '--depth', '1', url, upstreamDir], {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      });
    }

    const found = findSkillDirs(upstreamDir);
    const imported: string[] = [];
    const skipped: string[] = [];
    for (const dir of found) {
      const relInRepo = path.relative(upstreamDir, dir);
      const raw = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
      const { frontmatter } = splitFrontmatter(raw);
      const name = slugify((frontmatter['name'] as string) ?? path.basename(dir));
      if (!name) continue;
      if (opts.pick?.length && !opts.pick.includes(name)) continue;
      const dest = path.join(this.root, name);
      if (fs.existsSync(dest) && !opts.force) {
        skipped.push(name);
        continue;
      }
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(dir, dest, { recursive: true });
      stampUpstream(path.join(dest, 'SKILL.md'), name, url, relInRepo);
      imported.push(name);
      this.bus.emit('skill.changed', { name, action: 'created' });
    }
    return { upstream: upstreamDir, imported, skipped };
  }

  /** Skills whose upstream moved, or that were modified locally (M6: `ck skills outdated`). */
  outdated(): Array<{
    name: string;
    upstream: string;
    upstreamChanged: boolean;
    localModified: boolean;
  }> {
    const results: Array<{
      name: string;
      upstream: string;
      upstreamChanged: boolean;
      localModified: boolean;
    }> = [];
    const fetched = new Map<string, boolean>();
    for (const skill of this.list()) {
      const meta = this.upstreamOf(skill.name);
      if (!meta) continue;
      const upstreamDir = path.join(this.upstreamsRoot(), repoSlug(meta.url));
      let upstreamChanged = false;
      if (fs.existsSync(upstreamDir)) {
        if (!fetched.has(upstreamDir)) {
          git(upstreamDir, ['fetch', '--depth', '1', 'origin']);
          const local = git(upstreamDir, ['rev-parse', 'HEAD']);
          const remote = git(upstreamDir, ['rev-parse', 'FETCH_HEAD']);
          fetched.set(upstreamDir, !!local && !!remote && local !== remote);
        }
        upstreamChanged = fetched.get(upstreamDir)!;
      }
      const upstreamCopy = path.join(upstreamDir, meta.path);
      const localModified =
        fs.existsSync(upstreamCopy) && dirDigest(skill.dir) !== dirDigest(upstreamCopy);
      if (upstreamChanged || localModified) {
        results.push({ name: skill.name, upstream: meta.url, upstreamChanged, localModified });
      }
    }
    return results;
  }

  /** Re-copy a skill from its (freshly pulled) upstream. */
  updateFromUpstream(name: string, opts: { force?: boolean } = {}): void {
    const skill = this.read(name);
    if (!skill) throw new Error(`Unknown skill: ${name}`);
    const meta = this.upstreamOf(name);
    if (!meta) throw new Error(`Skill ${name} has no upstream (it was authored locally).`);
    const upstreamDir = path.join(this.upstreamsRoot(), repoSlug(meta.url));
    git(upstreamDir, ['fetch', '--depth', '1', 'origin']);
    git(upstreamDir, ['reset', '--hard', 'FETCH_HEAD']);
    const source = path.join(upstreamDir, meta.path);
    if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
      throw new Error(`Upstream no longer contains ${meta.path}`);
    }
    if (!opts.force && dirDigest(skill.dir) !== dirDigest(source)) {
      // A locally modified skill is the user's work — never clobber silently.
      throw new Error(`Skill ${name} was modified locally. Re-run with --force to overwrite.`);
    }
    const preserved = { projects: skill.projects };
    fs.rmSync(skill.dir, { recursive: true, force: true });
    fs.cpSync(source, skill.dir, { recursive: true });
    stampUpstream(path.join(skill.dir, 'SKILL.md'), name, meta.url, meta.path);
    if (preserved.projects.length) {
      this.updateFrontmatterList(name, 'projects', () => preserved.projects);
    }
    this.bus.emit('skill.changed', { name, action: 'updated' });
  }

  private upstreamOf(name: string): { url: string; path: string } | undefined {
    const skill = this.read(name);
    if (!skill) return undefined;
    const raw = fs.readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8');
    const { frontmatter } = splitFrontmatter(raw);
    const url = frontmatter['upstream'];
    const p = frontmatter['upstreamPath'];
    if (typeof url === 'string' && url && typeof p === 'string') return { url, path: p };
    return undefined;
  }

  private unlinkEverywhere(name: string): void {
    removeIfSymlink(path.join(os.homedir(), '.claude', 'skills', name));
    for (const project of this.registry.list()) {
      removeIfSymlink(path.join(project.path, '.claude', 'skills', name));
    }
  }

  private updateFrontmatterList(
    name: string,
    key: string,
    update: (list: string[]) => string[],
  ): void {
    const file = path.join(this.root, name, 'SKILL.md');
    const raw = fs.readFileSync(file, 'utf8');
    const { frontmatter } = splitFrontmatter(raw);
    const next = update(asStringArray(frontmatter[key]));
    const line = `${key}: [${next.join(', ')}]`;
    const re = new RegExp(`^${key}:.*$`, 'm');
    const updated = re.test(raw)
      ? raw.replace(re, line)
      : raw.replace(/^---\n/, `---\n${line}\n`);
    fs.writeFileSync(file, updated);
  }
}

function git(dir: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function repoSlug(url: string): string {
  const clean = url.replace(/\.git$/, '').replace(/\/+$/, '');
  const parts = clean.split(/[/:]/).filter(Boolean);
  const name = parts[parts.length - 1] ?? 'repo';
  const owner = parts[parts.length - 2] ?? '';
  return slugify(owner ? `${owner}-${name}` : name);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const IMPORT_SKIP = new Set(['.git', 'node_modules', 'dist', '.venv', '__pycache__']);

/** Find every directory in a repo that contains a SKILL.md (layout-agnostic). */
function findSkillDirs(root: string): string[] {
  const dirs: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === 'SKILL.md')) {
      dirs.push(dir);
      return; // nested skills inside a skill are part of that skill
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || IMPORT_SKIP.has(entry.name)) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(root, 0);
  return dirs.sort();
}

/** Stamp `origin:` provenance on an adopted skill (markdown-first). */
function stampOrigin(skillFile: string, name: string, origin: string): void {
  let raw = fs.readFileSync(skillFile, 'utf8');
  const ensure = (key: string, value: string) => {
    const re = new RegExp(`^${key}:.*$`, 'm');
    const inFrontmatter =
      raw.startsWith('---\n') && re.test(raw.slice(0, raw.indexOf('\n---', 3) + 1));
    if (inFrontmatter) raw = raw.replace(re, `${key}: ${value}`);
    else if (raw.startsWith('---\n')) raw = raw.replace(/^---\n/, `---\n${key}: ${value}\n`);
    else raw = `---\n${key}: ${value}\n---\n\n` + raw;
  };
  ensure('origin', origin);
  ensure('name', name);
  fs.writeFileSync(skillFile, raw);
}

/** Record provenance in the skill's own frontmatter (markdown-first). */
function stampUpstream(skillFile: string, name: string, url: string, relPath: string): void {
  let raw = fs.readFileSync(skillFile, 'utf8');
  const ensure = (key: string, value: string) => {
    const re = new RegExp(`^${key}:.*$`, 'm');
    const inFrontmatter =
      raw.startsWith('---\n') && re.test(raw.slice(0, raw.indexOf('\n---', 3) + 1));
    if (inFrontmatter) raw = raw.replace(re, `${key}: ${value}`);
    else if (raw.startsWith('---\n')) raw = raw.replace(/^---\n/, `---\n${key}: ${value}\n`);
    else raw = `---\n${key}: ${value}\n---\n\n` + raw;
  };
  ensure('upstreamPath', relPath.split(path.sep).join('/'));
  ensure('upstream', url);
  ensure('name', name);
  fs.writeFileSync(skillFile, raw);
}

/** Deterministic digest of a directory tree (names + content). */
function dirDigest(root: string): string {
  const hash = crypto.createHash('sha256');
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IMPORT_SKIP.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      hash.update(path.relative(root, abs));
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        let content = fs.readFileSync(abs);
        if (entry.name === 'SKILL.md') {
          // Ignore keys cmdki itself manages, so a stamped import still
          // digests identically to its upstream source.
          content = Buffer.from(
            content
              .toString('utf8')
              .replace(/^(name|upstream|upstreamPath|projects|origin):.*$\n?/gm, ''),
          );
        }
        hash.update(content);
      }
    }
  };
  walk(root);
  return hash.digest('hex');
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string' && value) return [value];
  return [];
}

function ensureSymlink(target: string, linkPath: string): void {
  try {
    const existing = fs.lstatSync(linkPath);
    if (existing.isSymbolicLink()) {
      if (fs.readlinkSync(linkPath) === target) return;
      fs.unlinkSync(linkPath);
    } else {
      // A real file/dir is already there — never clobber user data.
      return;
    }
  } catch {
    // does not exist — fall through and create
  }
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.symlinkSync(target, linkPath, 'dir');
}

function removeIfSymlink(linkPath: string): void {
  try {
    if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath);
  } catch {
    // absent — nothing to do
  }
}
