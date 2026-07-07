import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  buildDocGraph,
  buildTimeline,
  compileDecisionsToWiki,
  DocConflictError,
  extractDecisions,
  getUsage,
  WikiVaultAdapter,
  type Companion,
} from '@cmdki/core';
import { terminalHandler } from './terminal.js';

/**
 * The local API — a thin HTTP layer over the Companion Core, bound to
 * localhost only (Constitution art. 1; architecture §3). SSE pushes live
 * updates to the dashboard. No auth in v1: localhost, single user.
 *
 * Every route calls the same core functions the CLI uses (art. 5).
 */

export interface CreatedApp {
  app: Hono;
  /** Attach the WebSocket upgrade handler (terminal) to the node server. */
  injectWebSocket: (server: unknown) => void;
}

export function createApp(ck: Companion): CreatedApp {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

  const webDist = findWebDist();

  // Identity of the web build currently on disk — the hashed bundle name
  // from index.html. The SSE stream reports it so a long-lived SPA tab can
  // detect that a rebuild (or server upgrade) left it running stale code.
  const webBuildId = (): string => {
    if (!webDist) return 'unknown';
    try {
      const html = fs.readFileSync(path.join(webDist, 'index.html'), 'utf8');
      return /assets\/(index-[^."]+\.js)/.exec(html)?.[1] ?? 'unknown';
    } catch {
      return 'unknown';
    }
  };

  app.get('/api/ping', (c) =>
    c.json({ ok: true, name: 'cmdki', version: '0.1.0', build: webBuildId() }),
  );

  // Embedded terminal (real PTY in the project directory).
  app.get('/api/terminal', upgradeWebSocket(terminalHandler(ck) as never));

  // ------------------------------------------------------- projects
  app.get('/api/projects', (c) => {
    const projects = ck.registry.list().map((p) => ({
      ...p,
      summary: ck.indexer.getSummary(p.id) ?? null,
      health: ck.health.latest(p.id) ?? null,
    }));
    return c.json(projects);
  });

  app.post('/api/projects', async (c) => {
    const body = (await c.req.json()) as { path: string; name?: string };
    const project = ck.registry.add(body.path, { name: body.name });
    return c.json(project, 201);
  });

  app.get('/api/projects/:id', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(project);
  });

  app.delete('/api/projects/:id', (c) => {
    const project = ck.registry.remove(c.req.param('id'));
    return c.json({ removed: project.id });
  });

  app.get('/api/projects/:id/summary', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    const summary = ck.indexer.getSummary(project.id);
    if (!summary) return c.json({ error: 'not indexed yet' }, 404);
    return c.json(summary);
  });

  app.post('/api/projects/:id/index', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(ck.indexer.indexProject(project));
  });

  app.get('/api/projects/:id/health', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    const report = ck.health.latest(project.id);
    if (!report) return c.json({ error: 'no health snapshot yet' }, 404);
    return c.json(report);
  });

  app.post('/api/projects/:id/health', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
    return c.json(ck.health.compute(project));
  });

  // -------------------------------------------------------- context
  app.post('/api/projects/:id/context', async (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    if (!ck.indexer.getSummary(project.id)) ck.indexer.indexProject(project);
    const body = (await c.req.json().catch(() => ({}))) as {
      task?: string;
      exclude?: string[];
      summarize?: boolean;
    };
    const pkg = await ck.context.assemble(project, {
      task: body.task,
      exclude: body.exclude,
      summarize: body.summarize,
    });
    return c.json({ ...pkg, markdown: ck.context.renderMarkdown(pkg, project.name) });
  });

  app.get('/api/projects/:id/context/history', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(ck.context.history(project.id));
  });

  // ------------------------------------------- decisions & sessions
  app.get('/api/projects/:id/decisions', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(extractDecisions(project));
  });

  app.get('/api/projects/:id/sessions', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(ck.sessions.list(project.id));
  });

  // ---------------------------------------------------------- vault
  app.get('/api/projects/:id/notes', async (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(await ck.vault.related(project.name));
  });

  // --------------------------------------------------------- skills
  app.get('/api/skills', (c) => {
    const q = c.req.query('q');
    return c.json(q ? ck.skills.search(q) : ck.skills.list());
  });

  app.post('/api/skills', async (c) => {
    const body = (await c.req.json()) as { name: string; description?: string; tags?: string[] };
    return c.json(ck.skills.create(body.name, body), 201);
  });

  app.get('/api/skills/:name', (c) => {
    const skill = ck.skills.read(c.req.param('name'));
    if (!skill) return c.json({ error: 'unknown skill' }, 404);
    return c.json({ ...skill, body: ck.skills.readBody(skill.name) });
  });

  app.post('/api/skills/:name/assign', async (c) => {
    const body = (await c.req.json()) as { project: string };
    return c.json(ck.skills.assign(c.req.param('name'), body.project));
  });

  app.post('/api/skills/sync', (c) => c.json(ck.skills.sync()));

  app.post('/api/skills/import', async (c) => {
    const body = (await c.req.json()) as { url: string; pick?: string[]; force?: boolean };
    if (!body.url) return c.json({ error: 'url required' }, 400);
    try {
      return c.json(ck.skills.importFromGit(body.url, { pick: body.pick, force: body.force }));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 422);
    }
  });

  app.get('/api/skills-outdated', (c) => c.json(ck.skills.outdated()));

  app.get('/api/skills-external', (c) => c.json(ck.skills.listExternal()));

  app.post('/api/skills/:name/adopt', (c) => {
    try {
      return c.json(ck.skills.adopt(c.req.param('name')));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 422);
    }
  });

  // --------------------------------------------------------- models
  app.get('/api/models', async (c) =>
    c.json({
      ollama: {
        url: ck.config.models.ollamaUrl,
        available: await ck.models.ollamaAvailable(),
        models: await ck.models.listOllamaModels(),
      },
      claude: { available: ck.models.claudeAvailable() },
      routes: { summarize: ck.config.models.summarize },
    }),
  );

  // ------------------------------------------------------- insights
  app.get('/api/projects/:id/graph', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(buildDocGraph(ck.indexer, project));
  });

  app.get('/api/projects/:id/timeline', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    return c.json(buildTimeline(ck, project));
  });

  app.get('/api/usage', async (c) => c.json(await getUsage()));

  // ------------------------------------------------------------ docs
  app.get('/api/projects/:id/doc', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    const relPath = c.req.query('path');
    if (!relPath) return c.json({ error: 'missing ?path=<repo-relative markdown path>' }, 400);
    try {
      return c.json(ck.docs.read(project, relPath));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.put('/api/projects/:id/doc', async (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    const body = (await c.req.json().catch(() => null)) as {
      path?: string;
      content?: string;
      baseMtimeMs?: number;
    } | null;
    if (!body?.path || typeof body.content !== 'string') {
      return c.json({ error: 'body must be { path, content, baseMtimeMs? }' }, 400);
    }
    try {
      return c.json(ck.docs.write(project, body.path, body.content, body.baseMtimeMs));
    } catch (err) {
      return c.json({ error: (err as Error).message }, err instanceof DocConflictError ? 409 : 422);
    }
  });

  // ------------------------------------------------------ workflows
  app.get('/api/workflows', (c) =>
    c.json({
      workflows: ck.workflows.listWorkflows(),
      steps: ck.workflows.listSteps().map((s) => ({ name: s.name, description: s.description })),
    }),
  );

  app.post('/api/projects/:id/workflows/:name', async (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    try {
      return c.json(await ck.workflows.run(c.req.param('name'), project));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 422);
    }
  });

  // -------------------------------------------------------- compile
  app.post('/api/projects/:id/compile', (c) => {
    const project = ck.registry.get(c.req.param('id'));
    if (!project) return c.json({ error: 'unknown project' }, 404);
    if (!(ck.vault instanceof WikiVaultAdapter) || !ck.vault.available()) {
      return c.json({ error: 'no wiki vault configured (vault.adapter=wiki)' }, 422);
    }
    return c.json(compileDecisionsToWiki(project, extractDecisions(project), ck.vault));
  });

  // --------------------------------------------------------- search
  app.get('/api/search', (c) => {
    const q = c.req.query('q') ?? '';
    const projectId = c.req.query('project');
    return c.json(ck.indexer.search(q, projectId || undefined));
  });

  // ------------------------------------------------------------ SSE
  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      let alive = true;
      const off = ck.bus.onAny(({ event, payload }) => {
        void stream.writeSSE({ event, data: JSON.stringify(payload) });
      });
      stream.onAbort(() => {
        alive = false;
        off();
      });
      let lastBuild = webBuildId();
      await stream.writeSSE({ event: 'hello', data: JSON.stringify({ build: lastBuild }) });
      while (alive) {
        await stream.sleep(15000);
        // Piggyback build detection on the heartbeat — a rebuilt bundle on
        // disk means every open tab is running stale code.
        const build = webBuildId();
        if (build !== lastBuild && build !== 'unknown') {
          lastBuild = build;
          await stream.writeSSE({ event: 'build.changed', data: JSON.stringify({ build }) });
        }
        await stream.writeSSE({ event: 'heartbeat', data: String(Date.now()) });
      }
    }),
  );

  // ------------------------------------------- static SPA (web dist)
  if (webDist) {
    app.get('*', (c) => {
      // An unmatched /api/* path must never fall through to the SPA — it
      // means the route doesn't exist in this server build. Say so in JSON.
      if (c.req.path.startsWith('/api/')) {
        return c.json(
          { error: `unknown API endpoint ${c.req.path} — the running server may be an older build; restart \`ck serve\`` },
          404,
        );
      }
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const file = path.join(webDist, path.normalize(reqPath).replace(/^(\.\.[/\\])+/, ''));
      if (file.startsWith(webDist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        // Hashed assets are immutable; index.html must always revalidate so a
        // rebuilt bundle is picked up on plain refresh (no stale-cache limbo).
        const cacheControl = /assets\//.test(reqPath)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        return c.body(fs.readFileSync(file), 200, {
          'Content-Type': mime(file),
          'Cache-Control': cacheControl,
        });
      }
      // A missing file with an extension is a real 404 (e.g. a stale bundle
      // hash from a cached index.html) — serving HTML here breaks the app
      // with "Unexpected token '<'". Only extensionless routes SPA-fallback.
      if (path.extname(reqPath)) {
        return c.text('not found', 404);
      }
      const index = path.join(webDist, 'index.html');
      if (fs.existsSync(index)) {
        return c.body(fs.readFileSync(index, 'utf8'), 200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
      }
      return c.text('web UI not built — run `pnpm --filter @cmdki/web build`', 404);
    });
  }

  return { app, injectWebSocket: injectWebSocket as unknown as (server: unknown) => void };
}

export async function startServer(ck: Companion, port: number): Promise<string> {
  const { app, injectWebSocket } = createApp(ck);
  await new Promise<void>((resolve) => {
    const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => resolve());
    injectWebSocket(server);
  });
  return `http://127.0.0.1:${port}`;
}

function findWebDist(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../web/dist'),
    path.resolve(here, '../../../web/dist'),
  ];
  return candidates.find((c) => fs.existsSync(path.join(c, 'index.html')));
}

function mime(file: string): string {
  const ext = path.extname(file).toLowerCase();
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    }[ext] ?? 'application/octet-stream'
  );
}
