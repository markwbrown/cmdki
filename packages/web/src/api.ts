/** Typed client for the local API. The UI is just another API client. */

export interface Project {
  id: string;
  name: string;
  path: string;
  remote?: string;
  vaultLinks: string[];
  skills: string[];
  registeredAt: string;
  summary?: RepoSummary | null;
  health?: HealthReport | null;
}

export interface DocInfo {
  path: string;
  title: string;
  kind: string;
}

export interface RepoSummary {
  projectId: string;
  generatedAt: string;
  fileCount: number;
  markdownCount: number;
  totalSize: number;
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

export interface HealthSignal {
  check: string;
  severity: 'info' | 'warn' | 'error';
  message: string;
  path?: string;
  detail?: string;
}

export interface HealthReport {
  projectId: string;
  generatedAt: string;
  score: number;
  signals: HealthSignal[];
  stats: {
    staleDocs: number;
    brokenReferences: number;
    orphanedDocs: number;
    todoCount: number;
    docCoverage: number;
  };
  outOfScope: string[];
}

export interface ContextItem {
  id: string;
  tier: 'core' | 'working' | 'knowledge' | 'skills';
  type: string;
  label: string;
  path?: string;
  content: string;
  reason: string;
  tokens: number;
}

export interface ContextPackage {
  id: string;
  projectId: string;
  task?: string;
  createdAt: string;
  items: ContextItem[];
  totalTokens: number;
  markdown?: string;
}

export interface Skill {
  name: string;
  description: string;
  version: string;
  tags: string[];
  activation: string[];
  projects: string[];
  updatedAt: string;
}

export interface DocFile {
  path: string;
  title: string;
  content: string;
  mtimeMs: number;
  size: number;
}

export interface VaultNote {
  path: string;
  title: string;
  excerpt: string;
  mtime: number;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  projects: () => req<Project[]>('/api/projects'),
  addProject: (path: string, name?: string) =>
    req<Project>('/api/projects', { method: 'POST', body: JSON.stringify({ path, name }) }),
  removeProject: (id: string) => req<{ removed: string }>(`/api/projects/${id}`, { method: 'DELETE' }),
  indexProject: (id: string) => req<RepoSummary>(`/api/projects/${id}/index`, { method: 'POST' }),
  refreshHealth: (id: string) => req<HealthReport>(`/api/projects/${id}/health`, { method: 'POST' }),
  assembleContext: (id: string, task?: string, exclude?: string[], summarize?: boolean) =>
    req<ContextPackage>(`/api/projects/${id}/context`, {
      method: 'POST',
      body: JSON.stringify({ task, exclude, summarize }),
    }),
  graph: (projectId: string) =>
    req<{
      nodes: Array<{ id: string; title: string; kind: string; inDegree: number; outDegree: number; orphan: boolean }>;
      edges: Array<{ source: string; target: string }>;
    }>(`/api/projects/${projectId}/graph`),
  timeline: (projectId: string) =>
    req<Array<{ type: 'session' | 'context' | 'health' | 'index'; at: string; label: string; detail: string }>>(
      `/api/projects/${projectId}/timeline`,
    ),
  usage: () =>
    req<{
      available: boolean;
      hint?: string;
      days: Array<{ date: string; totalTokens: number; outputTokens: number; totalCost: number }>;
      totals: { tokens: number; cost: number };
      activeBlock?: { totalTokens: number; costUSD: number; remainingMinutes?: number };
    }>(`/api/usage`),
  workflows: () =>
    req<{ workflows: Array<{ name: string; steps: string[] }>; steps: Array<{ name: string; description: string }> }>(
      '/api/workflows',
    ),
  runWorkflow: (projectId: string, name: string) =>
    req<{
      workflow: string;
      steps: Array<{ name: string; ok: boolean; durationMs: number; error?: string }>;
      logs: string[];
    }>(`/api/projects/${projectId}/workflows/${name}`, { method: 'POST' }),
  externalSkills: () =>
    req<Array<{ name: string; dir: string; location: string; description: string }>>('/api/skills-external'),
  adoptSkill: (name: string) =>
    req<Skill>(`/api/skills/${name}/adopt`, { method: 'POST' }),
  importSkills: (url: string) =>
    req<{ upstream: string; imported: string[]; skipped: string[] }>(`/api/skills/import`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  doc: (id: string, path: string) =>
    req<DocFile>(`/api/projects/${id}/doc?path=${encodeURIComponent(path)}`),
  saveDoc: (id: string, path: string, content: string, baseMtimeMs?: number) =>
    req<DocFile>(`/api/projects/${id}/doc`, {
      method: 'PUT',
      body: JSON.stringify({ path, content, baseMtimeMs }),
    }),
  notes: (id: string) => req<VaultNote[]>(`/api/projects/${id}/notes`),
  skills: (q?: string) => req<Skill[]>(`/api/skills${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createSkill: (name: string, description?: string, tags?: string[]) =>
    req<Skill>('/api/skills', { method: 'POST', body: JSON.stringify({ name, description, tags }) }),
  assignSkill: (name: string, project: string) =>
    req<Skill>(`/api/skills/${name}/assign`, { method: 'POST', body: JSON.stringify({ project }) }),
  syncSkills: () => req<{ global: string[] }>(`/api/skills/sync`, { method: 'POST' }),
  search: (q: string, project?: string) =>
    req<Array<{ projectId: string; path: string; title: string; snippet: string }>>(
      `/api/search?q=${encodeURIComponent(q)}${project ? `&project=${project}` : ''}`,
    ),
};

/** Subscribe to the SSE event stream; returns an unsubscribe function. */
export function subscribeEvents(onEvent: (event: string) => void): () => void {
  const source = new EventSource('/api/events');
  const names = [
    'project.registered',
    'project.removed',
    'repo.indexed',
    'health.computed',
    'context.assembled',
    'skill.changed',
    'doc.written',
  ];
  for (const name of names) {
    source.addEventListener(name, () => onEvent(name));
  }
  return () => source.close();
}
