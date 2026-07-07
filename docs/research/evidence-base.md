# Evidence Base — Deep Research Findings

> The research this project rests on. The vision, architecture, and constitution cite these findings; this file preserves them with sources so any claim can be traced back.
>
> **Method:** a deep-research pass — 5 search angles, 23 sources fetched, 114 claims extracted, 25 adversarially verified (24 confirmed 3-0, 1 refuted). Primary sources: official Claude Code docs, project READMEs, and four arXiv papers.

---

## Confirmed findings

### F1 — The Obsidian ↔ Claude Code integration is solved (integrate, don't rebuild)
*Confidence: high · 3-0*

Multiple mature OSS Obsidian plugins run in-vault MCP servers exposing full read-write CRUD plus graph-aware (link/backlink) retrieval to Claude Code over standard HTTP/WebSocket/SSE transports with optional Bearer auth. `Vault as MCP` exposes 13 CRUD tools; `Semantic Notes Vault MCP` runs self-contained in-Obsidian with multi-hop graph traversal; `cyanheads/obsidian-mcp-server` (616★) and `MarkusPfundstein/mcp-obsidian` (4,000★+) are production-grade. **A companion should wire to one of these, not build transport code.**

- https://github.com/iansinnott/obsidian-claude-code-mcp
- https://github.com/cyanheads/obsidian-mcp-server
- https://github.com/MarkusPfundstein/mcp-obsidian
- https://community.obsidian.md/plugins/vault-as-mcp
- https://community.obsidian.md/plugins/semantic-vault-mcp

→ *Governs Architecture §3 (Obsidian adapter), Constitution Article 13.*

---

### F2 — Persistent cross-session memory has off-the-shelf building blocks
*Confidence: high · 3-0*

MCP Memory Keeper (local SQLite/WAL, named restorable context checkpoints) and the official MCP Memory server (knowledge-graph persistent memory) cover the persistence backend. The official `modelcontextprotocol/servers` repo provides 7 active reference servers including Filesystem, Git, Fetch, and Memory. **Caveat: the GitHub API server was archived (May 2025)** — GitHub API integration is *not* covered by an active reference server; only local Git is.

- https://github.com/mkreyman/mcp-memory-keeper
- https://github.com/modelcontextprotocol/servers

→ *Governs Architecture §3 (integrations table, `gh` adapter), Constitution Article 13.*

---

### F3 — Claude Code already ships two-tier native memory
*Confidence: high · 3-0*

Two complementary memory systems load at every session start. `CLAUDE.md` loads in a broadest-to-most-specific hierarchy (managed policy > user `~/.claude/CLAUDE.md` > project `./CLAUDE.md` > `CLAUDE.local.md`), concatenated. Auto memory lives per-repo at `~/.claude/projects/<project>/memory/` with a `MEMORY.md` index; only the first ~200 lines / 25KB loads at startup, topic files load on demand — a **tiered index-plus-detail pattern** the companion's context layer should mirror and feed. **Extend this substrate; do not duplicate it.**

- https://code.claude.com/docs/en/memory

→ *Governs Architecture §2 (Context Engine), Constitution Article 14.*

---

### F4 — The differentiated layer is knowledge compilation + skill portability
*Confidence: high · 3-0*

`obsidian-wiki` implements Karpathy's LLM-Wiki pattern with a four-stage lifecycle — **Ingest → Pull → Merge → Schema** — to "compile knowledge once into interconnected markdown files instead of asking an LLM the same questions over and over." Skills live in a canonical `.skills/` source of truth, **symlinked** into project-local and global paths so "you write skills once, every agent can use them." This merge/curation/skill-distribution layer is the natural build target — thin, markdown-first, not yet commoditized.

- https://github.com/ar9av/obsidian-wiki

→ *Governs Architecture §2 (Skill Engine, `ck compile`), Implementation M6/M9.*

---

### F5 — Context assembly is a first-class engineering discipline
*Confidence: high · 3-0*

The Context Engineering survey (1400+ papers) defines context engineering as "the systematic optimization of information payloads for LLMs," decomposed into **context retrieval-and-generation, context processing, context management** — a taxonomy that maps directly onto the companion's assembly and project-memory concerns.

- https://arxiv.org/pdf/2507.13334

→ *Governs Architecture §2 (Context Engine), Constitution Article 16.*

---

### F6 — Project intelligence works on code-inferable decisions and collapses elsewhere
*Confidence: high · 3-0*

On 980 ADRs from 109 repos, the best model (Marco-o1) reached **0.911 accuracy / 0.844 MCC** detecting architectural-decision violations from source; authors conclude LLMs "can meaningfully support validation... however, they are not yet replacing human expertise." Accuracy **collapses to F1 0.708–0.792** on the "code is insufficient to answer" class (deployment/organizational decisions). **Implication: ship ADR/drift as a human-in-the-loop signal scoped to code-inferable decisions; flag deployment/org decisions out-of-scope.**

- https://arxiv.org/pdf/2602.07609

→ *Governs Architecture §2 (Health Engine), Constitution Article 15, Vision (out of scope).*

---

### F7 — Git-native institutional memory complements session working memory
*Confidence: medium · 3-0 (single-author preprint)*

"Lore" embeds structured decision context (constraints, rejected alternatives, agent directives, verification metadata) into commit messages via native git trailers — no infrastructure beyond git, queryable by any shell agent. It complements intra-session working memory (Git Context Controller's `.GCC/` scratchpad, reporting 80.2% SWE-Bench with Claude-4-Sonnet). **Medium confidence:** single-author, non-peer-reviewed, empirically unvalidated — directional, not proven.

- https://arxiv.org/pdf/2603.15566

→ *Governs Architecture §5 (decision capture), Implementation M9.*

---

## Refuted (do not rely on)

**"Shell access alone suffices, so skip bespoke MCP"** — refuted 1-2. The CLI-only vs MCP-server interface question is **genuinely open**. This is why Architecture §3 keeps the CLI/API as the primary surface and defers an optional MCP front-end rather than committing either way.

- source: https://arxiv.org/pdf/2603.15566

---

## Standing caveats

1. **Plugin maturity/drift** — several Obsidian MCP plugins are young/pre-1.0 with transport-spec drift (older MCP HTTP vs Streamable HTTP 2025-03-26). *Mitigation:* thin, swappable adapter (Architecture §3).
2. **GitHub API MCP is archived** — use `gh` CLI; only local Git is reference-covered.
3. **Lore/GCC is an unvalidated preprint** — directional design input only.
4. **The core assumption is unproven** — no source benchmarked whether tiered context assembly beats bare native memory, or whether compile-once knowledge beats re-querying. *Mitigation:* instrument the Context Engine from day one (Implementation M7).

---

## Open questions carried into design

- **Interface UX:** CLI, MCP server, or both? (Refuted claim leaves this open — deferred, not decided.)
- **Which Obsidian plugin to standardize on**, given the maturity spread — hence the swappable adapter.
- **GitHub integration** now that the reference server is archived — `gh` CLI chosen for v1.
- **Efficacy of the compile-once + tiered-assembly core** — asserted by design, to be measured, not assumed.

---

*Cited by: [`00-vision.md`](../00-vision.md), [`01-architecture.md`](../01-architecture.md), [`03-constitution.md`](../03-constitution.md). Generated from a deep-research pass: 5 angles · 23 sources · 114 claims · 25 verified (24 confirmed / 1 refuted).*
