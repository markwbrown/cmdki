import { useEffect, useMemo, useState } from 'react';
import {
  api,
  type ContextPackage,
  type HealthReport,
  type Project,
  type VaultNote,
} from '../api';
import { ScoreBadge } from './Dashboard';
import ActivityView from './ActivityView';
import GraphView from './GraphView';
import TerminalPane from './TerminalPane';
import DocOverlay from '../components/DocOverlay';

const TABS = ['overview', 'health', 'context', 'graph', 'activity', 'terminal', 'notes'] as const;

type OpenDoc = (path: string) => void;

export default function ProjectView({
  project,
  tab,
  onChanged,
}: {
  project: Project;
  tab: string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [docPath, setDocPath] = useState<string | null>(null);

  // The shell reuses this component across projects — don't carry an open
  // doc (or its stale content) from one project to another.
  useEffect(() => setDocPath(null), [project.id]);

  const reindex = async () => {
    setBusy(true);
    try {
      await api.indexProject(project.id);
      await api.refreshHealth(project.id);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">{project.name}</h1>
          <p className="mono mt-0.5 text-xs text-zinc-500">{project.path}</p>
        </div>
        {project.health && <ScoreBadge score={project.health.score} />}
        <button
          onClick={reindex}
          disabled={busy}
          className="ml-auto rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-500 disabled:opacity-50"
        >
          {busy ? 'Indexing…' : 'Re-index'}
        </button>
      </div>

      <nav className="flex gap-1 border-b border-zinc-800">
        {TABS.map((t) => (
          <a
            key={t}
            href={`#/project/${project.id}/${t}`}
            className={`px-4 py-2 text-sm capitalize ${
              tab === t
                ? 'border-b-2 border-emerald-500 text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {t}
          </a>
        ))}
      </nav>

      {tab === 'overview' && <Overview project={project} onOpenDoc={setDocPath} />}
      {tab === 'health' && <Health project={project} onChanged={onChanged} onOpenDoc={setDocPath} />}
      {tab === 'context' && <ContextExplorer project={project} onOpenDoc={setDocPath} />}
      {tab === 'graph' && <GraphView projectId={project.id} onOpenDoc={setDocPath} />}
      {tab === 'activity' && <ActivityView projectId={project.id} />}
      {tab === 'terminal' && <TerminalPane projectId={project.id} />}
      {tab === 'notes' && <Notes project={project} />}

      {docPath && (
        <DocOverlay projectId={project.id} path={docPath} onClose={() => setDocPath(null)} />
      )}
    </div>
  );
}

/** Repo-relative markdown path rendered as a click-to-open link. */
function DocLink({ path, onOpenDoc }: { path: string; onOpenDoc: OpenDoc }) {
  return (
    <button
      onClick={() => onOpenDoc(path)}
      title={`Open ${path}`}
      className="mono max-w-full truncate text-left text-xs text-zinc-300 underline decoration-zinc-700 underline-offset-2 hover:text-emerald-300 hover:decoration-emerald-700"
    >
      {path}
    </button>
  );
}

function WorkflowsCard({ project }: { project: Project }) {
  const [workflows, setWorkflows] = useState<Array<{ name: string; steps: string[] }>>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<{
    workflow: string;
    steps: Array<{ name: string; ok: boolean; durationMs: number; error?: string }>;
    logs: string[];
  } | null>(null);

  useEffect(() => {
    api.workflows().then((w) => setWorkflows(w.workflows)).catch(() => setWorkflows([]));
  }, []);

  const run = async (name: string) => {
    setRunning(name);
    setResult(null);
    try {
      setResult(await api.runWorkflow(project.id, name));
    } finally {
      setRunning(null);
    }
  };

  if (!workflows.length) return null;
  return (
    <Card title="Workflows">
      <div className="flex flex-wrap gap-2">
        {workflows.map((w) => (
          <button
            key={w.name}
            onClick={() => run(w.name)}
            disabled={!!running}
            title={w.steps.join(' → ')}
            className="rounded-md border border-emerald-700 px-3 py-1.5 text-sm text-emerald-300 hover:bg-emerald-950 disabled:opacity-50"
          >
            {running === w.name ? 'Running…' : `▸ ${w.name}`}
            <span className="ml-2 text-xs text-zinc-500">{w.steps.join(' → ')}</span>
          </button>
        ))}
      </div>
      {result && (
        <div className="mt-3 space-y-1 text-sm">
          {result.steps.map((s) => (
            <p key={s.name} className={s.ok ? 'text-zinc-300' : 'text-red-300'}>
              {s.ok ? '✓' : '✗'} {s.name}{' '}
              <span className="text-xs text-zinc-500">({s.durationMs.toFixed(0)}ms)</span>
              {s.error && <span className="text-xs"> — {s.error}</span>}
            </p>
          ))}
          {result.logs.map((l, i) => (
            <p key={i} className="ml-4 text-xs text-zinc-500">{l}</p>
          ))}
        </div>
      )}
    </Card>
  );
}

function Overview({ project, onOpenDoc }: { project: Project; onOpenDoc: OpenDoc }) {
  const s = project.summary;
  if (!s) return <p className="text-zinc-500">Not indexed yet — click Re-index.</p>;
  return (
    <div className="space-y-4">
    <WorkflowsCard project={project} />
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Card title="Repository">
        <Stat label="Files" value={String(s.fileCount)} />
        <Stat label="Markdown docs" value={String(s.markdownCount)} />
        <Stat label="Branch" value={s.defaultBranch ?? '—'} />
        <Stat label="Remote" value={s.remote ?? '—'} mono />
        <Stat label="Top-level" value={s.topLevelDirs.join(', ') || '(flat)'} mono />
        <Stat
          label="File types"
          value={Object.entries(s.languages).map(([e, n]) => `${e}:${n}`).join('  ')}
          mono
        />
      </Card>
      <Card title="Detected knowledge">
        <FileStat label="CLAUDE.md" paths={s.claudeMd} onOpenDoc={onOpenDoc} />
        <FileStat label="Readmes" paths={s.readmes} onOpenDoc={onOpenDoc} />
        <FileStat label="Changelogs" paths={s.changelogs} onOpenDoc={onOpenDoc} />
        <DocList title={`ADRs (${s.adrs.length})`} docs={s.adrs} onOpenDoc={onOpenDoc} />
        <DocList title={`Specs (${s.specs.length})`} docs={s.specs} onOpenDoc={onOpenDoc} />
      </Card>
    </div>
    </div>
  );
}

function FileStat({ label, paths, onOpenDoc }: { label: string; paths: string[]; onOpenDoc: OpenDoc }) {
  return (
    <div className="flex justify-between gap-4 border-b border-zinc-800/60 py-1.5 text-sm last:border-0">
      <span className="text-zinc-500">{label}</span>
      {paths.length ? (
        <span className="flex min-w-0 flex-wrap justify-end gap-x-2 gap-y-0.5 leading-5">
          {paths.map((p) => (
            <DocLink key={p} path={p} onOpenDoc={onOpenDoc} />
          ))}
        </span>
      ) : (
        <span className="text-xs leading-5 text-zinc-600">none</span>
      )}
    </div>
  );
}

function DocList({
  title,
  docs,
  onOpenDoc,
}: {
  title: string;
  docs: Array<{ path: string; title: string }>;
  onOpenDoc: OpenDoc;
}) {
  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wide text-zinc-500">{title}</p>
      {docs.length ? (
        <ul className="mt-1 space-y-0.5">
          {docs.map((a) => (
            <li key={a.path} className="truncate text-xs">
              <DocLink path={a.path} onOpenDoc={onOpenDoc} />{' '}
              <span className="text-zinc-500">— {a.title}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-zinc-600">none detected</p>
      )}
    </div>
  );
}

function Health({
  project,
  onChanged,
  onOpenDoc,
}: {
  project: Project;
  onChanged: () => void;
  onOpenDoc: OpenDoc;
}) {
  const [report, setReport] = useState<HealthReport | null>(project.health ?? null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setBusy(true);
    try {
      setReport(await api.refreshHealth(project.id));
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  if (!report)
    return (
      <button onClick={refresh} className="rounded-md bg-emerald-600 px-4 py-2 text-sm text-white">
        {busy ? 'Computing…' : 'Compute health'}
      </button>
    );

  const sevTone = { info: 'text-zinc-400', warn: 'text-amber-300', error: 'text-red-300' } as const;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="text-sm text-zinc-400">
          Score <span className="font-semibold text-zinc-100">{report.score}/100</span> · advisory
          only, never a gate · {new Date(report.generatedAt).toLocaleString()}
        </p>
        <button
          onClick={refresh}
          disabled={busy}
          className="rounded-md border border-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:border-zinc-500"
        >
          {busy ? '…' : 'Refresh'}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Stale docs" value={report.stats.staleDocs} />
        <Tile label="Broken refs" value={report.stats.brokenReferences} />
        <Tile label="Orphaned docs" value={report.stats.orphanedDocs} />
        <Tile label="TODOs" value={report.stats.todoCount} />
        <Tile label="Doc coverage" value={`${Math.round(report.stats.docCoverage * 100)}%`} />
      </div>
      <Card title={`Signals (${report.signals.length})`}>
        {report.signals.length ? (
          <ul className="space-y-2">
            {report.signals.map((s, i) => (
              <li key={i} className="text-sm">
                <span className={`mono mr-2 text-xs uppercase ${sevTone[s.severity]}`}>
                  {s.severity}
                </span>
                <span className="mono mr-2 text-xs text-zinc-500">[{s.check}]</span>
                <span className="text-zinc-300">{s.message}</span>
                {s.path && s.path.endsWith('.md') && (
                  <span className="ml-2">
                    <DocLink path={s.path} onOpenDoc={onOpenDoc} />
                  </span>
                )}
                {s.detail && <p className="ml-2 mt-0.5 text-xs text-zinc-500">{s.detail}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">No signals — clean.</p>
        )}
      </Card>
      <Card title="Explicitly out of scope for automation">
        <ul className="list-inside list-disc space-y-1 text-xs text-zinc-500">
          {report.outOfScope.map((o, i) => (
            <li key={i}>{o}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ContextExplorer({ project, onOpenDoc }: { project: Project; onOpenDoc: OpenDoc }) {
  const [task, setTask] = useState('');
  const [pkg, setPkg] = useState<ContextPackage | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [summarize, setSummarize] = useState(false);

  const assemble = async () => {
    setBusy(true);
    try {
      setPkg(await api.assembleContext(project.id, task || undefined, undefined, summarize));
      setExcluded(new Set());
    } finally {
      setBusy(false);
    }
  };

  const included = useMemo(
    () => (pkg ? pkg.items.filter((i) => !excluded.has(i.id)) : []),
    [pkg, excluded],
  );
  const totalTokens = included.reduce((s, i) => s + i.tokens, 0);

  const copyMarkdown = async () => {
    if (!pkg) return;
    // Re-assemble server-side with exclusions so the exported package (and
    // the instrumentation log) reflect exactly what the user approved.
    const finalPkg = await api.assembleContext(project.id, task || undefined, [...excluded], summarize);
    await navigator.clipboard.writeText(finalPkg.markdown ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const tiers = ['core', 'working', 'knowledge', 'skills'] as const;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <input
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && assemble()}
          placeholder="Optional task description — drives doc & skill matching"
          className="w-full max-w-xl rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
        />
        <button
          onClick={assemble}
          disabled={busy}
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {busy ? 'Assembling…' : 'Assemble'}
        </button>
      </div>
      <label className="flex w-fit items-center gap-2 text-xs text-zinc-500">
        <input
          type="checkbox"
          checked={summarize}
          onChange={(e) => setSummarize(e.target.checked)}
          className="accent-emerald-500"
        />
        Condense large items with the local model (config <code>models.summarize</code>; every
        invocation is logged)
      </label>

      {pkg && (
        <>
          <div className="flex items-center gap-4 rounded-md border border-zinc-800 bg-zinc-900/60 px-4 py-3">
            <p className="text-sm text-zinc-300">
              <span className="font-semibold text-zinc-100">{included.length}</span> of{' '}
              {pkg.items.length} items ·{' '}
              <span className="mono font-semibold text-emerald-300">~{totalTokens}</span> tokens
            </p>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, (totalTokens / 50000) * 100)}%` }}
                title="Budget bar vs a 50k-token reference"
              />
            </div>
            <button
              onClick={copyMarkdown}
              className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:border-zinc-500"
            >
              {copied ? 'Copied ✓' : 'Copy approved package'}
            </button>
          </div>

          {tiers.map((tier) => {
            const items = pkg.items.filter((i) => i.tier === tier);
            if (!items.length) return null;
            return (
              <Card key={tier} title={tier}>
                <ul className="space-y-2">
                  {items.map((item) => {
                    const off = excluded.has(item.id);
                    return (
                      <li
                        key={item.id}
                        className={`rounded-md border px-3 py-2 ${
                          off ? 'border-zinc-800/60 opacity-40' : 'border-zinc-800'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={!off}
                            onChange={() => {
                              const next = new Set(excluded);
                              if (off) next.delete(item.id);
                              else next.add(item.id);
                              setExcluded(next);
                            }}
                            className="accent-emerald-500"
                          />
                          <button
                            onClick={() => setOpen(open === item.id ? null : item.id)}
                            className="truncate text-left text-sm text-zinc-200 hover:text-white"
                          >
                            {item.label}
                          </button>
                          {item.path &&
                            (item.path.endsWith('.md') && !item.path.startsWith('/') ? (
                              <DocLink path={item.path} onOpenDoc={onOpenDoc} />
                            ) : (
                              <span className="mono text-xs text-zinc-500">{item.path}</span>
                            ))}
                          <span className="mono ml-auto shrink-0 text-xs text-zinc-500">
                            ~{item.tokens}t
                          </span>
                        </div>
                        <p className="ml-7 mt-0.5 text-xs text-zinc-500">why: {item.reason}</p>
                        {open === item.id && (
                          <pre className="ml-7 mt-2 max-h-64 overflow-auto rounded bg-zinc-950 p-3 text-xs text-zinc-400">
                            {item.content}
                          </pre>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
        </>
      )}
      {!pkg && (
        <p className="text-sm text-zinc-500">
          Assemble a provenance-tagged, token-estimated context package. Nothing is sent anywhere —
          you inspect and approve first (the context window is a budget).
        </p>
      )}
    </div>
  );
}

function Notes({ project }: { project: Project }) {
  const [notes, setNotes] = useState<VaultNote[] | null>(null);
  useEffect(() => {
    api.notes(project.id).then(setNotes).catch(() => setNotes([]));
  }, [project.id]);

  if (notes === null) return <p className="text-zinc-500">Loading…</p>;
  if (!notes.length)
    return (
      <p className="text-sm text-zinc-500">
        No related vault notes. Configure the vault with{' '}
        <code className="text-zinc-300">ck config set vault.adapter filesystem</code> and{' '}
        <code className="text-zinc-300">ck config set vault.path ~/Documents/vault</code>.
      </p>
    );
  return (
    <ul className="space-y-3">
      {notes.map((n) => (
        <li key={n.path} className="rounded-md border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-sm font-medium text-zinc-200">{n.title}</p>
          <p className="mono text-xs text-zinc-500">{n.path}</p>
          <p className="mt-1 text-xs text-zinc-400">{n.excerpt}</p>
        </li>
      ))}
    </ul>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-5">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 border-b border-zinc-800/60 py-1.5 text-sm last:border-0">
      <span className="text-zinc-500">{label}</span>
      <span className={`truncate text-right text-zinc-200 ${mono ? 'mono text-xs leading-5' : ''}`}>
        {value}
      </span>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <p className="text-2xl font-semibold text-zinc-100">{value}</p>
      <p className="mt-1 text-xs text-zinc-500">{label}</p>
    </div>
  );
}
