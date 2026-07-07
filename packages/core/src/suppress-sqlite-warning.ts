/**
 * node:sqlite emits an ExperimentalWarning on first use (Node 22).
 * The CLI is a UX surface — silence exactly that warning, nothing else.
 * Import this module before anything that touches node:sqlite.
 */
const originalEmit = process.emit.bind(process) as (...args: unknown[]) => boolean;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(process as any).emit = function (event: string, warning?: unknown, ...rest: unknown[]) {
  if (
    event === 'warning' &&
    warning instanceof Error &&
    warning.name === 'ExperimentalWarning' &&
    warning.message.includes('SQLite')
  ) {
    return false;
  }
  return originalEmit(event, warning, ...rest);
};

export {};
