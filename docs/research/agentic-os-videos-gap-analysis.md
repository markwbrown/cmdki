# Agentic-OS Videos — Gap Analysis

> Sources: [The 3-Step System to Build an Agentic OS in 2026 (Charlie Automates)](https://www.youtube.com/watch?v=01mYICuCI_Q) · [The Agentic OS Setup That Will 10x Claude Code (Chase AI)](https://www.youtube.com/watch?v=HRw-vP0j8OM)
> Method: transcripts (yt-dlp auto-subs) → 52 ideas extracted → 47 after dedup → 36 assessed against the codebase → adversarial skeptic filter. Generated 2026-07-04.


Scope: 36 ideas from the video series, assessed against the cmdki codebase, constitution (docs/03-constitution.md), and Mark's existing environment. Verdict: 15 already covered, 11 worth incorporating (2 now, 5 next, 4 later), 13 rejected, 8 out of scope by design.

---

## 1. What the videos propose that cmdki already does

- **Vault as the agent's brain/memory** — cmdki's core storage model: configured vault adapters (`ck config set vault.adapter/path`), context engine reads via `vault.ts`, `ck compile` writes deterministically into `wiki/` (Constitution Articles 2–4, Amendment 3).
- **Seed: ideation interview → planning doc** — a slash-command skill; the skill engine authors/versions/distributes exactly this (`ck skills create`/`import`), and spec-writer + deep-research-to-execution already cover the content.
- **PAUL build cycle (Plan→Apply→Unify→Loop)** — a skill set installable verbatim via `ck skills import <git-url>`; the plan/apply loop is native plan mode plus the milestone-doc pattern cmdki's own docs/02 already uses.
- **Custom /statusline + pause-before-compact** — native Claude Code configuration; cmdki's own contribution (token-estimated, inspectable context packages, Article 16) already exists.
- **Install frameworks as global skills** — `ck skills import` + `sync` symlinks to `~/.claude/skills/` with provenance frontmatter and drift tracking (`outdated`/`update`) — strictly safer than the video's paste-and-trust method.
- **CLAUDE.md rule + design skill for frontend** — native memory + the Skill Engine; Article 11–12 already guarantee all code work routes through Claude Code. Only the skill *content* is missing, one `ck skills import` away.
- **Defer UI polish to a later phase** — process advice cmdki's implementation plan already codifies (hardening/polish is Phase E; web UI "where it earns its place").
- **Delegate architecture decisions to Claude** — `ck context`/`ck launch` pose design questions with provenance-tagged decision history attached; Article 11 makes this by-design.
- **Screenshot/paste error loop** — ordinary interactive usage; the dashboard's PTY Terminal tab hosts it today, and learnings persist via decision trailers (`decisions.ts`).
- **Voice dictation to brief the agent** — OS-level input method (Wispr Flow etc.) that already works in every text box, including the embedded terminal; absorbing it would violate Article 13.
- **Treat Claude like an assistant with checklists** — literally the definition of a skill; the personal library (project-bootstrap, spec-writer, …) is this pattern in practice.
- **File structure as token efficiency** — Article 16 restated; cmdki measures tokens per context item, routes oversized items to local summarization, and retrieves via deterministic FTS5 instead of agent folder-wandering.
- **CLAUDE.md in the vault documenting structure** — already true twice: the second-brain vault's authoritative CLAUDE.md, and WikiVaultAdapter codifying the same conventions in code (`vault.ts:149-245`).
- **90% effort on skills/loops + memory, not UI** — Articles 5–6 as load-bearing architecture: CLI-first, web UI optional, three thin clients over one core.
- **Break usage into domains, enumerate tasks** — a human audit exercise; `ck skills create -t <tags>` + `assign` provide every mechanism its output needs.

---

## 2. Worth incorporating

### Now

**Dashboard workflow buttons (close the Article 5 gap)** — effort M
- *What:* Expose the WorkflowEngine over the API and render one button per registered workflow in the dashboard.
- *Why kept:* Verified defect independent of the video: `ck up` exists in the CLI (`ck.ts:386-397`) but there is no `/api/workflows` route — an existing Article 5 violation. The three current dashboard buttons are hard-coded.
- *Sketch:* (1) `GET /api/workflows` + `POST /api/projects/:id/workflows/:name` in packages/api, calling the same WorkflowEngine the CLI uses. (2) Workflows panel in the web UI, one button per registered workflow, streaming per-step results over the existing SSE bus. Agentic buttons that would edit code resolve to `ck launch <project> -t <preset>` so Claude Code stays the actor (Art. 11–12).

**Adopt vendor/foreign skills into the registry** — effort S
- *What:* `ck skills adopt` + an "unmanaged" section in `ck skills list` for skills dropped directly into `~/.claude/skills/` by other tools (or by hand).
- *Why kept:* `ck skills list` currently lies — anything not in cmdki's canonical root is invisible to list/search/assign/health, so cmdki's picture of what the agent can see is incomplete.
- *Sketch:* Deterministically scan `~/.claude/skills` and per-repo `.claude/skills` for real directories that are not cmdki symlinks; list with `source=external`; `adopt <name>` copies into the canonical root with `origin: external` provenance. Read-only detection, explicit opt-in (Art. 15). Expose via CLI and `/api/skills`.

### Next

**Unification system: roadmap/state files as project memory** — effort M
- *What:* Recognize `docs/roadmap.md` / `STATE.md` as first-class doc kinds; deterministically append session facts at session end.
- *Why kept:* Directly attacks the lost-continuity problem with a markdown-canonical artifact cmdki genuinely lacks; the deterministic parts (commits, phase checkbox counts) satisfy Article 9.
- *Sketch:* (1) Indexer detects state/roadmap docs alongside ADRs/specs; include in `ck summary` and the context tier. (2) A deterministic "unify" step at `SessionLog.end` appends session facts (commits, task, duration) — never rewrites prose; prose updates route to Claude Code via launch prompt. (3) `ck state <project>` + `GET /api/projects/:id/state`. Scope discipline: cmdki appends facts, never rewrites.

**Pause/resume handoff documents** — effort M
- *What:* A handoff store for in-flight conversational state, written by a skill at pause time, injected by `ck launch --resume`.
- *Why kept:* Real gap: `ck launch` rebuilds context from committed state only, so uncommitted reasoning dies at `/clear`; native `--resume` drags rotted context back. Clean Article 11 split: skill writes, cmdki stores/injects.
- *Sketch:* `ck handoff list/show/archive` over markdown in `<repo>/.cmdki/handoffs/`; `ck launch --resume` prepends the newest unconsumed handoff as a core-tier context item with provenance `handoff`, then archives it. Pair with a small `/pause` skill — cmdki never generates the handoff itself. `/api/handoffs` per Art. 5.

**Declarative user-defined workflows** — effort M
- *What:* Let users define named workflows in config (composing registered steps) instead of only via plugin code.
- *Why kept:* Workflows are currently code-registered only; this is the prerequisite for generic dashboard buttons and any future automation. The `ck skills suggest` half of the original idea is dropped — sessions.jsonl is too sparse a corpus (superseded by transcript mining below).
- *Sketch:* A `workflows` map in `~/.cmdki/config.json` composing registered steps; `ck workflows` CLI + matching API route per Art. 5.

**Mine Claude Code transcripts for skill candidates** — effort M
- *What:* `ck skills discover` — deterministic parsing of `~/.claude/projects/**/*.jsonl` to surface recurring task shapes with no matching skill.
- *Why kept:* Strongest of the three overlapping mining ideas: uses the real data source (verified nothing in cmdki reads native transcripts), detection is deterministic and advisory (Art. 9/15), and it grounds skill creation in measured frequency — the measure-don't-assume ethos. Subsumes the weaker suggest/audit variants.
- *Sketch:* Parse user prompts and tool-call sequences, cluster via n-gram/command-sequence frequency (plain code), cross-reference the skills registry to exclude covered tasks, output a task/expected-output/proposed-skill table with a `--json` twin. Final naming may route through the model router with invocation logging.

**Headless skill runs (`claude -p`) behind `ck run`** — effort M
- *What:* Fire-and-forget "run this skill/prompt headless against this project," recorded as a session, invocable from the dashboard.
- *Why kept:* The most valuable orchestration primitive in the whole set — composes SkillEngine, sessions log, and dashboard; constitution-clean (headless claude IS Claude Code, Art. 11/12; Art. 7 argues for it). It's what makes agentic buttons and any future runner real. "Next" not "now" because headless permission handling and output capture are more than a spawn call.
- *Sketch:* `ck run <project> --skill <name> [-t task]` spawning `claude -p` with `--output-format stream-json` in the project path; record a SessionRecord with captured output path; emit progress on the event bus. Then `POST /api/projects/:id/run` with SSE, then per-assigned-skill Run buttons in Project.tsx. CLI ships first (Art. 6).

### Later

**Config API + optional bearer token** — effort M
- *What:* `GET/PUT /api/config` + a Settings view; optional static-token gate on the API and terminal WebSocket.
- *Why kept:* Scoped-down only: config exists in core+CLI but not the API (verified Article 5 asymmetry), and the bearer token is the architecture's own planned hardening step. Defer until the server leaves localhost; skip login/session flows entirely.
- *Sketch:* Routes backed by existing `config.ts` (secrets stay in plain JSON, never SQLite); `ck config set server.token <t>` enables Hono middleware on `/api/*` and `/api/terminal`, off by default.

**Per-folder index.md generation in the vault** — effort S
- *What:* `ck compile` regenerates a managed `<!-- cmdki:begin/end -->` section in an index.md per `wiki/` subdirectory.
- *Why kept:* cmdki's own retrieval needs no maps (FTS5), but Claude Code browsing the vault interactively degrades to ls+grep in large subfolders. Small deterministic extension of the compile step that already maintains the root index. Nice-to-have until the vault gets big.
- *Sketch:* List each file with title + first-line hook from frontmatter/excerpt (Art. 4: regenerable). Optional health advisory for folders exceeding N files without an index.

**Persist workflow run results** — effort S (reduced from M)
- *What:* Write `WorkflowRunResult` to `logs/workflow-runs.jsonl`.
- *Why kept:* Step 1 only — run results are currently computed and discarded; persisting them is trivial and serves measure-don't-assume. The Activity wiki page is dropped: run telemetry belongs in logs, not the knowledge graph, and its intended consumer (the self-improvement loop) was refuted.
- *Sketch:* Same append-only pattern as SessionLog.

**Token burn / 5-hour window observability** — effort M (reduced by Art. 13)
- *What:* `ck usage [--json]` + `GET /api/usage` + a dashboard panel showing per-project/per-day tokens, cost, and 5h-window burn.
- *Why kept:* Real observability fit for a dashboard whose job is visibility. But Article 13 cuts the build: shell out to ccusage (mature OSS that already parses the transcripts) rather than writing a UsageEngine parser. Native `/usage` now covers part of the claim, lowering urgency. Display only, never a gate (Art. 15).

---

## 3. Rejected, and why

- **Graphify (auto-graph the codebase)** — the graph already exists in the SQLite links table with its one proven consumer (health); a viz has no demonstrated user and Obsidian already renders the vault graph.
- **Goal command (run autonomously to a goal)** — the autonomous-agent platform the vision explicitly declines to be; prototype as a pure skill after `ck run` exists, if ever.
- **Built-in UAT checkpoints** — an await-approval step with no consumer; sign-off already works as a manual Decision git trailer.
- **Dedicated apps folder for graduated projects** — `mkdir && git init && ck projects add` is shell-alias territory; product surface to save two commands fails the senior-engineer test.
- **Build skills locally, port to VPS agent** — "publish" is `git init && git push`; needs a documentation paragraph, not a command, and the VPS destination is out of scope anyway.
- **Workflow audit before creating skills** — two-thirds prompting advice, one-third a duplicate of transcript mining with a weaker data source; keep the one grounded in rich data.
- **Convert a validated session into a skill** — native `/resume` + "turn what we did into a skill" + the importable skill-creator covers it; the window needing cmdki plumbing is too narrow for a command spanning three engines.
- **Stream-of-consciousness intake interview** — 80% elicitation prompting, zero core changes; author the prompt the day it's wanted.
- **Promote skills into scheduled automations** — Article 7 already makes every ck command cron-able; wrapping crontab adds surface without capability. The useful half (declarative workflows) is kept above.
- **Loop engineering / self-improvement loops** — hypest item in the set: L effort, gated on the refuted scheduler, no evidence it beats "ask Claude to improve the skill when it annoys you." The solid fragment (run persistence) is kept above.
- **Karpathy raw/wiki/outputs structure** — two-thirds shipped; the wiki adapter already ignores an `outputs/` sibling, and the actual vault has none. One-line doc convention.
- **Custom web-app dashboard wrapping Claude Code + vault** — the dashboard is shipped; what remains is a plugin panel API with zero concrete consumers — speculative generality, and the motivating metrics (YouTube subs) are outside the vision.
- **Obsidian-plugin command center** — a second UI to maintain for a dashboard one browser tab away; the architecture already rejected even a Tauri shell on the same grounds.

---

## 4. Out of scope by design

These conflict with the constitution or the vision's explicit non-goals. Adopting any of them means amending Article 1 or the vision doc — i.e., a different project.

- **Three-layer "Agentic OS" (Brain/Build/Ship)** — Brain and Build are already cmdki's shape (vault adapters, workflow/context engines around Claude Code). The differentiator is the Ship layer: deploying the dashboard to Railway as a customer-facing app — a different product category, not a developer companion.
- **Hermes: always-on VPS agent** — a remote execution backend on the critical path is the direct negation of Article 1 (local-first) and collides with Articles 11–12 (Claude Code is the sole implementation engine). The legitimate kernel — model-agnosticism — already exists constitution-compatibly in the model router (Amendment 2, `models.summarize`).
- **Live social/business metrics panels** — vision-domain block, not law: nothing in registry/indexer/health/context would consume YouTube/CRM data. If ever wanted, the vehicle is a third-party plugin — which exposes a real documented-but-unbuilt gap: the plugin SDK promises "UI panels" but only ships `registerHealthCheck`/`registerWorkflowStep`. That contract is a legitimate M-effort change; the metrics panel itself stays out of core.
- **Claude-in-Chrome for setup/config** — exists as a mature external layer Claude Code drives directly; wrapping it violates Article 13 and Article 12's single-actor principle, and its purpose (configuring cloud deployments) is outside the local-first remit.
- **GitHub + Railway auto-deploy on push** — "autonomous deployment or any action that ships to production" is an explicit vision non-goal. `gh`/`railway` run fine inside a launched session or the dashboard PTY today; cmdki will not own the pipeline.
- **Remote MCP over the knowledge graph** — the pitched form (Railway-hosted MCP feeding a VPS agent from a phone) puts a cloud service on the critical path, forbidden outright by Article 1. The salvageable kernel is the architecture's already-deferred *local* MCP server (`ck mcp` over stdio exposing search/summary/context/decisions) — a different feature (~S/M) from what the video sells.
- **Ship beyond your terminal: mobile, white-label, non-technical distribution** — inverts Articles 1 and 6 (localhost-only API, CLI mandatory, web UI optional) and the single-user identity. The sanctioned way work leaves the machine is skill distribution over git (`ck skills import/sync/outdated/update`).
- **Fully local voice model for spoken I/O** — no article violated (local STT/TTS would pass Arts. 1 and 13), but "voice-first UX" is an explicit vision non-goal, and the use case targets a personal-assistant OS, not a developer already at a terminal.

---

*Bottom line: of 36 ideas, the videos contribute 2 immediate fixes (both of which are really cmdki's own Article 5 debts), 5 solid next-quarter features (handoffs, state files, transcript mining, declarative workflows, headless runs), and 4 deferrable conveniences. Everything else is either already shipped — usually in a more rigorous form — or belongs to a product cmdki has constitutionally decided not to be.*