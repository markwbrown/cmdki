import { useEffect, useState } from 'react';
import { api } from '../api';

/** Activity timeline — an event list, deliberately not a chart. */

const TYPE_COLOR: Record<string, string> = {
  session: '#3987e5',
  context: '#199e70',
  index: '#c98500',
  health: '#008300',
};

export default function ActivityView({ projectId }: { projectId: string }) {
  const [events, setEvents] = useState<
    Array<{ type: string; at: string; label: string; detail: string }> | null
  >(null);

  useEffect(() => {
    api.timeline(projectId).then(setEvents).catch(() => setEvents([]));
  }, [projectId]);

  if (events === null) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!events.length) {
    return (
      <p className="text-sm text-zinc-500">
        No activity yet — indexing, health runs, context assemblies and launched sessions will
        appear here.
      </p>
    );
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="mb-3 flex gap-4 text-xs text-zinc-400">
        {Object.entries(TYPE_COLOR).map(([type, color]) => (
          <span key={type} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {type}
          </span>
        ))}
      </div>
      <ol className="relative ml-2 space-y-4 border-l border-zinc-800 pl-5">
        {events.map((e, i) => (
          <li key={i} className="relative">
            <span
              className="absolute -left-[26.5px] top-1 inline-block h-3 w-3 rounded-full border-2 border-zinc-950"
              style={{ background: TYPE_COLOR[e.type] ?? '#898781' }}
            />
            <p className="text-sm text-zinc-200">{e.label}</p>
            <p className="text-xs text-zinc-500">
              {new Date(e.at).toLocaleString()} · {e.detail}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
