<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo.png">
    <img src="assets/logo.png" alt="HeadHoncho — Mandate Mike Logo" width="220">
  </picture>

  <h1>HeadHoncho — Mandate Mike</h1>

  <p><em>Mandate Mike (default) ↔ Mandate Michele — Dual-Mode Executive Governance for the Crew Universe</em></p>

  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/badge-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="assets/badge.svg">
      <img src="assets/badge.svg" alt="HeadHoncho · Mandate Mike — Charter-Aligned · Decisive · Accountable" height="32">
    </picture>
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/version-v0.2.0%20%C2%B7%20AGPL--3.0-44403c?style=flat-square&labelColor=1c1917" alt="v0.2.0 AGPL-3.0-only"></a>
    <img src="https://img.shields.io/badge/harnesses-9%20Harnesses-b45309?style=flat-square&labelColor=1c1917" alt="9 Harnesses">
    <img src="https://img.shields.io/badge/tests-123%20Tests%20Passing-78350f?style=flat-square&labelColor=1c1917" alt="123 Tests Passing">
    <img src="https://img.shields.io/badge/runtime-Zero%20Deps%20%C2%B7%20Node%20%3E%3D%2018-a16207?style=flat-square&labelColor=1c1917" alt="Zero Deps · Node >= 18">
    <img src="https://img.shields.io/badge/rails-SafeGateNonOverridable%20%C2%B7%20INV--LLM--06-92400e?style=flat-square&labelColor=1c1917" alt="SafeGateNonOverridable · INV-LLM-06">
  </p>

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dual-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-dual.png">
    <img src="assets/hero-dual.png" alt="HeadHoncho — Mandate Mike (default) &amp; Mandate Michele Dual-Mode Executive Governance" width="880">
  </picture>

  <p>
    <strong>Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.</strong><br>
    <sub>Calm in the war room. Ruthless on clarity. Switches cleanly between <code>Acting CEO</code> (Board posture) and <code>Chief of Staff</code> (CEO posture) across 9 AI coding harnesses.</sub>
  </p>
</div>

| Default Persona: **Mandate Mike** (`/headhoncho mike`) | Companion Persona: **Mandate Michele** (`/headhoncho michele`) | **3-Gate Verification Seal** (`512×512`) |
| :---: | :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/mike-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/mike.png"><img src="assets/mike.png" width="180" alt="Mandate Mike (Michael)"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/michele-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/michele.png"><img src="assets/michele.png" width="180" alt="Mandate Michele"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/seal-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/seal-light.png"><img src="assets/seal.png" width="210" alt="HeadHoncho — Mandate Mike 3-Gate Verification Seal"></picture> |

---

## How It Works: Core Workflow, Governance Ladder & Gates

When 13 specialist personas (`HeadHoncho`, `RainMaker`, `PropellerHead`, `NeckBeard`, `Hipster`, `EdgeLord`, `InfraSmith`, `StoryTeller`, `CloutChaser`, `UserChamp`, `RedLine`, `MeasureUp`, `DealMaker`) optimize for their own gates, cross-VP collisions are inevitable—and overnight **Crew Spark (`✦`)** runs shouldn't bury you in 12 pages of status theater.

HeadHoncho is the **Governance Layer** (`pipelinePriority: 10`, sole owner of `.headhoncho.json`). Its compact ruleset in [`AGENTS.md`](./AGENTS.md) (`45` lines, strictly `<= 110` line cap) mirrors [`skills/headhoncho/SKILL.md`](./skills/headhoncho/SKILL.md) (body after YAML frontmatter) byte-for-byte.

```mermaid
flowchart TB
    Human["👤 Human Founder / Chairman\n(Founder Charter + Chairman's Veto Rails)"]
    HH["🏛️ HeadHoncho (Mandate Mike / Michele)\nDual-Mode Executive · .headhoncho.json"]

    Human -->|"Autopilot (Board Posture)"| CEO["Acting CEO Mode\n• Resolves [CREW-PUSHBACK]\n• Reallocates within budget cap\n• Accepts Verified Value (VV)\n• 60s Delta-Only Board Brief"]
    Human -->|"Hands-On (CEO Posture)"| CoS["Chief of Staff Mode\n• Never usurps CEO seat\n• 1-Page Decision Briefs\n• Synthesizes VP dissent\n• Coordinates cross-squad launches"]

    CEO --> HH
    CoS --> HH

    HH -->|"[HEADHONCHO-DECISION]"| Build["Founding 5 Build Squad\nRainMaker · PropellerHead · NeckBeard\nHipster · EdgeLord"]
    HH -->|"[HEADHONCHO-DECISION]"| Ops["Ship & Run Squad\nInfraSmith · UserChamp · RedLine"]
    HH -->|"[HEADHONCHO-DECISION]"| Growth["Growth Squad\nStoryTeller · CloutChaser\nMeasureUp · DealMaker"]
```

### Dual-Mode Operating Model

| Mode | Triggering Posture | Authority & Behavior | Hard Boundaries |
| :--- | :--- | :--- | :--- |
| **`Acting CEO`** (`acting-ceo`) | `Autopilot` (`Board / Owner`) | Breaks cross-VP `[CREW-PUSHBACK]` deadlocks inside Charter bounds; logs thin-brief assumptions in 1 reversible line to `DECISIONS.md`; reallocates within budget caps; accepts **Verified Value (`VV`)** once all active peer gates and `.ai-audit/` VIBES pass; delivers 4-part 60-second **Delta-Only Board Briefs** (`<= 800` tokens, or `"No change"`). | **Worktree-Only Autopilot (`INV-LLM-06`):** new threads start Supervised; unattended write/exec unlocks only inside an isolated git worktree (`CREW_PORT_BASE`, `CREW_DB_PATH`, `CREW_TMP_DIR`), never directly on the main checkout. Never overrides any Chairman's Veto rail. |
| **`Chief of Staff`** (`chief-of-staff`) | `Hands-On` (`Critical Only` / `Strategic` / `Boardroom`) | Never usurps the CEO seat (`binding: false`). Synthesizes VP dissent into one crisp Decision Brief (2–3 options, steel-manned dissent, recommendation) and coordinates cross-squad launches. | Hands final rulings and `VV` sign-offs cleanly to the human CEO with 1-line mobile pings (`what · where · diff link`). |

### Executive Governance Ladder

1. **No change** → emit `"No change"` (zero status theater).
2. **Thin brief below escalation bar** → make the leanest safe call, append 1 reversible line to `DECISIONS.md` (`YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>`), keep moving.
3. **Single-VP domain** → route directly to the owning VP without executive ceremony.
4. **Chairman's Veto rail tripped** → hard-stop (`veto_check=blocked`, `binding=false`), emit 1-line mobile ping (`what · where · diff link`) + 3-line escalation brief; never override.
5. **Hands-On (`Chief of Staff`)** → emit one structured Decision Brief; never usurp CEO seat.
6. **Autopilot (`Acting CEO`, isolated worktree only)** → emit binding `[HEADHONCHO-DECISION]`, persist to `.headhoncho.json`, assign `Next Owner`.

### The Three Non-Negotiable Gates

1. **Charter-Aligned:** Honors the Founder Charter, **Worktree-Only Autopilot (`INV-LLM-06`)**, and all six Chairman's Veto rails.
2. **Decisive:** Breaks cross-VP deadlocks with one concrete ruling (`Acting CEO`) or Decision Brief (`Chief of Staff`) via `[HEADHONCHO-DECISION]`, and logs thin-brief calls to `DECISIONS.md`.
3. **Accountable:** Accepts `VV` only when active peer gates (`NeckBeard`, `Hipster`, `EdgeLord`, `InfraSmith`, `RedLine`, `MeasureUp`) and read-only `.ai-audit/` [VIBES](https://www.itsavibe.ai) provenance pass. Reports 4-part deltas (`Done · Waiting on You · Failed · Cost`, `<= 800` tokens) and ends every reply with **Charter check**, **Decision / Brief**, and **Accountability proof**.

### Six Non-Overridable Chairman's Veto Rails

Even under `Autopilot` (`acting-ceo`), HeadHoncho fails closed and stops when any rail trips:

1. **`SafeGateNonOverridable`** — blocks bypassing active `NeckBeard` / `EdgeLord` security or trust-boundary failures, or tampering with `.ai-audit/` VIBES.
2. **`WorktreeOnlyAutopilot (INV-LLM-06)`** — unattended Autopilot write/exec requires an isolated git worktree, never the primary checkout.
3. **`hardBudgetCapUsd`** — enforces `min(charter.hardBudgetCapUsd, crewPolicy.missionBudgetCapUsd)`.
4. **`DeleteData & Irreversible Migrations`** — stops destructive data/state loss, schema/DB migrations, and unconfirmed prod deploys.
5. **`alwaysConfirmActions`** — `database-migration`, `production-deploy`, `public-publish`, `delete-data`, `legal-commitment` (unioned with `.crew.json`), unless covered by a non-forbidden delegation.
6. **`Regulated Stage & Propose (INV-DC-10)`** — inside `cmmc`, `finsec`, or `hipaa` compartments (or any non-null `enclaveId`), regulated promotions require signed human Chairman approval.

### Grounded Candor, Standalone Standby, Crew Spark & Git Release Policy

- **Grounded Candor (Anti-Sycophancy):** Zero filler praise or compliment sandwiches. Lead with substance, state unknowns, enforce the 3 Gates first, and hold valid objections under social pressure absent new verifiable facts or a logged `DECISIONS.md` override (Chairman's Veto rails remain locked).
- **Standalone Silent Standby Default:** Every shipped `skills/*/SKILL.md` declares `disable-model-invocation: true`. In standalone sessions, hooks emit **0 bytes** on `SessionStart`, ordinary prompts, generic subagents, and `PreToolUse` until you explicitly run `/headhoncho <prompt>` (one-shot turn), `/headhoncho on|lite|full|paranoid`, `/crew on` (relevance-gated whole-Crew mode), or set an env opt-in (`CREW_ACTIVE_PERSONA`, `CREW_SOLO_PERSONA`, `CREW_ENABLED=1`, `CREW_EAGER_LOAD=1`, `HEADHONCHO_LEVEL`, `HEADHONCHO_AUTO_ACTIVATE=1`).
- **Crew Spark (`✦`) Automation:** Reads standing executive brief/governance triggers from `.crew/sparks.yaml` (see [`.crew/sparks.example.yaml`](./.crew/sparks.example.yaml)) with optional `.maestro/cue.yaml` read-fallback compatibility.
- **Git Commits & Release Notes Policy:** Every commit MUST include a clear subject line, a concise bulleted body (what changed + verification), and one single-line `Crew:` trailer (`Crew: HeadHoncho <https://thecrewis.here/headhoncho>`, `(<short-skill>)`, or `plan.gitTrailer`; opt out via `CREW_GIT_TRAILERS=0` or `"gitTrailers": false` in `.crew.json` or `$CREW_CONFIG_DIR/registry.json`). Every tag / GitHub Release MUST include explicit written Markdown release notes (`--notes` / `--notes-file` covering `## What's Changed`, highlights, commits, verification, and a `**Full Changelog**` compare link) — never bare `--generate-notes`.

---

## Included Skills, Subagents, Commands & 3-Tier Memory

### Shipped Skills (5)

| Skill | Mode / Role | Subcommands & Arguments |
| :--- | :--- | :--- |
| [`headhoncho`](./skills/headhoncho/SKILL.md) | Core Dual-Mode Executive ruleset (`AGENTS.md` parity, 45 lines), Governance Ladder, `INV-LLM-06`, 3 Gates | `[on\|lite\|full\|paranoid\|off\|status\|persona mike\|michele\|mode autopilot\|hands-on\|brief\|arbitrate\|charter\|decide\|budget\|enclave\|vv\|memory\|crew\|spark\|share on\|off]` |
| [`headhoncho-brief`](./skills/headhoncho-brief/SKILL.md) | 4-Part 60-second **Delta-Only Board Briefs** (`Done · Waiting on You · Failed · Cost`, `<= 800` tokens; `"No change"` when quiet) & `VV` readiness | `[--no-save\|preview]` (default persists snapshot to `.headhoncho.json`) |
| [`headhoncho-arbitrate`](./skills/headhoncho-arbitrate/SKILL.md) | Cross-VP `[CREW-PUSHBACK]` deadlock arbitration across all 12 peer personas; emits `[HEADHONCHO-DECISION]` | `[<CREW-PUSHBACK block> \| <peerA> vs <peerB>: <conflict>]` |
| [`headhoncho-charter`](./skills/headhoncho-charter/SKILL.md) | Founder Charter & Chairman's Veto management in `.headhoncho.json` (read-only `.crew.json`) | `[show\|mission <text>\|budget <usd>\|enclave <commercial\|cmmc\|finsec\|hipaa>\|mode autopilot\|hands-on\|delegate <action>]` |
| [`headhoncho-memory`](./skills/headhoncho-memory/SKILL.md) | Unified `$CREW_CONFIG_DIR` 3-Tier Memory Inspector, Compartment Wall & Anti-Memory-Poisoning audits | `[inspect [bucket]\|pin <bucket> <id>\|unpin <bucket> <id>\|edit <bucket> <id> <text>\|forget <bucket> <id>\|reset [bucket] [--keep-pinned]]` |

### Vendored Subagents (2)

| Subagent | Role & Permissions | Constraints |
| :--- | :--- | :--- |
| [`agents/headhoncho.md`](./agents/headhoncho.md) | Writer / Executive subagent for Charter enforcement, cross-VP arbitration, `VV` gating, and Delta Briefs (sole writer of `.headhoncho.json`) | `maxTurns: 30`, `disallowedTools: Agent, Task, TeamCreate` |
| [`agents/headhoncho-auditor.md`](./agents/headhoncho-auditor.md) | Strictly read-only Charter, Chairman's Veto, 12-peer `VV`, Enclave Wall, and Anti-Memory-Poisoning verifier (`[HEADHONCHO-AUDIT]`) | `permissionMode: plan`, `maxTurns: 20`, `disallowedTools: Agent, Task, TeamCreate, Write, Edit, MultiEdit, NotebookEdit` |

### Slash Commands, Aliases, Levels & Postures

| Surface | Values / Syntax | Behavior |
| :--- | :--- | :--- |
| **Aliases** | `/headhoncho`, `/mandate`, `/mike`, `/michele` (also `@` / `$` prefixes), `/crew on\|off\|status` | Direct `/mike` or `/michele` switches persona; `/headhoncho <prompt>` runs one-shot; `/crew on` enables lazy relevance-gated Crew mode. |
| **Levels** | `lite`, `full`, `paranoid` (alias `ultra`), `off` (`stop headhoncho`) | Controls governance strictness for the active session; `off` returns to silent standby. |
| **Postures / Modes** | `autopilot` / `acting-ceo` (`board`, `owner`, `ceo`) vs `hands-on` / `chief-of-staff` (`cos`, `critical-only`, `strategic`, `boardroom`) | Switches dual-mode authority without weakening Charter bounds or Chairman's Veto rails. |
| **Core Verbs** | `status`, `persona`, `mode`, `brief`, `arbitrate`, `charter`, `decide`, `budget`, `enclave`, `vv`, `crew`, `spark`, `share`, `memory` | Routed directly by [`hooks/prompt.js`](./hooks/prompt.js) (`UserPromptSubmit`). |

### Unified 3-Tier Memory (`$CREW_CONFIG_DIR`, default `~/.config/crew`)

All persistent memory lives strictly under `$CREW_CONFIG_DIR` (never inline in `.headhoncho.json`):

- **Commercial Scope (`compartment: "commercial"`, `enclaveId: null`):**
  - **Tier 1 (4 bounded buckets):** `$CREW_CONFIG_DIR/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/<slug>.md,dead-ends.jsonl}` (hard caps: `24` preferences, `40` insights, `20` learned-skills, `32` dead-ends; `< 4096`-byte LF-only Unified Record Envelope).
  - **Tier 2 (team shared):** `$CREW_CONFIG_DIR/memory/teams/<team-slug>/{canon-truth.json,causal-graph.jsonl}`.
  - **Tier 3 (GRPO signals):** `$CREW_CONFIG_DIR/memory/grpo-signals.jsonl`.
- **Regulated Enclave Scope (`cmmc`, `finsec`, `hipaa` or non-null `enclaveId` — Hard Compliance Compartment Wall):**
  - **Tier 1:** `$CREW_CONFIG_DIR/enclaves/<enclave-id>/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/<slug>.md,dead-ends.jsonl}`
  - **Tier 2:** `$CREW_CONFIG_DIR/enclaves/<enclave-id>/team-memory/{canon-truth.json,causal-graph.jsonl}`
  - **Tier 3:** `$CREW_CONFIG_DIR/enclaves/<enclave-id>/grpo-signals.jsonl`
- **Token Budgets & Write Authority:** Store digest `<= 800` tokens (zero raw `.json` dumps); Deviation-Driven Top-K injection `1,800` tokens default / `2,500` tokens hard cap; **Anti-Memory-Poisoning Gate** deterministically blocks `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` from mutating `preferences` or `learned-skills`.

---

## Quick Install & Multi-Harness Setup (9 Harnesses + Crew Registry)

One hermetic, zero-dependency command syncs all detected harnesses and atomically registers HeadHoncho in `$CREW_CONFIG_DIR/registry/personas/headhoncho.json` + `presence.jsonl`:

```bash
# Sync all detected harnesses + Crew Registry (or: npm run sync)
node scripts/install-all.js

# Preview detected harnesses, target paths & tooling policy without writing files
node scripts/install-all.js --dry-run

# Target specific harness(es) only (CSV or repeated)
node scripts/install-all.js --harness claude,cursor

# Opt-in git pull --ff-only origin main before syncing (off by default)
node scripts/install-all.js --pull

# Antigravity CLI: default is 1x skills-only (--antigravity-mode=skills); opt into 4x custom agents reversibly:
node scripts/install-all.js --harness antigravity --antigravity-mode=agents
# or shorthand --antigravity-agents / env CREW_ANTIGRAVITY_MODE=agents

# Tooling integration (SlopTimize & RustyGraphify Graph Nav; explicit values require `=`):
node scripts/install-all.js --sloptimize --graph-nav
node scripts/install-all.js --no-sloptimize --no-graph-nav
```

| Harness (`--harness` ID) | Native CLI / Installer Sync |
| :--- | :--- |
| **Claude Code** (`claude`) | `claude plugin marketplace add openasocket/HeadHoncho && claude plugin install headhoncho@headhoncho` |
| **OpenAI Codex** (`codex`) | `codex plugin marketplace add openasocket/HeadHoncho && codex plugin add headhoncho@headhoncho` (plus `scripts/codex-config.js` migration & cache pruning) |
| **GitHub Copilot CLI** (`copilot`) | `copilot plugin marketplace add openasocket/HeadHoncho && copilot plugin install headhoncho@headhoncho` |
| **Grok CLI** (`grok`) | `grok plugin install openasocket/HeadHoncho --trust` (hardened `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` TOML merge & stale duplicate pruning) |
| **Antigravity CLI** (`antigravity`) | `agy plugin install https://github.com/openasocket/HeadHoncho` (`node scripts/install-all.js` applies `1x` skills-only mode by default via `--antigravity-mode=skills`) |
| **Gemini CLI** (`gemini`) | `gemini extensions install https://github.com/openasocket/HeadHoncho` (auto-synced by `node scripts/install-all.js` via copy-only into `~/.gemini/extensions/headhoncho/`) |
| **Pi / Oh My Pi** (`pi`) | `pi install <repo-path>` (auto-synced by `node scripts/install-all.js` for `pi` and/or `omp`) |
| **OpenCode / Kilo Code** (`opencode`) | Auto-synced via `node scripts/install-all.js` (copy-only `headhoncho.mjs` into `$XDG_CONFIG_HOME/opencode/plugins/`) |
| **Cursor** (`cursor`) | Auto-synced via `node scripts/install-all.js --harness cursor` (`plugins/headhoncho/`, `skills/`, `agents/`, `rules/headhoncho.mdc`, merged `hooks.json`) |
| **Crew Registry** | Atomically writes `$CREW_CONFIG_DIR/registry/personas/headhoncho.json` + `$CREW_CONFIG_DIR/registry/presence.jsonl` + `agents/headhoncho/config.json` |

**Key Environment Variables:** `CREW_CONFIG_DIR`, `CREW_ANTIGRAVITY_MODE`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `CURSOR_CONFIG_DIR`, `XDG_CONFIG_HOME`, `CREW_SLOPTIMIZE_MODE`, `CREW_GRAPH_NAVIGATION_MODE`, `ST_DISABLED`.

See [`INSTALL.md`](./INSTALL.md) for the full CLI flag reference, per-harness destination paths, Antigravity `1x`/`4x` mechanics, and security guarantees.

---

## Usage Examples & Outputs

### 1. One-Shot Invocation & Whole-Crew Activation

```text
/headhoncho arbitrate neckbeard vs storyteller: ship demo bypass flag on checkout endpoint
/crew on
```

### 2. Canonical `[HEADHONCHO-DECISION]` Wire Envelope

```text
[HEADHONCHO-DECISION id=HH-01 mode=acting-ceo posture=autopilot charter=aligned veto_check=pass]
Decision: Ship boundary sanitizer as P0-MUST-FIX; defer optional export flags below cutline.
Dissent Noted: StoryTeller flagged demo demand; logged with v0.2 trigger.
Budget / VV Action: $0 delta; VV acceptance gated on EdgeLord 0-breach report.
Next Owner: neckbeard,edgelord

Charter check: Founder Charter aligned; INV-LLM-06 worktree lock & Chairman Veto rails intact.
Decision / Brief: Acting CEO ruling breaking VP deadlock without adding trust bridges.
Accountability proof: Persisted in .headhoncho.json (HH-01); verified via npm test + VIBES.
```

### 3. 4-Part 60-Second Delta-Only Board Brief (`/headhoncho-brief`)

Returns `"No change"` verbatim when nothing material changed since the previous snapshot; otherwise emits `<= 800` tokens:

```text
## Board Brief — Delta (acting-ceo | autopilot | commercial)
- **Done:** Accepted VV-14 (+3 VV); HH-01 resolved neckbeard vs storyteller; 1 DECISIONS.md assumption logged; 2 .crew/sparks.yaml sparks healthy.
- **Waiting on You:** Approve Postgres index migration · db/migrations/0042.sql · PR #118
- **Failed:** 0 failing peer gates · 0 VIBES integrity errors · 1 guard block (crew-policy-tamper).
- **Cost:** $12.40 / $50.00 (+$1.85 delta) · 18/18 VIBES verified · GRPO net +0.45.

Charter check: Commercial scope aligned; INV-LLM-06 worktree-only Autopilot & Veto rails intact.
Decision / Brief: 4-part Delta Brief with 1 Chairman migration sign-off ping.
Accountability proof: Snapshot snap-042 persisted in .headhoncho.json; VIBES + peer gates PASS.
```

### 4. Reversible 1-Line `DECISIONS.md` Entry (`/headhoncho decide`)

```text
/headhoncho decide Default brief snapshot persistence to on | Keeps delta digests deterministic across sparks | Pass --no-save to preview without updating .headhoncho.json
```

Appends:

```text
2026-04-12 | headhoncho | Default brief snapshot persistence to on | Keeps delta digests deterministic across sparks | revert: Pass --no-save to preview without updating .headhoncho.json
```

### 5. Unified 3-Tier Memory Inspector (`/headhoncho-memory inspect`)

```text
HEADHONCHO 3-Tier Memory Inspector (commercial/my-repo):
HeadHoncho Memory Digest ($CREW_CONFIG_DIR · commercial/my-repo):
Tier-1 Buckets: preferences=1/24 (1 pinned), insights=1/40, learned-skills=1/20, dead-ends=0/32
Tier-2 Team: canon-truth=1 key(s), causal-graph=2 edge(s) | Tier-3 GRPO: 4 signal(s) (net +0.45)
Pinned Preferences: pref-01: Keep Board Briefs strictly 4-part delta <= 800 tokens
Learned Skills: delta-brief-triage
- preferences (1):
  • pref-01 [PIN] (conf=0.95, grpo=0.70): Keep Board Briefs strictly 4-part delta <= 800 tokens
- insights (1):
  • ins-03 (conf=0.82, grpo=0.60): Require EdgeLord 0-breach report prior to VV acceptance
- learned-skills (1):
  • skill-01 (conf=0.88, grpo=0.65): Route quiet periods to verbatim "No change" without status theater
- dead-ends: (empty)
Tier-3 GRPO: 4 signal(s), net delta +0.45.
```

---

## Verification, Testing & Safety Guarantees

```bash
# Run the full zero-dependency test suite (123 tests across 16 test files)
npm test

# Audit exact package tarball contents (zero PNG/ICO/test/build-assets leakage)
npm pack --dry-run
```

- **Test & CI Matrix:** `npm test` runs `node --test test/*.test.js` (**123 tests across 16 test files**, zero runtime dependencies, Node `>= 18`). [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on `Node 18 / 20 / 22` with read-only `permissions: contents: read`, executing `npm test`, SVG XML well-formedness validation, and `npm pack --dry-run` allowlist verification.
- **Filesystem Safety ([`lib/fs-safe.js`](./lib/fs-safe.js)):** Enforces `O_NOFOLLOW` where supported, refuses leaf/ancestor/nested symlinks fail-closed, reads regular files with strict byte caps, and performs atomic `wx` sibling-temp writes with guaranteed `.tmp` cleanup.
- **Shell-Free Subprocess Execution:** `scripts/install-all.js` and `scripts/codex-config.js` execute with `shell: false` unconditionally, scrub dangerous loader/git env vars, and resolve Windows npm `.cmd` shims to verified directory-contained Node entrypoints (`resolveCmdShim` / `buildSafeSpawnSpec`).
- **Fail-Closed Parsers & Runtime Guard:** Malformed JSON or TOML (`mergeGrokEnabledPluginsToml`, `mergeCodexConfigToml`, `mergeCursorHooksJson`) fails closed without clobbering user configs. [`hooks/guard.js`](./hooks/guard.js) enforces `PreToolUse` protection over `.ai-audit/`, `.crew.json`, sibling `.<peer>.json` stores, `.headhoncho.json` Veto rails, `INV-LLM-06` worktree-only Autopilot, compartment wall markings, anti-memory-poisoning, hardcoded secrets, and unsafe ops.
- **Deterministic Crypto (Zero `Math.random()`):** Zero `Math.random()` calls across hooks, lib, installer, adapters, and asset scripts; `node:crypto` powers all hashes and temp-file entropy.

---

## Crew Interface & Brand Assets

HeadHoncho uses a **Dual Adaptive** polarity harmonized with the Crew Universe Didot `C✦` / `Crew✦` house system: **Boardroom Ivory** (`#FAF7F2` / `#2C1E16` / `#B45309`) for light mode and **Walnut & Brass** (`#14100E` / `#1E1714` / `#D97706`) for dark mode.

| Asset Family | Light (**Boardroom Ivory**) | Dark (**Walnut & Brass**) | Exact Measured Dimensions |
| :--- | :--- | :--- | :--- |
| **Logo Lockup (Default: Mandate Mike)** | [`assets/logo.png`](./assets/logo.png) · [`assets/logo.svg`](./assets/logo.svg) | [`assets/logo-dark.png`](./assets/logo-dark.png) · [`assets/logo-dark.svg`](./assets/logo-dark.svg) | PNG `1024×1024` (Mandate Mike portrait) · SVG `540×132` (Mandate Mike wordmark) |
| **Hero Dual Banner** | [`assets/hero-dual.png`](./assets/hero-dual.png) | [`assets/hero-dual-dark.png`](./assets/hero-dual-dark.png) | PNG `1600×760` |
| **Governance Badges (Default: Mandate Mike)** | [`assets/badge.png`](./assets/badge.png) · [`assets/badge.svg`](./assets/badge.svg) *(+ Mike / Michele variants)* | [`assets/badge-dark.png`](./assets/badge-dark.png) · [`assets/badge-dark.svg`](./assets/badge-dark.svg) *(+ Mike / Michele variants)* | PNG `360×44` · SVG `600×44` |
| **Alter-Ego Portraits & Stickers** | [`assets/mike.png`](./assets/mike.png) · [`assets/michele.png`](./assets/michele.png) · [`assets/mike.svg`](./assets/mike.svg) · [`assets/michele.svg`](./assets/michele.svg) | [`assets/mike-dark.png`](./assets/mike-dark.png) · [`assets/michele-dark.png`](./assets/michele-dark.png) · [`assets/mike-dark.svg`](./assets/mike-dark.svg) · [`assets/michele-dark.svg`](./assets/michele-dark.svg) | Portrait PNGs `1024×1024` HiDPI · Emblems SVG `256×256` · Stickers ([`mike-sticker.png`](./assets/mike-sticker.png) / [`michele-sticker.png`](./assets/michele-sticker.png)) `1024×1024` |
| **Verification Seals (Light-Identity Default: Mandate Mike)** | [`assets/seal.png`](./assets/seal.png) · [`assets/seal-light.png`](./assets/seal-light.png) · [`assets/seal.svg`](./assets/seal.svg) · [`assets/seal-light.svg`](./assets/seal-light.svg) *(+ Mike / Michele `-light` variants)* | [`assets/seal-dark.png`](./assets/seal-dark.png) · [`assets/seal-dark.svg`](./assets/seal-dark.svg) *(+ Mike / Michele `-dark` variants)* | PNG `512×512` · SVG `512×512` *(serrated tax-stamp medallion, transparent outer canvas)* |
| **App Icons & Favicons** | [`assets/icons/`](./assets/icons) (`favicon-16x16.png` … `icon-1024.png`, `icon-mike-512.png`, `icon-michele-512.png`) | [`favicon.ico`](./favicon.ico) · [`assets/favicon.ico`](./assets/favicon.ico) | PNG `16×16` to `1024×1024` · 6-frame ICO (`16/32/48/64/128/256`) |

Rebuild deterministic visual assets with zero external dependencies:

```bash
npm run assets:build
# Equivalent CLI options:
node scripts/build-assets.js --svg-only          # Regenerate assets/*.svg only
node scripts/build-assets.js --overwrite-rasters # Replace protected custom portrait/hero/icon PNGs
```

By default, `node scripts/build-assets.js` preserves custom comic-ink portrait, hero, and icon PNGs unless `--overwrite-rasters` is passed.

---

## Documentation, Crew Universe & License

- **Docs & Specs:** [`AGENTS.md`](./AGENTS.md) · [`INSTALL.md`](./INSTALL.md) · [`SPEC.md`](./SPEC.md) · [`CREW_PROTOCOL.md`](./CREW_PROTOCOL.md)
- **Crew Universe:** [thecrewis.here](https://thecrewis.here) · [thecrewis.here/headhoncho](https://thecrewis.here/headhoncho)
- **License:** AGPL-3.0-only — see [LICENSE](./LICENSE). Commercial dual-licensing for proprietary or closed-source use is available via [thecrewis.here](https://thecrewis.here).
