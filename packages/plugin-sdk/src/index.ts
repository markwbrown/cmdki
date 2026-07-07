/**
 * @cmdki/plugin-sdk — the typed boundary for third-party extension.
 *
 * Constitution art. 10: all extension happens through typed contracts.
 * These interfaces are the plugin SDK boundary; the core's internals are
 * free to change behind them. Plugins never reach into internals.
 */

export type PluginSeverity = 'info' | 'warn' | 'error';

export interface PluginHealthSignal {
  severity: PluginSeverity;
  message: string;
  path?: string;
  detail?: string;
}

export interface HealthCheckContext {
  projectId: string;
  projectPath: string;
  files: Array<{ path: string; size: number; mtime: number }>;
}

/** A deterministic, advisory health check contributed by a plugin. */
export interface HealthCheck {
  name: string;
  description: string;
  run(ctx: HealthCheckContext): PluginHealthSignal[];
}

export interface WorkflowStepContext {
  projectId: string;
  projectPath: string;
  /** Scratch state shared between steps of one workflow run. */
  state: Record<string, unknown>;
  log(message: string): void;
}

/** A named, scriptable workflow step contributed by a plugin. */
export interface WorkflowStep {
  name: string;
  description: string;
  run(ctx: WorkflowStepContext): Promise<void> | void;
}

/** What a plugin can register. Communication is via these contracts only. */
export interface PluginContext {
  registerHealthCheck(check: HealthCheck): void;
  registerWorkflowStep(step: WorkflowStep): void;
}

export interface CmdkiPlugin {
  name: string;
  version: string;
  register(ctx: PluginContext): void;
}

/** Helper for authoring a plugin with type inference. */
export function definePlugin(plugin: CmdkiPlugin): CmdkiPlugin {
  return plugin;
}
