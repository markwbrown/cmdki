import fs from 'node:fs';
import path from 'node:path';
import type { CmdkiConfig } from './config.js';
import { excerpt, parseMarkdown } from './markdown.js';
import type { VaultAdapter, VaultNote } from './types.js';

/**
 * Obsidian integration behind a thin swappable interface (architecture §3,
 * Constitution art. 13). The default adapter reads the vault directly from
 * the filesystem — swapping to an MCP-plugin-backed adapter is a config
 * change (`vault.adapter`), not a code change.
 */

export function createVaultAdapter(config: CmdkiConfig): VaultAdapter {
  switch (config.vault.adapter) {
    case 'filesystem':
      return new FilesystemVaultAdapter(config.vault.path ?? '');
    case 'wiki':
      return new WikiVaultAdapter(config.vault.path ?? '');
    case 'none':
    default:
      return new NullVaultAdapter();
  }
}

export class NullVaultAdapter implements VaultAdapter {
  readonly name = 'none';
  available(): boolean {
    return false;
  }
  async listNotes(): Promise<VaultNote[]> {
    return [];
  }
  async readNote(): Promise<string> {
    throw new Error('No vault configured. Set vault.adapter and vault.path via `ck config set`.');
  }
  async search(): Promise<VaultNote[]> {
    return [];
  }
  async related(): Promise<VaultNote[]> {
    return [];
  }
}

export class FilesystemVaultAdapter implements VaultAdapter {
  readonly name: string = 'filesystem';

  constructor(protected vaultPath: string) {}

  available(): boolean {
    return !!this.vaultPath && fs.existsSync(this.vaultPath);
  }

  /** Where note discovery starts — subclasses may narrow this. */
  protected searchRoot(): string {
    return this.vaultPath;
  }

  private *walk(dir: string): Generator<string> {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* this.walk(abs);
      else if (entry.isFile() && entry.name.endsWith('.md')) yield abs;
    }
  }

  private toNote(abs: string, body: string): VaultNote {
    const rel = path.relative(this.vaultPath, abs);
    const parsed = parseMarkdown(body, path.basename(abs, '.md'));
    return {
      path: rel,
      title: parsed.title,
      excerpt: excerpt(parsed.body),
      mtime: Math.floor(fs.statSync(abs).mtimeMs),
    };
  }

  async listNotes(): Promise<VaultNote[]> {
    if (!this.available()) return [];
    const notes: VaultNote[] = [];
    for (const abs of this.walk(this.searchRoot())) {
      try {
        notes.push(this.toNote(abs, fs.readFileSync(abs, 'utf8')));
      } catch {
        // unreadable note — skip
      }
    }
    return notes.sort((a, b) => b.mtime - a.mtime);
  }

  async readNote(rel: string): Promise<string> {
    const abs = path.resolve(this.vaultPath, rel);
    if (!abs.startsWith(path.resolve(this.vaultPath) + path.sep)) {
      throw new Error('Note path escapes the vault');
    }
    return fs.readFileSync(abs, 'utf8');
  }

  async search(query: string): Promise<VaultNote[]> {
    if (!this.available()) return [];
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const hits: VaultNote[] = [];
    for (const abs of this.walk(this.searchRoot())) {
      let body: string;
      try {
        body = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      const lower = body.toLowerCase();
      if (terms.every((t) => lower.includes(t))) hits.push(this.toNote(abs, body));
    }
    return hits.sort((a, b) => b.mtime - a.mtime).slice(0, 50);
  }

  /**
   * Backlink-style relatedness: notes containing [[term]] wikilinks or the
   * term itself. Deterministic — no model involved (Constitution art. 9).
   */
  async related(term: string): Promise<VaultNote[]> {
    if (!this.available() || !term) return [];
    const needleWiki = `[[${term.toLowerCase()}`;
    const needle = term.toLowerCase();
    const linked: VaultNote[] = [];
    const mentioned: VaultNote[] = [];
    for (const abs of this.walk(this.searchRoot())) {
      let body: string;
      try {
        body = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      const lower = body.toLowerCase();
      if (lower.includes(needleWiki)) linked.push(this.toNote(abs, body));
      else if (lower.includes(needle)) mentioned.push(this.toNote(abs, body));
    }
    return [...linked, ...mentioned].slice(0, 25);
  }
}

/**
 * Karpathy LLM-Wiki adapter — for vaults following the compile-once
 * pattern (evidence base F4: Ingest → Pull → Merge → Schema):
 *
 *   vault/
 *   ├── raw/    ← immutable sources (never written, never searched)
 *   └── wiki/   ← compiled knowledge graph: index.md, log.md, pages
 *
 * Reads are scoped to wiki/ (the compiled layer, not raw dumps), and
 * writes follow the wiki discipline: page frontmatter (Schema), an entry
 * in wiki/index.md, and an append to wiki/log.md. All writes are
 * deterministic merges — no model involved (Constitution art. 9).
 */
export class WikiVaultAdapter extends FilesystemVaultAdapter {
  override readonly name: string = 'wiki';

  available(): boolean {
    return !!this.vaultPath && fs.existsSync(this.wikiDir());
  }

  wikiDir(): string {
    return path.join(this.vaultPath, 'wiki');
  }

  protected override searchRoot(): string {
    return this.wikiDir();
  }

  /**
   * Merge + Schema: create or update a wiki page. Content between the
   * cmdki markers is owned by cmdki and replaced on every compile; text
   * the user adds outside the markers is preserved (Pull before Merge).
   */
  upsertPage(opts: {
    /** Path relative to wiki/, e.g. "synthesis/myproj-decisions.md". */
    relPath: string;
    title: string;
    tags: string[];
    sources: string[];
    body: string;
  }): string {
    const abs = path.join(this.wikiDir(), opts.relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    const managed = `${BEGIN_MARK}\n${opts.body.trim()}\n${END_MARK}`;

    if (fs.existsSync(abs)) {
      let existing = fs.readFileSync(abs, 'utf8');
      if (existing.includes(BEGIN_MARK) && existing.includes(END_MARK)) {
        const before = existing.slice(0, existing.indexOf(BEGIN_MARK));
        const after = existing.slice(existing.indexOf(END_MARK) + END_MARK.length);
        existing = before + managed + after;
      } else {
        existing = existing.trimEnd() + '\n\n' + managed + '\n';
      }
      existing = existing.replace(/^updated:.*$/m, `updated: ${today}`);
      fs.writeFileSync(abs, existing);
    } else {
      fs.writeFileSync(
        abs,
        [
          '---',
          `tags: [${opts.tags.join(', ')}]`,
          `sources: [${opts.sources.join(', ')}]`,
          `created: ${today}`,
          `updated: ${today}`,
          '---',
          '',
          `# ${opts.title}`,
          '',
          managed,
          '',
        ].join('\n'),
      );
    }
    return abs;
  }

  /** Ensure the master catalog lists this page (wiki convention). */
  updateIndex(title: string, hook: string): void {
    const indexFile = path.join(this.wikiDir(), 'index.md');
    const line = `- [[${title}]] — ${hook}`;
    let content = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '# Index\n';
    if (content.includes(`[[${title}]]`)) return; // already cataloged
    content = content.trimEnd() + '\n' + line + '\n';
    fs.writeFileSync(indexFile, content);
  }

  /** Append to the chronological record (wiki convention). */
  appendLog(message: string): void {
    const logFile = path.join(this.wikiDir(), 'log.md');
    const today = new Date().toISOString().slice(0, 10);
    const line = `- ${today}: ${message}\n`;
    if (!fs.existsSync(logFile)) fs.writeFileSync(logFile, '# Log\n\n' + line);
    else fs.appendFileSync(logFile, line);
  }
}

const BEGIN_MARK = '<!-- cmdki:begin -->';
const END_MARK = '<!-- cmdki:end -->';
