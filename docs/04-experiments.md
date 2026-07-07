# 04 — Experiments

> **This document answers: what do we actually believe, and how would we know if we're wrong?**
>
> It reframes the project. The other documents describe *what* we intend to build; this one admits that the value of those things is **uncertain**, states each uncertainty as a falsifiable hypothesis, and defines how we'd measure it. The mindset shift is deliberate:
>
> **We are not implementing a predetermined architecture. We are systematically validating product hypotheses.**
>
> This gives the implementer (human or Fable) explicit permission — and instruction — to **build instrumentation and gather evidence instead of baking in assumptions.** A hypothesis that gets refuted kills or reshapes its feature. That is the point, not a failure.

---

## How we run experiments

1. **Baseline first.** Before building the thing, capture the current cost it's meant to reduce (time-to-resume, context requests per session, skills reused per month). Without a baseline, "better" is unmeasurable.
2. **Instrument, then ship.** Every feature tied to a hypothesis ships with the measurement built in. If it can't be measured, it isn't done (this is why the Context Engine logs every package — see M7).
3. **Review at the milestone.** Each hypothesis is attached to the milestone that first tests it. At that milestone we look at the evidence and set a status.
4. **Let evidence win.** A refuted hypothesis reshapes the roadmap. Fable is authorized to *not build*, or to rip out, a feature whose hypothesis fails.

**Status legend:** `Unknown` (not yet tested) · `Supported` (evidence for) · `Refuted` (evidence against) · `Inconclusive` (measured, no signal).

---

# Core Product Hypotheses

## H1 — Automatic project-state maintenance *(flagship)*

**Project state can be maintained automatically over months, without the developer having to curate it.**

Specifically, the system keeps these current on its own:

- current architecture
- active roadmap
- known issues
- decisions
- recent work
- project summary
- relevant skills

**Why it matters:** this is the hypothesis that justifies the entire project. If state stays accurate with zero curation, the developer stops paying the recurring tax of rediscovering their own project — the single largest compounding cost in long-lived work. If it *can't* — if it drifts, or demands constant correction — much of the product's premise weakens, and effort should shift toward *assisting* curation rather than *replacing* it.

**Status:** Unknown

**Baseline:** how stale is a hand-maintained architecture/roadmap/summary after 30 / 60 / 90 days of normal work today? How often does the developer correct it?

**Measurement:**
- Accuracy of auto-maintained state vs. reality, sampled at 30 / 60 / 90 days.
- Correction rate — how often the developer has to fix what the system generated (lower is better; near-zero is the win).
- Curation time spent per week (target: trends toward zero).
- Drift half-life — how long until an auto-maintained doc is meaningfully wrong.

**Refuted if:** auto-maintained state drifts as fast as hand-maintained state, *or* the correction burden exceeds the curation time it was meant to save.

**Tested by:** M3 (Indexer, derived summary) → M8 (Health/drift) → M9 (Workflow capture + `ck compile`). This hypothesis spans the whole intelligence pipeline; it's the one to watch across the entire build.

---

## H2 — Automatic context assembly produces measurably better Claude Code sessions

**Assembling context automatically yields better sessions than the developer assembling it by hand (or than bare native memory).**

**Why it matters:** this is the research's one **unproven core assumption** (see [`research/evidence-base.md`](research/evidence-base.md) — no source benchmarked tiered assembly vs. native memory). The Context Engine is the "killer feature"; if this fails, the killer feature isn't one.

**Status:** Unknown

**Baseline:** current sessions with manual/native context — iterations, mid-session context requests, time-to-completion.

**Measurement:**
- Developer ratings of session quality.
- Iterations to reach a working result.
- Time-to-completion.
- Additional context requests mid-session (fewer = the package was complete).

**Refuted if:** assembled-context sessions are no better than native-memory sessions on these metrics.

**Tested by:** M7 (Context Engine — instrumented from day one).

---

## H3 — Automatic project intelligence reduces onboarding and rediscovery time

**Auto-generated project intelligence cuts the time to resume work and the time for another engineer to understand the project.**

**Why it matters:** rediscovery-after-a-gap and cold-onboarding are two of the most expensive, least-visible costs in professional work. If the health/summary/decision layer measurably shrinks them, that's durable value independent of session quality.

**Status:** Unknown

**Measurement:**
- Time to resume productive work after 30 days away.
- Time for a second engineer to reach a working understanding of the project.

**Refuted if:** developers ignore the generated intelligence, or resume/onboard just as fast without it.

**Tested by:** M3 (summary) + M8 (health/intelligence) + M11 (session history).

---

## H4 — A visual skill manager drives more reuse than a filesystem-based approach

**A visual, searchable skill manager leads to greater skill reuse than raw files on disk.**

**Why it matters:** the research says skill *distribution* (symlinks) is solved and warned against building a marketplace. This hypothesis is exactly what would justify the visual layer over the plain filesystem — so it must be proven, not assumed. If reuse doesn't rise, the CLI/symlink layer is enough and the visual manager is over-investment.

**Status:** Unknown

**Baseline:** current skill reuse frequency and discovery time with the filesystem/symlink approach alone.

**Measurement:**
- Skill usage frequency.
- New-skill creation rate.
- Time to discover an existing skill.

**Refuted if:** reuse and discovery are no better with the visual manager than with `ck skills search` + symlinks alone.

**Tested by:** M6 (Skill Manager) — worth an A/B: CLI-only vs. CLI+visual.

---

## H5 — A persistent dashboard provides value even when Claude Code isn't running

**The dashboard is useful on its own — not only as a launcher for Claude Code sessions.**

**Why it matters:** this decides whether the web app is a genuine "operating environment" or just a session pre-flight screen. If it's only opened to launch Claude Code, its scope should shrink dramatically and effort should move to the CLI.

**Status:** Unknown

**Measurement:**
- Daily active use (independent of session launches).
- Time spent in the dashboard.
- Actions taken that aren't "launch Claude Code."

**Refuted if:** the dashboard is only ever opened to start a session — in which case, cut it down to a launcher.

**Tested by:** M4 (Web Shell) onward — track usage from first release.

> **First signal (2026-07-04, supporting):** while using the dashboard, the developer requested three visibility features unrelated to launching sessions — a doc/link graph view, an activity timeline, and a token-burn panel (shipped as the Graph/Activity tabs and the dashboard Usage panel). Feature demand from actual use is the evidence pattern this hypothesis asks for; keep observing.
>
> **Second signal (2026-07-04, supporting):** same day, the developer hit the natural next wall — "we list all these files but I can't open anything" — and asked for click-to-view/edit of markdown docs from the graph and listings (shipped as the doc overlay + `ck doc` + doc API). The dashboard is being used as a reading/curation surface, not a launcher.

---

## Reading the results

- If **H1** holds, the project is validated at its core — everything else is refinement.
- If **H2** fails, reconsider the Context Engine before investing further in it.
- If **H4** or **H5** fail, **shrink the visual surface** and lean into the CLI — the Constitution already guarantees the CLI is sufficient (Articles 5–7), so failing these is survivable, not fatal.
- No hypothesis is defended past its evidence. Update `Status` here as data arrives; let the roadmap follow.

---

*Peer to [`00-vision.md`](00-vision.md) / [`01-architecture.md`](01-architecture.md) / [`02-implementation-plan.md`](02-implementation-plan.md) / [`03-constitution.md`](03-constitution.md). Grounded by [`research/evidence-base.md`](research/evidence-base.md). Where an experiment refutes an assumption in those documents, this document triggers their amendment.*
