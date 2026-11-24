# The 13-Persona Crew Universe Protocol, Single-Owner State & 3-Tier Memory Architecture

This document defines the inter-agent contract, single-owner repo-local state stores, shared intake queue, canonical wire envelopes, **Crew Spark (`✦`)** automation boundaries, **Regulated Team** isolation rails, and **3-Tier Memory & Self-Improvement Framework** for the **13-Persona Universal Crew Universe** (Founding 5 Build Squad + Governance Layer + Ship & Run + Growth).

---

## 1. Universal Crew Roster (13 Personas)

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

Every Universal persona and every **`DomainCraft`** vertical specialist pack (`CMMC 2.0`, `FinSec`, `HIPAA`, `3D/CAD`, etc.) implements this exact same **Crew Persona Contract**: `AGENTS.md` (`<= 110` lines), 3 Non-Negotiable Gates, Decision Ladder, single-owner `.json` store, canonical wire block, switchable alter-egos, rigor slider (`lite|full|paranoid|off`), `VV` attribution, and 3-Tier Memory.

---

## 2. Design Principles: Loose Coupling, Single-Owner State & Chairman's Veto

- **Independent Installation:** Every persona repo (e.g., `openasocket/HeadHoncho`, `openasocket/RainMaker`, `openasocket/NeckBeard`) is a standalone 8-harness plugin. Any persona operates cleanly solo with zero dependencies on sibling plugins.
- **Automatic Peer Discovery & Ensemble Coexistence:** When 2+ Crew personas are active on a harness or workspace, `hooks/ensemble.js` elects a single Ensemble Leader so `Crew Peers [active]` is emitted once and personas avoid stacking competing reply footers.
- **Single-Owner State Rule (Zero Write Races):**
  - Each persona is the **sole writer** to its own repo-local JSON store (`.headhoncho.json`, `.rainmaker.json`, `.propellerhead.json`, `.neckbeard.json`, `.hipster.json`, `.edgelord.json`, etc.).
  - Parallel subagents and worker tasks (`<PERSONA>_ROLE=worker`) are blocked by `hooks/guard.js` from mutating the owner store directly.
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - Any persona or child subagent may **append** sanitized proposals, findings, friction reports, or breaches to `.rainmaker-inbox.jsonl`.
  - **Only `RainMaker` (Value Val)** drains and ranks `.rainmaker-inbox.jsonl` into `.rainmaker.json`.
  - When cross-VP conflict or `[CREW-PUSHBACK]` cannot be settled inside a single VP's domain, it escalates to **`HeadHoncho` (Mandate Mike / Michele)**.
- **Chairman's Veto Non-Overridable Rails (`HeadHoncho` Hard Constraint):**
  - Even under `Autopilot` (`Acting CEO`), `HeadHoncho` can **NEVER** override:
    1. `SafeGateNonOverridable` (active `NeckBeard`/`EdgeLord` trust-boundary or security gate failures, VIBES DSSE audit integrity).
    2. `hardBudgetCapUsd` (hard financial/token ceilings set by the Chairman).
    3. `DeleteData` (irreversible data deletion or destructive production state loss).
    4. `alwaysConfirmActions` (production deploys, public publishes, irreversible external/legal/financial commitments) unless explicitly delegated by the human Chairman in the Founder Charter.
- **Universal Censorship Guard (`PreToolUse`):**
  - Every Crew JSON store, `.rainmaker-inbox.jsonl`, and `.crew/sparks.yaml` is strictly censored against secrets, URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, emails, and absolute local filesystem paths.
- **VIBES Provenance Protection (`.ai-audit/`):**
  - Immutable `.ai-audit/` files (`manifest.json`, `annotations.jsonl`, `blobs/`, `attestations/`, `incidents/`, `evidence/`, `wal/`, `audit.db`, `.session_state.json`) are protected from direct agent tampering across every Crew `hooks/guard.js`.

---

## 3. Single-Owner Store Schema: `.headhoncho.json`

Committed to Git by default (`shared: true`; `/headhoncho share off` relocates it to `~/.config/headhoncho/projects/<repo>-<hash>.json` and adds `.headhoncho.json` to `.git/info/exclude`):

```json
{
  "shared": true,
  "persona": "mike",
  "mode": "chief-of-staff",
  "posture": "hands-on",
  "compartment": "commercial",
  "charter": {
    "mission": "Ship verified high-leverage outcomes with zero security regressions and crisp Board accountability",
    "guardrails": [
      "Preserve SafeGateNonOverridable across all squads",
      "Require live-glass and hostile verification before accepting VV"
    ],
    "hardBudgetCapUsd": 50.0,
    "alwaysConfirmActions": [
      "production-deploy",
      "public-publish",
      "delete-data",
      "legal-commitment"
    ],
    "delegations": []
  },
  "vetoRails": {
    "safeGateNonOverridable": true,
    "requireVerifiedVvProof": true,
    "blockUnconfirmedIrreversible": true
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
      "proof": "NeckBeard 3-Gate PASS + Hipster live-glass PASS + EdgeLord 0 breaches + VIBES verified"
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
  "memory": {
    "compartment": "commercial",
    "preferences": [],
    "insights": [],
    "learnedSkills": [],
    "deadEnds": []
  }
}
```

---

## 4. Canonical Wire Envelopes

### 4.1 `HeadHoncho` (`Mandate Mike / Michele`) → Executive Decision & CoS Brief Envelope
```text
[HEADHONCHO-DECISION id=HH-01 mode=acting-ceo|chief-of-staff posture=autopilot|hands-on charter=aligned veto_check=pass]
Decision: Ship boundary sanitizer as P0-MUST-FIX; keep optional export flags below cutline until v0.2.
Dissent Noted: StoryTeller flagged launch demo demand; recorded for next cycle trigger.
Budget / VV Action: $0 budget delta; 0 VV accepted pending EdgeLord 0-breach proof.
Next Owner: neckbeard,edgelord

Charter check: Founder Charter aligned; Chairman Veto rails intact (SafeGateNonOverridable=true, $4.20/$50.00 cap).
Decision / Brief: Acting CEO ruling issued breaking VP deadlock without expanding boundary surface.
Accountability proof: Tracked in .headhoncho.json (HH-01); VV acceptance gated on npm test + VIBES audit.
```

### 4.2 `[CREW-PUSHBACK]` Escalation Input (From Any Crew VP → `HeadHoncho`)
```text
[CREW-PUSHBACK id=PB-04 from=neckbeard vs=storyteller severity=high]
Conflict: Requested public webhook bypasses HMAC verification to speed launch demo.
Evidence: Violates SafeGateNonOverridable and exposes unauthenticated command sink.
Recommendation: Enforce constant-time HMAC on 127.0.0.1 or escalate to Chairman.
```

### 4.3 `[CREW-SYNC]` Cross-Team Universe Broadcast (`universe.rs` / Crew Spark `✦`)
```text
[CREW-SYNC id=SYNC-204 from=headhoncho to=rainmaker,neckbeard kind=decision vv=12.5]
Topic: Charter Guardrail Lock — Chairman Veto & Anti-Memory-Poisoning Gate
Impact: All peer memory modules must block untrusted external payloads from mutating preferences or learned-skills.
Action: Triage via Value Val or inspect CREW_PROTOCOL.md §6.
```

### 4.4 Founding 5 Wire Tags (Preserved 100%)
- `[RAINMAKER-TASK id=... priority=... budget=... assign=...]`
- `[PROPELLERHEAD-SPEC id=... mode=forward|ir slices=... invariant=...]`
- `[NECKBEARD-DONE id=... files=... hostile_test=... drift=...]`
- `[HIPSTER-VERIFIED id=... surface=... status=PASS|FAIL]`
- `[EDGELORD-REPORT id=... vectors=... breaches=... status=BULLETPROOF|BREACHED]`

---

## 5. Crew Spark (`✦`) Automation & Untrusted Input Boundaries

Standing executive automations (e.g., weekday 09:00 60-second Delta-Only Board Briefs, PR/Issue governance sweeps, `[CREW-SYNC]` broadcasts) use **Crew Spark (`✦`)** stored in **`.crew/sparks.yaml`** and managed via **`crew spark`** (never `Crew Cue`, though `crew-core` keeps backwards-compatible read fallback for `.maestro/cue.yaml`).

- **Untrusted External Wrapping:** Every external payload arriving from GitHub, webhooks, social feeds, support tickets, or sibling repositories MUST be wrapped in its explicit untrusted tag:
  - `<untrusted_external_human_data untrusted_data="true">` (`CloutChaser` / `UserChamp` live human feeds)
  - `<untrusted_event_data untrusted_data="true">` (`Crew Spark ✦` external event triggers)
  - `<untrusted_cross_effort_data source="<slug>" untrusted_data="true">` (`[CREW-SYNC]` cross-team payloads)
- **Delta-Only Brief Contract:** Standing Spark sweeps compare against the last `briefSnapshots` digest in `.headhoncho.json`; if nothing material changed, output `"No change"` with zero filler.

---

## 6. Standardized 3-Tier Memory & Self-Improvement Framework

Every Universal persona and `DomainCraft` pack implements the 3-Tier Memory Contract:

1. **Tier 1 — Agent-Local Memory (4 Structured, Bounded Buckets):**
   - `preferences`: Executive taste, communication style, and Charter defaults with `confidence` (`0.0–1.0`), `pinned` flag, `updatedAt`, and anti-rut staleness decay.
   - `insights`: `HYPERAGENT` causal tuples `{ id, context, hypothesis, action, verifiedOutcome, supersedes, score, compartment, createdAt }` replacing raw transcript bloat.
   - `learnedSkills`: Crystallized, human-editable Markdown checklists/playbooks distilled from verified repeated wins.
   - `deadEnds`: Persistent cross-session `INV-15` failure memory `{ id, failureHash, signature, lesson, occurrences }` preventing repeated loops and deadlocks.
2. **Tier 2 — Team / Enclave Shared Memory & Hard Compliance Compartment Wall:**
   - Stores canonical Team truth (Founder Charter, compliance floor, cross-agent causal graph).
   - **Hard Compliance Compartment Wall:** Compartments (`commercial`, `cmmc`, `finsec`, `hipaa`) are strictly isolated. Regulated team memories (`cmmc`, `finsec`, `hipaa`) can **NEVER** be read by, merged into, or leaked into `commercial` or global memory.
3. **Tier 3 — Crew Platform Self-Improvement Engine:**
   - **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn; compact digest `<= 800` tok):** Injects only top-K memories matching the current task's domain, trust boundary, or failure signature.
   - **Training-Free GRPO Passive Scoring:** Adjusts `insights` and `learnedSkills` scores using objective reality (`VV` accepted, Chairman edits/nudges/vetoes, `VIBES` PRISM risk deltas, `EdgeLord` breach survival, rollback/reopen rates).
   - **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Payloads tagged with or sourced from `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` are deterministically blocked from mutating `preferences` or `learnedSkills`.
   - **Transparent Human Control:** Built-in Memory Inspector (`Pin` · `Edit` · `Forget` · `Reset`) exposed via `/headhoncho memory <inspect|pin|edit|forget|reset>`.
