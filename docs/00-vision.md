# 00 — Vision

> **This document answers: why does this exist, who is it for, what does it solve, and what are the non-negotiable intentions?**
>
> It should almost never change. Architecture and implementation flow downstream from it. When a decision elsewhere contradicts this document, this document wins.

---

## The one-line answer

Build a **local-first developer operating environment** for Claude Code, consisting of:

- a **lightweight local web application** for visibility, management, and orchestration,
- a **CLI** for automation and scripting,
- **Obsidian** as the canonical knowledge graph,
- and **Claude Code** as the implementation engine.

The product is **not another AI coding assistant.** It is the layer that manages project intelligence, context, reusable skills, knowledge, and workflows *around* Claude Code.

---

## Primary user

> **Senior software engineers who already use Claude Code as their primary development environment and want a persistent, local-first system for managing project knowledge, reusable skills, context, and workflows across multiple repositories.**

This single sentence governs dozens of downstream decisions:

- It justifies a **local web app instead of a SaaS product** — the user runs their own machine and distrusts cloud lock-in.
- It **assumes Git, Obsidian, and Claude Code are already in the workflow** — we integrate with them, we don't teach them.
- It lets us **optimize for power and transparency over onboarding simplicity** — the user is an expert; hand-holding is friction, not a feature.
- It means **multi-repository is the default case**, not an edge case.

We are not building for beginners, teams-first collaboration, or non-technical users. If a feature only makes sense for those audiences, it is out of scope.

---

## Why this exists

The initial instinct when building around Claude Code is to create another IDE, agent framework, or autonomous coding system. **Those problems are already largely solved:**

- Claude Code is already an exceptional implementation engine.
- Obsidian already provides an excellent long-term knowledge base.
- MCP already solves interoperability.

The real, unsolved cost of professional AI-assisted development is not *writing code* — Claude Code writes code. The compounding cost is everything Claude should **not have to rediscover every session**:

- how the system is architected and *why*,
- which decisions were made and which were rejected,
- documentation silently drifting away from reality,
- reusable skills trapped in one repo when they'd help in five,
- context painstakingly reassembled by hand at the start of every task.

This is **context rot**, and it compounds over years. Every existing tool solves *storage*. Almost nothing solves **curation, assembly, and continuity**.

The opportunity is the **developer operating environment** that sits above Claude Code and manages everything Claude should not have to rediscover.

---

## The problems it solves

1. **Context reconstruction** — assembling the right architecture docs, specs, ADRs, skills, and notes at the start of every task, by hand.
2. **Knowledge fragmentation** — engineering knowledge scattered across repos, commit messages, and memory, never compiled once into a durable graph.
3. **Skill sprawl** — reusable procedures copied and diverging across projects instead of authored once and shared.
4. **Silent drift** — documentation, specs, and architecture decisions falling out of sync with the code, undetected.
5. **Lost continuity** — no persistent thread across Claude Code sessions: what was done, what was decided, what's next.
6. **Invisible context** — no way to *see* what will be sent to the model before it's sent, or *why* each piece was selected.

---

## What it is / what it is not

**It is:**

- A persistent layer that connects Claude Code, Obsidian, and Git.
- "Mission Control" / operational console for AI-assisted development — closer in spirit to GitHub Desktop or Linear than to an agent framework.
- A tool that makes context **inspectable instead of magical**.
- Local-first, markdown-first, scriptable, and reproducible.

**It is not:**

- Another AI coding assistant, IDE, or autonomous agent platform.
- A place where development happens — **development stays inside Claude Code.**
- A cloud/SaaS product.
- A replacement for Obsidian, Git, or Claude Code — it **amplifies** them.

---

## Guiding principles

The product optimizes for, in priority order:

- **Local-first** — no cloud dependency, ever.
- **Markdown-first** — human-readable, durable, owned by the user.
- **Deterministic over AI** — use a model only where judgment is genuinely required; everything else is plain software.
- **Transparency** — every derived artifact (context, health, indexes) is inspectable and explains itself.
- **Composability** — small, scriptable pieces over one monolith.
- **Reproducibility** — every derived thing can be rebuilt from source (git + vault).
- **Auditability** — nothing happens invisibly.
- **Extensibility** — third parties extend it through typed interfaces.

These are elaborated as enforceable invariants in [`03-constitution.md`](03-constitution.md).

---

## Explicitly out of scope

- Autonomous code editing (the companion **never edits code without invoking Claude Code**).
- Autonomous deployment or any action that ships to production.
- Autonomous architecture-compliance *gates* — project intelligence is advisory, never enforcing (see evidence base: LLM accuracy collapses on deployment/organizational decisions).
- A hosted skill marketplace, cloud sync, or multi-tenant collaboration.
- Reimplementing MCP transports, Obsidian bridges, or memory backends that already exist as mature OSS — we **integrate** these.
- Native mobile, voice-first UX, or non-technical onboarding.

---

## The long-term picture

The finished product should feel less like another AI tool and more like a true **operating environment for software engineering**:

- **Claude Code** remains the engineer.
- **Obsidian** remains the knowledge base.
- **Git** remains the source of truth.
- **The companion** becomes the persistent layer that connects them — managing projects, context, skills, memory, automation, and observability through a polished local web application backed by a powerful CLI.

Rather than replacing existing tools, it amplifies them — so the developer spends less time reconstructing context and more time building software.

---

*Downstream: [`01-architecture.md`](01-architecture.md) — how it's structured · [`02-implementation-plan.md`](02-implementation-plan.md) — the milestones · [`03-constitution.md`](03-constitution.md) — the invariants · [`04-experiments.md`](04-experiments.md) — the hypotheses we're validating · [`research/evidence-base.md`](research/evidence-base.md) — the research this rests on.*
