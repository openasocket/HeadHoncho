# HeadHoncho Build Phase 4: Lifecycle Hooks, 8-Harness Adapters & Cross-Platform Installer

<!-- MAESTRO:MODEL tier="medium" effort="medium" reason="Wires the four lifecycle hooks, eight harness manifests/adapters, and the cross-platform multi-harness installer following the established Crew plugin pattern." -->

Context: Wire HeadHoncho (`Mandate Mike / Michele`) into all 8 supported AI coding agent harnesses (`Claude Code`, `Codex`, `GitHub Copilot CLI & Editor`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`) using zero runtime dependencies. All manifest `description` fields MUST match the exact Shared Pitch in `package.json`.

- [ ] Implement the lifecycle hooks `hooks/claude-hooks.json`, `hooks/session-start.js`, `hooks/subagent-start.js`, and `hooks/prompt.js`:
  - `hooks/claude-hooks.json`: Register `SessionStart` (`startup|resume|clear|compact`), `SubagentStart`, `UserPromptSubmit`, and `PreToolUse` (`Write|Edit|MultiEdit|NotebookEdit|Bash`) invoking `node "${CLAUDE_PLUGIN_ROOT}/hooks/<script>.js"` with `timeout: 10`. Do NOT create `hooks/hooks.json`.
  - `hooks/session-start.js`: Loads active level, persona (`mike`/`michele`), and mode (`acting-ceo`/`chief-of-staff`); applies `detectCrewEnsemble('headhoncho', cwd, process.env)` and `formatEnsembleRules`; appends `formatLedgerContext` (including `Crew Peers [active]` only when `isEnsembleLeader`), plus bounded `formatCompactMemoryDigest` (`<= 800` tokens) from `hooks/memory.js`.
  - `hooks/subagent-start.js`: Hands spawned child subagents the active HeadHoncho ruleset, Founder Charter guardrails, Chairman's Veto rails, and active posture (`HEADHONCHO_SUBAGENTS=0` disables).
  - `hooks/prompt.js`: Parses and handles `/headhoncho`, `/mandate`, `/mike`, `/michele`, `$headhoncho`, `@headhoncho`, and `stop headhoncho` commands:
    - Levels: `lite`, `full`, `paranoid` (`ultra`), `off`
    - Personas: `persona mike|michael|michele` (and direct `/mike`, `/michele`)
    - Modes: `mode autopilot|hands-on|acting-ceo|chief-of-staff|cos`
    - Governance verbs: `brief` (60s Delta-Only Board Brief), `arbitrate`, `charter [mission]`, `budget [usd]`, `vv`, `crew`, `spark` (inspect `.crew/sparks.yaml`), `share on|off`
    - 3-Tier Memory Inspector verbs: `memory [inspect|pin <bucket> <id>|unpin <bucket> <id>|forget <bucket> <id>|reset]`
  - Verify all hook scripts parse and load cleanly via `node -c hooks/session-start.js && node -c hooks/subagent-start.js && node -c hooks/prompt.js`.

- [ ] Create all 8 harness plugin manifests and native host adapters:
  - `plugin.json` (`"name": "headhoncho"`, Shared Pitch `description`, `"skills": "./skills"`, NO `hooks` key).
  - `skills/plugin.json` (`"name": "headhoncho"`, Shared Pitch `description`, `"skills": "."`, NO `hooks` key).
  - `.claude-plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, keywords including `governance`, `executive`, `chief-of-staff`, `acting-ceo`, `crew-universe`, `vibes`, `"hooks": ["./hooks/claude-hooks.json"]`) and `.claude-plugin/marketplace.json`.
  - `.codex-plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, `"skills": "./skills/"`, `"hooks": "./hooks/claude-hooks.json"`).
  - `.github/plugin/plugin.json` (version `"0.1.0"`, Shared Pitch, `"skills": "skills/"`, NO `hooks` key) and `.github/copilot-instructions.md` (concise pointer mirroring `AGENTS.md`).
  - `.grok-plugin/marketplace.json` (`"source": "./skills"`, Shared Pitch).
  - `gemini-extension.json` (`"name": "headhoncho"`, version `"0.1.0"`, Shared Pitch, `"contextFileName": "AGENTS.md"`).
  - `.opencode/plugins/headhoncho.mjs` (native ESM plugin for OpenCode & Kilo Code mounting bundled skills, `/headhoncho` command, and injecting HeadHoncho rules + ledger + compact memory digest on `context`/`compaction`/`experimental.chat.system.transform`).
  - `pi-extension/index.js` and `pi-extension/package.json` (native Pi & Oh My Pi extension rendering live TUI status strip `● 🏛️ headhoncho(mike|CoS): FULL`, registering `/headhoncho`, `/mandate`, `/headhoncho-brief`, `/headhoncho-arbitrate`, `/headhoncho-charter`, `/headhoncho-memory`, and injecting rules/ledger/memory on `before_agent_start`).
  - Verify all JSON manifests parse cleanly and ESM adapters pass syntax checks via `node -e "for (const f of ['plugin.json','skills/plugin.json','.claude-plugin/plugin.json','.claude-plugin/marketplace.json','.codex-plugin/plugin.json','.github/plugin/plugin.json','.grok-plugin/marketplace.json','gemini-extension.json','pi-extension/package.json']) JSON.parse(require('fs').readFileSync(f,'utf8')); console.log('MANIFESTS_OK');" && node --check .opencode/plugins/headhoncho.mjs && node --check pi-extension/index.js`.

- [ ] Implement `scripts/install-all.js` as the cross-platform (macOS, Linux, Windows) 8-harness auto-discovery installer & updater:
  - Target repo constants: `REPO_SLUG = 'openasocket/HeadHoncho'`, `REPO_URL = 'https://github.com/openasocket/HeadHoncho'`, `REPO_GIT_URL = 'https://github.com/openasocket/HeadHoncho.git'`.
  - Whitelist `SYNC_ITEMS` (`AGENTS.md`, `README.md`, `SPEC.md`, `CREW_PROTOCOL.md`, `LICENSE`, `package.json`, `plugin.json`, `gemini-extension.json`, `.claude-plugin`, `.codex-plugin`, `.github`, `.grok-plugin`, `.opencode`, `pi-extension`, `agents`, `skills`, `hooks`).
  - Support `findBinaryOnPath`, `runCliSafe` (argument array, zero shell injection), `mergeGrokEnabledPluginsToml` (coexistence-safe TOML merge preserving sibling Crew plugins), `syncClaudeCode`, `syncCodex`, `syncGrok`, `syncAntigravity`, `syncGeminiCli`, `syncCopilotCli`, `syncPiAndOpenCode`, `syncAllHarnesses`, and `formatSyncReport`.
  - Support `--dry-run` and `--json` flags cleanly without mutating external directories in dry-run mode.
  - Export `{ findBinaryOnPath, mergeGrokEnabledPluginsToml, syncAllHarnesses, formatSyncReport }` and verify with `node scripts/install-all.js --dry-run --json`.
