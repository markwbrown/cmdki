import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cmdkiHome, registryPath } from './config.js';
import type { Index } from './db.js';
import type { EventBus } from './events.js';
import type { Project } from './types.js';

/**
 * Project Registry — the root object everything else attaches to.
 * Source of truth is a plain JSON file (survives index rebuilds);
 * SQLite only mirrors it for joins. Registration is explicit — nothing
 * is auto-discovered without consent (architecture §2).
 */
export class ProjectRegistry {
  constructor(
    private index: Index,
    private bus: EventBus,
  ) {}

  private readFile(): Project[] {
    const file = registryPath();
    if (!fs.existsSync(file)) return [];
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as Project[];
    } catch {
      return [];
    }
  }

  private writeFile(projects: Project[]): void {
    fs.mkdirSync(cmdkiHome(), { recursive: true });
    fs.writeFileSync(registryPath(), JSON.stringify(projects, null, 2) + '\n');
    this.mirror(projects);
  }

  /** Mirror the registry file into SQLite (cache only). */
  mirror(projects: Project[] = this.readFile()): void {
    this.index.db.exec('DELETE FROM projects_cache');
    const stmt = this.index.db.prepare(
      'INSERT INTO projects_cache (id, name, path, data) VALUES (?, ?, ?, ?)',
    );
    for (const p of projects) stmt.run(p.id, p.name, p.path, JSON.stringify(p));
  }

  list(): Project[] {
    return this.readFile();
  }

  /** Resolve by id, name, or path. */
  get(ref: string): Project | undefined {
    const projects = this.readFile();
    const abs = path.resolve(ref);
    return projects.find((p) => p.id === ref || p.name === ref || p.path === abs);
  }

  add(repoPath: string, opts: { name?: string; vaultLinks?: string[] } = {}): Project {
    const abs = path.resolve(repoPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      throw new Error(`Not a directory: ${abs}`);
    }
    if (!fs.existsSync(path.join(abs, '.git'))) {
      throw new Error(`Not a git repository: ${abs} (the companion manages git repos)`);
    }
    const projects = this.readFile();
    const existing = projects.find((p) => p.path === abs);
    if (existing) return existing;

    const name = opts.name ?? path.basename(abs);
    const hash = crypto.createHash('sha256').update(abs).digest('hex').slice(0, 8);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const project: Project = {
      id: `${slug}-${hash}`,
      name,
      path: abs,
      remote: detectRemote(abs),
      vaultLinks: opts.vaultLinks ?? [],
      skills: [],
      registeredAt: new Date().toISOString(),
    };
    projects.push(project);
    this.writeFile(projects);
    this.bus.emit('project.registered', { project });
    return project;
  }

  update(project: Project): void {
    const projects = this.readFile();
    const i = projects.findIndex((p) => p.id === project.id);
    if (i === -1) throw new Error(`Unknown project: ${project.id}`);
    projects[i] = project;
    this.writeFile(projects);
  }

  remove(ref: string): Project {
    const project = this.get(ref);
    if (!project) throw new Error(`Unknown project: ${ref}`);
    const projects = this.readFile().filter((p) => p.id !== project.id);
    this.writeFile(projects);
    this.index.clearProject(project.id);
    this.index.db.prepare('DELETE FROM summaries WHERE project_id = ?').run(project.id);
    this.index.db.prepare('DELETE FROM health_snapshots WHERE project_id = ?').run(project.id);
    this.bus.emit('project.removed', { projectId: project.id });
    return project;
  }
}

function detectRemote(repoPath: string): string | undefined {
  try {
    const out = execFileSync('git', ['-C', repoPath, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}
