# 03 — Constitution

> **This document answers: what are the non-negotiable engineering principles?** These are the invariants every implementation decision must satisfy. When code, a milestone, or a clever shortcut conflicts with an article here, the article wins — or the article is amended deliberately, in this file, with reasoning. Nothing overrides it silently.
>
> Read this before writing code. It exists so any implementer — human or Fable — makes good decisions without rediscovering the project's intent.

---

## The core articles

### Article 1 — Local-first
All functionality works on the user's machine with **no cloud dependency**. No feature may require a remote service to function. Network access is opt-in, per-feature, and never on the critical path.

*Implication:* no SaaS backend, no telemetry-by-default, no "sign in to continue."

---

### Article 2 — Markdown is canonical
Wherever a human might read, edit, or own a piece of data, it is stored as **markdown** (or plain text). Markdown + git + the Obsidian vault are the source of truth.

*Implication:* human-authored knowledge is never trapped in a database. If a format choice is between "markdown" and "convenient binary," markdown wins unless there's a measured reason otherwise.

---

### Article 3 — No proprietary databases
No proprietary or opaque datastore holds anything authoritative. **SQLite is permitted, but only as a rebuildable index/cache** — never a source of truth. If the index is deleted, `ck reindex` fully reconstructs it from git + vault.

*Implication:* nothing the user cares about exists *only* in SQLite. (SQLite is the most open, durable single-file format there is; this article forbids lock-in, not SQLite.)

---

### Article 4 — Derived data is disposable
Every derived artifact — indexes, summaries, health snapshots, context packages, graphs — **must be regenerable from source** (git + vault). If something cannot be rebuilt, it is misfiled and must move to git or the vault.

*Implication:* deleting the entire cache is always safe. Reproducibility is structural, not aspirational.

---

### Article 5 — Every feature exposes both a CLI and an API
No capability is UI-only or CLI-only. Each feature is implemented **once in the shared core** and surfaced through both the CLI and the local API.

*Implication:* the web UI and CLI are interchangeable clients. This is enforced by architecture (three thin front-ends over one core), not by discipline alone.

---

### Article 6 — The web UI is optional; the CLI is not
The system must be **fully operable from the terminal**. The web application is a visibility and orchestration layer that can be absent without loss of capability.

*Implication:* if a workflow can only be done by clicking, it's a bug. Ship the CLI path first.

---

### Article 7 — Everything is scriptable
Every operation is invocable non-interactively, composable in pipelines, and usable from scripts and hooks. Output is machine-readable (JSON) where a machine might consume it.

*Implication:* Unix-composable small commands over one monolith. Automation is a first-class use case.

---

### Article 8 — Every operation is reproducible
The same inputs produce the same outputs. Operations are deterministic wherever they can be, and where a model is involved, the invocation and its inputs are logged so the result can be understood and re-derived.

*Implication:* no hidden state, no unrepeatable magic. Auditability follows from reproducibility.

---

### Article 9 — Deterministic software over AI
A model is invoked **only where judgment is genuinely required** — merge decisions, ADR-violation inference, relevance summarization. Detection, indexing, diffing, staleness, TODO extraction, graph traversal, and search are plain, deterministic software.

*Implication:* AI is a component, not the architecture. Reaching for a model where a diff would do is a design smell.

---

### Article 10 — Plugins communicate through typed interfaces
All extension happens through **typed contracts**. No plugin reaches into internals or communicates through ad-hoc side channels.

*Implication:* the plugin SDK is the boundary; the core's internals are free to change behind it.

---

### Article 11 — Claude Code remains the implementation engine
The companion orchestrates, assembles, indexes, and observes. It **does not implement software.** Planning, coding, debugging, refactoring, and testing belong to Claude Code.

*Implication:* the companion's job is to make Claude Code more effective, not to become a second coding agent.

---

### Article 12 — The companion never edits code directly
The companion **never modifies source code without invoking Claude Code.** It may generate its own artifacts (indexes, reports, context packages, draft ADRs for human approval), but changes to a project's code always route through Claude Code.

*Implication:* there is exactly one thing that writes code, and it is the engine the user already trusts.

---

## Supporting articles (research-derived)

### Article 13 — Integrate, don't reinvent
Transport, storage, and persistence use existing, mature OSS (Obsidian MCP plugins, MCP reference servers, memory backends). The companion owns **policy, assembly, and curation** — the parts nothing else solves. Rebuilding a solved layer is prohibited without a documented reason.

*Evidence:* the Obsidian↔Claude Code transport, persistent-memory backends, and native two-tier memory are all mature/solved (see evidence base).

---

### Article 14 — Extend native memory; never duplicate it
The Context Engine layers **on top of** Claude Code's native `CLAUDE.md` + auto-memory. It feeds and prunes them; it does not create a parallel memory system.

*Implication:* one source of truth for memory. Two would drift.

---

### Article 15 — Project intelligence augments; it never gates
Automated architecture/ADR/health verdicts are **advisory**, scoped to **code-inferable** decisions, and always subject to human review. Deployment, infrastructure, and organizational decisions are explicitly flagged as out-of-scope for automated verdicts — never guessed.

*Evidence:* LLM ADR-violation detection reaches ~0.91 accuracy on code-inferable decisions but collapses (F1 ~0.71) on decisions the code cannot reveal. **Awareness, not enforcement.**

---

### Article 16 — The context window is a budget
Every context package is **inspectable, provenance-tagged, and token-estimated before use.** Context is never assembled invisibly. The developer sees what will be sent and why, and remains in control.

*Implication:* "context becomes inspectable instead of magical" is an invariant, not a nice-to-have.

---

## Amending this document

These articles are stable but not frozen. To change one: edit it **here**, state the reasoning inline, and update any downstream document it invalidates. An article is never overridden in code or in conversation — only in this file, deliberately.

---

*Upstream: [`00-vision.md`](00-vision.md) (the intent these articles protect). Governs: [`01-architecture.md`](01-architecture.md) and [`02-implementation-plan.md`](02-implementation-plan.md). Tested against reality by [`04-experiments.md`](04-experiments.md). Evidence: [`research/evidence-base.md`](research/evidence-base.md).*
