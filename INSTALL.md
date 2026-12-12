# Installing HeadHoncho

HeadHoncho (`Mandate Mike / Michele`) ships with zero runtime dependencies and a single hermetic, cross-platform installer (`scripts/install-all.js`) that syncs all **9 compatible AI coding harnesses** plus the unified **`$CREW_CONFIG_DIR` Crew Registry**.

## Prerequisites

- **Node.js `>= 18`** (zero external `npm` runtime dependencies).
- Clone or check out this repository locally, then run the sync script from the repository root (or invoke the `headhoncho-sync` bin exposed in `package.json` if linked globally).

## Quick Start (One-Command Multi-Harness Sync)

```bash
# Preview detected harnesses, target paths, and Crew Registry output without writing files
node scripts/install-all.js --dry-run

# Sync all detected harnesses + register presence in $CREW_CONFIG_DIR
node scripts/install-all.js

# Equivalent npm scripts (or global bin `headhoncho-sync`)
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
| `--dry-run` | Show detected harnesses, target paths, Antigravity mode, Crew Registry path, and tooling policy without modifying disk. Also forces `--no-pull`. |
| `--json` | Emit the full sync report as machine-readable JSON. |
| `--pull` | Opt-in fast-forward update (`git pull --ff-only origin main --tags`) before syncing when the working tree is clean on `main` with `origin` configured. **Off by default.** If both `--pull` and `--no-pull` are passed, `--no-pull` wins (`--dry-run` also forces no pull). |
| `--no-pull` | Explicitly skip `git pull` before syncing (default behavior; overrides `--pull` if both are supplied). |
| `--harness <id[,id...]>` | Sync only the specified harness(es). Accepts CSV, `=` syntax (`--harness=claude,cursor`), or repeated flags; alias `--harnesses`. Valid IDs: `claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`. Unknown or empty IDs fail closed (exit `1`). |
| `--antigravity-mode=<skills\|agents>` | Set Antigravity quota mode: **requires `=` syntax** (passing a space-separated value fails closed). Accepted aliases: `skills` (`skill`, `1x`, `off`, `disabled`, `false`, `0` — default) or `agents` (`agent`, `custom`, `4x`, `on`, `enabled`, `true`, `1`). Also honors `CREW_ANTIGRAVITY_MODE`. |
| `--antigravity-skills` | Shorthand for `--antigravity-mode=skills` (`1x` default). |
| `--antigravity-agents` | Shorthand for `--antigravity-mode=agents` (`4x` custom agents). |
| `--sloptimize` / `--sloptimize=<auto\|enabled\|disabled>` | Configure SlopTimize (`st`) token-savings integration. Bare `--sloptimize` resolves to `enabled` (not `auto`). Explicit values require `=` syntax (default when omitted: `CREW_SLOPTIMIZE_MODE` or `auto`). |
| `--no-sloptimize` | Disable SlopTimize integration (equivalent to `--sloptimize=disabled`). |
| `--graph-nav` / `--graph-nav=<auto\|enabled\|disabled>` | Configure CrewGraph (`crew-graph`) graph-navigation integration (`.crew/graph.json`, Option A solo-persona -> CrewFlashMob ownership handoff). Bare `--graph-nav` resolves to `enabled` (not `auto`). Explicit values require `=` syntax (default when omitted: `CREW_GRAPH_NAVIGATION_MODE` or `auto`). |
| `--no-graph-nav` | Disable graph navigation integration (equivalent to `--graph-nav=disabled`). |
| `-h`, `--help` | Print CLI usage and exit. |

## Supported Harnesses (9 Harnesses) & Crew Registry

| # | Harness (`--harness` ID) | Detection & Destination Paths | Manual / Native CLI & Sync Details |
| :-: | :--- | :--- | :--- |
| 1 | **Claude Code** (`claude`) | Detects `claude` binary or `$CLAUDE_CONFIG_DIR` (default `~/.claude`): `plugins/marketplaces/headhoncho/`, `plugins/cache/headhoncho/headhoncho/<version>/`, `plugins/known_marketplaces.json`, `plugins/installed_plugins.json`, `settings.json` | `claude plugin marketplace add openasocket/HeadHoncho && claude plugin install headhoncho@headhoncho` · Syncs marketplace + versioned cache, prunes superseded cache versions, and atomically updates JSON manifests. |
| 2 | **OpenAI Codex** (`codex`) | Detects `codex` binary or `$CODEX_HOME` (default `~/.codex`): `plugins/cache/headhoncho/headhoncho/<version>/`, `config.toml` | `codex plugin marketplace add openasocket/HeadHoncho && codex plugin add headhoncho@headhoncho` · Runs `scripts/codex-config.js` legacy `multi_agent` migration via `codex app-server`, prunes superseded versions & `plugin-install-*` temp folders, and merges `config.toml` statefully. |
| 3 | **GitHub Copilot CLI** (`copilot`) | Detects `copilot` binary or `$COPILOT_HOME` (default `~/.copilot`): `plugins/headhoncho/` (plus repo `.github/copilot-instructions.md` for editor sessions) | `copilot plugin marketplace add openasocket/HeadHoncho && copilot plugin install headhoncho@headhoncho` · Syncs plugin bundle directly into `$COPILOT_HOME/plugins/headhoncho/`. |
| 4 | **Grok CLI** (`grok`) | Detects `grok` binary (including `~/.grok/bin`) or `~/.grok`: `installed-plugins/headhoncho-local/` (or existing canonical `headhoncho*` folder), `installed-plugins/registry.json`, `config.toml` (`[plugins] enabled = [...]`) | `grok plugin install openasocket/HeadHoncho --trust` · Prunes stale duplicate `headhoncho-*` folders and stale `registry.json` entries; merges `config.toml` with strict `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` ID validation. |
| 5 | **Antigravity CLI** (`antigravity`) | Detects `agy` binary or `~/.gemini/config/plugins`: `~/.gemini/config/plugins/headhoncho/` (plus fenced `1x` rule block in `~/.gemini/GEMINI.md` in `skills` mode) | `agy plugin install https://github.com/openasocket/HeadHoncho` · Installer applies `scripts/antigravity-mode.js` (`1x` skills-only default or `4x` custom agents). |
| 6 | **Gemini CLI** (`gemini`) | Detects `gemini` binary or `~/.gemini/extensions`: `~/.gemini/extensions/headhoncho/` | Manual CLI: `gemini extensions install https://github.com/openasocket/HeadHoncho` · Installer performs a direct copy-only sync into `~/.gemini/extensions/headhoncho/` without invoking the `gemini` binary. |
| 7 | **Pi / Oh My Pi** (`pi`) | Detects `pi` or `omp` binary and/or `~/.pi/agent/extensions` / `~/.omp/agent/extensions`: `extensions/headhoncho/` | `pi install <repo-path>` · Runs `<bin> install <repo-path>` when `pi`/`omp` is present and syncs `headhoncho/` into detected Pi and/or Oh My Pi extension directories. |
| 8 | **OpenCode / Kilo Code** (`opencode`) | Detects `opencode` or `kilo` binary or `$XDG_CONFIG_HOME/opencode`: `$XDG_CONFIG_HOME/opencode/plugins/headhoncho.mjs` (default `~/.config/opencode/plugins/headhoncho.mjs`) | Auto-synced by `node scripts/install-all.js` · Copies `.opencode/plugins/headhoncho.mjs` via `copyFileSafe` (strictly copy-only, zero symlinks). |
| 9 | **Cursor** (`cursor`) | Detects `cursor` or `cursor-agent` binary or `$CURSOR_CONFIG_DIR` (default `~/.cursor`): `plugins/headhoncho/`, `skills/<skill>/`, `agents/*.md`, `rules/headhoncho.mdc`, `hooks.json` | Auto-synced by `node scripts/install-all.js --harness cursor` · Idempotently merges `sessionStart`, `subagentStart`, `beforeSubmitPrompt`, and `preToolUse` hooks in `hooks.json` while preserving user and sibling Crew hooks. |
| — | **Crew Registry & Tooling Config** | `$CREW_CONFIG_DIR` (default `$XDG_CONFIG_HOME/crew` or `~/.config/crew`): `registry/personas/headhoncho.json`, `registry/presence.jsonl`, `agents/headhoncho/config.json` | Registered atomically on every live `install-all.js` run · Strips `installerTargets` from `registry/personas/headhoncho.json` for Rust `#[serde(deny_unknown_fields)]` compatibility, appends `< 4096`-byte LF-only JSONL to `presence.jsonl`, and persists tooling policy without clobbering unrelated keys. |

## Skills Delivery & Antigravity `1x` Quota Mode

- **Native Plugin Bundles (No `--mirror-skills` Needed):** HeadHoncho delivers its 5 skills (`headhoncho`, `headhoncho-arbitrate`, `headhoncho-brief`, `headhoncho-charter`, `headhoncho-memory`) inside native plugin bundles across Claude Code, OpenAI Codex, Grok CLI, Antigravity CLI, Gemini CLI, GitHub Copilot CLI, Pi / Oh My Pi, and OpenCode / Kilo Code. It does **not** mirror standalone skills into `~/.codex/skills` or `~/.grok/skills`, so a `--mirror-skills` flag is not required.
- **Cursor Layout:** Cursor receives the full plugin bundle under `~/.cursor/plugins/headhoncho/` alongside `~/.cursor/skills/`, `~/.cursor/agents/`, `~/.cursor/rules/headhoncho.mdc`, and idempotently merged lifecycle hooks in `~/.cursor/hooks.json` (preserving user and sibling Crew hooks).
- **Antigravity `1x` Skills-Only Default:** On Antigravity CLI `>= 1.5.17`, custom plugin agents (`agents/*.md`) trigger `4x` quota billing. By default (`--antigravity-mode=skills`), `scripts/antigravity-mode.js` relocates `~/.gemini/config/plugins/headhoncho/agents/` to `agents.disabled/`, synchronizes **both** `plugin.json` **and** `.cursor-plugin/plugin.json` inside `~/.gemini/config/plugins/headhoncho/` (removing `"agents"` in `skills` mode and restoring `"agents": "./agents"` in `agents` mode), and writes a fenced `1x` skills-first rule block (`<!-- crew-antigravity-1x:start -->` ... `<!-- crew-antigravity-1x:end -->`) into `~/.gemini/GEMINI.md`. To opt into `4x` custom agents (restoring `agents/`, restoring `"agents": "./agents"` in both manifests, and removing only the fenced block), re-run with:

```bash
node scripts/install-all.js --harness antigravity --antigravity-mode=agents
```

## Environment Variables

| Category | Variable(s) | Purpose |
| :--- | :--- | :--- |
| **Paths & Overrides** | `CREW_CONFIG_DIR`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `CURSOR_CONFIG_DIR` | Override default config roots (`~/.config/crew`, `~/.config`, `~/.claude`, `~/.codex`, `~/.copilot`, `~/.cursor`). |
| **Antigravity Quota Mode** | `CREW_ANTIGRAVITY_MODE` | Default Antigravity mode when no CLI flag is passed (`skills` / `1x` default, or `agents` / `4x`). |
| **Tooling Integration** | `CREW_SLOPTIMIZE_MODE`, `CREW_GRAPH_NAVIGATION_MODE`, `ST_DISABLED`, `CREW_SLOPTIMIZE_ENABLED`, `CREW_GRAPH_NAVIGATION_ENABLED`, `CREW_SLOPTIMIZE_PROMPT`, `CREW_GRAPH_NAVIGATION_PROMPT` | Control SlopTimize (`st`) and CrewGraph (`crew-graph`) graph-navigation policy (`auto` \| `enabled` \| `disabled`), explicit opt-outs (`ST_DISABLED=1`, `=0`), and custom prompt paths. |
| **Activation & Runtime** | `HEADHONCHO_LEVEL`, `HEADHONCHO_PERSONA`, `HEADHONCHO_MODE`, `HEADHONCHO_AUTO_ACTIVATE`, `HEADHONCHO_STATE_DIR`, `CREW_ENABLED`, `CREW_EAGER_LOAD`, `CREW_ACTIVE_PERSONA`, `CREW_SOLO_PERSONA`, `CREW_SESSION_STATE_DIR`, `CREW_GIT_TRAILERS` | Configure standalone activation opt-ins, default level/persona/mode, session state directory, and git `Crew:` commit trailer opt-out (`CREW_GIT_TRAILERS=0`). |

## Safety Guarantees (Copy-Only, Symlink Refusal & Per-Harness Isolation)

- **Zero Symlinks & `O_NOFOLLOW` (`lib/fs-safe.js`):** Every file copy, directory tree sync (`copyTreeSafe`, `copyFileSafe`), manifest read (`readRegularFileBounded`), and atomic write (`writeAtomicNoFollow` via `wx` temp + rename with guaranteed `.tmp` cleanup) inspects leaf targets, ancestor chains, and nested trees via `lstatSync` and refuses symlinks fail-closed.
- **Shell-Free Execution (`shell: false`):** All CLI invocations run with `shell: false`, scrubbed child environments (stripping `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `GIT_SSH_COMMAND`, etc.), hardened git flags (`core.hooksPath` disabled, `core.symlinks=false`), and verified directory-contained Windows `.cmd` shim resolution (`resolveCmdShim` / `buildSafeSpawnSpec`).
- **Fail-Closed JSON & TOML Merging:** Corrupt or non-object JSON (`settings.json`, `installed_plugins.json`, `known_marketplaces.json`, `registry.json`, `hooks.json`, `agents/headhoncho/config.json`) or malformed TOML (`config.toml`) aborts without clobbering existing user files.
- **Per-Harness Isolation:** `runHarnessIsolated` isolates non-tampering per-harness failures so one broken harness does not block others, while **immediately aborting** the entire run if active symlink tampering is detected.

## Post-Install: Standalone Silent Standby Activation

HeadHoncho installs in **silent standby** by default (`disable-model-invocation: true` on all 5 skills; `0` bytes injected on `SessionStart` or ordinary prompts). Activate when needed:

- **One-shot task (current turn only):** `/headhoncho <prompt>` (e.g., `/headhoncho brief` or `/headhoncho arbitrate ...`)
- **Enable HeadHoncho for the session:** `/headhoncho on` (or `lite` / `full` / `paranoid`; disable with `/headhoncho off`)
- **Enable the full Crew Universe (relevance-gated):** `/crew on` (disable with `/crew off`; check with `/crew status`)
- **Environment opt-in:** set `HEADHONCHO_LEVEL=full`, `HEADHONCHO_AUTO_ACTIVATE=1`, `CREW_ENABLED=1`, or `CREW_ACTIVE_PERSONA=headhoncho`

## Verification

```bash
# Run the full zero-dependency test suite (144 tests across 18 test files)
npm test

# Inspect exact files included in a package tarball
npm pack --dry-run
```
