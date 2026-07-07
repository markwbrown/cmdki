/**
 * Shared models for the Companion Core.
 *
 * Source-of-truth data lives in git + the vault (markdown/JSON files);
 * everything persisted in SQLite is a rebuildable cache of these shapes.
 */

export interface Project {
  /** Stable id: slug of name + short hash of absolute path. */
  id: string;
  name: string;
  /** Absolute path to the repository root. */
  path: string;
  /** Git remote URL, if any (detected at registration, refreshed on index). */
  remote?: string;
  /** Vault folder or note paths explicitly linked to this project. */
  vaultLinks: string[];
  /** Skill names assigned to this project (distributed via symlink). */
  skills: string[];
  registeredAt: string;
}

export type DocKind =
  | 'claude-md'
  | 'adr'
  | 'spec'
  | 'changelog'
  | 'readme'
  | 'doc';

export interface DocInfo {
  path: string;
  title: string;
  kind: DocKind;
  headings: string[];
  /** Outbound links (markdown + wikilinks), normalized repo-relative when resolvable. */
  links: string[];
  mtime: number;
  size: number;
}

export interface RepoSummary {
  projectId: string;
  generatedAt: string;
  fileCount: number;
  markdownCount: number;
  totalSize: number;
  /** Extension -> file count, top 10. */
  languages: Record<string, number>;
  topLevelDirs: string[];
  claudeMd: string[];
  adrs: DocInfo[];
  specs: DocInfo[];
  changelogs: string[];
  readmes: string[];
  docCount: number;
  remote?: string;
  defaultBranch?: string;
}

export interface SearchHit {
  projectId: string;
  path: string;
  title: string;
  snippet: string;
  rank: number;
}

// ---------------------------------------------------------------- skills

export interface Skill {
  name: string;
  description: string;
  version: string;
  tags: string[];
  /** Substring/keyword rules that activate this skill for a task. */
  activation: string[];
  /** Project ids this skill is assigned to (global distribution is implicit). */
  projects: string[];
  /** Canonical directory on disk (inside the skills root). */
  dir: string;
  updatedAt: string;
}

// ------------------------------------------------------------- context

export type ContextTier = 'core' | 'working' | 'knowledge' | 'skills';

export interface ContextItem {
  id: string;
  tier: ContextTier;
  type:
    | 'claude-md'
    | 'repo-summary'
    | 'git-status'
    | 'git-log'
    | 'git-diffstat'
    | 'adr'
    | 'spec'
    | 'doc'
    | 'vault-note'
    | 'skill';
  label: string;
  /** Repo-relative or vault-relative path when the item is a file. */
  path?: string;
  content: string;
  /** Provenance: why this item was selected (Constitution art. 16). */
  reason: string;
  tokens: number;
  pinned?: boolean;
}

export interface ContextPackage {
  id: string;
  projectId: string;
  task?: string;
  createdAt: string;
  items: ContextItem[];
  totalTokens: number;
}

// -------------------------------------------------------------- health

export type HealthSeverity = 'info' | 'warn' | 'error';

export interface HealthSignal {
  check: string;
  severity: HealthSeverity;
  message: string;
  path?: string;
  detail?: string;
}

export interface HealthReport {
  projectId: string;
  generatedAt: string;
  /** 0–100, advisory only — never a gate. */
  score: number;
  signals: HealthSignal[];
  stats: {
    staleDocs: number;
    brokenReferences: number;
    orphanedDocs: number;
    todoCount: number;
    docCoverage: number;
  };
  /** Checks that exist but are explicitly out of scope for automation. */
  outOfScope: string[];
}

// --------------------------------------------------------------- vault

export interface VaultNote {
  path: string;
  title: string;
  excerpt: string;
  mtime: number;
}

/**
 * Thin, swappable interface over an Obsidian vault (Constitution art. 13).
 * Implementations: filesystem (default). Swapping is a config change.
 */
export interface VaultAdapter {
  readonly name: string;
  available(): boolean;
  listNotes(): Promise<VaultNote[]>;
  readNote(path: string): Promise<string>;
  search(query: string): Promise<VaultNote[]>;
  /** Notes that link to or mention the given term (backlink-ish). */
  related(term: string): Promise<VaultNote[]>;
}

// --------------------------------------------------------------- events

export interface CoreEvents {
  'project.registered': { project: Project };
  'project.removed': { projectId: string };
  'repo.indexed': { projectId: string; summary: RepoSummary };
  'health.computed': { projectId: string; report: HealthReport };
  'context.assembled': { projectId: string; packageId: string; totalTokens: number };
  'skill.changed': { name: string; action: 'created' | 'updated' | 'removed' | 'synced' };
  'doc.written': { projectId: string; path: string };
}

export type CoreEventName = keyof CoreEvents;
