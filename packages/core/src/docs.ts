import fs from 'node:fs';
import path from 'node:path';
import type { EventBus } from './events.js';
import type { Indexer } from './indexer.js';
import { parseMarkdown } from './markdown.js';
import type { Project } from './types.js';

/**
 * Read/write access to a project's markdown docs — the canonical store
 * (Constitution art. 3). Reads and writes go straight to disk; after a
 * write the project is re-indexed so the SQLite cache never drifts from
 * the markdown it mirrors (art. 4).
 *
 * Only markdown files inside the project root are reachable: the path is
 * normalized, containment-checked against the realpath'd root, and the
 * final realpath is checked again so symlinks can't escape the repo.
 */

export interface DocFile {
  /** Repo-relative, normalized with forward slashes. */
  path: string;
  title: string;
  content: string;
  mtimeMs: number;
  size: number;
}

/** Thrown when a write's baseMtimeMs no longer matches the file on disk. */
export class DocConflictError extends Error {
  constructor(relPath: string) {
    super(`${relPath} changed on disk since it was loaded — reload before saving`);
    this.name = 'DocConflictError';
  }
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx', '.markdown']);
const MAX_DOC_BYTES = 2 * 1024 * 1024;

export class DocStore {
  constructor(
    private readonly bus: EventBus,
    private readonly indexer: Indexer,
  ) {}

  read(project: Project, relPath: string): DocFile {
    const { abs, rel } = this.resolve(project, relPath);
    const stat = fs.statSync(abs);
    if (stat.size > MAX_DOC_BYTES) {
      throw new Error(`${rel} is ${stat.size} bytes — larger than the ${MAX_DOC_BYTES} byte doc limit`);
    }
    const content = fs.readFileSync(abs, 'utf8');
    return {
      path: rel,
      title: parseMarkdown(content, path.basename(rel)).title,
      content,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
  }

  /**
   * Replace an existing doc's content. Pass baseMtimeMs (from the read)
   * to reject the write if the file changed underneath the editor.
   * Editing only — creating new files stays with the developer's tools.
   */
  write(project: Project, relPath: string, content: string, baseMtimeMs?: number): DocFile {
    const { abs, rel } = this.resolve(project, relPath);
    const stat = fs.statSync(abs);
    if (baseMtimeMs !== undefined && Math.abs(stat.mtimeMs - baseMtimeMs) > 0.001) {
      throw new DocConflictError(rel);
    }
    fs.writeFileSync(abs, content, 'utf8');
    this.indexer.indexProject(project);
    this.bus.emit('doc.written', { projectId: project.id, path: rel });
    return this.read(project, rel);
  }

  private resolve(project: Project, relPath: string): { abs: string; rel: string } {
    const rel = path.normalize(relPath).replace(/^[/\\]+/, '');
    if (rel === '' || rel.startsWith('..')) {
      throw new Error(`Path escapes the project root: ${relPath}`);
    }
    if (!MARKDOWN_EXTENSIONS.has(path.extname(rel).toLowerCase())) {
      throw new Error(`Not a markdown file: ${relPath}`);
    }
    const root = fs.realpathSync(project.path);
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep)) {
      throw new Error(`Path escapes the project root: ${relPath}`);
    }
    let real: string;
    try {
      real = fs.realpathSync(abs);
    } catch {
      throw new Error(`No such file in ${project.name}: ${rel}`);
    }
    if (!real.startsWith(root + path.sep)) {
      throw new Error(`Path escapes the project root: ${relPath}`);
    }
    return { abs: real, rel: rel.split(path.sep).join('/') };
  }
}
