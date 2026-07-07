import { loadConfig, type CmdkiConfig } from './config.js';
import { ContextEngine } from './context.js';
import { Index, openIndex } from './db.js';
import { DocStore } from './docs.js';
import { EventBus } from './events.js';
import { HealthEngine } from './health.js';
import { Indexer } from './indexer.js';
import { ModelRouter } from './models.js';
import { loadPlugins } from './plugins.js';
import { ProjectRegistry } from './registry.js';
import { SessionLog } from './sessions.js';
import { SkillEngine } from './skills.js';
import type { Project, VaultAdapter } from './types.js';
import { createVaultAdapter } from './vault.js';
import { WorkflowEngine } from './workflow.js';

/**
 * The Companion Core facade — one shared core, three thin front-ends
 * (CLI, API, and later MCP). Every feature lives here once and is surfaced
 * by all clients (Constitution art. 5).
 */
export class Companion {
  readonly config: CmdkiConfig;
  readonly bus: EventBus;
  readonly index: Index;
  readonly registry: ProjectRegistry;
  readonly indexer: Indexer;
  readonly docs: DocStore;
  readonly skills: SkillEngine;
  readonly vault: VaultAdapter;
  readonly context: ContextEngine;
  readonly health: HealthEngine;
  readonly workflows: WorkflowEngine;
  readonly sessions: SessionLog;
  readonly models: ModelRouter;
  pluginStatus: Array<{ name: string; version: string; error?: string }> = [];

  constructor(config: CmdkiConfig = loadConfig()) {
    this.config = config;
    this.bus = new EventBus();
    this.index = openIndex();
    this.registry = new ProjectRegistry(this.index, this.bus);
    this.registry.mirror();
    this.indexer = new Indexer(this.index, this.bus);
    this.docs = new DocStore(this.bus, this.indexer);
    this.skills = new SkillEngine(config, this.bus, this.registry);
    this.vault = createVaultAdapter(config);
    this.models = new ModelRouter(config);
    this.context = new ContextEngine(
      this.index,
      this.bus,
      this.indexer,
      this.skills,
      this.vault,
      this.models,
    );
    this.health = new HealthEngine(this.index, this.bus, this.indexer);
    this.workflows = new WorkflowEngine();
    this.sessions = new SessionLog();
    this.registerBuiltinWorkflow();
  }

  /** Load config-declared plugins (async import; call once at startup). */
  async init(): Promise<void> {
    if (this.config.plugins.length) {
      this.pluginStatus = await loadPlugins(this.config.plugins, this.health, this.workflows);
    }
  }

  /** Rebuild the entire derived cache from source (Constitution art. 4). */
  reindexAll(): Project[] {
    this.index.reset();
    this.registry.mirror();
    const projects = this.registry.list();
    for (const project of projects) {
      this.indexer.indexProject(project);
      this.health.compute(project);
    }
    return projects;
  }

  requireProject(ref: string): Project {
    const project = this.registry.get(ref);
    if (!project) {
      throw new Error(`Unknown project: ${ref}. Register it with \`ck projects add <path>\`.`);
    }
    return project;
  }

  private registerBuiltinWorkflow(): void {
    this.workflows.registerStep({
      name: 'index',
      description: 'Re-index the repository',
      run: (ctx) => {
        const project = this.requireProject(ctx.projectId);
        const summary = this.indexer.indexProject(project);
        ctx.log(`indexed ${summary.fileCount} files (${summary.docCount} docs)`);
      },
    });
    this.workflows.registerStep({
      name: 'health',
      description: 'Compute the project health snapshot',
      run: (ctx) => {
        const project = this.requireProject(ctx.projectId);
        const report = this.health.compute(project);
        ctx.log(`health score ${report.score}/100, ${report.signals.length} signals`);
      },
    });
    this.workflows.registerStep({
      name: 'context',
      description: 'Assemble a context package',
      run: async (ctx) => {
        const project = this.requireProject(ctx.projectId);
        const task = typeof ctx.state['task'] === 'string' ? (ctx.state['task'] as string) : undefined;
        const pkg = await this.context.assemble(project, { task });
        ctx.state['contextPackage'] = pkg;
        ctx.log(`assembled ${pkg.items.length} items (~${pkg.totalTokens} tokens)`);
      },
    });
    this.workflows.defineWorkflow('up', ['index', 'health', 'context']);
  }
}
