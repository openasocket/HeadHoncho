# Installing HeadHoncho

HeadHoncho (`Mandate Mike / Michele`) ships with zero runtime dependencies and a single hermetic, cross-platform installer (`scripts/install-all.js`) that syncs all **9 compatible AI coding harnesses** plus the unified **`$CREW_CONFIG_DIR` Crew Registry**.

## Prerequisites

- **Node.js `>= 18`** (zero external `npm` runtime dependencies).
- Clone or check out this repository locally, then run the sync script from the repository root.

## Quick Start (One-Command Multi-Harness Sync)

```bash
# Preview detected harnesses, target paths, and Crew Registry output without writing files
node scripts/install-all.js --dry-run

# Sync all detected harnesses + register presence in $CREW_CONFIG_DIR
node scripts/install-all.js

# Equivalent npm scripts
npm run sync
npm run install:all
```

To target specific harness(es) only (leaving every other harness untouched):

```bash
node scripts/install-all.js --harness claude,cursor
node scripts/install-all.js --harness codex --harness antigravity
```

## CLI Flags Reference

| Flag | Behavior |
| :--- | :--- |
| `--dry-run` | Show detected harnesses, target paths, Antigravity mode, Crew Registry path, and tooling policy without modifying disk. |
| `--json` | Emit the full sync report as machine-readable JSON. |
| `--pull` | Opt-in fast-forward update (`git pull --ff-only origin main --tags`) before syncing when the working tree is clean on `main`. Off by default. |
| `--no-pull` | Explicitly skip `git pull` before syncing (default behavior; accepted for backward compatibility). |
| `--harness <id[,id...]>` | Sync only the specified harness(es). Accepts CSV or repeated flags; alias `--harnesses`. Valid IDs: `claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`. Unknown IDs fail closed (exit `1`). |
| `--antigravity-mode=<skills\|agents>` | Set Antigravity quota mode: `skills` (`1x` default) or `agents` (`4x` custom agents). Also honors `CREW_ANTIGRAVITY_MODE`. |
| `--antigravity-skills` | Shorthand for `--antigravity-mode=skills` (`1x` default). |
| `--antigravity-agents` | Shorthand for `--antigravity-mode=agents` (`4x` custom agents). |
| `--sloptimize[=auto\|enabled\|disabled]` | Configure SlopTimize (`st`) token-savings integration (default: `CREW_SLOPTIMIZE_MODE` or `auto`). |
| `--no-sloptimize` | Disable SlopTimize integration (equivalent to `--sloptimize=disabled`). |
| `--graph-nav[=auto\|enabled\|disabled]` | Configure RustyGraphify graph-navigation integration (default: `CREW_GRAPH_NAVIGATION_MODE` or `auto`). |
| `--no-graph-nav` | Disable graph navigation integration (equivalent to `--graph-nav=disabled`). |
| `-h`, `--help` | Print CLI usage and exit. |

## Supported Harnesses (9 Harnesses) & Crew Registry

| # | Harness (`--harness` ID) | Destination Paths | Manual / Native CLI Command |
| :-: | :--- | :--- | :--- |
| 1 | **Claude Code** (`claude`) | `$CLAUDE_CONFIG_DIR` (default `~/.claude`): `plugins/marketplaces/headhoncho/`, `plugins/cache/headhoncho/headhoncho/<version>/`, `plugins/known_marketplaces.json`, `plugins/installed_plugins.json`, `settings.json` | `claude plugin marketplace add openasocket/HeadHoncho && claude plugin install headhoncho@headhoncho` |
| 2 | **OpenAI Codex** (`codex`) | `$CODEX_HOME` (default `~/.codex`): `plugins/cache/headhoncho/headhoncho/<version>/`, `config.toml` | `codex plugin marketplace add openasocket/HeadHoncho && codex plugin add headhoncho@headhoncho` |
| 3 | **GitHub Copilot CLI** (`copilot`) | `$COPILOT_HOME` (default `~/.copilot`): `plugins/headhoncho/` (plus repo `.github/copilot-instructions.md` for editor sessions) | `copilot plugin marketplace add openasocket/HeadHoncho && copilot plugin install headhoncho@headhoncho` |
| 4 | **Grok CLI** (`grok`) | `~/.grok`: `installed-plugins/headhoncho-local/` (or existing canonical `headhoncho*` folder), `installed-plugins/registry.json`, `config.toml` (`[plugins] enabled = [...]`) | `grok plugin install openasocket/HeadHoncho --trust` |
| 5 | **Antigravity CLI** (`antigravity`) | `~/.gemini/config/plugins/headhoncho/` (plus fenced `1x` rule block in `~/.gemini/GEMINI.md` in `skills` mode) | `agy plugin install https://github.com/openasocket/HeadHoncho` |
| 6 | **Gemini CLI** (`gemini`) | `~/.gemini/extensions/headhoncho/` | `gemini extensions install https://github.com/openasocket/HeadHoncho` |
| 7 | **Pi / Oh My Pi** (`pi`) | `~/.pi/agent/extensions/headhoncho/` and/or `~/.omp/agent/extensions/headhoncho/` | `pi install <repo-path>` (or auto-synced by `node scripts/install-all.js`) |
| 8 | **OpenCode / Kilo Code** (`opencode`) | `$XDG_CONFIG_HOME/opencode/plugins/headhoncho.mjs` (default `~/.config/opencode/plugins/headhoncho.mjs`) | Auto-synced by `node scripts/install-all.js` |
| 9 | **Cursor** (`cursor`) | `$CURSOR_CONFIG_DIR` (default `~/.cursor`): `plugins/headhoncho/`, `skills/<skill>/`, `agents/*.md`, `rules/headhoncho.mdc`, and idempotently merged `hooks.json` | Auto-synced by `node scripts/install-all.js --harness cursor` |
| — | **Crew Registry & Tooling Config** | `$CREW_CONFIG_DIR` (default `$XDG_CONFIG_HOME/crew` or `~/.config/crew`): `registry/personas/headhoncho.json`, `registry/presence.jsonl`, `agents/headhoncho/config.json` | Registered atomically on every live `install-all.js` run |

## Skills Delivery & Antigravity `1x` Quota Mode

- **Native Plugin Bundles (No `--mirror-skills` Needed):** HeadHoncho delivers its 5 skills (`headhoncho`, `headhoncho-arbitrate`, `headhoncho-brief`, `headhoncho-charter`, `headhoncho-memory`) inside native plugin bundles across Claude Code, OpenAI Codex, Grok CLI, Antigravity CLI, Gemini CLI, GitHub Copilot CLI, Pi / Oh My Pi, and OpenCode / Kilo Code. It does **not** mirror standalone skills into `~/.codex/skills` or `~/.grok/skills`, so a `--mirror-skills` flag is not required.
- **Cursor Layout:** Cursor receives the full plugin bundle under `~/.cursor/plugins/headhoncho/` alongside `~/.cursor/skills/`, `~/.cursor/agents/`, `~/.cursor/rules/headhoncho.mdc`, and idempotently merged lifecycle hooks in `~/.cursor/hooks.json` (preserving user and sibling Crew hooks).
- **Antigravity `1x` Skills-Only Default:** On Antigravity CLI `>= 1.5.17`, custom plugin agents (`agents/*.md`) trigger `4x` quota billing. By default (`--antigravity-mode=skills`), the installer relocates `~/.gemini/config/plugins/headhoncho/agents/` to `agents.disabled/`, keeps root `plugin.json` synchronized, and writes a fenced `1x` skills-first rule block into `~/.gemini/GEMINI.md`. To opt into `4x` custom agents (restoring `agents/` and removing only the fenced block), re-run with:

```bash
node scripts/install-all.js --harness antigravity --antigravity-mode=agents
```

## Verification

```bash
# Run the full zero-dependency test suite
npm test

# Inspect exact files included in a package tarball
npm pack --dry-run
```
