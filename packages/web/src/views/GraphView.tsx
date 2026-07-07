import { useEffect, useRef, useState } from 'react';
import { api } from '../api';

/**
 * Doc/link graph — force-directed canvas over the indexer's link table.
 * Colors: validated dark categorical palette (fixed slot order per kind,
 * never cycled); orphans get a dashed warning ring + legend entry so the
 * state is never color-alone.
 */

const KIND_COLOR: Record<string, string> = {
  doc: '#3987e5',
  adr: '#199e70',
  spec: '#c98500',
  readme: '#008300',
  changelog: '#9085e9',
  'claude-md': '#e66767',
};
const ORPHAN_RING = '#fab219';
const INK_SECONDARY = '#c3c2b7';
const INK_MUTED = '#898781';
const EDGE = '#2c2c2a';

interface SimNode {
  id: string;
  title: string;
  kind: string;
  orphan: boolean;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export default function GraphView({
  projectId,
  onOpenDoc,
}: {
  projectId: string;
  onOpenDoc?: (path: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    node: { title: string; id: string; kind: string; inDegree: number; outDegree: number; orphan: boolean };
  } | null>(null);
  const [empty, setEmpty] = useState<false | string>(false);
  const kinds = useRef<Set<string>>(new Set());
  const [, forceRender] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let raf = 0;
    let disposed = false;
    let cleanupListeners = () => {};
    let nodes: SimNode[] = [];
    let edges: Array<{ s: SimNode; t: SimNode }> = [];
    let graphNodes: Awaited<ReturnType<typeof api.graph>>['nodes'] = [];

    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth;
    const H = 480;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    api.graph(projectId).then((g) => {
      if (disposed) return;
      if (!g.nodes.length) {
        setEmpty('No docs indexed yet — re-index the project first.');
        return;
      }
      graphNodes = g.nodes;
      kinds.current = new Set(g.nodes.map((n) => n.kind));
      forceRender((n) => n + 1);
      // Deterministic golden-angle seeding — stable layout per project.
      nodes = g.nodes.map((n, i) => {
        const angle = i * 2.39996;
        const radius = 40 + 14 * Math.sqrt(i);
        return {
          id: n.id,
          title: n.title,
          kind: n.kind,
          orphan: n.orphan,
          degree: n.inDegree + n.outDegree,
          x: W / 2 + radius * Math.cos(angle),
          y: H / 2 + radius * Math.sin(angle),
          vx: 0,
          vy: 0,
        };
      });
      const byId = new Map(nodes.map((n) => [n.id, n]));
      edges = g.edges
        .map((e) => ({ s: byId.get(e.source)!, t: byId.get(e.target)! }))
        .filter((e) => e.s && e.t);

      let alpha = 1;
      const tick = () => {
        if (disposed) return;
        // Repulsion (n is small — O(n²) is fine), springs, centering.
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i]!, b = nodes[j]!;
            const dx = b.x - a.x, dy = b.y - a.y;
            const d2 = Math.max(dx * dx + dy * dy, 64);
            const f = (2600 / d2) * alpha;
            const d = Math.sqrt(d2);
            a.vx -= (dx / d) * f; a.vy -= (dy / d) * f;
            b.vx += (dx / d) * f; b.vy += (dy / d) * f;
          }
        }
        for (const e of edges) {
          const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y;
          const d = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
          const f = (d - 110) * 0.02 * alpha;
          e.s.vx += (dx / d) * f; e.s.vy += (dy / d) * f;
          e.t.vx -= (dx / d) * f; e.t.vy -= (dy / d) * f;
        }
        for (const n of nodes) {
          n.vx += (W / 2 - n.x) * 0.005 * alpha;
          n.vy += (H / 2 - n.y) * 0.005 * alpha;
          n.x += n.vx *= 0.85;
          n.y += n.vy *= 0.85;
          n.x = Math.min(W - 20, Math.max(20, n.x));
          n.y = Math.min(H - 20, Math.max(20, n.y));
        }
        alpha = Math.max(alpha * 0.985, 0.02);
        draw();
        raf = requestAnimationFrame(tick);
      };

      const radiusOf = (n: SimNode) => Math.min(14, 6 + n.degree * 1.5);
      const labeled = new Set(
        [...nodes].sort((a, b) => b.degree - a.degree).slice(0, 10).map((n) => n.id),
      );

      const draw = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.strokeStyle = EDGE;
        ctx.lineWidth = 1.25;
        for (const e of edges) {
          ctx.beginPath();
          ctx.moveTo(e.s.x, e.s.y);
          ctx.lineTo(e.t.x, e.t.y);
          ctx.stroke();
        }
        for (const n of nodes) {
          const r = radiusOf(n);
          ctx.beginPath();
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fillStyle = KIND_COLOR[n.kind] ?? INK_MUTED;
          ctx.fill();
          // 2px surface ring separates overlapping marks.
          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 2;
          ctx.stroke();
          if (n.orphan) {
            ctx.beginPath();
            ctx.setLineDash([3, 3]);
            ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2);
            ctx.strokeStyle = ORPHAN_RING;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          if (labeled.has(n.id)) {
            ctx.fillStyle = INK_SECONDARY;
            ctx.font = '11px ui-sans-serif, system-ui';
            ctx.fillText(n.title.slice(0, 28), n.x + r + 5, n.y + 4);
          }
        }
      };

      const hitAt = (ev: MouseEvent): SimNode | undefined => {
        const rect = canvas.getBoundingClientRect();
        const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
        let hit: SimNode | undefined;
        for (const n of nodes) {
          const r = Math.max(radiusOf(n), 10); // hit target ≥ mark
          if ((mx - n.x) ** 2 + (my - n.y) ** 2 <= r * r) hit = n;
        }
        return hit;
      };
      const onMove = (ev: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const hit = hitAt(ev);
        canvas.style.cursor = hit && onOpenDoc ? 'pointer' : 'default';
        if (hit) {
          const info = graphNodes.find((g) => g.id === hit.id)!;
          setTooltip({ x: ev.clientX - rect.left, y: ev.clientY - rect.top, node: info });
        } else setTooltip(null);
      };
      const onLeave = () => setTooltip(null);
      const onClick = (ev: MouseEvent) => {
        const hit = hitAt(ev);
        if (hit && onOpenDoc) onOpenDoc(hit.id);
      };
      canvas.addEventListener('mousemove', onMove);
      canvas.addEventListener('mouseleave', onLeave);
      canvas.addEventListener('click', onClick);
      cleanupListeners = () => {
        canvas.removeEventListener('mousemove', onMove);
        canvas.removeEventListener('mouseleave', onLeave);
        canvas.removeEventListener('click', onClick);
      };
      tick();
    }).catch((err: Error) => {
      if (!disposed) setEmpty(`Could not load the graph: ${err.message}`);
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      cleanupListeners();
    };
  }, [projectId, onOpenDoc]);

  if (empty) {
    return <p className="text-sm text-zinc-500">{empty}</p>;
  }
  return (
    <div className="relative rounded-lg border border-zinc-800 bg-zinc-950 p-2">
      <canvas ref={canvasRef} className="w-full" style={{ height: 480 }} />
      {tooltip && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(tooltip.x + 12, 900), top: tooltip.y + 12 }}
        >
          <p className="font-medium text-zinc-100">{tooltip.node.title}</p>
          <p className="mono text-zinc-400">{tooltip.node.id}</p>
          <p className="mt-1 text-zinc-400">
            {tooltip.node.kind} · in {tooltip.node.inDegree} · out {tooltip.node.outDegree}
            {tooltip.node.orphan && ' · orphan (no inbound links)'}
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-2 py-2 text-xs text-zinc-400">
        {Object.entries(KIND_COLOR)
          .filter(([kind]) => kinds.current.has(kind))
          .map(([kind, color]) => (
            <span key={kind} className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
              {kind}
            </span>
          ))}
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-full border border-dashed"
            style={{ borderColor: ORPHAN_RING }}
          />
          orphan (dashed ring)
        </span>
      </div>
    </div>
  );
}
