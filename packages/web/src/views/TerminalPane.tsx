import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

/**
 * Embedded terminal — a real PTY on the server, opened in the project's
 * directory. Run `claude` here and Claude Code runs inside the dashboard.
 */
export default function TerminalPane({ projectId }: { projectId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      fontSize: 13,
      fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace",
      cursorBlink: true,
      theme: {
        background: '#09090b',
        foreground: '#d4d4d8',
        cursor: '#34d399',
        selectionBackground: '#3f3f46',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(
      `${proto}://${location.host}/api/terminal?project=${encodeURIComponent(projectId)}&cols=${term.cols}&rows=${term.rows}`,
    );
    ws.onmessage = (e) => term.write(typeof e.data === 'string' ? e.data : '');
    ws.onclose = () => term.write('\r\n\x1b[90m[session ended — switch tabs to reconnect]\x1b[0m\r\n');
    ws.onopen = () => term.focus();

    const dispose = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data }));
    });

    const onResize = () => {
      fit.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(host);

    return () => {
      observer.disconnect();
      dispose.dispose();
      ws.close();
      term.dispose();
    };
  }, [projectId]);

  return (
    <div className="rounded-lg border border-zinc-800 bg-[#09090b] p-2">
      <div ref={hostRef} className="h-[32rem]" />
      <p className="mt-2 px-1 text-xs text-zinc-600">
        Shell opened in the project directory — run <code className="text-zinc-400">claude</code>{' '}
        to start Claude Code here, or <code className="text-zinc-400">ck launch</code> for a
        context-preloaded session.
      </p>
    </div>
  );
}
