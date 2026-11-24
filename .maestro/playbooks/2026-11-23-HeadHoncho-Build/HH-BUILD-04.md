# HeadHoncho Build Phase 4: Lifecycle Hooks, 8-Harness Adapters, Hermetic Installer & Vendored Visual Assets

<!-- MAESTRO:MODEL tier="medium" effort="medium" reason="Wires the four token-budgeted lifecycle hooks, exact eight harness manifests/adapters, hardened hermetic multi-harness installer with safe .cmd shim resolution and cache pruning, and deterministic vendored Dual Adaptive brand assets." -->

Context: Wire HeadHoncho (`Mandate Mike / Michele`) into all 8 supported AI coding agent harnesses (`Claude Code`, `Codex`, `GitHub Copilot CLI & Editor`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`) and generate vendored Dual Adaptive visual brand `assets/` using zero runtime dependencies. All manifest `description` fields MUST match the exact Shared Pitch in `package.json`.

- [x] Implement the token-budgeted lifecycle hooks `hooks/claude-hooks.json`, `hooks/session-start.js`, `hooks/subagent-start.js`, and `hooks/prompt.js`:
  - `hooks/claude-hooks.json`: Register `SessionStart` (`startup|resume|clear|compact`), `SubagentStart`, `UserPromptSubmit`, and `PreToolUse` (`Write|Edit|MultiEdit|NotebookEdit|Bash`) invoking `node "${CLAUDE_PLUGIN_ROOT}/hooks/<script>.js"` with `timeout: 10`. Do NOT create `hooks/hooks.json`.
  - `hooks/session-start.js`: Loads active level, persona (`mike`/`michele`), and operating mode (`resolveOperatingMode(readLedger(cwd), readCrewPolicy(cwd))`); applies `detectCrewEnsemble('headhoncho', cwd, process.env)` and `formatEnsembleRules`; appends compact `formatLedgerContext` (`<= 800` tokens, including `Crew Peers [active]` only when `isEnsembleLeader`) plus `formatCompactMemoryDigest` (`<= 800` tokens) — NEVER dumps raw `.json` stores.
  - `hooks/subagent-start.js`: Hands spawned child subagents the active HeadHoncho ruleset, compact Founder Charter & Chairman's Veto store digest (`<= 800` tokens), and Deviation-Driven top-K memory injection (`selectDeviationMemories` bounded to `<= 1,500–2,500` tokens using any task/prompt metadata from hook stdin, strictly isolated to active enclave/compartment) (`HEADHONCHO_SUBAGENTS=0` disables).
  - `hooks/prompt.js`: Parses and handles `/headhoncho`, `/mandate`, `/mike`, `/michele`, `/headhoncho-brief`, `/headhoncho-arbitrate`, `/headhoncho-charter`, `/headhoncho-memory`, `$headhoncho`, `@headhoncho`, and `stop headhoncho` commands:
    - Levels: `lite`, `full`, `paranoid` (`ultra`), `off`
    - Personas: `persona mike|michael|michele` (and direct `/mike`, `/michele`)
    - Modes: `mode autopilot|hands-on|acting-ceo|chief-of-staff|cos` (via `transitionMode`)
    - Governance verbs: `brief` (60s Delta-Only Board Brief), `arbitrate` (cross-VP `[CREW-PUSHBACK]` resolution), `charter [mission]`, `budget [usd]`, `enclave [commercial|cmmc|finsec|hipaa]`, `vv`, `crew`, `spark` (inspect `.crew/sparks.yaml` or `.maestro/cue.yaml` read-fallback), `share on|off` (relocating to `$CREW_CONFIG_DIR/projects/headhoncho/`)
    - Unified 3-Tier Memory Inspector verbs (both `/headhoncho memory ...` and `/headhoncho-memory ...`): `inspect [bucket]`, `pin <bucket> <id>`, `unpin <bucket> <id>`, `edit <bucket> <id> <new-summary-or-value>`, `forget <bucket> <id>`, `reset [bucket] [--keep-pinned]`
  - Verify all hook scripts parse cleanly via `node -c hooks/session-start.js && node -c hooks/subagent-start.js && node -c hooks/prompt.js`.
  - Completion note: Implemented `hooks/claude-hooks.json` (without creating `hooks/hooks.json`), `hooks/session-start.js`, `hooks/subagent-start.js`, and `hooks/prompt.js` covering dual-mode operating resolution, 13-persona ensemble leader gating, `<= 800`-token ledger/memory digests, deviation-driven top-K subagent memory injection (`<= 2500` tokens, `HEADHONCHO_SUBAGENTS=0` bypass), all governance verbs (`brief`, `arbitrate`, `charter`, `budget`, `enclave`, `vv`, `crew`, `spark`, `share on|off`), and full `$CREW_CONFIG_DIR` Memory Inspector commands (`inspect|pin|unpin|edit|forget|reset`); verified syntax and real stdin/stdout E2E assertions (`TASK1_ALL_HOOKS_OK`).

- [ ] Create all 8 harness plugin manifests and native host adapters:
  - `plugin.json` (`"name": "headhoncho"`, Shared Pitch `description`, `"skills": "./skills"`, NO `hooks` key).
  - `skills/plugin.json` (`"name": "headhoncho"`, Shared Pitch `description`, `"skills": "."`, NO `hooks` key).
  - `.claude-plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, keywords including `governance`, `executive`, `chief-of-staff`, `acting-ceo`, `crew-universe`, `vibes`, `"hooks": ["./hooks/claude-hooks.json"]`) and `.claude-plugin/marketplace.json`.
  - `.codex-plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, `"skills": "./skills/"`, `"hooks": "./hooks/claude-hooks.json"`).
  - `.github/plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, `"skills": "skills/"`, NO `hooks` key) and `.github/copilot-instructions.md` (concise pointer mirroring `AGENTS.md` and listing the 5 skills).
  - `.grok-plugin/marketplace.json` (`"source": "./skills"`, Shared Pitch).
  - `gemini-extension.json` (`"name": "headhoncho"`, version `"0.1.0"`, Shared Pitch, `"contextFileName": "AGENTS.md"`).
  - `.opencode/plugins/headhoncho.mjs` (native ESM plugin for OpenCode & Kilo Code mounting all 5 bundled skills, `/headhoncho` & `/headhoncho-memory` commands, and injecting HeadHoncho rules + compact ledger digest `<= 800` tok + compact memory digest on `context`/`compaction`/`experimental.chat.system.transform`, zero raw `.json` dumps).
  - `pi-extension/index.js` and `pi-extension/package.json` (native Pi & Oh My Pi extension rendering live TUI status strip `● 🏛️ headhoncho(mike|CoS): FULL`, registering `/headhoncho`, `/mandate`, `/headhoncho-brief`, `/headhoncho-arbitrate`, `/headhoncho-charter`, `/headhoncho-memory`, and injecting rules + compact ledger digest + memory digest on `before_agent_start`).
  - Verify all JSON manifests parse cleanly and ESM adapters pass syntax checks via `node -e "for (const f of ['plugin.json','skills/plugin.json','.claude-plugin/plugin.json','.claude-plugin/marketplace.json','.codex-plugin/plugin.json','.github/plugin/plugin.json','.grok-plugin/marketplace.json','gemini-extension.json','pi-extension/package.json']) JSON.parse(require('fs').readFileSync(f,'utf8')); console.log('MANIFESTS_OK');" && node --check .opencode/plugins/headhoncho.mjs && node --check pi-extension/index.js`.

- [ ] Implement hermetic `scripts/install-all.js` as the cross-platform (macOS, Linux, Windows) 8-harness auto-discovery installer & updater:
  - Target repo constants: `REPO_SLUG = 'openasocket/HeadHoncho'`, `REPO_URL = 'https://github.com/openasocket/HeadHoncho'`, `REPO_GIT_URL = 'https://github.com/openasocket/HeadHoncho.git'`.
  - Whitelist `SYNC_ITEMS`: `['AGENTS.md', 'README.md', 'SPEC.md', 'CREW_PROTOCOL.md', 'LICENSE', 'package.json', 'plugin.json', 'gemini-extension.json', '.claude-plugin', '.codex-plugin', '.github', '.grok-plugin', '.opencode', 'pi-extension', 'agents', 'skills', 'hooks', 'assets', 'favicon.ico']`.
  - **Zero Shell Interpolation & Safe `.cmd` Shim Resolution (`RT-GATE-10`):**
    - `scrubChildEnv(env)` stripping dangerous child env vars (`NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS`, `NODE_PATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `GIT_SSH_COMMAND`, `GIT_ASKPASS`, `BASH_ENV`, `ZDOTDIR`, etc.) and setting `GIT_CONFIG_NOSYSTEM = '1'`.
    - `resolveCmdShim(cmdPath)`: parses standard Windows npm `.cmd` shims (`"%dp0%\..."` / `"%~dp0\..."`), validates non-traversal relative `.js`/`.cjs`/`.mjs` target, enforces `fs.realpathSync` containment inside the shim's base directory, and resolves to `{ command: process.execPath, scriptPath }`.
    - `buildSafeSpawnSpec(binPath, args)` + `runCliSafe(binPath, args, env, timeoutMs)`: ALWAYS executes with `shell: false`; rejects NUL/CR/LF in executable or args; rejects trailing dot/space and shell metacharacters (`[&|;<>^%!`$\r\n\0"'()\t]`) on `.cmd`/`.bat` paths/args; refuses unresolvable `.cmd`/`.bat` shims rather than falling back to `cmd.exe`.
  - **Hardened `^[a-z0-9-]+$` Grok TOML Merge (`mergeGrokEnabledPluginsToml`):**
    - Validates `pluginId` against `SAFE_PLUGIN_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/` (throws on invalid/injection IDs).
    - Strips `#` comments outside quotes, parses both single-line AND multi-line `enabled = [...]` arrays inside `[plugins]`, filters existing IDs with `SAFE_PLUGIN_ID_RE`, preserves sibling Crew plugins without clobbering, and collapses duplicates into a single normalized `enabled = [...]` line.
  - **Superseded Cache-Version Pruning:**
    - `syncClaudeCode`: copies to `cache/headhoncho/headhoncho/<version>`, updates `known_marketplaces.json`, `installed_plugins.json`, `settings.json`, and **prunes** superseded sibling version directories under `cache/headhoncho/headhoncho/` (`entry !== version`).
    - `syncCodex`: copies to `cache/headhoncho/headhoncho/<version>`, updates `config.toml`, and **prunes** superseded versions (`entry !== version`) and leftover `plugin-install-*` temp folders.
    - `syncGrok`: merges `config.toml` via `mergeGrokEnabledPluginsToml`, updates `installed-plugins/registry.json`, and **prunes** stale duplicate `headhoncho-*` folders & registry entries.
    - `syncAntigravity`, `syncGeminiCli`, `syncCopilotCli`, `syncPiAndOpenCode`, `syncAllHarnesses`, `formatSyncReport`.
  - Support `--dry-run`, `--no-pull`, and `--json` flags cleanly with zero filesystem mutation in dry-run mode.
  - Export `{ SYNC_ITEMS, findBinaryOnPath, resolveCmdShim, buildSafeSpawnSpec, mergeGrokEnabledPluginsToml, syncAllHarnesses, formatSyncReport }` and verify with `node scripts/install-all.js --dry-run --json`.

- [ ] Build `scripts/build-assets.js` (zero-dependency Node.js using `node:fs`, `node:path`, `node:zlib`) and generate vendored Dual Adaptive visual `assets/` for BOTH alter-egos (`mike` & `michele`) and BOTH themes (`Boardroom Ivory` light & `Walnut & Brass` dark), plus embed light/dark logos in `README.md`:
  - Palette: **Boardroom Ivory Light** (`#FAF7F2` ivory, `#2C1E16` deep walnut ink, `#B45309` antique brass, `#CA8A04` warm gold, `#E7DFD3` hairline) and **Walnut & Brass Dark** (`#14100E` espresso walnut, `#1E1714` boardroom panel, `#D97706` burnished brass, `#F5EFE6` crisp ivory), incorporating Didot `C✦` / `Crew✦` North Star house harmony.
  - Generate crisp, valid vector SVGs, RGBA PNGs (using pure `zlib.deflateSync` + CRC32 PNG encoder), and multi-resolution Windows/Web `favicon.ico` (16/32/48px) covering:
    - `assets/logo.svg`, `assets/logo.png`, `assets/logo-dark.svg`, `assets/logo-dark.png`
    - `assets/badge.svg`, `assets/badge.png`, `assets/badge-dark.svg`, `assets/badge-dark.png`
    - `assets/badge-mike.svg`, `assets/badge-mike.png`, `assets/badge-mike-dark.svg`, `assets/badge-mike-dark.png`
    - `assets/badge-michele.svg`, `assets/badge-michele.png`, `assets/badge-michele-dark.svg`, `assets/badge-michele-dark.png`
    - `assets/seal.svg`, `assets/seal.png`, `assets/seal-dark.svg`, `assets/seal-dark.png`
    - `assets/seal-mike.svg`, `assets/seal-mike.png`, `assets/seal-mike-dark.svg`, `assets/seal-mike-dark.png`
    - `assets/seal-michele.svg`, `assets/seal-michele.png`, `assets/seal-michele-dark.svg`, `assets/seal-michele-dark.png`
    - `assets/mike.svg`, `assets/mike.png`, `assets/mike-dark.svg`, `assets/mike-dark.png`
    - `assets/michele.svg`, `assets/michele.png`, `assets/michele-dark.svg`, `assets/michele-dark.png`
    - `assets/icons/favicon-16x16.png`, `assets/icons/favicon-32x32.png`, `assets/icons/favicon-48x48.png`, `assets/icons/apple-touch-icon.png`, `assets/icons/icon-192.png`, `assets/icons/icon-512.png`, `assets/icons/icon-1024.png`
    - `favicon.ico` (repo root) and `assets/favicon.ico`
  - Run `node scripts/build-assets.js`, embed a `<picture>` dark/light header logo (`assets/logo-dark.svg` / `assets/logo.svg`) and alter-ego badges (`assets/badge-mike.svg`, `assets/badge-michele.svg`) in `README.md`, and verify PNG (`\x89PNG`), SVG (`<svg`), and ICO (`\x00\x00\x01\x00`) headers via `node -e "const fs=require('fs'); for (const p of ['assets/logo.png','assets/logo-dark.png','assets/mike.png','assets/mike-dark.png','assets/michele.png','assets/michele-dark.png','assets/icons/icon-512.png']) { const b=fs.readFileSync(p); if(b[0]!==0x89||b[1]!==0x50||b[2]!==0x4e||b[3]!==0x47) throw new Error('BAD_PNG:'+p); } const ico=fs.readFileSync('favicon.ico'); if(ico.readUInt16LE(0)!==0||ico.readUInt16LE(2)!==1) throw new Error('BAD_ICO'); console.log('ASSETS_OK');"`.
