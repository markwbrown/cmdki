import pty from 'node-pty';
import type { Companion } from '@cmdki/core';
import type { Context } from 'hono';

/**
 * Embedded terminal — a real PTY per WebSocket connection, spawned in the
 * project's directory so Claude Code (and anything else) runs inside the
 * dashboard. Deliberate transport exception: architecture §3 chose SSE for
 * one-way dashboard pushes; a terminal is bidirectional byte I/O, which SSE
 * cannot carry — this is the one WebSocket in the system (noted in
 * 01-architecture.md). Still localhost-only, still Claude Code doing the
 * implementing (Constitution art. 11).
 */

interface ClientMessage {
  type: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

export function terminalHandler(ck: Companion) {
  return (c: Context) => {
    const projectRef = c.req.query('project') ?? '';
    const project = ck.registry.get(projectRef);
    const cwd = project?.path ?? process.env.HOME ?? process.cwd();
    const cols = Number(c.req.query('cols') ?? 100);
    const rows = Number(c.req.query('rows') ?? 30);

    let term: pty.IPty | undefined;

    return {
      onOpen(_evt: unknown, ws: { send(data: string): void; close(): void }) {
        const shell = process.env.SHELL ?? '/bin/zsh';
        term = pty.spawn(shell, ['-l'], {
          name: 'xterm-256color',
          cols: Number.isFinite(cols) ? cols : 100,
          rows: Number.isFinite(rows) ? rows : 30,
          cwd,
          env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
        });
        term.onData((data) => ws.send(data));
        term.onExit(() => ws.close());
      },
      onMessage(evt: { data: unknown }) {
        if (!term) return;
        try {
          const msg = JSON.parse(String(evt.data)) as ClientMessage;
          if (msg.type === 'input' && typeof msg.data === 'string') {
            term.write(msg.data);
          } else if (msg.type === 'resize' && msg.cols && msg.rows) {
            term.resize(msg.cols, msg.rows);
          }
        } catch {
          // malformed frame — ignore
        }
      },
      onClose() {
        term?.kill();
        term = undefined;
      },
      onError() {
        term?.kill();
        term = undefined;
      },
    };
  };
}
