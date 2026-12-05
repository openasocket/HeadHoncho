# The 13-Persona Crew Universe Protocol, Single-Owner State & Unified 3-Tier Memory Architecture

This document defines the canonical inter-agent contract, 13-persona `CREW_PIPELINE_ORDER`, single-owner repo-local state stores, read-only `.ai-audit/` & `.crew.json` write-protection, lock-free `.rainmaker-inbox.jsonl` intake queue, canonical wire envelopes, **Crew Spark (`✦`)** automation boundaries, **Regulated Team** enclave isolation rails, **Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Self-Improvement Framework**, and **9-Harness Parity** for the **13-Persona Universal Crew Universe** (Founding 5 Build Squad + Governance Layer + Ship & Run + Growth).

---

## 1. Universal Crew Roster (13 Personas) & Canonical `CREW_PIPELINE_ORDER`

All 13 persona repositories MUST use this **exact** `CREW_PIPELINE_ORDER` array in `hooks/ensemble.js` for deterministic leader election (`isEnsembleLeader`) and domain-routed reply footers so no split-brain occurs when multiple personas are installed in Ensemble Mode:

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

### 1.1 Governance Layer (Executive Orchestration)
| # | Handle & Slash Cmd | Alter-Ego Pair | Role | Theme Posture | 3 Non-Negotiable Gates | Single-Owner Store |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **6** | **`HeadHoncho`** (`/headhoncho`) | **Mandate Mike / Michele** *(Michael ↔ Michele)* | Dual-Mode Executive (`Acting CEO` on Autopilot ↔ `Chief of Staff` Hands-On) | Dual Adaptive *(Boardroom Ivory / Walnut & Brass Dark)* | **Charter-Aligned · Decisive · Accountable** | `.headhoncho.json` |

### 1.2 Founding 5 — Core Build & Verification Squad
| # | Handle & Slash Cmd | Alter-Ego Pair | Role | Theme Posture | 3 Non-Negotiable Gates | Single-Owner Store |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **`RainMaker`** (`/rainmaker`) | **Value Val** *(Valentina ↔ Valentino)* | VP of Product, Market Strategy, 80% Cutline & ROI | Dual Adaptive | **Valuable · Cut-to-Bone · Measured** | `.rainmaker.json` + `.rainmaker-inbox.jsonl` |
| **2** | **`PropellerHead`** (`/propellerhead`) | **Decomp Danny / Dani** *(Daniel ↔ Daniella)* | VP of Architecture, Disjoint DAG & Post-Mortems | Dual Adaptive | **Atomic · Root-Proven · Immunized** | `.propellerhead.json` |
| **3** | **`NeckBeard`** (`/neckbeard`) | **Ashy Larry / Lari** *(Lawrence ↔ Lauren)* | Principal Systems, Security & Scale Engineer | **Dark-Only** | **Safe · Fast@Load · Done** | `.neckbeard.json` |
| **4** | **`Hipster`** (`/hipster`) | **Slick Sammy** *(Samuel ↔ Samantha)* | VP of Design, 5s UX/DX & Live-Glass Verifier | **Multi-Theme (4)** | **Obvious · Polished · Live-Verified** | `.hipster.json` |
| **5** | **`EdgeLord`** (`/edgelord`) | **Ruckus Ronnie** *(Ron ↔ Ronica)* | Head of Adversarial Red-Team & Chaos QA | **Dark-Only** | **Broken-or-Bulletproof · No-Mocks · Logged-to-Inbox** | `.edgelord.json` |

### 1.3 Ship & Run + Growth Expansion Roster (7 Personas)
| # | Handle & Slash Cmd | Alter-Ego Pair | Squad & Role | 3 Non-Negotiable Gates | Single-Owner Store |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **7** | **`InfraSmith`** (`/infrasmith`) | **Zero-Downtime Zack / Zoe** | **Ship & Run** — CloudOps, DevOps & SRE | **IaC-Reproducible · Observable-or-Rollback · FinOps-Capped** | `.infrasmith.json` |
| **8** | **`StoryTeller`** (`/storyteller`) | **Narrative Nate / Nora** | **Growth** — Strategic Marketing & Positioning | **Differentiated · Proof-Backed · Attribution-Wired** | `.storyteller.json` |
| **9** | **`CloutChaser`** (`/cloutchaser`) | **Viral Vic** *(Victor ↔ Victoria)* | **Growth** — Social Media & Community Manager | **Human-Voice · Platform-Native · Safe-to-Publish** | `.cloutchaser.json` |
| **10** | **`UserChamp`** (`/userchamp`) | **Rescue Ray / Rae** | **Ship & Run** — Customer Success & Frontline Support | **Empathetic-Not-Robotic · Repro-Verified · Closed-Loop** | `.userchamp.json` |
| **11** | **`RedLine`** (`/redline`) | **Juris Jules** *(Julian ↔ Julia)* | **Ship & Run** — Legal, Privacy & Platform Policy | **Policy-Matches-Code · License-Clean · Regulatory-Ready** | `.redline.json` |
| **12** | **`MeasureUp`** (`/measureup`) | **Delta Dave / Dana** | **Growth** — Data, Analytics & Unit Economics | **Instrumented-Clean · Statistically-Honest · Margin-Positive** | `.measureup.json` |
| **13** | **`DealMaker`** (`/dealmaker`) | **Quota Quinn** *(Quincy ↔ Quinn)* | **Growth** — Sales & Revenue Closer | **ICP-Qualified · Value-Not-Spam · Pipeline-Truth** | `.dealmaker.json` |

Every Universal persona and every **`DomainCraft`** vertical specialist pack (`CMMC 2.0`, `FinSec`, `HIPAA`, `3D/CAD`, etc.) implements this exact same **Crew Persona Contract**: `AGENTS.md` (`<= 110` lines), 3 Non-Negotiable Gates, Decision Ladder, single-owner `.json` store, canonical wire block, switchable alter-egos, rigor slider (`lite|full|paranoid|off`), `VV` attribution, and unified `$CREW_CONFIG_DIR` 3-Tier Memory.

---

## 2. Design Principles: Loose Coupling, Single-Owner State & Chairman's Veto

- **Independent Installation:** Every persona repo (e.g., `openasocket/HeadHoncho`, `openasocket/RainMaker`, `openasocket/NeckBeard`) is a standalone 9-harness plugin. Any persona operates cleanly solo with zero dependencies on sibling plugins.
- **Automatic Peer Discovery, Canon §4.5 Drop-In Registry & Ensemble Coexistence:** Each persona publishes its validated `crew-persona.json` manifest (with `installerTargets` stripped) atomically to `$CREW_CONFIG_DIR/registry/personas/<id>.json` and appends a `< 4096`B LF-only install event to `$CREW_CONFIG_DIR/registry/presence.jsonl` (Canon §4.5). On load, `hooks/ensemble.js` enforces anti-hijack validation (`O_NOFOLLOW`, `<= 32768`B, strict `storeFile === ".<id>.json"`, core priority pinning / non-core clamp `>= 200`, zero URLs/local paths/secrets) and scopes filesystem scans to the active harness via `detectHarness()` / `CREW_HARNESS`. When 2+ Crew personas are active, `hooks/ensemble.js` elects a single Ensemble Leader using the canonical 13-persona `CREW_PIPELINE_ORDER` so `Crew Peers [active]` is emitted once and personas route footers by owning domain without stacking competing footers.
- **Single-Owner State Rule (Zero Write Races):**
  - Each persona is the **sole writer** to its own repo-local JSON store (`.headhoncho.json`, `.rainmaker.json`, `.propellerhead.json`, `.neckbeard.json`, `.hipster.json`, `.edgelord.json`, `.infrasmith.json`, `.storyteller.json`, `.cloutchaser.json`, `.userchamp.json`, `.redline.json`, `.measureup.json`, `.dealmaker.json`).
  - Parallel subagents and worker tasks (`HEADHONCHO_ROLE=worker`) are blocked by `hooks/guard.js` from mutating `.headhoncho.json` directly.
- **Read-Only `.ai-audit/` VIBES & `.crew.json` Write-Protection (`hooks/guard.js`):**
  - Immutable `.ai-audit/` VIBES files (`manifest.json`, `annotations.jsonl`, `blobs/`, `attestations/`, `incidents/`, `evidence/`, `wal/`, `audit.db*`, `.session_state.json`, `.pending*`) and the Crew Executive Policy store (`.crew.json`) are **strictly read-only** to every persona agent. `hooks/guard.js` normalizes POSIX paths to defeat `../` traversal and blocks file tools and shell commands targeting either surface.
  - `HeadHoncho` reads `.crew.json` (read-only) to inherit `escalationThreshold`, `missionBudgetCapUsd`, `alwaysConfirmActions`, and `customGuardrailRules`, and reads `.ai-audit/` (read-only) to verify VIBES provenance and spend before accepting `VV`.
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - Any persona or child subagent may **append** sanitized proposals, findings, friction reports, or breaches to `.rainmaker-inbox.jsonl` via atomic POSIX `O_APPEND`.
  - Every appended record MUST be valid single-line JSON, strictly **`< 4096` UTF-8 bytes**, **LF-only** (`\n`, zero `\r`), and `SENSITIVE_TEXT`-scrubbed.
  - **Only `RainMaker` (Value Val)** drains and ranks `.rainmaker-inbox.jsonl` into `.rainmaker.json`.
  - When cross-VP conflict or `[CREW-PUSHBACK]` cannot be settled inside a single VP's domain, it escalates to **`HeadHoncho` (Mandate Mike / Michele)**.
- **Chairman's Veto Non-Overridable Rails (`HeadHoncho` Hard Constraint):**
  - Even under `Autopilot` (`Acting CEO`), `HeadHoncho` can **NEVER** override:
    1. `SafeGateNonOverridable` (active `NeckBeard`/`EdgeLord` trust-boundary or security gate failures, VIBES DSSE audit integrity).
    2. `WorktreeOnlyAutopilot` (`INV-LLM-06`): new threads start **Supervised**; unattended Autopilot write/exec autonomy unlocks **only** inside an isolated git worktree (`CREW_PORT_BASE`, `CREW_DB_PATH`, `CREW_TMP_DIR`), never directly on the primary checkout.
    3. `hardBudgetCapUsd` (hard financial/token ceilings set by the Chairman or `.crew.json`).
    4. `DeleteData` & Irreversible Migrations (irreversible data deletion, schema/database migrations, destructive production state loss).
    5. `alwaysConfirmActions` (`database-migration`, `production-deploy`, `public-publish`, `delete-data`, `legal-commitment`) unless explicitly delegated by the human Chairman in the Founder Charter.
    6. **Regulated `Stage & Propose` Change-Control Lock (`INV-DC-10`):** Inside a regulated enclave (`cmmc`, `finsec`, `hipaa`), promotion of regulated `DomainCraft` datasets/tools/models or compliance boundary changes requires signed human Chairman sign-off and can never be auto-promoted under `Autopilot`.
- **1-Line `DECISIONS.md` Autonomous Assumption Log & 4-Part Delta Brief:**
  - When a brief is thin and stays below the active escalation bar, `HeadHoncho` makes the leanest safe call, appends 1 reversible line to `DECISIONS.md` (`YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>`), and keeps moving.
  - Standing morning/delta briefs (`<= 800` tokens, `"No change"` when quiet) use 4 scannable sections (`Done · Waiting on You · Failed · Cost`) with 1-line mobile approval pings (`what · where · diff link`).
- **Universal Censorship Guard (`PreToolUse`):**
  - Every Crew JSON store, `.rainmaker-inbox.jsonl`, `.crew/sparks.yaml`, and `$CREW_CONFIG_DIR` memory file is strictly censored against secrets, URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, emails, and absolute local filesystem paths.
- **Git Commits & Release Notes Policy:**
  - **Commit Structure & `Crew:` Trailer:** Every git commit MUST include a clear subject line plus a concise bulleted body describing what changed and how it was verified (never bare 1-line commits), followed by one single-line `Crew:` trailer (`Crew: HeadHoncho <https://thecrewis.here/headhoncho>`, `Crew: HeadHoncho (<short-skill>) <https://thecrewis.here/headhoncho>`, `plan.gitTrailer` during a FlashMob run, or combined personas linking `https://thecrewis.here`), skipped ONLY when opted out via `CREW_GIT_TRAILERS=0` or `"gitTrailers": false` in `.crew.json` / `$CREW_CONFIG_DIR/registry.json`.
  - **Explicit Release Notes:** Every tag / GitHub Release MUST include explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link — NEVER bare `--generate-notes` alone.

---

## 3. Single-Owner Store Schema: `.headhoncho.json`

Committed to Git by default (`shared: true`; `/headhoncho share off` relocates it to `$CREW_CONFIG_DIR/projects/headhoncho/<repo>-<hash>.json` — default `~/.config/crew/projects/headhoncho/...` — and adds `.headhoncho.json` to `.git/info/exclude`). Raw memory buckets live strictly in `$CREW_CONFIG_DIR` (Section 6), never dumped inline inside `.headhoncho.json`:

```json
{
  "shared": true,
  "persona": "mike",
  "mode": "chief-of-staff",
  "posture": "hands-on",
  "teamSlug": "default",
  "enclaveId": null,
  "compartment": "commercial",
  "charter": {
    "mission": "Ship verified high-leverage outcomes with zero security regressions and crisp Board accountability",
    "guardrails": [
      "Preserve SafeGateNonOverridable across all squads",
      "Enforce Worktree-Only Autopilot (INV-LLM-06) — never run unattended Autopilot on main checkout",
      "Require live-glass and hostile verification before accepting VV"
    ],
    "hardBudgetCapUsd": 50.0,
    "alwaysConfirmActions": [
      "database-migration",
      "production-deploy",
      "public-publish",
      "delete-data",
      "legal-commitment"
    ],
    "delegations": []
  },
  "vetoRails": {
    "safeGateNonOverridable": true,
    "worktreeOnlyAutopilot": true,
    "requireVerifiedVvProof": true,
    "blockUnconfirmedIrreversible": true,
    "regulatedStageAndPropose": true
  },
  "decisions": [
    {
      "id": "HH-01",
      "timestampIso": "2026-11-23T20:00:00Z",
      "mode": "acting-ceo",
      "posture": "autopilot",
      "topic": "Resolve RainMaker cutline vs NeckBeard boundary hardening",
      "decision": "Ship boundary sanitizer first as P0; defer optional export flags below cutline",
      "dissentNoted": "StoryTeller requested export flag for launch demo; deferred to v0.2",
      "budgetDeltaUsd": 0,
      "vvAccepted": 0,
      "nextOwner": "neckbeard,edgelord",
      "charterAligned": true,
      "vetoCheck": "pass",
      "proof": "test/hooks.test.js + EdgeLord 0 open breaches"
    }
  ],
  "vvAccepted": [
    {
      "taskId": "VAL-01",
      "vvPoints": 12.5,
      "acceptedBy": "acting-ceo",
      "timestampIso": "2026-11-23T20:15:00Z",
      "proof": "NeckBeard 3-Gate PASS + Hipster live-glass PASS + EdgeLord 0 breaches + VIBES verified",
      "verified": true
    }
  ],
  "briefSnapshots": [
    {
      "id": "BRIEF-01",
      "timestampIso": "2026-11-23T20:30:00Z",
      "digestHash": "a1b2c3d4",
      "summary": "1 decision logged, 12.5 VV accepted, 0 open breaches, $4.20 / $50.00 spend"
    }
  ],
  "memoryConfig": {
    "maxDigestTokens": 800,
    "maxInjectionTokens": 2500
  }
}
```

---

## 4. Canonical Wire Envelopes

### 4.1 `HeadHoncho` (`Mandate Mike / Michele`) → Executive Decision & CoS Brief Envelope
```text
[HEADHONCHO-DECISION id=HH-01 mode=acting-ceo|chief-of-staff posture=autopilot|hands-on charter=aligned veto_check=pass|blocked]
Decision: Ship boundary sanitizer as P0-MUST-FIX; keep optional export flags below cutline until v0.2.
Dissent Noted: StoryTeller flagged launch demo demand; recorded for next cycle trigger.
Budget / VV Action: $0 budget delta; 0 VV accepted pending EdgeLord 0-breach proof.
Next Owner: neckbeard,edgelord

Charter check: Founder Charter aligned; Chairman Veto rails intact (SafeGateNonOverridable=true, $4.20/$50.00 cap).
Decision / Brief: Acting CEO ruling issued breaking VP deadlock without expanding boundary surface.
Accountability proof: Tracked in .headhoncho.json (HH-01); VV acceptance gated on npm test + VIBES audit.
```

### 4.2 `[CREW-PUSHBACK]` Escalation Input (From Any Crew VP → `EscalationFilter` & `HeadHoncho`)
Canonical header format (`severity` MUST be one of `critical`, `strategic`, or `hard-block`; optional `vs=<peer>` identifies the opposing VP):
```text
[CREW-PUSHBACK id=PB-04 from=neckbeard severity=hard-block vs=storyteller]
Conflict: Requested public webhook bypasses HMAC verification to speed launch demo.
Evidence: Violates SafeGateNonOverridable and exposes unauthenticated command sink.
Recommendation: Enforce constant-time HMAC on 127.0.0.1 or escalate to Chairman.
```

### 4.3 `[CREW-SYNC]` Cross-Team Universe Broadcast (`universe.rs` / Crew Spark `✦`)
```text
[CREW-SYNC id=SYNC-204 from=headhoncho to=rainmaker,neckbeard kind=decision vv=12.5]
Topic: Charter Guardrail Lock — Chairman Veto & Anti-Memory-Poisoning Gate
Impact: All peer memory modules must target $CREW_CONFIG_DIR and block untrusted external payloads from mutating preferences or learned-skills.
Action: Triage via Value Val or inspect CREW_PROTOCOL.md §6.
```

### 4.4 Sibling Squad Wire Tags (Preserved 100%)
- `[RAINMAKER-TASK id=... priority=... budget=... assign=...]`
- `[PROPELLERHEAD-SPEC id=... mode=forward|ir slices=... invariant=...]`
- `[NECKBEARD-DONE id=... files=... hostile_test=... drift=...]`
- `[HIPSTER-VERIFIED id=... surface=... status=PASS|FAIL]`
- `[EDGELORD-REPORT id=... vectors=... breaches=... status=BULLETPROOF|BREACHED]`

---

## 5. Crew Spark (`✦`) Automation & Untrusted Input Boundaries

Standing executive automations (e.g., weekday 09:00 60-second Delta-Only Board Briefs, PR/Issue governance sweeps, `[CREW-SYNC]` broadcasts) use **Crew Spark (`✦`)** stored in **`.crew/sparks.yaml`** (see starter recipes in `.crew/sparks.example.yaml`) and managed via **`crew spark`** (preserving optional read-fallback compatibility for `.maestro/cue.yaml` where present — never branding Crew's automation system as "Crew Cue").

- **Untrusted External Wrapping:** Every external payload arriving from GitHub, webhooks, social feeds, support tickets, or sibling repositories MUST be wrapped in its explicit untrusted tag:
  - `<untrusted_external_human_data untrusted_data="true">` (`CloutChaser` / `UserChamp` live human feeds)
  - `<untrusted_event_data untrusted_data="true">` (`Crew Spark ✦` external event triggers)
  - `<untrusted_cross_effort_data source="<slug>" untrusted_data="true">` (`[CREW-SYNC]` cross-team payloads)
- **Delta-Only Brief Contract & Token Economics:** Standing Spark sweeps compare against the last `briefSnapshots` digest in `.headhoncho.json`; if nothing material changed, output `"No change"` (~2 tokens) with zero filler. When changed, emit a compact `<= 800`-token Delta-Only Board Brief with deterministic drill-down pointers.

---

## 6. Unified 3-Tier Memory & Self-Improvement Framework (`$CREW_CONFIG_DIR`)

Root directory defaults to **`~/.config/crew`** (overridable via **`CREW_CONFIG_DIR`** for tests and isolation). HeadHoncho NEVER invents divergent per-persona config or memory paths outside `$CREW_CONFIG_DIR`:

```text
$CREW_CONFIG_DIR/
├── memory/                                      # Non-regulated (commercial) scope
│   ├── agents/headhoncho/                       # Tier 1: Agent-Local Memory (4 bounded buckets)
│   │   ├── preferences.jsonl                    # User taste/style + confidence + anti-rut decay
│   │   ├── insights.jsonl                       # HYPERAGENT tuples (context->hypothesis->action->outcome->supersedes)
│   │   ├── learned-skills/<slug>.md             # Crystallized human-editable checklists/playbooks
│   │   └── dead-ends.jsonl                      # Cross-session INV-15 failure memory
│   ├── teams/<team-slug>/                       # Tier 2: Team Shared Memory
│   │   ├── canon-truth.json                     # Canonical brand/positioning/architecture decisions
│   │   └── causal-graph.jsonl                   # Cross-agent causal handoffs
│   └── grpo-signals.jsonl                       # Tier 3: Training-Free GRPO passive outcome signals (<4096B LF-only)
└── enclaves/<enclave-id>/                       # Regulated Teams (CMMC / FinSec / HIPAA — HARD COMPARTMENT WALL)
    ├── memory/agents/headhoncho/                # Same 4 buckets, strictly enclave-isolated (never bleeds out)
    │   ├── preferences.jsonl
    │   ├── insights.jsonl
    │   ├── learned-skills/<slug>.md
    │   └── dead-ends.jsonl
    ├── team-memory/                             # Enclave-isolated Tier 2 truth & causal graph
    │   ├── canon-truth.json
    │   └── causal-graph.jsonl
    └── grpo-signals.jsonl                       # Enclave-isolated GRPO signals (zero export to global pool)
```

- **Unified Record Envelope (JSONL lines strictly `< 4096` UTF-8 bytes, LF-only, `guard`-scrubbed):**
  ```json
  {
    "id": "mem-01",
    "personaId": "headhoncho",
    "bucket": "preferences|insights|learned-skills|dead-ends",
    "scope": "agent|team|enclave",
    "trustTier": "verified-human|deterministic-oracle|agent-distilled|untrusted",
    "classification": "commercial|cmmc|finsec|hipaa",
    "confidence": 0.9,
    "grpoScore": 0.85,
    "supersedes": null,
    "createdAtIso": "2026-11-23T20:00:00Z",
    "lastConfirmedIso": "2026-11-23T20:00:00Z",
    "summary": "Keep Board briefs under 60 seconds and delta-only",
    "tags": ["brief", "executive"]
  }
  ```
- **Hard Compliance Compartment Wall (`enclaves/<enclave-id>/`):** Regulated compartments (`cmmc`, `finsec`, `hipaa`) store ALL Tier-1 buckets, Tier-2 team memory, and Tier-3 `grpo-signals.jsonl` strictly inside `$CREW_CONFIG_DIR/enclaves/<enclave-id>/`. Regulated records and GRPO signals NEVER read from, merge into, or leak into commercial `$CREW_CONFIG_DIR/memory/` or a different enclave. All `enclaveId`, `teamSlug`, and `<slug>` identifiers are validated against `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` with `path.resolve` containment.
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Payloads tagged with `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` (or `trustTier: "untrusted"` / untrusted source metadata) are deterministically blocked from mutating `preferences` or `learned-skills`.
- **Standalone Silent Standby & Token-Budgeted Hook Injection:**
  - **Standalone Silent Standby (`hooks/activation.js`):** By default, standalone hooks stay 0-byte dormant on `SessionStart`, ordinary prompts, generic/utility/sibling subagents, and `PreToolUse` guard until explicitly activated via `/headhoncho <prompt>` (one-shot), `/headhoncho on|lite|full|paranoid`, `/crew on`, or explicit env opt-in (`CREW_ACTIVE_PERSONA`, `CREW_SOLO_PERSONA`, `CREW_ENABLED=1`, `CREW_EAGER_LOAD=1`, `HEADHONCHO_LEVEL`, `HEADHONCHO_AUTO_ACTIVATE=1`).
  - **Active Hook Injection:** `AGENTS.md <= 110` lines; once active, `SessionStart` injects **only** a compact ledger digest (`<= 800` tokens) + compact **memory digest** (`<= 800` tokens), while `SubagentStart` injects a compact ledger digest (`<= 800` tokens) + Deviation-Driven Top-K memory (`1,800` default / `2,500` hard cap) — never raw `.json` store dumps.
- **Training-Free GRPO Passive Scoring:** Objective signals (`vv_accepted`, `vibes_verified`, `edgelord_bulletproof`, `chairman_edit`, `chairman_veto`, `vibes_risk_spike`, `rollback`) append `< 4096B` LF-only entries to `grpo-signals.jsonl` (scoped to commercial or enclave) and update target `grpoScore`/`confidence` clamped to `[0, 1]`.
- **Transparent Human Control (Memory Inspector):** Exposed via `/headhoncho-memory` (and `/headhoncho memory`) supporting `inspect`, `pin`, `unpin`, `edit`, `forget`, and `reset` (`--keep-pinned`).

---

## 7. Exact 9-Harness Parity, Hermetic Installer & Vendored Visual Assets

HeadHoncho ships all 9 harness bindings plus a hermetic `scripts/install-all.js` — backed by `lib/fs-safe.js` (copy-only, `O_NOFOLLOW` reads/appends, atomic `wx` writes), `scripts/codex-config.js` (Codex `app-server` legacy `config.toml` migration), `scripts/cursor-sync.js` (Cursor plugin/rules/skills/agents/hooks sync), and `scripts/antigravity-mode.js` (`1x` skills vs. `4x` custom-agents toggle). Installer flags: `--dry-run`, `--json`, `--pull` (opt-in), `--no-pull` (default), `--harness <id[,id...]>` / `--harnesses`, `--antigravity-mode=<skills|agents>` / `--antigravity-skills` / `--antigravity-agents`, `--sloptimize[=auto|enabled|disabled]` / `--no-sloptimize`, `--graph-nav[=auto|enabled|disabled]` / `--no-graph-nav`, `-h` / `--help`. The installer enforces `shell: false` zero shell interpolation, safe `.cmd` shim resolution to verified contained Node entrypoints, `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` (1–64 chars, no leading/trailing hyphen) Grok TOML merge, superseded cache-version pruning, Canon §4.5 drop-in registration (`crew-persona.json` -> `$CREW_CONFIG_DIR/registry/personas/headhoncho.json` with `installerTargets` stripped + `presence.jsonl`), and ships vendored Dual Adaptive `assets/` (`logo`, `badge`, `seal`, `mike`, `michele` in light + dark + `hero-dual*.png` + `*-sticker.png` + `assets/icons/` + `favicon.ico`):

1. **Claude Code:** `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/claude-hooks.json`
2. **OpenAI Codex:** `.codex-plugin/plugin.json`, `scripts/codex-config.js`
3. **GitHub Copilot CLI:** `.github/plugin/plugin.json`, `.github/copilot-instructions.md`
4. **Grok CLI:** `.grok-plugin/marketplace.json`
5. **Antigravity CLI:** Root `plugin.json`, `scripts/antigravity-mode.js` (default `1x` `skills` mode moves `agents/` -> `agents.disabled/`, removes `"agents"` from installed `plugin.json` and `.cursor-plugin/plugin.json`, and writes a fenced `1x` rule block in `~/.gemini/GEMINI.md`; `--antigravity-mode=agents` restores `agents/`)
6. **Gemini CLI:** `gemini-extension.json`
7. **Pi / Oh My Pi:** `pi-extension/package.json`, `pi-extension/index.js`
8. **OpenCode / Kilo Code:** `.opencode/plugins/headhoncho.mjs`
9. **Cursor:** `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `hooks/cursor-hooks.json`, `hooks/cursor-adapter.js`, `rules/headhoncho.mdc` (synced by `scripts/cursor-sync.js`)

> **Portability Invariants:** `skills/plugin.json` and `hooks/hooks.json` MUST NOT exist (Claude Code consumes `hooks/claude-hooks.json` and Cursor consumes `hooks/cursor-hooks.json` explicitly).
