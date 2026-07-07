import { useState } from 'react';
import { api, type Project } from '../api';
import UsagePanel from './UsagePanel';

export default function Dashboard({
  projects,
  onChanged,
}: {
  projects: Project[];
  onChanged: () => void;
}) {
  const [path, setPath] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const addProject = async () => {
    if (!path.trim()) return;
    setBusy(true);
    setError('');
    try {
      const project = await api.addProject(path.trim());
      await api.indexProject(project.id);
      await api.refreshHealth(project.id);
      setPath('');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold text-zinc-100">Projects</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Registered repositories and their derived summaries. Everything here is rebuildable from
          git + vault.
        </p>
      </div>

      <div className="flex gap-2">
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addProject()}
          placeholder="/absolute/path/to/repo"
          className="mono w-96 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
        />
        <button
          onClick={addProject}
          disabled={busy}
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {busy ? 'Registering…' : 'Register repo'}
        </button>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}

      <UsagePanel />

      {projects.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center text-zinc-500">
          No projects registered yet. Add a repository above, or run{' '}
          <code className="text-zinc-300">ck projects add &lt;path&gt;</code>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {projects.map((p) => (
            <a
              key={p.id}
              href={`#/project/${p.id}`}
              className="group rounded-lg border border-zinc-800 bg-zinc-900/50 p-5 transition hover:border-zinc-600"
            >
              <div className="flex items-baseline justify-between">
                <h2 className="font-medium text-zinc-100 group-hover:text-white">{p.name}</h2>
                {p.health && <ScoreBadge score={p.health.score} />}
              </div>
              <p className="mono mt-1 truncate text-xs text-zinc-500">{p.path}</p>
              {p.summary ? (
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
                  <span>{p.summary.fileCount} files</span>
                  <span>{p.summary.markdownCount} docs</span>
                  <span>{p.summary.adrs.length} ADRs</span>
                  <span>{p.summary.specs.length} specs</span>
                  {p.summary.defaultBranch && (
                    <span className="mono text-zinc-500">⎇ {p.summary.defaultBranch}</span>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-xs text-zinc-600">not indexed yet</p>
              )}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function ScoreBadge({ score }: { score: number }) {
  const tone =
    score >= 80
      ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
      : score >= 50
        ? 'bg-amber-950 text-amber-300 border-amber-800'
        : 'bg-red-950 text-red-300 border-red-800';
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${tone}`} title="Advisory health score — never a gate">
      {score}
    </span>
  );
}
