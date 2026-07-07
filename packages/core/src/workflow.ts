import type { WorkflowStep, WorkflowStepContext } from '@cmdki/plugin-sdk';
import type { Project } from './types.js';

/**
 * Workflow Engine (v1) — chains the other engines into named, scriptable
 * runs. Steps are declarative; Claude Code still performs implementation
 * (Constitution art. 11) — the workflow only coordinates around it.
 */

export interface WorkflowRunResult {
  workflow: string;
  projectId: string;
  steps: Array<{ name: string; ok: boolean; durationMs: number; error?: string }>;
  logs: string[];
}

export class WorkflowEngine {
  private steps = new Map<string, WorkflowStep>();
  private workflows = new Map<string, string[]>();

  registerStep(step: WorkflowStep): void {
    this.steps.set(step.name, step);
  }

  defineWorkflow(name: string, stepNames: string[]): void {
    this.workflows.set(name, stepNames);
  }

  listWorkflows(): Array<{ name: string; steps: string[] }> {
    return [...this.workflows.entries()].map(([name, steps]) => ({ name, steps }));
  }

  listSteps(): WorkflowStep[] {
    return [...this.steps.values()];
  }

  async run(name: string, project: Project): Promise<WorkflowRunResult> {
    const stepNames = this.workflows.get(name);
    if (!stepNames) throw new Error(`Unknown workflow: ${name}`);
    const logs: string[] = [];
    const ctx: WorkflowStepContext = {
      projectId: project.id,
      projectPath: project.path,
      state: {},
      log: (m) => logs.push(m),
    };
    const results: WorkflowRunResult['steps'] = [];
    for (const stepName of stepNames) {
      const step = this.steps.get(stepName);
      const started = performance.now();
      if (!step) {
        results.push({
          name: stepName,
          ok: false,
          durationMs: 0,
          error: 'step not registered',
        });
        continue;
      }
      try {
        await step.run(ctx);
        results.push({ name: stepName, ok: true, durationMs: performance.now() - started });
      } catch (err) {
        results.push({
          name: stepName,
          ok: false,
          durationMs: performance.now() - started,
          error: (err as Error).message,
        });
        break; // a failed step halts the run — resumable by re-running
      }
    }
    return { workflow: name, projectId: project.id, steps: results, logs };
  }
}
