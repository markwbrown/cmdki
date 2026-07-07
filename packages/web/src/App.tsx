import { useEffect, useState } from 'react';
import { api, subscribeEvents, type Project } from './api';
import Dashboard from './views/Dashboard';
import ProjectView from './views/Project';
import SkillsView from './views/Skills';

/**
 * Hash-routed SPA shell. Routes:
 *   #/                     dashboard
 *   #/project/<id>[/tab]   project detail
 *   #/skills               skill manager
 */

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export default function App() {
  const route = useHashRoute();
  const [projects, setProjects] = useState<Project[]>([]);
  const [live, setLive] = useState(false);
  const [stale, setStale] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const reload = () => {
    api.projects().then(setProjects).catch(() => setProjects([]));
  };

  useEffect(reload, [refreshTick]);
  useEffect(() => {
    const off = subscribeEvents(() => setRefreshTick((t) => t + 1));
    const probe = new EventSource('/api/events');
    // The first hello's build id is the code this tab is running. A later
    // one that differs (rebuild caught by the heartbeat, or a reconnect to
    // a restarted server) means this tab is stale — prompt a reload rather
    // than letting it limp along on old code.
    let firstBuild: string | null = null;
    const onBuild = (e: Event) => {
      const build = (JSON.parse((e as MessageEvent).data || '{}') as { build?: string }).build;
      if (!build || build === 'unknown') return;
      if (firstBuild === null) firstBuild = build;
      else if (build !== firstBuild) setStale(true);
    };
    probe.addEventListener('hello', (e) => {
      setLive(true);
      onBuild(e);
    });
    probe.addEventListener('build.changed', onBuild);
    probe.onerror = () => setLive(false);
    return () => {
      off();
      probe.close();
    };
  }, []);

  const parts = route.replace(/^#\//, '').split('/').filter(Boolean);
  let view: React.ReactNode;
  if (parts[0] === 'project' && parts[1]) {
    const project = projects.find((p) => p.id === parts[1]);
    view = project ? (
      <ProjectView project={project} tab={parts[2] ?? 'overview'} onChanged={reload} />
    ) : (
      <div className="p-8 text-zinc-500">Loading project…</div>
    );
  } else if (parts[0] === 'skills') {
    view = <SkillsView projects={projects} />;
  } else {
    view = <Dashboard projects={projects} onChanged={reload} />;
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
          <a href="#/" className="mono text-lg font-semibold tracking-tight text-zinc-100">
            cmdki<span className="text-emerald-400">_</span>
          </a>
          <nav className="flex gap-4 text-sm">
            <a href="#/" className="text-zinc-400 hover:text-zinc-100">Projects</a>
            <a href="#/skills" className="text-zinc-400 hover:text-zinc-100">Skills</a>
          </nav>
          <div className="ml-auto flex items-center gap-2 text-xs text-zinc-500">
            <span className={`inline-block h-2 w-2 rounded-full ${live ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            {live ? 'live' : 'offline'}
            <span className="mx-2 text-zinc-700">·</span>
            <span className="mono">localhost · local-first</span>
          </div>
        </div>
      </header>
      {stale && (
        <div className="border-b border-amber-900/60 bg-amber-950/50">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-6 py-2 text-sm text-amber-200">
            <span>The dashboard was rebuilt — this tab is running old code.</span>
            <button
              onClick={() => window.location.reload()}
              className="rounded-md border border-amber-700 px-3 py-1 text-xs font-medium hover:bg-amber-900/40"
            >
              Reload
            </button>
          </div>
        </div>
      )}
      <main className="mx-auto max-w-6xl px-6 py-8">{view}</main>
    </div>
  );
}
