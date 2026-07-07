import { useEffect, useState } from 'react';
import { api, type Project, type Skill } from '../api';

export default function SkillsView({ projects }: { projects: Project[] }) {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [external, setExternal] = useState<
    Array<{ name: string; location: string; description: string }>
  >([]);

  const reload = (q?: string) => {
    api.skills(q).then(setSkills).catch(() => setSkills([]));
    api.externalSkills().then(setExternal).catch(() => setExternal([]));
  };
  useEffect(() => reload(), []);

  const adopt = async (name: string) => {
    try {
      await api.adoptSkill(name);
      setMessage(`Adopted ${name}; the original is now a symlink to the managed copy.`);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const create = async () => {
    if (!name.trim()) return;
    setError('');
    try {
      await api.createSkill(name.trim(), description.trim() || undefined);
      setName('');
      setDescription('');
      reload();
      setMessage('Skill created. Run sync to distribute symlinks.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const importFromGit = async () => {
    if (!importUrl.trim()) return;
    setImporting(true);
    setError('');
    setMessage('');
    try {
      const result = await api.importSkills(importUrl.trim());
      const parts = [];
      if (result.imported.length) parts.push(`imported ${result.imported.join(', ')}`);
      if (result.skipped.length) parts.push(`skipped (already exist): ${result.skipped.join(', ')}`);
      setMessage(parts.length ? `Import done — ${parts.join('; ')}.` : 'No SKILL.md directories found in that repo.');
      setImportUrl('');
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const sync = async () => {
    const result = await api.syncSkills();
    setMessage(`Synced ${result.global.length} skill(s) to ~/.claude/skills.`);
    reload();
  };

  const assign = async (skill: string, project: string) => {
    if (!project) return;
    await api.assignSkill(skill, project);
    reload();
    setMessage(`Assigned ${skill}; symlinks synced.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold text-zinc-100">Skills</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Authored once in the canonical skills directory, distributed everywhere by symlink.
          </p>
        </div>
        <button
          onClick={sync}
          className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-500"
        >
          Sync symlinks
        </button>
      </div>

      {message && <p className="text-sm text-emerald-400">{message}</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}

      <div className="flex gap-2 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
        <input
          value={importUrl}
          onChange={(e) => setImportUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && importFromGit()}
          placeholder="https://github.com/anthropics/skills — import every SKILL.md in a repo"
          className="mono w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
        />
        <button
          onClick={importFromGit}
          disabled={importing}
          className="shrink-0 rounded-md border border-emerald-700 px-4 py-2 text-sm font-medium text-emerald-300 hover:bg-emerald-950 disabled:opacity-50"
        >
          {importing ? 'Cloning…' : 'Import from git'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            reload(e.target.value || undefined);
          }}
          placeholder="Search skills…"
          className="w-64 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
        />
        <div className="ml-auto flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="new-skill-name"
            className="mono w-44 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="description"
            className="w-64 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-emerald-600"
          />
          <button
            onClick={create}
            className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Create
          </button>
        </div>
      </div>

      {external.length > 0 && (
        <div className="rounded-lg border border-amber-900/60 bg-amber-950/20 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-400/80">
            Unmanaged skills — visible to agents, invisible to the registry
          </p>
          <ul className="mt-2 space-y-1">
            {external.map((e) => (
              <li key={`${e.location}:${e.name}`} className="flex items-center gap-3 text-sm">
                <span className="mono text-zinc-200">{e.name}</span>
                <span className="text-xs text-zinc-500">[{e.location}]</span>
                <span className="truncate text-xs text-zinc-500">{e.description}</span>
                <button
                  onClick={() => adopt(e.name)}
                  className="ml-auto shrink-0 rounded-md border border-zinc-700 px-2 py-0.5 text-xs text-zinc-300 hover:border-zinc-500"
                >
                  Adopt
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {skills.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center text-zinc-500">
          No skills yet. Create one above or run{' '}
          <code className="text-zinc-300">ck skills create &lt;name&gt;</code>.
        </div>
      ) : (
        <ul className="space-y-3">
          {skills.map((s) => (
            <li key={s.name} className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
              <div className="flex items-center gap-3">
                <p className="mono text-sm font-medium text-zinc-100">{s.name}</p>
                <span className="mono text-xs text-zinc-500">v{s.version}</span>
                {s.tags.map((t) => (
                  <span
                    key={t}
                    className="rounded-full border border-zinc-700 px-2 py-0.5 text-xs text-zinc-400"
                  >
                    {t}
                  </span>
                ))}
                <select
                  defaultValue=""
                  onChange={(e) => assign(s.name, e.target.value)}
                  className="ml-auto rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300"
                >
                  <option value="" disabled>
                    Assign to project…
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {s.description && <p className="mt-1 text-sm text-zinc-400">{s.description}</p>}
              <p className="mt-1 text-xs text-zinc-600">
                assigned to {s.projects.length ? s.projects.join(', ') : 'no projects (global only)'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
