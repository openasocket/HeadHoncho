# HeadHoncho Build Phase 2: Core Governance Runtime (`hooks/lib.js`, `hooks/ledger.js`, `hooks/ensemble.js`)

<!-- MAESTRO:MODEL tier="high" effort="high" reason="Implements the deterministic single-owner governance ledger, Chairman Veto rail validation, 60-second Delta-Only brief engine, strict censorship, and 13-persona ensemble coexistence logic with zero dependencies." -->

Context: Build the core zero-dependency Node.js (>= 18) governance modules under `hooks/` following the exact architecture of `CREW_PROTOCOL.md` and `SPEC.md`. All modules must be CommonJS (`'use strict';`), have zero external npm dependencies, make zero network calls, and enforce strict censorship against secrets, URLs, internal hostnames, IPs, emails, and absolute local paths.

- [ ] Implement `hooks/ensemble.js` for 13-Persona Universal Crew Singleton vs. Multi-Peer Ensemble coexistence:
  - Define `CREW_PIPELINE_ORDER` covering all 13 Universal personas: `['headhoncho', 'rainmaker', 'propellerhead', 'neckbeard', 'hipster', 'edgelord', 'infrasmith', 'storyteller', 'cloutchaser', 'userchamp', 'redline', 'measureup', 'dealmaker']` and `CREW_STORE_FILES` mapping each persona ID to its `.{id}.json` store.
  - Implement `detectCrewEnsemble(selfId, cwd = process.cwd(), env = process.env)` supporting `CREW_SOLO_PERSONA` override and scanning installed harness plugin directories (`.claude`, `.codex`, `.gemini/config/plugins`, `.gemini/extensions`, `.config/opencode/plugins`, `.grok/installed-plugins`) plus repo-local `.{id}.json` stores.
  - Implement `formatEnsembleRules(rawRulesText, ensembleInfo)` that preserves the full solo 3-line footer when `isEnsemble === false`, adapts `"End every reply with ..."` to domain-routed mode when `isEnsemble === true`, and prepends a concise `[Crew Universe Ensemble Active: ...]` coordination banner only when `isEnsembleLeader === true`.
  - Export `{ CREW_PIPELINE_ORDER, CREW_STORE_FILES, detectCrewEnsemble, formatEnsembleRules }`.

- [ ] Implement `hooks/lib.js` for HeadHoncho session state, levels, personas, modes, telemetry, and hook I/O:
  - Support `LEVELS = ['lite', 'full', 'paranoid']`, `DEFAULT_LEVEL = 'full'` (`ultra` normalizes to `paranoid`, `off` supported).
  - Support `PERSONAS = ['mike', 'michele']`, `DEFAULT_PERSONA = 'mike'`, `normalizePersona(v)` accepting `mike`/`michael`/`mandate-mike` → `'mike'` and `michele`/`michelle`/`mandate-michele` → `'michele'`, and `personaLabel(p)` returning `'Mandate Mike (Michael)'` or `'Mandate Michele'`.
  - Support dual-mode helpers: `MODES = ['acting-ceo', 'chief-of-staff']`, `POSTURES = ['autopilot', 'hands-on']`, `normalizeMode(v)` (`autopilot`/`ceo`/`acting-ceo` → `'acting-ceo'`; `hands-on`/`cos`/`chief-of-staff` → `'chief-of-staff'`), and `postureForMode(mode)`.
  - Implement env/config resolution (`HEADHONCHO_LEVEL`, `HEADHONCHO_PERSONA`, `~/.config/headhoncho/config.json`), hashed per-session level files in `HEADHONCHO_STATE_DIR` (atomic write via temp + rename, `0o700`/`0o600`), guard telemetry (`recordGuardBlock`, `readGuardStats`), bounded stdin `readInput(timeoutMs = 1000)` (`MAX_INPUT = 4 * 1024 * 1024`), `emitContext`, `emitDeny`, and `rules(level, persona, mode)` reading `skills/headhoncho/SKILL.md` (stripping YAML frontmatter).
  - Re-export `detectCrewEnsemble` and `formatEnsembleRules` from `./ensemble`.

- [ ] Implement `hooks/ledger.js` as the single-owner `.headhoncho.json` Governance Ledger, Delta-Only Brief engine, and 13-Persona Peer Discovery module:
  - Constants: `HEADHONCHO_FILE = '.headhoncho.json'`, `RAINMAKER_INBOX_FILE = '.rainmaker-inbox.jsonl'`, `SPARK_FILES = ['.crew/sparks.yaml', '.crew/cue.yaml', '.maestro/cue.yaml']`, `CONTEXT_BUDGET = Number(process.env.HEADHONCHO_CONTEXT_CHARS || 1400)`, and `SENSITIVE_TEXT` regex censoring URLs (`http://`, `https://`), IPv4, emails, internal hostnames, local absolute paths (`/Users/...`, `/home/...`, `C:\...`), and API tokens.
  - Sanitization & Validation:
    - `sanitizeText`, `sanitizeStringList`, `sanitizeCharter`, `sanitizeDecision`, `sanitizeVvRecord`, `sanitizeLedger` (always preserving non-overridable default `vetoRails.safeGateNonOverridable = true` and `compartment` in `['commercial', 'cmmc', 'finsec', 'hipaa']`).
    - `checkHeadhonchoJson(rawText, options = {})` rejecting empty/invalid JSON, any `SENSITIVE_TEXT` match, any attempt to set `vetoRails.safeGateNonOverridable === false`, negative/NaN `hardBudgetCapUsd`, or (when `options.enforceVvGate` is true) any `vvAccepted` record lacking a non-empty `proof` or marked `verified === false`.
    - `checkCrewStoreJson(rawText, fileName, options)` validating `.headhoncho.json`, `.rainmaker-inbox.jsonl`, or any of the 13 Crew `.json` stores against `SENSITIVE_TEXT` and structural JSON/JSONL validity.
  - Persistence & Git Sharing:
    - `localLedgerFile(root, env)` (`~/.config/headhoncho/projects/<repo>-<hash>.json`), `sharedLedgerFile(root)`, `setGitExclude(root, excluded)`, `readLedger(root, env)`, `writeLedger(root, patch, env)` (handles `shared: false` move + `git rm --cached` + `.git/info/exclude`, and `shared: true` restore).
  - Governance Operations:
    - `validateChairmanVeto(action, ledger)` deterministically returning `{ allowed: boolean, rail?: string, reason?: string }` checking `SafeGateNonOverridable`, `hardBudgetCapUsd` exceedance, `DeleteData`, and `alwaysConfirmActions` unless explicitly listed in `charter.delegations`.
    - `recordDecision(root, decision, env)` and `acceptVerifiedValue(root, vvEntry, env)` (refuses to record `VV` acceptance if `openBreaches > 0` in `.edgelord.json` or if `proof` is empty or `vetoCheck` fails).
    - `formatDecisionEnvelope(decision)` emitting the exact `[HEADHONCHO-DECISION id=... mode=... posture=... charter=... veto_check=...]` wire block + 3-line HeadHoncho footer.
    - `computeDeltaBrief(root, env, { persistSnapshot })` computing a deterministic SHA-256 state digest across `.headhoncho.json` decisions/`vvAccepted`, sibling Crew peer stores, pending `.rainmaker-inbox.jsonl` count, `.ai-audit/annotations.jsonl` spend, and `.crew/sparks.yaml` presence; returns `{ changed: false, brief: 'No change' }` when the digest matches the latest `briefSnapshots` entry, or a crisp <= 60-second structured Delta-Only Board Brief when changed.
    - `readCrewPeerStores(root)`, `formatCrewContext(root)` (all 12 sibling stores + Crew Spark `✦` status), and `formatLedgerContext(root, env, options)` (bounded to `<= CONTEXT_BUDGET`, including compact digest `<= 800` tokens).
  - Verify all three modules load cleanly with `node -e "require('./hooks/ensemble'); require('./hooks/lib'); require('./hooks/ledger'); console.log('PHASE2_MODULES_OK');"`.
