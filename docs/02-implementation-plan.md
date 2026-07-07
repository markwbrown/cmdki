# 02 — Implementation Plan

> **This document answers: what do we build, in what order, and how do we know each step is done?** It is the backlog Fable (and any implementer) executes against. Each milestone has a scope and a single, demonstrable **deliverable** — the acceptance test for that milestone.
>
> Constrained by [`03-constitution.md`](03-constitution.md): every milestone that adds a feature must ship it as **both a CLI command and an API endpoint**, backed by the shared core. The web UI is added where it earns its place, never as the only surface.

---

## Sequencing principle

Build the **foundation and the source-of-truth reads first**, then the assembly and intelligence layers, then orchestration and polish. The highest-value, highest-risk component (the Context Engine) lands only after the Indexer and integrations that feed it exist. Every milestone leaves the system in a usable, demoable state.

```
Phase A — Foundation        M1  Bootstrap
                            M2  Project Registry
                            M3  Repository Indexer
Phase B — Surfaces          M4  Local API + Web Shell
                            M5  Obsidian Integration
Phase C — The core value    M6  Skill Manager
                            M7  Context Engine        ← the killer feature
                            M8  Project Health / Intelligence
Phase D — Orchestration     M9  Workflow Engine + Claude Code launcher
                            M10 Plugin System
                            M11 Session History
Phase E — Ship              M12 Hardening & Packaging (v1.0)
```

---

## Phase A — Foundation

### Milestone 1 — Bootstrap
- Monorepo (`packages/core`, `cli`, `api`, `web`, `plugin-sdk`) with workspaces.
- Core library skeleton; typed models scaffold.
- SQLite index initialized (rebuildable cache, per architecture).
- Configuration system (local config file, no cloud).
- `ck` CLI harness (command routing, help, version).
- Auth: **none** (localhost, single user).

**Deliverable:** `ck --version` and `ck config` work; an empty SQLite index initializes and rebuilds cleanly.

---

### Milestone 2 — Project Registry
- Project model (path, name, remote, config, vault links).
- Register / list / remove / show projects.
- Persistence in the SQLite index; project config in markdown/JSON in-repo where appropriate.

**Deliverable:** Register multiple repositories; `ck projects list` returns them; state survives restart and survives an index rebuild.

---

### Milestone 3 — Repository Indexer
- Scan a registered repo's file tree.
- Parse markdown; build the document/link graph.
- Detect `CLAUDE.md`, ADRs (`docs/adr/`), specs, changelogs.
- Full-text index (SQLite FTS5).
- Emit `repo.indexed` on the event bus.

**Deliverable:** A **repository summary** (CLI text + JSON via API): file/doc counts, detected CLAUDE.md/ADRs/specs, and a searchable index. `ck index <project>` and `GET /projects/:id/summary`.

---

## Phase B — Surfaces

### Milestone 4 — Local API + Web Shell
- Local HTTP server (Fastify/Hono) over the core; SSE channel.
- React + Tailwind + Vite SPA scaffold, served by the API.
- **Dashboard v0:** registered projects + their summaries, live via SSE.

**Deliverable:** `ck serve` opens a localhost dashboard listing projects and their repository summaries, updating live when a repo is re-indexed.

---

### Milestone 5 — Obsidian Integration
- Adapter over an existing in-vault MCP plugin, behind a **thin swappable interface**.
- Link a project to vault notes; read related notes via the backlink graph.
- Surface related Obsidian notes in the project view.

**Deliverable:** A project view (CLI + UI) shows the Obsidian notes related to that repo; swapping the underlying plugin is a config change, not a code change.

---

## Phase C — The core value

### Milestone 6 — Skill Manager
- Skill model: metadata, docs, examples, tests, dependencies, version, tags, activation rules.
- Canonical `.skills/` source of truth; **symlink distribution** to `.claude/skills/` and `~/.claude/skills/`.
- CRUD, search, import/export, repository/organization assignment.
- `ck skills test` (run a skill's example assertions); `ck skills outdated` (git-diff vs upstream).

**Deliverable:** Full CRUD over skills from CLI and UI; author a skill once and have it appear (via symlink) for every agent; search and assign skills to repos.

---

### Milestone 7 — Context Engine  *(the killer feature)*
- Tiered assembly on top of native Claude Code memory (feed/prune, never replace).
- Inputs: git working set, repo summary, CLAUDE.md, ADRs/specs, related vault notes, applicable skills, recent decisions, roadmap.
- **Provenance** ("why selected") + **token estimation** per item.
- **Context Explorer UI:** view the package, pin/remove/add items, preview token usage.
- **Instrumentation:** log every assembled package so its value can be measured (the one unproven assumption).

**Deliverable:** `ck context <project>` produces an inspectable, provenance-tagged, token-estimated context package; the Context Explorer lets the user adjust it before it's sent to Claude Code. Assembly is logged for later measurement.

---

### Milestone 8 — Project Health / Intelligence
- **Deterministic detection:** stale docs (mtime/content-hash vs referenced code), orphaned docs, TODO extraction/accumulation, documentation coverage, dependency changes, spec drift.
- **AI, code-scoped + advisory:** ADR-violation inference on code-inferable decisions only; deployment/org decisions explicitly labeled out-of-scope.
- Health score + Health Dashboard (awareness, not enforcement).

**Deliverable:** `ck health <project>` and a Health Dashboard showing drift/staleness/coverage signals; ADR checks flag code-inferable violations and clearly mark what they cannot assess. **No gate blocks anything** — signals only.

---

## Phase D — Orchestration

### Milestone 9 — Workflow Engine + Claude Code launcher
- Declarative, resumable, scriptable workflows chaining the engines.
- Claude Code launcher (opens Claude Code with the approved context package).
- Decision capture via `PostToolUse` hook → **git trailers (Lore)**.
- `ck compile` — Ingest→Pull→Merge→Schema new knowledge into the vault.

**Deliverable:** Run a single workflow — *init → index → health → assemble context → launch Claude Code → capture decisions → compile to vault* — end to end from one command, with the user approving at each control point.

---

### Milestone 10 — Plugin System
- Typed plugin interfaces (engines, adapters, health checks, workflow steps, UI panels).
- Plugin loading/registration; a documented sample plugin.

**Deliverable:** A third-party sample plugin registers a new health check and a workflow step through typed interfaces, with no changes to core.

---

### Milestone 11 — Session History
- Capture Claude Code sessions: prompts, summaries, outcomes, commits, generated files, follow-ups.
- Session timeline per project; continuity across sessions.

**Deliverable:** A session timeline (CLI + UI) showing prior sessions and their outcomes, giving continuity across restarts.

---

## Phase E — Ship

### Milestone 12 — Hardening & Packaging (v1.0)
- `ck doctor` (environment/integration diagnostics).
- Optional **Tauri v2 desktop shell** wrapping the SPA (only if it earns its place).
- Docs, install path, config migration.
- Instrumentation review: is the Context Engine measurably earning its keep?

**Deliverable:** An installable v1.0 delivering the MVP set from the vision — local web app, project dashboard, repository registry, Claude Code launcher, skill manager, context explorer, health dashboard, Obsidian integration, repository indexing, drift detection, session history, workflow automation, CLI companion, and plugin architecture.

---

## Definition of done (applies to every milestone)

1. Feature is reachable from **both CLI and API**, backed by the shared core.
2. Any derived data it produces is **rebuildable** from git + vault (`ck reindex` recovers it).
3. It does not violate any invariant in [`03-constitution.md`](03-constitution.md).
4. The deliverable is demonstrable in one command.
5. It never edits code without invoking Claude Code, and never gates or deploys.

---

## v0.2 backlog (from the Agentic-OS video gap analysis)

Source: [`research/agentic-os-videos-gap-analysis.md`](research/agentic-os-videos-gap-analysis.md) — 36 ideas assessed, most already covered or rejected; these survived the skeptic filter. The two "now" items (dashboard workflow buttons/API, `ck skills adopt`) shipped immediately.

**Next**
- **State/roadmap files as project memory** — indexer detects `STATE.md`/`docs/roadmap.md` as first-class kinds; deterministic session-fact appends at `SessionLog.end` (append facts, never rewrite prose); `ck state` + API.
- **Pause/resume handoffs** — `<repo>/.cmdki/handoffs/` store + `ck launch --resume` injecting the newest handoff as a core-tier context item; the handoff itself is written by a `/pause` skill (art. 11 split).
- **Declarative user-defined workflows** — a `workflows` map in config composing registered steps; prerequisite for generic automation.
- **`ck skills discover`** — deterministic mining of `~/.claude/projects/**/*.jsonl` transcripts for recurring task shapes with no matching skill (advisory, art. 9/15).
- **`ck run` headless skill execution** — `claude -p` behind a session-recorded, dashboard-invocable runner; CLI first.

**Later**
- Config API + optional bearer token (art. 5 symmetry; hardening step from the architecture doc).
- Per-folder `index.md` generation in the wiki vault (managed markers, regenerable).
- Persist `WorkflowRunResult` to `logs/workflow-runs.jsonl`.
- `ck usage` token/cost observability — shell out to ccusage (art. 13), display-only.
- Plugin SDK: honor the documented-but-unbuilt "UI panels" contract.

---

*Upstream: [`00-vision.md`](00-vision.md) (why) · [`01-architecture.md`](01-architecture.md) (how) · [`03-constitution.md`](03-constitution.md) (the rules) · [`04-experiments.md`](04-experiments.md) (the hypotheses each milestone tests) · [`research/evidence-base.md`](research/evidence-base.md) (the evidence).*

> **Note:** the milestones below are what we intend to build, but their value is hypothesis-driven — see [`04-experiments.md`](04-experiments.md). M3/M7/M8 in particular carry the instrumentation that tests H1 (auto-state), H2 (context assembly), and H3 (project intelligence). A refuted hypothesis reshapes this plan.
