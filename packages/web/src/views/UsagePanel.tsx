import { useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Token/cost burn — single-series daily bars (sequential blue, no legend:
 * the title names the series), rounded data-ends, 2px gaps, hover tooltip,
 * stat tiles for the headline numbers. Data via ccusage (art. 13).
 */

const BAR = '#3987e5';
const BAR_DIM = '#1c5cab';
const BASELINE = '#383835';

type Usage = Awaited<ReturnType<typeof api.usage>>;

export default function UsagePanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    api.usage().then(setUsage).catch(() => setUsage(null));
  }, []);

  if (!usage) return null;
  if (!usage.available) {
    return (
      <p className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-500">
        Usage panel: {usage.hint}
      </p>
    );
  }

  const days = usage.days;
  const max = Math.max(...days.map((d) => d.totalTokens), 1);
  const today = days[days.length - 1];
  const W = 560;
  const H = 96;
  const gap = 2;
  const barW = days.length ? Math.floor((W - gap * (days.length - 1)) / days.length) : W;
  const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${(n / 1e3).toFixed(0)}k`);
  const maxIdx = days.findIndex((d) => d.totalTokens === max);

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Token burn — last {days.length} days (all Claude Code usage, via ccusage)
        </h2>
        <span className="text-xs text-zinc-500">display only — never a gate</span>
      </div>

      <div className="flex flex-wrap gap-6">
        <div className="grid shrink-0 grid-cols-2 gap-x-8 gap-y-3">
          <Tile label="Today" value={today ? fmtTok(today.totalTokens) : '—'} sub={today ? `$${today.totalCost.toFixed(2)}` : ''} />
          <Tile label={`${days.length}-day cost`} value={`$${usage.totals.cost.toFixed(0)}`} sub={`${fmtTok(usage.totals.tokens)} tokens`} />
          {usage.activeBlock && (
            <Tile
              label="Active 5h block"
              value={fmtTok(usage.activeBlock.totalTokens)}
              sub={`$${usage.activeBlock.costUSD.toFixed(2)}${
                usage.activeBlock.remainingMinutes != null
                  ? ` · resets in ${Math.floor(usage.activeBlock.remainingMinutes / 60)}h${Math.round(usage.activeBlock.remainingMinutes % 60)}m`
                  : ''
              }`}
            />
          )}
        </div>

        <div className="relative min-w-64 flex-1">
          <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full" onMouseLeave={() => setHover(null)}>
            {days.map((d, i) => {
              const h = Math.max(3, Math.round((d.totalTokens / max) * H));
              const x = i * (barW + gap);
              const y = H - h;
              const r = Math.min(4, barW / 2, h);
              return (
                <g key={d.date}>
                  {/* rounded top only, flat base anchored to the baseline */}
                  <path
                    d={`M${x},${H} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + barW - r},${y} Q${x + barW},${y} ${x + barW},${y + r} L${x + barW},${H} Z`}
                    fill={hover === null || hover === i ? BAR : BAR_DIM}
                  />
                  {/* hit target wider than the mark */}
                  <rect
                    x={x - gap / 2}
                    y={0}
                    width={barW + gap}
                    height={H}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                  />
                  {(i === maxIdx || i === days.length - 1) && (
                    <text
                      x={x + barW / 2}
                      y={y - 4 < 9 ? y + 12 : y - 4}
                      textAnchor="middle"
                      fontSize="9"
                      fill={y - 4 < 9 ? '#fcfcfb' : '#c3c2b7'}
                    >
                      {fmtTok(d.totalTokens)}
                    </text>
                  )}
                  {i % 3 === 0 && (
                    <text x={x + barW / 2} y={H + 12} textAnchor="middle" fontSize="8" fill="#898781">
                      {d.date.slice(5)}
                    </text>
                  )}
                </g>
              );
            })}
            <line x1="0" y1={H} x2={W} y2={H} stroke={BASELINE} strokeWidth="1" />
          </svg>
          {hover !== null && days[hover] && (
            <div className="pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs shadow-lg">
              <span className="text-zinc-100">{days[hover]!.date}</span>
              <span className="ml-2 text-zinc-400">
                {fmtTok(days[hover]!.totalTokens)} tokens · ${days[hover]!.totalCost.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="text-xl font-semibold text-zinc-100">{value}</p>
      {sub && <p className="text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}
