# HeadHoncho Technical Specification (`Mandate Mike / Michele`)

This document specifies the architecture, governance contracts, security rails, unified 3-Tier memory layout, Crew Spark (`✦`) automation interface, 9-harness packaging layout, and Dual Adaptive visual assets for **HeadHoncho** (`Mandate Mike / Michele`, `Michael ↔ Michele`), the zero-dependency (Node.js `>= 18`) executive governance layer of the 13-persona **Crew Universe**.

- **Package / Handle:** `headhoncho` (`/headhoncho`, `/mandate`)
- **Repository:** `https://github.com/openasocket/HeadHoncho`
- **Alter-Egos:** `mike` (`michael` / `mandate-mike`, default) ↔ `michele` (`michelle` / `mandate-michele`)
- **Gates:** `Charter-Aligned · Decisive · Accountable`
- **Levels & Standby Default:** `lite`, `full` (`DEFAULT_LEVEL` once activated), `paranoid` (`ultra` alias), `off`. Standalone hooks default to 0-byte silent standby (`hooks/activation.js`) until `/headhoncho <prompt>` (one-shot), `/headhoncho on|lite|full|paranoid`, `/crew on`, or env opt-in (`CREW_ACTIVE_PERSONA`, `CREW_SOLO_PERSONA`, `CREW_ENABLED=1`, `CREW_EAGER_LOAD=1`, `HEADHONCHO_LEVEL`, `HEADHONCHO_AUTO_ACTIVATE=1`).
- **Shared Pitch:** `Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.`

---

## 1. Dual-Mode Executive Contract & Read-Only `.crew.json` Policy Sync

HeadHoncho dynamically aligns authority to the human Founder's active operating posture without weakening Charter or Chairman's Veto rails:

| Mode (`mode`) | Posture (`posture`) | Accepted Triggers / Aliases | Executive Authority |
| :--- | :--- | :--- | :--- |
| `acting-ceo` | `autopilot` | `autopilot`, `board`, `owner`, `board-owner`, `ceo`, `acting-ceo` | Breaks cross-VP deadlocks with binding `[HEADHONCHO-DECISION]` rulings inside Founder Charter bounds; reallocates budget within caps; accepts Verified Value (`VV`) when active peer gates and `.ai-audit/` VIBES provenance pass; delivers 60-second Delta-Only Board Briefs. |
| `chief-of-staff` | `hands-on` | `hands-on`, `handson`, `critical-only`, `strategic`, `boardroom`, `cos`, `chief-of-staff` | Never usurps the CEO seat (`binding: false`). Distills cross-VP conflict into one scannable 1-page Decision Brief (options, dissent noted, crisp recommendation), coordinates cross-squad execution, and escalates final rulings and `VV` sign-offs to the human CEO unless explicitly CEO-approved. |

### Read-Only `.crew.json` Policy Inheritance

When `.crew.json` exists in the repository root, HeadHoncho reads it strictly **read-only** to synchronize executive boundaries:

- `escalationThreshold`: maps `autopilot` / `board` / `owner` → `acting-ceo` (`autopilot`) and `critical-only` / `strategic` / `boardroom` / `hands-on` → `chief-of-staff` (`hands-on`) unless overridden by explicit mode transition.
- `missionBudgetCapUsd`: combined with `charter.hardBudgetCapUsd` by taking the **strictest (minimum)** non-negative finite numeric ceiling (`>= 0`, including `0`, in `.headhoncho.json` / `.crew.json` policy enforcement; CLI `/headhoncho budget <usd>` requires strictly positive `> 0`).
- `alwaysConfirmActions`: merged as a deduplicated union with `charter.alwaysConfirmActions`.
- `customGuardrailRules`, `teamSlug`, `enclaveId`, and `compartment`: inherited read-only to keep governance aligned with Crew policy.

---

## 2. Chairman's Veto Non-Overridable Rails

Even under `Autopilot` (`acting-ceo`), HeadHoncho enforces **six** fail-closed **Chairman's Veto** rails (`validateChairmanVeto` and `hooks/guard.js`). Tripping any rail forces `veto_check=blocked`, `binding: false`, and an immediate 3-line Chairman Escalation Brief:

1. **`SafeGateNonOverridable`:** Blocks any decision, edit, or `VV` acceptance that overrides an active `NeckBeard` or `EdgeLord` trust-boundary/security failure, tampers with `.ai-audit/` VIBES DSSE audit integrity, or attempts to flip `vetoRails.safeGateNonOverridable` to `false`.
2. **`WorktreeOnlyAutopilot` (`INV-LLM-06`):** New threads start **Supervised**; unattended `Autopilot` write/exec autonomy unlocks **only** inside a verified isolated git worktree (`CREW_PORT_BASE`, `CREW_DB_PATH`, `CREW_TMP_DIR`) — never directly on the primary checkout. Blocks setting `vetoRails.worktreeOnlyAutopilot` to `false`.
3. **`hardBudgetCapUsd`:** Blocks any expenditure or reallocation exceeding `min(charter.hardBudgetCapUsd, crewPolicy.missionBudgetCapUsd)` and rejects negative or `NaN` budget ceilings.
4. **`DeleteData` & Irreversible Migrations:** Blocks irreversible data deletion, schema/database migrations (`database-migration`), and destructive production state loss without explicit Chairman confirmation.
5. **`alwaysConfirmActions`:** Blocks high-impact irreversible actions (`database-migration`, `production-deploy`, `public-publish`, `delete-data`, `legal-commitment`, plus any actions declared in `.crew.json`) unless matched by an explicit non-revoked entry in `charter.delegations`.
6. **Regulated `Stage & Propose` Change-Control Lock (`INV-DC-10`):** When `compartment` is regulated (`cmmc`, `finsec`, `hipaa`) or `enclaveId` is non-null, `vetoRails.regulatedStageAndPropose` MUST remain `true`. Unilateral `Autopilot` promotion of regulated datasets, tools, models, or compliance boundary changes is forbidden; signed human Chairman sign-off is mandatory.

---

## 3. Single-Owner Store (`.headhoncho.json`), Write-Protection & Lock-Free Intake

### 3.1 `.headhoncho.json` Schema

HeadHoncho is the **sole writer** of `.headhoncho.json`. Parallel subagents and worker processes (`HEADHONCHO_ROLE=worker`) are blocked by `hooks/guard.js` from mutating it. Raw memory buckets NEVER live inside `.headhoncho.json`.

| Field | Type / Constraint | Purpose |
| :--- | :--- | :--- |
| `shared` | `boolean` (default `true`) | `true` commits `.headhoncho.json` in repo root; `/headhoncho share off` relocates it to `$CREW_CONFIG_DIR/projects/headhoncho/<repo>-<hash>.json` and appends `.headhoncho.json` to `.git/info/exclude`. |
| `persona` | `'mike' \| 'michele'` | Active alter-ego (`mike` default). |
| `mode` | `'acting-ceo' \| 'chief-of-staff'` | Active executive authority mode. |
| `posture` | `'autopilot' \| 'hands-on'` | Paired human posture. |
| `teamSlug` | Slug (`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`) | Commercial Tier-2 team namespace (default `'default'`). |
| `enclaveId` | `string \| null` | Validated slug for regulated enclave isolation (`null` in commercial mode). |
| `compartment` | `'commercial' \| 'cmmc' \| 'finsec' \| 'hipaa'` | Active compliance compartment wall. |
| `charter` | `{ mission, guardrails[], hardBudgetCapUsd, alwaysConfirmActions[], delegations[] }` | Founder Charter bounds and explicit delegations. |
| `vetoRails` | `{ safeGateNonOverridable: true, worktreeOnlyAutopilot: true, requireVerifiedVvProof: true, blockUnconfirmedIrreversible: true, regulatedStageAndPropose: true }` | Non-overridable Chairman's Veto & `INV-LLM-06` locks. |
| `decisions` | `Decision[]` | Sanitized audit ledger of issued rulings and CoS Decision Briefs. |
| `vvAccepted` | `VvRecord[]` | Verified Value (`VV`) acceptance records with mandatory non-empty `proof`. |
| `briefSnapshots` | `BriefSnapshot[]` | SHA-256 digest checkpoints enabling `"No change"` / Delta-Only Board Briefs. |
| `memoryConfig` | `{ maxDigestTokens: 800, maxInjectionTokens: 2500 }` | Hard token caps for hook digest and deviation-driven memory injection. |

### 3.2 Read-Only Surfaces & Censorship Guard (`hooks/guard.js`)

- **`.ai-audit/` VIBES (Strictly Read-Only):** `hooks/guard.js` covers 12 file tools (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `write_file`, `edit_file`, `create_file`, `search_replace`, `apply_patch`, `patch_file`, `multi_edit`, `notebook_edit`) and 7 shell tools (`bash`, `shell`, `run_command`, `run_terminal_command`, `terminal`, `exec_command`, `shell_command`), unconditionally denying any path containing a `.ai-audit` segment (including `manifest.json`, `annotations.jsonl`, `audit.db*`, `.session_state.json`, `.pending*`, `blobs/`, `attestations/`, `incidents/`, `evidence/`, `wal/`) after `path.posix.normalize` traversal neutralization and `fs.realpathSync` symlink resolution.
- **`.crew.json` (Strictly Read-Only):** All writes, edits, and shell mutations targeting `.crew.json` (including `../` traversal forms) are unconditionally denied.
- **Universal Censorship (`SENSITIVE_TEXT`):** `.headhoncho.json`, `.rainmaker-inbox.jsonl`, `.crew/sparks.yaml`, all 12 sibling Crew `.json` stores, and all `$CREW_CONFIG_DIR` memory files reject URLs (`http://`, `https://`), IPv4/IPv6 addresses, emails, internal hostnames, absolute local filesystem paths, and hardcoded secrets/API keys.

### 3.3 Lock-Free `.rainmaker-inbox.jsonl` Intake Queue

Cross-squad proposals deposited by HeadHoncho or child workers append via atomic POSIX `O_APPEND` (`appendFileNoFollow` in `lib/fs-safe.js`, opening with `O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW` + `fstatSync().isFile()` + `writeSync` to fail closed on symlinks) to `.rainmaker-inbox.jsonl`:
- Valid single-line JSON object per record.
- Strictly **`< 4096` UTF-8 bytes** per line (safely truncating summary text if required).
- **LF-only** (`\n`, zero `\r`), scrubbed against `SENSITIVE_TEXT`.
- Only `RainMaker` (`Value Val`) drains `.rainmaker-inbox.jsonl` into `.rainmaker.json`.

---

## 4. 13-Persona `CREW_PIPELINE_ORDER`, Wire Envelopes & Cross-VP Arbitration

### 4.1 Canonical 13-Persona Order (`hooks/ensemble.js`)

Deterministic leader election (`isEnsembleLeader`) and domain-routed reply footers use this exact array across all Crew repositories:

```js
const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];
```

Persona discovery combines the Canon §4.5 Drop-In Crew Registry (`$CREW_CONFIG_DIR/registry/personas/<id>.json` and `$CREW_CONFIG_DIR/registry/presence.jsonl`, populated from `crew-persona.json` with `installerTargets` stripped), active harness plugin roots scoped via `detectHarness()` / `CREW_HARNESS` (so scanning inspects only the active harness root when present), and repo-local `.{id}.json` stores. When 2+ Crew personas are detected (unless overridden by `CREW_SOLO_PERSONA`), the highest-priority active persona becomes Ensemble Leader, emits the coordination banner and `Crew Peers [active]` summary once, and adapts reply footers to domain-routed mode so footers never stack.

### 4.2 Canonical Wire Formats

- **Executive Decision / CoS Brief (`[HEADHONCHO-DECISION]`):**
  ```text
  [HEADHONCHO-DECISION id=<id> mode=acting-ceo|chief-of-staff posture=autopilot|hands-on charter=aligned|violation veto_check=pass|blocked]
  Decision: <single crisp ruling or recommendation>
  Dissent Noted: <opposing VP rationale and re-evaluation trigger>
  Budget / VV Action: <spend delta and VV acceptance status>
  Next Owner: <comma-separated peer handle(s) or chairman>

  Charter check: <charter alignment + Chairman Veto rail status>
  Decision / Brief: <1-line summary of ruling or Decision Brief>
  Accountability proof: <ledger id + executable tests / VIBES / peer gate proof>
  ```
- **VP Conflict Input (`[CREW-PUSHBACK]`):**
  `[CREW-PUSHBACK id=<id> from=<persona> severity=<critical|strategic|hard-block> vs=<peer?>]` followed by `Conflict:`, `Evidence:`, and `Recommendation:`.
- **Cross-Team Broadcast (`[CREW-SYNC]`):**
  `[CREW-SYNC id=<id> from=<persona> to=<peers> kind=<decision|vv|brief|alert> vv=<num>]` followed by `Topic:`, `Impact:`, and `Action:`.

### 4.3 Cross-VP Tie-Breaking Across All 12 Peer Personas & `VV` Gating

When `arbitratePushback` evaluates conflict across any subset of the 12 sibling personas (`Build`: `rainmaker`, `propellerhead`, `neckbeard`, `hipster`, `edgelord`; `Ship & Run` [`ops` internally in `hooks/ledger.js`]: `infrasmith`, `userchamp`, `redline`; `Growth`: `storyteller`, `cloutchaser`, `measureup`, `dealmaker`):

1. **Chairman's Veto / `hard-block` Gate (Always First):** Any `validateChairmanVeto` breach or `severity === 'hard-block'` (e.g., `neckbeard`/`edgelord` security boundary breach, `redline` legal commitment, `infrasmith` unconfirmed prod deploy, regulated enclave promotion) returns `outcome: 'escalate-to-chairman'`, `binding: false`, `vetoCheck: 'blocked'`.
2. **Hands-On Mode (`chief-of-staff`):** Never issues unilateral binding rulings (`binding: false`). Returns `outcome: 'recommend-to-ceo'` with structured `options[]`, `dissentNoted`, and `recommendation`.
3. **Autopilot Mode (`acting-ceo`):** Resolves cleanly using the deterministic priority ladder:
   `Safe / Security / Compliance` (`neckbeard`, `edgelord`, `redline`, `infrasmith`) `>` `Root-Cause Invariant` (`propellerhead`) `>` `Verified User Pain / Live-Glass UX / Margin Truth` (`userchamp`, `hipster`, `measureup`) `>` `Scope Cutline & Growth Velocity` (`rainmaker`, `storyteller`, `cloutchaser`, `dealmaker`).
4. **Verified Value (`VV`) Acceptance Gate (`acceptVerifiedValue`):** Requires `acting-ceo` mode (or explicit `ceoApproved: true`), non-empty `proof`, passing `validateChairmanVeto`, and zero failing active peer gates (`edgelord.openBreaches === 0`, `hipster.glassStatus !== 'FAIL'`, `redline.policyStatus !== 'FAIL'`, `infrasmith.rollbackReady !== false`, `neckbeard.safeGate !== 'FAIL'`, `measureup.marginStatus !== 'FAIL'`, and `.ai-audit/` VIBES integrity when present).

---

## 5. Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Self-Improvement Architecture

All persistent memory, non-shared project ledgers, agent config, and telemetry live strictly under **`$CREW_CONFIG_DIR`** (default `~/.config/crew`, overridable via `CREW_CONFIG_DIR` for hermetic testing). HeadHoncho NEVER creates divergent per-persona config roots outside `$CREW_CONFIG_DIR`. Ephemeral per-session level files and local `guard-stats.json` live in `HEADHONCHO_STATE_DIR` (default `<tmpdir>/headhoncho-<uid>`), while activation session state resolves `CREW_SESSION_STATE_DIR` → `$CREW_CONFIG_DIR/session-state` → `<tmpdir>/crew-sessions-<uid>` (`hooks/activation.js`).

### 5.1 Directory Layout & Hard Compliance Compartment Wall

- **Commercial Scope (`compartment === 'commercial'` and `enclaveId === null`):**
  - Tier 1 (4 bounded buckets): `$CREW_CONFIG_DIR/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/<slug>.md,dead-ends.jsonl}`
  - Tier 2 (team shared): `$CREW_CONFIG_DIR/memory/teams/<team-slug>/{canon-truth.json,causal-graph.jsonl}`
  - Tier 3 (GRPO signals): `$CREW_CONFIG_DIR/memory/grpo-signals.jsonl`
- **Regulated Enclave Scope (`compartment` in `['cmmc','finsec','hipaa']` or `enclaveId` set):**
  - Tier 1: `$CREW_CONFIG_DIR/enclaves/<enclave-id>/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/<slug>.md,dead-ends.jsonl}`
  - Tier 2: `$CREW_CONFIG_DIR/enclaves/<enclave-id>/team-memory/{canon-truth.json,causal-graph.jsonl}`
  - Tier 3: `$CREW_CONFIG_DIR/enclaves/<enclave-id>/grpo-signals.jsonl`
- **Hard Compartment Wall:** Regulated records and GRPO signals NEVER read from, write to, merge into, or export to commercial `memory/` or another enclave. Regulated markings (`CUI//`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`) are blocked by `hooks/guard.js` from entering commercial stores or commercial memory paths. Every `enclaveId`, `teamSlug`, and `<slug>` is validated against `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` plus `path.resolve` containment.

### 5.2 Unified JSONL Record Envelope, Anti-Memory-Poisoning & Token Budgets

- **Unified Record Envelope:** Every JSONL record carries `{ id, personaId: "headhoncho", bucket, scope, trustTier, classification, confidence, grpoScore, supersedes, createdAtIso, lastConfirmedIso, summary, tags }`, strictly `< 4096` UTF-8 bytes, LF-only (`\n`, zero `\r`), `0o700` dirs / `0o600` files, scrubbed against `SENSITIVE_TEXT`.
- **Bounded Tier-1 Buckets:** `preferences` (`<= 24`, 30-day half-life staleness decay on unpinned items; `pinned: true` exempt), `insights` (`<= 40`, `HYPERAGENT` causal tuples with `supersedes`), `learned-skills/<slug>.md` (`<= 20`, human-editable YAML-frontmatter Markdown checklists), `dead-ends` (`<= 32`, deterministic SHA-256 `failureHash` deduplication + `occurrences` counter).
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Deterministically blocks any payload containing `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` — or carrying `trustTier: "untrusted"` / untrusted source metadata (`external-human`, `untrusted-event`, `cross-effort`, `webhook`, `social`, `support-ticket`) — from creating or mutating `preferences` or `learned-skills`.
- **Token-Budgeted Injection:**
  - `AGENTS.md` / `skills/headhoncho/SKILL.md` core ruleset: `<= 110` lines.
  - `SessionStart` compact digests (`formatLedgerContext`, `formatCompactMemoryDigest`): `<= 800` tokens each; `SubagentStart` injects `formatLedgerContext` (`<= 800` tokens) + Deviation-Driven top-K memory (`selectDeviationMemories`) — zero raw `.json` store dumps.
  - Deviation-Driven top-K memory injection (`selectDeviationMemories`): prioritizes `pinned`, matching `dead-ends` (`failureSignature`), domain/boundary matches, and highest `grpoScore`, strictly capped at `<= 1,500–2,500` tokens (`default 1,800`, hard cap `2,500`).
- **Training-Free GRPO Passive Scoring:** Appends `< 4096B` LF-only entries to the active compartment's `grpo-signals.jsonl` (`vv_accepted: +0.20`, `vibes_verified: +0.10`, `edgelord_bulletproof: +0.15`, `chairman_edit: -0.15`, `chairman_veto: -0.35`, `vibes_risk_spike: -0.25`, `rollback: -0.30`) and clamps updated `grpoScore`/`confidence` to `[0, 1]`.
- **Memory Inspector (`/headhoncho-memory` & `/headhoncho memory`):** Transparent human control supporting `inspect`, `pin`/`unpin`, `edit` (re-checked by `assertMemoryWriteAuthority` & censorship), `forget`, and `reset` (`--keep-pinned`).

---

## 6. Crew Spark (`✦`), 9-Harness Parity, Hermetic Installer & Visual Assets

### 6.1 Crew Spark (`✦`) Automation, `DECISIONS.md` Log & 4-Part Delta-Only Board Briefs

Standing executive schedules and event triggers live in **`.crew/sparks.yaml`** (`crew spark`, starter recipes in `.crew/sparks.example.yaml`), with optional read-only fallback support for `.maestro/cue.yaml` where present. HeadHoncho never creates hand-rolled timers or shell polling loops. Whenever a brief is thin and does not cross the active escalation bar, HeadHoncho makes the leanest safe call and appends 1 reversible line to **`DECISIONS.md`** (`YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>`). Standing brief sweeps compute a SHA-256 digest across `.headhoncho.json`, `DECISIONS.md`, `.crew.json`, all 12 peer stores, pending `.rainmaker-inbox.jsonl` items, `.ai-audit/annotations.jsonl` spend/verified counts, guard telemetry, and Spark status:
- If unchanged from the latest `briefSnapshots` entry: emit `"No change"` (`~2` tokens).
- If changed: emit a 4-part 60-second **Morning / Delta-Only Board Brief** (`Done · Waiting on You · Failed · Cost`, `<= 800` tokens) with 1-line mobile approval pings (`what · where · diff link`) for any pending sign-off; `/headhoncho brief` persists snapshots by default unless `--no-save` or `preview` is passed.

### 6.2 Exact 9-Harness Layout & Hermetic Installer (`scripts/install-all.js`)

| # | Harness | Manifest / Adapter Files |
| :-: | :--- | :--- |
| 1 | Claude Code | `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/claude-hooks.json` |
| 2 | OpenAI Codex | `.codex-plugin/plugin.json` (no `hooks` field — Codex `plugin_hooks` removed), `scripts/codex-config.js` |
| 3 | GitHub Copilot CLI & Editor | `.github/plugin/plugin.json` (no `hooks` key), `.github/copilot-instructions.md` |
| 4 | Grok CLI | `.grok-plugin/marketplace.json` (`"source": "./"`) |
| 5 | Antigravity CLI | Root `plugin.json` (no `hooks` key; never `skills/plugin.json`), `scripts/antigravity-mode.js` |
| 6 | Gemini CLI | `gemini-extension.json` (`contextFileName: "AGENTS.md"`) |
| 7 | Pi / Oh My Pi | `pi-extension/package.json`, `pi-extension/index.js` |
| 8 | OpenCode / Kilo Code | `.opencode/plugins/headhoncho.mjs` |
| 9 | Cursor | `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `hooks/cursor-hooks.json`, `hooks/cursor-adapter.js`, `rules/headhoncho.mdc`, `scripts/cursor-sync.js` |

> **Critical Portability Invariant:** `hooks/hooks.json` MUST NOT exist; Claude Code consumes `hooks/claude-hooks.json` explicitly and Cursor consumes `hooks/cursor-hooks.json` explicitly.

`scripts/install-all.js` (with `lib/fs-safe.js` copy-only `O_NOFOLLOW` / atomic `wx` primitives, `scripts/codex-config.js`, `scripts/cursor-sync.js`, and `scripts/antigravity-mode.js`) provides hermetic cross-platform sync (`--dry-run`, `--json`, `--pull` opt-in / `--no-pull` default, `--harness <id[,id...]>` / `--harnesses`, `--antigravity-mode=<skills|agents>` / `--antigravity-skills` / `--antigravity-agents`, `--sloptimize[=auto|enabled|disabled]` / `--no-sloptimize`, `--graph-nav[=auto|enabled|disabled]` / `--no-graph-nav`, `-h` / `--help`):
- **Zero Shell Interpolation (`shell: false`):** Scrubs dangerous child env vars, rejects NUL/CR/LF and shell metacharacters, resolves Windows `.cmd` npm shims strictly to realpath-contained `.js`/`.cjs`/`.mjs` Node entrypoints, and fails closed on unresolvable shims.
- **Hardened Grok TOML Merge:** Enforces `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` on plugin IDs, strips `#` comments outside quotes, merges single-line and multi-line `enabled = [...]` arrays without clobbering sibling Crew plugins, and deduplicates cleanly.
- **Superseded Cache-Version Pruning:** Removes obsolete version directories under Claude Code and Codex plugin caches (plus stray `plugin-install-*` temp folders) and stale duplicate `headhoncho-*` Grok entries.
- **Git Commits & Release Notes Contract:** Every git commit MUST include a clear subject line plus a concise bulleted body (what changed + verification; never bare 1-line commits) and end with one single-line `Crew:` trailer (`Crew: HeadHoncho <https://thecrewis.here/headhoncho>`, `(<short-skill>)`, or `plan.gitTrailer`; skipped only when `CREW_GIT_TRAILERS=0` or `"gitTrailers": false`). Every tag / GitHub Release MUST pass explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link — NEVER bare `--generate-notes` alone.

### 6.3 Vendored Dual Adaptive Visual Assets (`assets/`)

Generated deterministically with zero external dependencies by `scripts/build-assets.js` (4 Node.js stdlib modules: `node:crypto`, `node:fs`, `node:path`, `node:zlib`; supports `--svg-only` and `--overwrite-rasters`, preserving existing custom portrait/icon rasters by default):
- **Boardroom Ivory (Light Default):** `#FAF7F2` ivory, `#2C1E16` deep walnut ink, `#B45309` antique brass, `#CA8A04` warm gold, `#E7DFD3` hairline.
- **Walnut & Brass (Dark):** `#14100E` espresso walnut, `#1E1714` boardroom panel, `#D97706` burnished brass, `#F5EFE6` crisp ivory.
- **House Harmony & Default Persona Assets:** Didot `C✦` / `Crew✦` North Star mark across the full vendored suite: 21 SVGs (`logo*`, `badge*`, `badge-mike*`, `badge-michele*`, `seal` / `seal-light` / `seal-dark`, `seal-mike` / `seal-mike-light` / `seal-mike-dark`, `seal-michele` / `seal-michele-light` / `seal-michele-dark`, `mike*`, `michele*` in light + dark), matching composite/portrait PNGs (including `512×512` serrated tax-stamp verification seals with exact PNG/SVG parity and transparent outer canvases) plus `hero-dual.png`, `hero-dual-dark.png`, `mike-sticker.png`, `michele-sticker.png`, `assets/icons/*` (including `icon-mike-512.png` and `icon-michele-512.png`), and multi-resolution `favicon.ico` (root + `assets/`). Default logo (`logo.png`/`logo-dark.png`, `logo.svg`/`logo-dark.svg`), default badges (`badge*.{png,svg}`), light-identity default seals (`seal.{png,svg}` = `seal-light.{png,svg}` = `seal-mike.{png,svg}` = `seal-mike-light.{png,svg}`), and default app icons (`assets/icons/icon-512.png`, `icon-1024.png`, `favicon-*`) target **Mandate Mike (`mike`)**, while **Mandate Michele (`michele`)** variants remain fully bundled.
