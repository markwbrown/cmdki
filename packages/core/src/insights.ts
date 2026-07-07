import type { ContextEngine } from './context.js';
import type { HealthEngine } from './health.js';
import type { Indexer } from './indexer.js';
import type { SessionLog } from './sessions.js';
import type { DocKind, Project } from './types.js';

/**
 * Derived read-models for the dashboard (and their CLI twins, art. 5):
 * the doc/link graph and the activity timeline. Pure queries over data
 * the engines already persist — nothing new is stored (art. 4).
 */

export interface GraphNode {
  id: string; // repo-relative path
  title: string;
  kind: DocKind;
  inDegree: number;
  outDegree: number;
  orphan: boolean;
}

export interface DocGraph {
  nodes: GraphNode[];
  /** Edges between docs only (doc → code links count toward outDegree). */
  edges: Array<{ source: string; target: string }>;
}

export function buildDocGraph(indexer: Indexer, project: Project): DocGraph {
  const docs = indexer.listDocs(project.id);
  const docPaths = new Set(docs.map((d) => d.path));
  const links = indexer.listLinks(project.id);

  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  const edges: Array<{ source: string; target: string }> = [];
  for (const link of links) {
    if (!docPaths.has(link.source)) continue;
    outDegree.set(link.source, (outDegree.get(link.source) ?? 0) + 1);
    // Doc links sometimes omit the .md extension.
    const target = docPaths.has(link.target)
      ? link.target
      : docPaths.has(link.target + '.md')
        ? link.target + '.md'
        : undefined;
    if (target) {
      inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
      edges.push({ source: link.source, target });
    }
  }

  const nodes: GraphNode[] = docs.map((d) => ({
    id: d.path,
    title: d.title,
    kind: d.kind,
    inDegree: inDegree.get(d.path) ?? 0,
    outDegree: outDegree.get(d.path) ?? 0,
    orphan: d.kind === 'doc' && !inDegree.has(d.path),
  }));

  return { nodes, edges };
}

export type TimelineEventType = 'session' | 'context' | 'health' | 'index';

export interface TimelineEvent {
  type: TimelineEventType;
  at: string;
  label: string;
  detail: string;
}

export function buildTimeline(
  deps: { sessions: SessionLog; context: ContextEngine; health: HealthEngine; indexer: Indexer },
  project: Project,
  limit = 50,
): TimelineEvent[] {
  const events: TimelineEvent[] = [];

  for (const s of deps.sessions.list(project.id, limit)) {
    events.push({
      type: 'session',
      at: s.startedAt,
      label: s.task ?? 'session (no task)',
      detail: s.endedAt
        ? `ended ${s.endedAt.slice(11, 16)} · ${s.commits?.length ?? 0} commit(s)`
        : 'in progress',
    });
  }
  for (const pkg of deps.context.history(project.id, limit)) {
    events.push({
      type: 'context',
      at: pkg.createdAt,
      label: pkg.task ? `context: ${pkg.task}` : 'context assembled',
      detail: `${pkg.items.length} items · ~${pkg.totalTokens} tokens`,
    });
  }
  for (const report of deps.health.history(project.id, limit)) {
    events.push({
      type: 'health',
      at: report.generatedAt,
      label: `health ${report.score}/100`,
      detail: `${report.signals.length} signal(s)`,
    });
  }
  const summary = deps.indexer.getSummary(project.id);
  if (summary) {
    events.push({
      type: 'index',
      at: summary.generatedAt,
      label: `indexed ${summary.fileCount} files`,
      detail: `${summary.docCount} docs · ${summary.adrs.length} ADRs · ${summary.specs.length} specs`,
    });
  }

  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
