/**
 * Deterministic, dependency-free markdown analysis (Constitution art. 9 —
 * parsing is plain software, never a model).
 */

export interface ParsedMarkdown {
  title: string;
  headings: string[];
  /** Raw link targets: markdown links, wikilinks (no dedup of anchors). */
  links: string[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export function parseMarkdown(raw: string, fallbackTitle: string): ParsedMarkdown {
  const { frontmatter, body } = splitFrontmatter(raw);

  const headings: string[] = [];
  let title = '';
  for (const line of body.split('\n')) {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      headings.push(m[2]!);
      if (!title && m[1]!.length === 1) title = m[2]!;
    }
  }
  if (!title && typeof frontmatter['title'] === 'string') title = frontmatter['title'] as string;
  if (!title) title = fallbackTitle;

  const links: string[] = [];
  // Markdown links: [text](target) — skip images and external URLs later at use sites.
  for (const m of body.matchAll(/(?<!\!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    links.push(m[1]!);
  }
  // Wikilinks: [[Target]] or [[Target|alias]]
  for (const m of body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
    links.push(m[1]!.trim());
  }

  return { title, headings, links, frontmatter, body };
}

/** Minimal YAML frontmatter reader: scalars, [a, b] arrays, and "- item" lists. */
export function splitFrontmatter(raw: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  if (!raw.startsWith('---\n') && !raw.startsWith('---\r\n')) {
    return { frontmatter: {}, body: raw };
  }
  const end = raw.indexOf('\n---', 3);
  if (end === -1) return { frontmatter: {}, body: raw };
  const block = raw.slice(4, end);
  const body = raw.slice(raw.indexOf('\n', end + 1) + 1);
  const fm: Record<string, unknown> = {};
  let currentKey: string | undefined;
  let blockScalarKey: string | undefined;
  const blockLines: string[] = [];
  const flushBlock = () => {
    if (blockScalarKey) {
      fm[blockScalarKey] = blockLines.map((l) => l.trim()).join(' ').trim();
      blockScalarKey = undefined;
      blockLines.length = 0;
    }
  };
  for (const line of block.split('\n')) {
    if (blockScalarKey) {
      // Inside a block scalar (| or >): consume indented continuation lines.
      if (/^\s+\S/.test(line) || line.trim() === '') {
        blockLines.push(line);
        continue;
      }
      flushBlock();
    }
    const listItem = /^\s+-\s+(.*)$/.exec(line);
    if (listItem && currentKey) {
      const arr = (fm[currentKey] as unknown[]) ?? [];
      arr.push(unquote(listItem[1]!));
      fm[currentKey] = arr;
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const value = kv[2]!.trim();
    currentKey = key;
    if (value === '') {
      fm[key] = [];
    } else if (/^[|>][+-]?$/.test(value)) {
      blockScalarKey = key;
      currentKey = undefined;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      fm[key] = value
        .slice(1, -1)
        .split(',')
        .map((s) => unquote(s.trim()))
        .filter(Boolean);
    } else {
      fm[key] = unquote(value);
      currentKey = undefined;
    }
  }
  flushBlock();
  return { frontmatter: fm, body };
}

function unquote(s: string): string {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/** Rough token estimate: ~4 characters per token. Visible cost, cheap math. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** First non-heading, non-empty lines as an excerpt. */
export function excerpt(body: string, maxChars = 240): string {
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('---'));
  const text = lines.join(' ').replace(/\s+/g, ' ');
  return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
}
