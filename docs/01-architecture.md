# 01 — Architecture

> **This document answers: how is the system structured?** Core components, technology choices, storage model, data flow, and integration boundaries. It is downstream of [`00-vision.md`](00-vision.md) and constrained by [`03-constitution.md`](03-constitution.md).

---

## 1. System overview

Three thin clients over one shared core. The core owns all logic; the CLI, the local API, and the web UI are interchangeable front-ends. This is what makes "every feature exposes both a CLI and an API" (Constitution) structurally true rather than aspirational.

```
        ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
        │   Web UI     │   │     CLI      │   │  MCP server  │
        │ React+Tail-  │   │   (ck ...)   │   │  (optional,  │
        │ wind SPA     │   │              │   │   deferred)  │
        └──────┬───────┘   └──────┬───────┘   └──────┬───────┘
               │ HTTP/SSE         │ in-proc          │ tools
               └──────────────────┼──────────────────┘
                                  │
                     ┌────────────▼────────────┐
                     │      Companion Core       │   ← the software you build
                     │   (TypeScript library)    │
                     │                           │
                     │  Project  Skill  Context  │
                     │  Registry Engine  Engine  │
                     │  Indexer  Health  Workflow│
                     │           Engine  Engine  │
                     │        Plugin System      │
                     │         Event Bus         │
                     └────────────┬────────────┘
                                  │  adapters (typed interfaces)
        ┌──────────────┬──────────┼──────────┬──────────────┐
        │              │          │          │              │
   ┌────▼────┐   ┌─────▼────┐ ┌───▼───┐ ┌────▼────┐   ┌─────▼─────┐
   │ Claude  │   │ Obsidian │ │  Git  │ │ GitHub  │   │  SQLite   │
   │  Code   │   │ (MCP     │ │       │ │ (gh CLI)│   │  index    │
   │ (impl.) │   │  plugin) │ │       │ │         │   │ (cache)   │
   └─────────┘   └──────────┘ └───────┘ └─────────┘   └───────────┘
   source of      knowledge     source    remote        rebuildable
   truth: code    graph         of truth  (archived      derived cache
                                           MCP → gh)
```

The web application is **not** where development happens — development stays in Claude Code. The web app provides persistent visibility, management, discovery, and orchestration.

---

## 2. Core components

Everything below lives in the **Companion Core** as a TypeScript library, with no assumptions about which front-end calls it.

### Project Registry
The list of repositories the companion knows about. Owns the project model (path, name, remote, vault links, config). The root object everything else attaches to. Registration is explicit — the user adds a repo; nothing is auto-discovered without consent.

### Indexer
Scans a registered repo and builds a **rebuildable** picture of it: file tree, parsed markdown, detected `CLAUDE.md` / ADRs / specs / changelogs, a document/link graph, and a full-text index (SQLite FTS5). Produces the repository summary. Emits `repo.indexed` on the event bus. **All output is derived** — it can always be regenerated from git + vault (Constitution: reproducibility).

### Skill Engine
Manages skills as first-class objects: metadata, docs, examples, tests, dependencies, version history, tags, activation rules. Canonical source of truth is a single `.skills/` directory, **distributed by symlink** into `.claude/skills/` (repo) and `~/.claude/skills/` (global) so a skill is authored once and every agent sees it. Distribution is git-based and local — an "npm-like" *experience*, not a hosted marketplace (Constitution: local-first).

### Context Engine
Assembles **tiered context packages** on top of Claude Code's native memory (it feeds and prunes native memory; it never replaces it). Every package is:

- **provenance-tagged** — each item records *why* it was selected,
- **token-estimated** — cost is visible before use,
- **inspectable** — surfaced in the Context Explorer before anything is sent.

Assembly is deterministic wherever possible (touched files → git; related notes → backlink graph; applicable skills → tag/path match). A model is invoked only for genuine judgment (relevance summarization). *This layer's efficacy is the project's one unproven assumption — it must be instrumented from day one (see evidence base).*

### Health Engine (Project Intelligence)
Computes project-health signals: stale documentation, spec drift, architecture/ADR drift, orphaned docs, TODO accumulation, documentation coverage, dependency changes. **Detection is deterministic** (mtime/content-hash diffs, grep, graph analysis). **Only judgment is AI** — and ADR-violation inference is scoped strictly to *code-inferable* decisions and always advisory. The goal is **awareness, not enforcement** (Constitution + evidence base: LLM ADR accuracy is ~0.91 on code-inferable decisions but collapses on deployment/org decisions).

### Workflow Engine
Chains the other engines into named, scriptable, resumable workflows (e.g. *init → index → health → assemble context → launch Claude Code → capture decisions → update docs → update Obsidian → generate next actions*). Claude Code still performs implementation; the workflow engine coordinates everything around it. Workflows are declarative and reproducible.

### Plugin System
Third parties extend the companion through **typed interfaces** (Constitution). Plugins can register new engines, adapters, health checks, workflow steps, or UI panels. Communication is via typed contracts, never ad-hoc.

### Event Bus
An in-process, typed pub/sub that decouples the engines (e.g. `repo.indexed` → Health Engine recomputes → UI receives an SSE push). No external message broker — this is a single-user local process.

---

## 3. Technology choices (with the open questions resolved)

### Language & core: **TypeScript / Node**
One language for core, CLI, and API means the CLI and the web backend share the exact same logic — the only way to keep "every feature has both a CLI and an API" honest. Claude Code's ecosystem (skills, hooks, MCP) is also TS-native.

### Frontend: **React + Tailwind + Vite (SPA)** — *not Next.js, not Tauri (yet)*
The decision the vision left open:

- **Not Next.js.** SSR/RSC and a coupled server framework are overkill and wrong-shaped for a single-user local tool. We want a *static SPA* that talks to a *separate* local API (which the CLI also uses). Next.js would fuse UI and server and fight the shared-core model.
- **Not Tauri in v1.** Tauri's backend is Rust, which conflicts with keeping the core in TypeScript (shared with the CLI). Adopting Tauri now means either a second backend language or a sidecar — complexity without payoff at v1.
- **Chosen: a Vite-built React SPA**, served as static assets by the local API server (`ck serve` → `localhost:PORT`). The UI is just another API client, which makes "the web UI is optional; the CLI is not" literally true.
- **Deferred: an optional Tauri v2 desktop shell** wrapping the same SPA, added only if native packaging / menu-bar / global capture hotkey prove worth it. It would point at the local API as a sidecar — no rewrite.

### Backend / API: **Local HTTP server (Fastify or Hono) + Server-Sent Events**
A thin HTTP layer over the core, bound to localhost only. **SSE** (not WebSockets) pushes live updates to the dashboard — one-way, simple, sufficient for a reactive read-mostly console. No auth in v1 (localhost, single user); a bearer token is a later hardening step.

### Storage: **Git + Obsidian + SQLite** — with a strict truth/cache split
This resolves the apparent tension between "use SQLite" and "no proprietary databases":

- **Source of truth is always markdown + git + the vault.** Human-authored, durable, user-owned.
- **SQLite is a rebuildable index/cache**, never authoritative. It exists for fast queries and full-text search (FTS5). If deleted, `ck reindex` regenerates it completely. SQLite is the *most* open, most durable single-file format there is — it is explicitly **not** a "proprietary database" in the sense the Constitution forbids.
- Nothing the user cares about is ever *only* in SQLite.

### Integrations: **adapters over existing OSS, abstracted for swap**

| Integration | How | Notes |
|---|---|---|
| **Claude Code** | launch + hooks (`SessionStart`, `PostToolUse`) + native memory (`CLAUDE.md`, auto-memory) | Feed/prune native memory; don't duplicate it |
| **Obsidian** | adapter over an existing in-vault MCP plugin (e.g. `cyanheads/obsidian-mcp-server`, `mcp-obsidian`) | **Thin abstraction** — plugins are young/pre-1.0 with transport drift; keep swap cost near zero |
| **Git** | official MCP Git server / native git | Fully covered by reference servers |
| **GitHub** | **`gh` CLI adapter** | The official GitHub *API* MCP server is **archived** — do not depend on it |
| **Session/working memory** | optional integration with MCP Memory Keeper (SQLite checkpoints) | Off-the-shelf; don't rebuild |

---

## 4. Storage model — truth vs. derived

```
SOURCE OF TRUTH (permanent, human-owned)          DERIVED (disposable, rebuildable)
────────────────────────────────────────          ─────────────────────────────────
Git repo                                           SQLite index
  ├── source code                                    ├── file/doc graph
  ├── CLAUDE.md                                       ├── FTS search index
  ├── docs/adr/*.md                                   ├── project summaries
  ├── docs/spec/*.md                                  ├── health snapshots
  ├── changelogs                                      └── context-package history
  └── git trailers (decision "Lore")
                                                     Everything on the right is
Obsidian vault                                       reproducible from the left via
  ├── raw/ (immutable sources)                        `ck reindex`. If it can't be
  └── wiki/ (compiled knowledge graph)                rebuilt, it's misfiled — move it
                                                       to the left.
Native Claude Code memory
  ├── CLAUDE.md hierarchy
  └── ~/.claude/projects/<p>/memory/
```

**The rule:** if a piece of data cannot be regenerated from git + vault, it belongs in git or the vault, not in the companion's cache.

---

## 5. Data flow (a representative task)

```
1. User registers repo        → Project Registry writes project model
2. `ck index` / on-open       → Indexer scans repo, writes SQLite index, emits repo.indexed
3. Health Engine (on event)   → computes drift/staleness, writes health snapshot
4. User starts a task         → Context Engine assembles a tiered package:
                                   git working set + backlinked vault notes +
                                   matched skills + relevant ADRs + recent decisions
                                 → provenance + token estimate attached
5. Context Explorer (UI)      → user inspects, pins/removes, sees "why selected"
6. Workflow Engine            → launches Claude Code with the approved context
7. Claude Code implements     → (the companion does not touch code itself)
8. PostToolUse hook           → captures decisions as git trailers (Lore)
9. `ck compile`               → Ingest→Pull→Merge→Schema new knowledge into the vault
10. UI updates via SSE        → dashboard reflects new state
```

---

## 6. Repository layout (proposed)

```
cmdki/
├── docs/
│   ├── 00-vision.md
│   ├── 01-architecture.md          ← this file
│   ├── 02-implementation-plan.md
│   ├── 03-constitution.md
│   └── research/evidence-base.md
├── packages/
│   ├── core/        # Companion Core — engines, adapters, event bus, models
│   ├── cli/         # `ck` — thin wrapper over core
│   ├── api/         # local HTTP + SSE server — thin wrapper over core
│   ├── web/         # React + Tailwind + Vite SPA (API client)
│   └── plugin-sdk/  # typed interfaces for third-party plugins
└── package.json     # monorepo (pnpm/npm workspaces)
```

---

## 7. Research-derived architectural constraints

These come from the deep-research pass ([`research/evidence-base.md`](research/evidence-base.md)) and are load-bearing:

1. **Do not rebuild the Obsidian transport or a memory backend** — mature OSS exists; the companion owns *policy and assembly*, not transport or storage.
2. **Extend native Claude Code memory, don't duplicate it** — two memory systems = two sources of truth.
3. **Project intelligence is advisory and code-scoped** — automated ADR verdicts are ~0.91 accurate on code-inferable decisions and collapse on deployment/org decisions; those are flagged out-of-scope, not guessed at.
4. **Detection deterministic, judgment AI** — staleness, indexing, TODO extraction, graph analysis are plain software; only merge/inference/summarization invoke a model.
5. **The context-assembly value is unproven — instrument it** — measure whether tiered assembly beats bare native memory before believing it does.
6. **GitHub API is not covered by a reference MCP server (archived)** — use `gh`.

---

---

## 8. Amendments (v0.1 implementation)

Deliberate deltas from the plan above, recorded here per the Constitution's amendment rule:

1. **One WebSocket exists** — §3 chose SSE for dashboard pushes, and SSE remains the only event channel. The embedded terminal (a real PTY per project in the web UI) is bidirectional byte I/O, which SSE cannot carry; it uses a single WebSocket endpoint (`/api/terminal`). Localhost-only, like everything else.
2. **Model router (local-first interop)** — judgment tasks (currently: context-item summarization) are routable to a local Ollama model or the `claude` CLI via config (`models.summarize`). Deterministic behavior is always the fallback; a model is never on the critical path, and every invocation is logged to `logs/model-invocations.jsonl` (art. 8–9). Implementation stays with Claude Code (art. 11).
3. **Wiki vault adapter** — alongside the plain filesystem adapter there is a `wiki` adapter for Karpathy-model vaults (`raw/` + `wiki/`, per evidence base F4). Reads are scoped to `wiki/`; `ck compile` performs a deterministic Ingest→Pull→Merge→Schema cycle: managed page section, `wiki/index.md` entry, `wiki/log.md` append.
4. **Skill import** — `ck skills import <git-url>` clones upstream repos under `~/.cmdki/upstreams/` and copies every `SKILL.md` directory into the canonical skills root, stamped with provenance frontmatter (`upstream`, `upstreamPath`). `ck skills outdated` / `update` track drift. Git-based and local — still not a marketplace.

*Downstream: [`02-implementation-plan.md`](02-implementation-plan.md) builds this in milestones. Upstream: [`03-constitution.md`](03-constitution.md) constrains every choice here. Every major component here maps to a hypothesis in [`04-experiments.md`](04-experiments.md) — build the instrumentation.*
