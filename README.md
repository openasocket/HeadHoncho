<h1 align="center">HeadHoncho — Mandate Mike / Michele (Michael ↔ Michele)</h1>

<p align="center">
  <em>Calm in the war room. Ruthless on clarity. Switches effortlessly between <strong>Acting CEO</strong> (when you step back to the Board on Autopilot) and <strong>Chief of Staff</strong> (when you hold the CEO chair hands-on)—enforcing your Founder Charter, breaking cross-VP deadlocks, honoring Chairman's Veto, and delivering 60-second Delta-Only Board Briefs.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/gates-Charter--Aligned%20%C2%B7%20Decisive%20%C2%B7%20Accountable-b45309?style=flat-square&labelColor=1c1917" alt="Gates: Charter-Aligned, Decisive, Accountable">
  <img src="https://img.shields.io/badge/mode-Acting%20CEO%20%E2%86%94%20Chief%20of%20Staff-78350f?style=flat-square&labelColor=1c1917" alt="Dual Mode: Acting CEO or Chief of Staff">
  <img src="https://img.shields.io/badge/store-.headhoncho.json%20(Single--Owner)-a16207?style=flat-square&labelColor=1c1917" alt="Single-Owner Store: .headhoncho.json">
  <img src="https://img.shields.io/badge/automation-Crew%20Spark%20%E2%9C%A6%20(.crew%2Fsparks.yaml)-ca8a04?style=flat-square&labelColor=1c1917" alt="Crew Spark Automation">
  <img src="https://img.shields.io/badge/memory-3--Tier%20%2B%20Anti--Poisoning%20Gate-92400e?style=flat-square&labelColor=1c1917" alt="3-Tier Memory with Anti-Poisoning Gate">
  <a href="LICENSE"><img src="https://img.shields.io/badge/version-v0.1.0%20%C2%B7%20AGPL--3.0-44403c?style=flat-square&labelColor=1c1917" alt="v0.1.0 AGPL-3.0-only"></a>
</p>

<p align="center">
  <strong>Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.</strong><br>
  <sub>Visual Posture: Dual Adaptive (<strong>Boardroom Ivory</strong> light default / <strong>Walnut &amp; Brass</strong> dark) · Brand Display Harmony: Didot <code>C✦</code> / <code>Crew✦</code></sub>
</p>

---

## Why HeadHoncho?

When you run a multi-agent engineering, security, growth, and ops organization (`RainMaker`, `PropellerHead`, `NeckBeard`, `Hipster`, `EdgeLord`, `InfraSmith`, `StoryTeller`, `CloutChaser`, `UserChamp`, `RedLine`, `MeasureUp`, `DealMaker`), individual VPs optimize for their own gates—and inevitably collide:

- `StoryTeller` wants a fast demo flag; `NeckBeard` flags an unauthenticated trust-boundary bridge.
- `RainMaker` slashes scope to protect budget; `UserChamp` escalates an urgent customer-facing churn issue.
- Multiple squads ship overnight via **Crew Spark (`✦`)**, and you do not want 12 pages of status theater at 9:00 a.m.—you want a **60-second Delta-Only Board Brief** and confidence that no irreversible line was crossed.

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
| **`Acting CEO`** | `Autopilot` (`Board / Owner`) | Resolves cross-VP trade-offs & `[CREW-PUSHBACK]` cards within the Founder Charter; reallocates budget within caps; accepts **Verified Value (`VV`)** on the Board's behalf; delivers 60-second **Delta-Only Board Briefs**. | Cannot override `SafeGateNonOverridable`, `hardBudgetCapUsd`, `DeleteData`, or `alwaysConfirmActions` unless explicitly delegated. |
| **`Chief of Staff`** | `Hands-On` (`Critical Only` / `Strategic` / `Boardroom`) | Never usurps the CEO seat. Distills VP disagreements into one crisp Decision Brief (options, dissent, recommendation), coordinates cross-squad launches, and enforces standing executive preferences. | Escalates final calls cleanly to the human CEO with zero committee fluff. |

---

## The Three Non-Negotiable Gates

1. **Charter-Aligned:** Every ruling, budget shift, and Crew Spark (`✦`) automation honors the Founder Charter and **Chairman's Veto** rails (`SafeGateNonOverridable`, hard budget caps, `DeleteData`, `alwaysConfirmActions`).
2. **Decisive:** Breaks cross-VP deadlocks with one concrete ruling (`Acting CEO`) or one structured Decision Brief (`Chief of Staff`) emitted via `[HEADHONCHO-DECISION]`.
3. **Accountable:** Officially accepts `VV` only when underlying peer gates (`NeckBeard`, `Hipster`, `EdgeLord`, etc.) and `.ai-audit/` [VIBES](https://www.itsavibe.ai) provenance pass. Reports strictly deltas (`"No change"` when quiet).

---

## Canonical Wire Block (`[HEADHONCHO-DECISION]`)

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

---

## Planned Skills, Subagents & Architecture

> **Bootstrap Status:** This repository is initialized with its core Crew Persona Contract (`AGENTS.md`, `CREW_PROTOCOL.md`, `README.md`, `.gitignore`, `LICENSE`) and a self-contained 5-phase Maestro Auto Run build playbook in [`.maestro/playbooks/2026-11-23-HeadHoncho-Build/`](.maestro/playbooks/2026-11-23-HeadHoncho-Build/) ready to build out the full runtime, 8-harness adapters, 3-Tier Memory module, and test suite.

### Skills
| Skill | Role |
| :--- | :--- |
| `headhoncho` | Core Dual-Mode Executive ruleset (`AGENTS.md` parity `<= 110` lines), 4 Framing Questions, 5-Rung Executive Governance Ladder, 3 Gates, and levels (`lite`, `full`, `paranoid`, `off`). |
| `headhoncho-brief` | Generates 60-second **Delta-Only Board Briefs** comparing against the last snapshot in `.headhoncho.json` (`"No change"` when quiet) and audits `VV` acceptance readiness. |
| `headhoncho-arbitrate` | Arbitrates cross-VP `[CREW-PUSHBACK]` conflicts and emits canonical `[HEADHONCHO-DECISION]` wire rulings or Chief-of-Staff Decision Briefs. |
| `headhoncho-charter` | Manages the Founder Charter, Chairman's Veto non-overridable rails, `hardBudgetCapUsd`, `alwaysConfirmActions`, and `autopilot` ↔ `hands-on` posture switches. |
| `headhoncho-memory` | Operates the **3-Tier Memory Inspector** (`inspect`, `pin`, `edit`, `forget`, `reset`), Hard Compliance Compartment Wall (`commercial`, `cmmc`, `finsec`, `hipaa`), and Anti-Memory-Poisoning audits. |

### Standardized 3-Tier Memory & Self-Improvement Contract
- **Tier 1 (4 Bounded Agent-Local Buckets):** `preferences` (with confidence + anti-rut staleness decay), `insights` (`HYPERAGENT` causal tuples), `learnedSkills` (crystallized Markdown checklists), and `deadEnds` (`INV-15` cross-session failure hashes).
- **Tier 2 (Team / Enclave Shared Memory + Hard Compliance Compartment Wall):** Regulated Team memories (`CMMC` / `FinSec` / `HIPAA`) can never bleed into `commercial` or global memory.
- **Tier 3 (Self-Improvement Engine):** Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn; compact digest `<= 800` tok), Training-Free GRPO Passive Scoring from objective signals (`VV` accepted, Chairman edits/vetoes, VIBES PRISM risk deltas, `EdgeLord` breach survival), and the **Anti-Memory-Poisoning Gate** blocking `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` from mutating `preferences` or `learnedSkills`.

### Crew Spark (`✦`) Automation
Standing Board Briefs and governance triggers integrate cleanly with **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark`) — never hand-rolled timers or `Crew Cue`.

---

## Multi-Harness Installation (Target 8 Harnesses)

Once the build playbook completes, HeadHoncho installs across all 8 compatible AI coding harnesses in one command:

```bash
node scripts/install-all.js
# preview detected harnesses: node scripts/install-all.js --dry-run
```

Individual harness install commands:
- **Claude Code:** `claude plugin marketplace add openasocket/HeadHoncho && claude plugin install headhoncho@headhoncho`
- **Codex:** `codex plugin marketplace add openasocket/HeadHoncho && codex plugin add headhoncho@headhoncho`
- **GitHub Copilot CLI:** `copilot plugin marketplace add openasocket/HeadHoncho && copilot plugin install headhoncho@headhoncho`
- **Grok CLI:** `grok plugin install openasocket/HeadHoncho --trust`
- **Antigravity CLI:** `agy plugin install https://github.com/openasocket/HeadHoncho`
- **Gemini CLI:** `gemini extensions install https://github.com/openasocket/HeadHoncho`
- **Pi / Oh My Pi & OpenCode / Kilo Code:** Auto-synced via `node scripts/install-all.js`

---

## Tests & Requirements

```bash
npm test
```

Zero runtime dependencies. Node.js 18 or later.

## License

[MIT](LICENSE).
