import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Token/cost usage — integrates ccusage (mature OSS that parses Claude
 * Code's native transcripts) rather than reimplementing a parser
 * (Constitution art. 13). Display-only observability; never a gate
 * (art. 15). If ccusage is unavailable, callers get {available:false} —
 * nothing depends on this on the critical path (art. 1).
 */

export interface DailyUsage {
  date: string;
  totalTokens: number;
  outputTokens: number;
  totalCost: number;
}

export interface ActiveBlock {
  startTime: string;
  totalTokens: number;
  costUSD: number;
  /** Minutes until the 5h window resets. */
  remainingMinutes?: number;
}

export interface UsageReport {
  available: boolean;
  hint?: string;
  generatedAt: string;
  days: DailyUsage[];
  totals: { tokens: number; cost: number };
  activeBlock?: ActiveBlock;
}

let cache: { at: number; report: UsageReport } | undefined;
const CACHE_TTL_MS = 5 * 60 * 1000;

export async function getUsage(days = 14): Promise<UsageReport> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.report;

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, '');

  const daily = await runCcusage(['daily', '--json', '--since', since]);
  if (!daily) {
    return {
      available: false,
      hint: 'ccusage unavailable — install with `npm i -g ccusage` (first npx run can be slow)',
      generatedAt: new Date().toISOString(),
      days: [],
      totals: { tokens: 0, cost: 0 },
    };
  }

  const entries = (daily['daily'] as Array<Record<string, unknown>> | undefined) ?? [];
  const parsed: DailyUsage[] = entries
    .map((e) => {
      const breakdowns = (e['modelBreakdowns'] as Array<Record<string, number>> | undefined) ?? [];
      const sum = (key: string) =>
        typeof e[key] === 'number'
          ? (e[key] as number)
          : breakdowns.reduce((n, b) => n + (b[key] ?? 0), 0);
      const totalTokens =
        typeof e['totalTokens'] === 'number'
          ? (e['totalTokens'] as number)
          : sum('inputTokens') + sum('outputTokens') + sum('cacheCreationTokens') + sum('cacheReadTokens');
      const totalCost =
        typeof e['totalCost'] === 'number'
          ? (e['totalCost'] as number)
          : breakdowns.reduce((n, b) => n + (b['cost'] ?? 0), 0);
      return {
        date: String(e['date'] ?? e['period'] ?? ''),
        totalTokens,
        outputTokens: sum('outputTokens'),
        totalCost,
      };
    })
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  let activeBlock: ActiveBlock | undefined;
  const blocks = await runCcusage(['blocks', '--json', '--active']);
  const blockEntries = (blocks?.['blocks'] as Array<Record<string, unknown>> | undefined) ?? [];
  const active = blockEntries.find((b) => b['isActive'] === true) ?? blockEntries[0];
  if (active) {
    const projection = active['projection'] as Record<string, unknown> | undefined;
    activeBlock = {
      startTime: String(active['startTime'] ?? ''),
      totalTokens: Number(active['totalTokens'] ?? 0),
      costUSD: Number(active['costUSD'] ?? 0),
      remainingMinutes:
        typeof projection?.['remainingMinutes'] === 'number'
          ? (projection['remainingMinutes'] as number)
          : undefined,
    };
  }

  const report: UsageReport = {
    available: true,
    generatedAt: new Date().toISOString(),
    days: parsed,
    totals: {
      tokens: parsed.reduce((n, d) => n + d.totalTokens, 0),
      cost: parsed.reduce((n, d) => n + d.totalCost, 0),
    },
    activeBlock,
  };
  cache = { at: Date.now(), report };
  return report;
}

async function runCcusage(args: string[]): Promise<Record<string, unknown> | undefined> {
  const attempts: Array<[string, string[]]> = [
    ['ccusage', args],
    ['npx', ['--yes', 'ccusage@latest', ...args]],
  ];
  for (const [cmd, cmdArgs] of attempts) {
    try {
      const { stdout } = await execFileAsync(cmd, cmdArgs, {
        timeout: 120_000,
        maxBuffer: 32 * 1024 * 1024,
      });
      return JSON.parse(stdout) as Record<string, unknown>;
    } catch {
      // try next launcher
    }
  }
  return undefined;
}
