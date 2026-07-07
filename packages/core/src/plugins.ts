import { pathToFileURL } from 'node:url';
import type { CmdkiPlugin, PluginContext } from '@cmdki/plugin-sdk';
import type { HealthEngine } from './health.js';
import type { WorkflowEngine } from './workflow.js';

/**
 * Plugin loading — plugins are ES modules listed in config.plugins whose
 * default export is a CmdkiPlugin. They extend the companion exclusively
 * through the typed PluginContext (Constitution art. 10).
 */
export async function loadPlugins(
  modulePaths: string[],
  health: HealthEngine,
  workflows: WorkflowEngine,
): Promise<Array<{ name: string; version: string; error?: string }>> {
  const loaded: Array<{ name: string; version: string; error?: string }> = [];
  const ctx: PluginContext = {
    registerHealthCheck: (check) => health.registerCheck(check),
    registerWorkflowStep: (step) => workflows.registerStep(step),
  };
  for (const modulePath of modulePaths) {
    try {
      const mod = (await import(pathToFileURL(modulePath).href)) as {
        default?: CmdkiPlugin;
      };
      const plugin = mod.default;
      if (!plugin || typeof plugin.register !== 'function') {
        loaded.push({ name: modulePath, version: '?', error: 'no default CmdkiPlugin export' });
        continue;
      }
      plugin.register(ctx);
      loaded.push({ name: plugin.name, version: plugin.version });
    } catch (err) {
      loaded.push({ name: modulePath, version: '?', error: (err as Error).message });
    }
  }
  return loaded;
}
