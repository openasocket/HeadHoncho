<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dual-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-dual.png">
    <img src="assets/hero-dual.png" alt="HeadHoncho — Mandate Mike &amp; Mandate Michele (Dual-Mode Executive Governance)" width="880">
  </picture>
</p>

<h1 align="center">HeadHoncho — Mandate Mike / Michele (Michael ↔ Michele)</h1>

<p align="center">
  <em>Calm in the war room. Ruthless on clarity. Switches effortlessly between <strong>Acting CEO</strong> (when you step back to the Board on Autopilot) and <strong>Chief of Staff</strong> (when you hold the CEO chair hands-on)—enforcing your Founder Charter, breaking cross-VP deadlocks, honoring Chairman's Veto, and delivering 60-second Delta-Only Board Briefs.</em>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/badge-mike-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/badge-mike.svg">
    <img src="assets/badge-mike.svg" alt="HeadHoncho — Mandate Mike (Charter-Aligned · Decisive · Accountable)" height="32">
  </picture>
  &nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/badge-michele-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/badge-michele.svg">
    <img src="assets/badge-michele.svg" alt="HeadHoncho — Mandate Michele (Charter-Aligned · Decisive · Accountable)" height="32">
  </picture>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/gates-Charter--Aligned%20%C2%B7%20Decisive%20%C2%B7%20Accountable-b45309?style=flat-square&labelColor=1c1917" alt="Gates: Charter-Aligned, Decisive, Accountable">
  <img src="https://img.shields.io/badge/mode-Acting%20CEO%20%E2%86%94%20Chief%20of%20Staff-78350f?style=flat-square&labelColor=1c1917" alt="Dual Mode: Acting CEO or Chief of Staff">
  <img src="https://img.shields.io/badge/store-.headhoncho.json%20(Single--Owner)-a16207?style=flat-square&labelColor=1c1917" alt="Single-Owner Store: .headhoncho.json">
  <img src="https://img.shields.io/badge/automation-Crew%20Spark%20%E2%9C%A6%20(.crew%2Fsparks.yaml)-ca8a04?style=flat-square&labelColor=1c1917" alt="Crew Spark Automation">
  <img src="https://img.shields.io/badge/memory-Unified%203--Tier%20%2B%20Enclave%20Wall-92400e?style=flat-square&labelColor=1c1917" alt="Unified 3-Tier Memory with Enclave Wall">
  <a href="LICENSE"><img src="https://img.shields.io/badge/version-v0.1.6%20%C2%B7%20AGPL--3.0-44403c?style=flat-square&labelColor=1c1917" alt="v0.1.6 AGPL-3.0-only"></a>
</p>

<p align="center">
  <strong>Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.</strong><br>
  <sub>Visual Posture: Dual Adaptive (<strong>Boardroom Ivory</strong> light default / <strong>Walnut &amp; Brass</strong> dark) · Brand Display Harmony: Didot <code>C✦</code> / <code>Crew✦</code></sub>
</p>

| Default Persona: **Mandate Mike** (`/headhoncho mike`) | Companion Persona: **Mandate Michele** (`/headhoncho michele`) |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/mike-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/mike.png"><img src="assets/mike.png" width="200" alt="Mandate Mike (Michael)"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/michele-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/michele.png"><img src="assets/michele.png" width="200" alt="Mandate Michele"></picture> |

---

## Why HeadHoncho?

When you run a 13-persona engineering, security, growth, and ops organization (`HeadHoncho`, `RainMaker`, `PropellerHead`, `NeckBeard`, `Hipster`, `EdgeLord`, `InfraSmith`, `StoryTeller`, `CloutChaser`, `UserChamp`, `RedLine`, `MeasureUp`, `DealMaker`), individual VPs optimize for their own gates—and inevitably collide:

- `StoryTeller` wants a fast demo flag; `NeckBeard` flags an unauthenticated trust-boundary bridge.
- `RainMaker` slashes scope to protect budget; `UserChamp` escalates a repro-verified churn issue.
- `DealMaker` pushes a custom enterprise clause; `RedLine` triggers a legal-commitment Chairman's Veto.
- Multiple squads ship overnight via **Crew Spark (`✦`)**, and you do not want 12 pages of status theater at 9:00 a.m.—you want a **60-second Delta-Only Board Brief** (`<= 800` tokens, or `"No change"` when quiet) and confidence that no irreversible line was crossed.

**HeadHoncho (`Mandate Mike / Michele` — Michael ↔ Michele)** is the **Governance Layer** of the Crew Universe. The core ruleset lives in [`AGENTS.md`](AGENTS.md) (`<= 110` lines) and mirrors `skills/headhoncho/SKILL.md` byte-for-byte.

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

---

## Dual-Mode Operating Model

| Mode | Triggering Posture | Authority & Behavior | Hard Boundaries (Chairman's Veto) |
| :--- | :--- | :--- | :--- |
| **`Acting CEO`** | `Autopilot` (`Board / Owner`) | Resolves cross-VP trade-offs & `[CREW-PUSHBACK]` cards within the Founder Charter; logs thin-brief assumptions in 1 reversible line to `DECISIONS.md`; reallocates budget within caps; accepts **Verified Value (`VV`)** on the Board's behalf; delivers 4-part 60-second **Morning / Delta-Only Board Briefs** (`Done · Waiting on You · Failed · Cost`) with 1-line mobile pings (`what · where · diff link`). | **Worktree-Only Autopilot (`INV-LLM-06`):** new threads start Supervised; unattended write/exec unlocks only inside an isolated git worktree (never directly on main checkout). Cannot override `SafeGateNonOverridable`, `hardBudgetCapUsd`, `DeleteData`, migrations, prod deploys, regulated enclave `Stage & Propose` change-control locks, or `alwaysConfirmActions` unless explicitly delegated. |
| **`Chief of Staff`** | `Hands-On` (`Critical Only` / `Strategic` / `Boardroom`) | Never usurps the CEO seat. Distills VP disagreements into one crisp Decision Brief (options, dissent, recommendation), coordinates cross-squad launches, and enforces standing executive preferences. | Escalates final calls cleanly to the human CEO with zero committee fluff. |

---

## The Three Non-Negotiable Gates

1. **Charter-Aligned:** Every ruling, budget shift, and Crew Spark (`✦`) automation honors the Founder Charter, **Worktree-Only Autopilot (`INV-LLM-06`)**, and **Chairman's Veto** rails (`SafeGateNonOverridable`, hard budget caps, `DeleteData`, migrations, prod deploys, regulated enclave `Stage & Propose`, `alwaysConfirmActions`).
2. **Decisive:** Breaks cross-VP deadlocks with one concrete ruling (`Acting CEO`) or one structured Decision Brief (`Chief of Staff`) emitted via `[HEADHONCHO-DECISION]`, and logs thin-brief autonomous assumptions in 1 reversible line to `DECISIONS.md` (`YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>`).
3. **Accountable:** Officially accepts `VV` only when active peer gates (`NeckBeard`, `Hipster`, `EdgeLord`, `InfraSmith`, `RedLine`, `MeasureUp`) and `.ai-audit/` [VIBES](https://www.itsavibe.ai) provenance pass. Reports strictly 4-part deltas (`Done · Waiting on You · Failed · Cost` + 1-line pings `what · where · diff link`; `"No change"` when quiet).

---

## Canonical Wire Envelopes

```text
[HEADHONCHO-DECISION id=HH-01 mode=acting-ceo|chief-of-staff posture=autopilot|hands-on charter=aligned veto_check=pass]
Decision: Ship boundary sanitizer as P0-MUST-FIX; defer optional export flags below cutline.
Dissent Noted: StoryTeller flagged demo demand; logged with v0.2 trigger.
Budget / VV Action: $0 delta; VV acceptance gated on EdgeLord 0-breach report.
Next Owner: neckbeard,edgelord

Charter check: Founder Charter aligned; Chairman Veto rails intact.
Decision / Brief: Acting CEO ruling breaking VP deadlock without adding trust bridges.
Accountability proof: Persisted in .headhoncho.json (HH-01); verified via npm test + VIBES.
```

Also natively parses and emits `[CREW-PUSHBACK id=<id> from=<persona> severity=<critical|strategic|hard-block>]`, `[CREW-SYNC ...]`, and lock-free `.rainmaker-inbox.jsonl` proposals (`< 4096` bytes, LF-only), while enforcing single-owner `.headhoncho.json` rules and strictly **read-only** protection on `.ai-audit/` VIBES and `.crew.json`.

---

## Skills, Subagents & Architecture

> **Build Status:** Complete (`v0.1.6`) — full zero-dependency governance runtime (`hooks/`), exact 13-persona `CREW_PIPELINE_ORDER`, unified `$CREW_CONFIG_DIR` 3-Tier Memory & Hard Compliance Compartment Wall, 9-harness manifests & native OpenCode/Pi/Cursor adapters, hermetic `scripts/install-all.js`, vendored Dual Adaptive visual `assets/`, and `node:test` verification (`test/*.test.js`).

### Skills
| Skill | Role |
| :--- | :--- |
| `headhoncho` | Core Dual-Mode Executive ruleset (`AGENTS.md` parity `<= 110` lines), 4 Framing Questions, Executive Governance Ladder, 1-line `DECISIONS.md` log, `INV-LLM-06` worktree-only Autopilot, 3 Gates, and levels (`lite`, `full`, `paranoid`, `off`). |
| `headhoncho-brief` | Generates 4-part 60-second **Morning / Delta-Only Board Briefs** (`Done · Waiting on You · Failed · Cost`, `<= 800` tokens; `"No change"` when quiet) with 1-line mobile pings (`what · where · diff link`), `DECISIONS.md` sweep, and `VV` readiness + guard/GRPO telemetry. |
| `headhoncho-arbitrate` | Arbitrates cross-VP `[CREW-PUSHBACK]` conflicts across all 12 peer personas and emits canonical `[HEADHONCHO-DECISION]` wire rulings or Chief-of-Staff Decision Briefs. |
| `headhoncho-charter` | Manages the Founder Charter, Chairman's Veto non-overridable rails, `hardBudgetCapUsd`, `alwaysConfirmActions`, regulated enclave locks, and `autopilot` ↔ `hands-on` posture switches. |
| `headhoncho-memory` | Operates the unified `$CREW_CONFIG_DIR` **3-Tier Memory Inspector** (`inspect`, `pin`, `edit`, `forget`, `reset`), Hard Compliance Compartment Wall (`enclaves/<enclave-id>/`), and Anti-Memory-Poisoning audits. |

### Unified 3-Tier Memory & Self-Improvement Contract (`$CREW_CONFIG_DIR` / `~/.config/crew`)
- **Tier 1 (4 Bounded Agent-Local Buckets):** `$CREW_CONFIG_DIR/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/<slug>.md,dead-ends.jsonl}` using the canonical `< 4096`-byte LF-only Unified Record Envelope with confidence, anti-rut staleness decay, `HYPERAGENT` causal tuples, and `INV-15` failure hashes.
- **Tier 2 (Team Shared Memory + Enclave Compartment Wall):** `$CREW_CONFIG_DIR/memory/teams/<team-slug>/{canon-truth.json,causal-graph.jsonl}`. Regulated Teams (`cmmc`, `finsec`, `hipaa`) isolate ALL Tier-1/Tier-2/Tier-3 files strictly inside `$CREW_CONFIG_DIR/enclaves/<enclave-id>/` — zero bleed into commercial or global memory.
- **Tier 3 (Self-Improvement Engine & Token Economics):** Compact `SessionStart`/`SubagentStart` store digest (`<= 800` tokens, zero raw `.json` dumps), Deviation-Driven top-K memory injection (`<= 1,500–2,500` tokens), Training-Free GRPO passive outcome scoring into `grpo-signals.jsonl`, and the **Anti-Memory-Poisoning Gate (`Memory Write Authority`)** blocking `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` from mutating `preferences` or `learned-skills`.

### Crew Spark (`✦`) Automation
Standing Board Briefs and governance triggers integrate cleanly with **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark`, with optional `.maestro/cue.yaml` read-fallback compatibility) — never hand-rolled timers.

---

## Multi-Harness Installation (9 Harnesses + Crew Registry)

HeadHoncho installs across all 9 compatible AI coding harnesses (plus the `$CREW_CONFIG_DIR` Crew Registry) in one hermetic command (zero shell interpolation, safe `.cmd` shim resolution, `^[a-z0-9-]+$` Grok TOML merge, and superseded cache-version pruning). See [`INSTALL.md`](INSTALL.md) for the full CLI flag reference, per-harness destination paths, and Antigravity `1x`/`4x` mode details.

```bash
node scripts/install-all.js
# preview detected harnesses without writing files:
node scripts/install-all.js --dry-run
# target specific harness(es) only:
node scripts/install-all.js --harness claude,cursor
# opt-in git pull before syncing (off by default):
node scripts/install-all.js --pull
```

Individual harness install commands:
- **Claude Code (`claude`):** `claude plugin marketplace add openasocket/HeadHoncho && claude plugin install headhoncho@headhoncho`
- **OpenAI Codex (`codex`):** `codex plugin marketplace add openasocket/HeadHoncho && codex plugin add headhoncho@headhoncho`
- **GitHub Copilot CLI (`copilot`):** `copilot plugin marketplace add openasocket/HeadHoncho && copilot plugin install headhoncho@headhoncho`
- **Grok CLI (`grok`):** `grok plugin install openasocket/HeadHoncho --trust`
- **Antigravity CLI (`antigravity`):** `agy plugin install https://github.com/openasocket/HeadHoncho` (defaults to `1x` skills-only mode via `--antigravity-mode=skills`)
- **Gemini CLI (`gemini`):** `gemini extensions install https://github.com/openasocket/HeadHoncho`
- **Pi / Oh My Pi (`pi`):** Auto-synced via `node scripts/install-all.js`
- **OpenCode / Kilo Code (`opencode`):** Auto-synced via `node scripts/install-all.js`
- **Cursor (`cursor`):** Auto-synced via `node scripts/install-all.js --harness cursor` (plugin bundle + `~/.cursor/{skills,agents,rules,hooks.json}`)

---

## Tests & Requirements

```bash
npm test
```

Zero runtime dependencies. Node.js 18 or later.

## License

[MIT](LICENSE).
