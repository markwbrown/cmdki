# cmdki

A **local-first developer operating environment for Claude Code**: a shared TypeScript core with a CLI (`ck`), a local API + SSE server, and a React dashboard — connecting Claude Code, Obsidian, and Git. It manages project intelligence, context, reusable skills, and workflows *around* Claude Code; development itself stays in Claude Code.

See [`docs/00-vision.md`](docs/00-vision.md) for why this exists, [`docs/01-architecture.md`](docs/01-architecture.md) for how it's structured, and [`docs/03-constitution.md`](docs/03-constitution.md) for the invariants everything here obeys.

## Install & build

Requires Node ≥ 22.13 and pnpm.

```sh
pnpm install
pnpm build
```

The CLI entry point is `packages/cli/dist/ck.js`. Link it once for a global `ck`:

```sh
cd packages/cli && pnpm link --global
```

## Quick start

```sh
ck projects add ~/code/my-repo --index   # register + index a repository
ck summary my-repo                       # derived repository summary
ck search "context engine" -p my-repo    # full-text search (SQLite FTS5)
ck health my-repo                        # advisory drift/staleness signals
ck context my-repo -t "fix the parser"   # provenance-tagged context package
ck launch my-repo -t "fix the parser"    # assemble context, launch Claude Code (records a session)
ck up my-repo                            # workflow: index → health → context
ck decisions my-repo                     # decisions captured as git trailers (Decision:/Lore:)
ck compile my-repo                       # compile the decision digest into the vault
ck sessions my-repo                      # session timeline (from ck launch)
ck graph my-repo                         # doc/link graph (visual on the Graph tab)
ck timeline my-repo                      # activity: sessions, context, health, indexing
ck usage                                 # token/cost burn via ccusage (display-only)
ck serve                                 # dashboard at http://127.0.0.1:7433
ck doctor                                # environment diagnostics
```

Every command has a `--json` twin of its output, and every feature is also an API endpoint (`/api/...`) backed by the same core — the web UI is optional; the CLI is not.

## Configuration

Plain JSON at `~/.cmdki/config.json` (override the data dir with `CMDKI_HOME`):

```sh
ck config set vault.adapter filesystem
ck config set vault.path ~/Documents/my-vault   # Obsidian vault for related notes
ck config list
```

## Storage model

- **Source of truth:** git + markdown + your Obsidian vault + `~/.cmdki/projects.json` + the canonical skills directory. All human-owned, all plain text.
- **Derived cache:** `~/.cmdki/index.db` (SQLite). Deleting it is always safe — `ck reindex` rebuilds everything.

## Skills

Skills are authored once in `~/.cmdki/skills/<name>/SKILL.md` and distributed by symlink to `~/.claude/skills/` (global) and each assigned repo's `.claude/skills/`:

```sh
ck skills create rust-review -d "Review Rust code" -t rust,review
ck skills assign rust-review my-repo
ck skills sync --pick rust-review        # omit --pick to sync everything
```

External skill repos import over git (an npm-like experience, no marketplace):

```sh
ck skills import https://github.com/anthropics/skills
ck skills outdated                        # upstream moved / modified locally
ck skills update docx                     # re-copy from upstream (refuses to clobber local edits)
ck skills adopt <name>                    # bring an unmanaged ~/.claude/skills dir under management
```

Workflows are runnable from both surfaces: `ck workflows` / `ck up <project>` in the terminal, or the Workflows panel on a project's Overview tab (`GET /api/workflows`, `POST /api/projects/:id/workflows/:name`).

## Local models (Ollama) & the embedded terminal

The dashboard's **Terminal** tab is a real PTY opened in the project directory — run `claude` there and Claude Code runs inside the dashboard. Judgment tasks can be routed to local models while implementation stays with Claude Code:

```sh
ck models                                          # what's available locally
ck config set models.summarize ollama:qwen2.5:7b   # route summarization locally
ck context my-repo -t "fix parser" --summarize     # condensed package; invocations logged
```

## Obsidian vault (Karpathy LLM-Wiki model)

For vaults with the `raw/` + `wiki/` compile-once layout, use the wiki adapter — related-notes reads come from `wiki/`, and `ck compile` merges git decision trailers into a wiki page (managed markers, deduped), updates `wiki/index.md`, and appends `wiki/log.md`:

```sh
ck config set vault.adapter wiki
ck config set vault.path ~/Documents/second-brain
ck compile my-repo
```

## Plugins

Third parties extend cmdki through the typed interfaces in `@cmdki/plugin-sdk` (health checks, workflow steps). See [`examples/sample-plugin/index.mjs`](examples/sample-plugin/index.mjs); enable by listing the module path in `plugins` in the config file.

## Packages

| Package | Role |
|---|---|
| `@cmdki/core` | Companion Core — registry, indexer, skill/context/health/workflow engines, event bus |
| `@cmdki/cli` | `ck` — thin terminal front-end over core |
| `@cmdki/api` | Local HTTP + SSE server (localhost only), serves the SPA |
| `@cmdki/web` | React + Tailwind + Vite dashboard — just another API client |
| `@cmdki/plugin-sdk` | Typed contracts for third-party plugins |

## Instrumentation

Every assembled context package is logged to `~/.cmdki/logs/context.jsonl` and the index — the value of automatic context assembly is a hypothesis under test, not an assumption (see [`docs/04-experiments.md`](docs/04-experiments.md)).
