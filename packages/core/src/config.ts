import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Local configuration (Constitution art. 1: local-first, no cloud).
 * Lives in a plain JSON file the user owns and can edit by hand.
 *
 * CMDKI_HOME overrides the data directory (used by tests).
 */

export interface CmdkiConfig {
  /** Port for the local API server. */
  port: number;
  /** Obsidian vault integration. 'wiki' = Karpathy LLM-Wiki layout (raw/ + wiki/). */
  vault: {
    adapter: 'filesystem' | 'wiki' | 'none';
    path?: string;
  };
  /**
   * Model routing for judgment tasks (Constitution art. 9). Values:
   * "none" (deterministic only), "ollama:<model>", or "claude".
   */
  models: {
    ollamaUrl: string;
    summarize: string;
  };
  /** Canonical skills directory (the ".skills/" source of truth). */
  skillsDir: string;
  /** Module paths of plugins to load (typed interfaces via @cmdki/plugin-sdk). */
  plugins: string[];
}

export function cmdkiHome(): string {
  return process.env.CMDKI_HOME ?? path.join(os.homedir(), '.cmdki');
}

export function configPath(): string {
  return path.join(cmdkiHome(), 'config.json');
}

export function dbPath(): string {
  return path.join(cmdkiHome(), 'index.db');
}

export function registryPath(): string {
  return path.join(cmdkiHome(), 'projects.json');
}

export function logsDir(): string {
  return path.join(cmdkiHome(), 'logs');
}

const DEFAULTS: CmdkiConfig = {
  port: 7433,
  vault: { adapter: 'none' },
  models: { ollamaUrl: 'http://127.0.0.1:11434', summarize: 'none' },
  skillsDir: path.join(cmdkiHome(), 'skills'),
  plugins: [],
};

export function loadConfig(): CmdkiConfig {
  const file = configPath();
  const defaults: CmdkiConfig = {
    ...DEFAULTS,
    skillsDir: path.join(cmdkiHome(), 'skills'),
  };
  if (!fs.existsSync(file)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CmdkiConfig>;
    return {
      ...defaults,
      ...raw,
      vault: { ...defaults.vault, ...(raw.vault ?? {}) },
      models: { ...defaults.models, ...(raw.models ?? {}) },
    };
  } catch {
    return defaults;
  }
}

export function saveConfig(config: CmdkiConfig): void {
  fs.mkdirSync(cmdkiHome(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2) + '\n');
}

/** Get a config value by dot path (e.g. "vault.path"). */
export function getConfigValue(config: CmdkiConfig, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[part];
    return undefined;
  }, config);
}

/** Set a config value by dot path. Numbers and booleans are coerced. */
export function setConfigValue(config: CmdkiConfig, key: string, value: string): CmdkiConfig {
  const parts = key.split('.');
  const coerced: unknown =
    value === 'true' ? true
    : value === 'false' ? false
    : value !== '' && !Number.isNaN(Number(value)) ? Number(value)
    : value;
  const clone = structuredClone(config) as unknown as Record<string, unknown>;
  let node: Record<string, unknown> = clone;
  for (const part of parts.slice(0, -1)) {
    if (typeof node[part] !== 'object' || node[part] === null) node[part] = {};
    node = node[part] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]!] = coerced;
  return clone as unknown as CmdkiConfig;
}
