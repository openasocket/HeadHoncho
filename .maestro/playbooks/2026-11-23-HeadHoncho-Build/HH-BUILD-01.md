# HeadHoncho Build Phase 1: Package Scaffolding, Spec, Skills & Native Subagents

<!-- MAESTRO:MODEL tier="medium" effort="medium" reason="Creates the foundational package manifest, architecture specification, five governance skills, and two native subagent specs directly from the locked Crew Persona Contract." -->

Context: Build the **HeadHoncho** (`Mandate Mike / Michele`, Michael ↔ Michele) Governance Layer plugin repository in the repository root (current working directory) mirroring the Crew Persona Contract (`AGENTS.md`, `CREW_PROTOCOL.md`, zero runtime dependencies, Node >= 18).
Locked Identity:
- Handle / Repo: `HeadHoncho` (`/headhoncho`), `https://github.com/openasocket/HeadHoncho`
- Alter-Ego Pair: `Mandate Mike / Michele` (`mike` default ↔ `michele`, accepting `michael` alias)
- Dual-Mode Executive: `Acting CEO` under `Autopilot` (`Board / Owner`) ↔ `Chief of Staff` under `Hands-On` (`Critical Only` / `Strategic` / `Boardroom`)
- Visual Theme Posture: Dual Adaptive (`Boardroom Ivory` light default / `Walnut & Brass` dark), Didot `C✦` / `Crew✦` house harmony
- 3 Non-Negotiable Gates: `Charter-Aligned · Decisive · Accountable`
- Single-Owner Store: `.headhoncho.json`
- Canonical Wire Block: `[HEADHONCHO-DECISION]`
- Automation Name: **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark` — never `Crew Cue`)
- Shared Pitch (exact string to reuse verbatim across all manifests and `README.md`):
  `Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.`

- [ ] Create `package.json`, `SPEC.md`, and the default sanitized `.headhoncho.json` at the repository root:
  - `package.json`: `"name": "headhoncho"`, `"version": "0.1.0"`, `"private": true`, `"description"` set to the exact Shared Pitch above, `"license": "MIT"`, `"repository": "https://github.com/openasocket/HeadHoncho"`, `"engines": { "node": ">=18" }`, `"pi": "./pi-extension/index.js"`, `"bin": { "headhoncho-sync": "./scripts/install-all.js" }`, `"scripts": { "test": "node --test test/*.test.js", "sync": "node scripts/install-all.js", "install:all": "node scripts/install-all.js" }`. Zero runtime dependencies.
  - `SPEC.md`: Concise technical specification documenting the Dual-Mode Executive contract (`Acting CEO` ↔ `Chief of Staff`), Chairman's Veto non-overridable rails (`SafeGateNonOverridable`, `hardBudgetCapUsd`, `DeleteData`, `alwaysConfirmActions`), `.headhoncho.json` schema, `[HEADHONCHO-DECISION]` wire format, 3-Tier Memory architecture (4 Tier-1 buckets, Hard Compliance Compartment Wall, Deviation-Driven Injection `<= 1,500–2,500` tok/turn + compact digest `<= 800` tok, Training-Free GRPO passive scoring, Anti-Memory-Poisoning Gate, Memory Inspector), Crew Spark (`✦`) `.crew/sparks.yaml` integration, and 8-harness file layout. Include zero local filesystem paths.
  - `.headhoncho.json`: Clean, sanitized default repo-local governance store with `"shared": true`, `"persona": "mike"`, `"mode": "chief-of-staff"`, `"posture": "hands-on"`, `"compartment": "commercial"`, populated `charter`, `vetoRails`, empty arrays for `decisions`, `vvAccepted`, `briefSnapshots`, and `memory` (`compartment`, `preferences`, `insights`, `learnedSkills`, `deadEnds`). Verify valid JSON via `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8')); JSON.parse(require('fs').readFileSync('.headhoncho.json','utf8')); console.log('JSON_OK')"`.

- [ ] Create the core skill `skills/headhoncho/SKILL.md` and branch skills `skills/headhoncho-brief/SKILL.md` and `skills/headhoncho-arbitrate/SKILL.md`:
  - `skills/headhoncho/SKILL.md`: YAML frontmatter (`name: headhoncho`, `description` matching the persona triggers and levels, `argument-hint: "[lite|full|paranoid|off|persona mike|michele|mode autopilot|hands-on|brief|arbitrate|charter|memory|crew|share on|off]"`), followed by a body that is **byte-for-byte identical** to `AGENTS.md` (strictly `<= 110` lines after frontmatter).
  - `skills/headhoncho-brief/SKILL.md`: Branch 1 skill for generating **60-second Delta-Only Board Briefs** — reads `.headhoncho.json`, peer stores, `.ai-audit/` VIBES provenance, and `.crew/sparks.yaml`; computes delta since last `briefSnapshots` entry (`"No change"` when quiet); audits `VV` acceptance readiness against peer gates; enforces the 3-line HeadHoncho footer.
  - `skills/headhoncho-arbitrate/SKILL.md`: Branch 2 skill for resolving cross-VP `[CREW-PUSHBACK]` conflicts — weighs opposing VP evidence against Founder Charter & Chairman's Veto rails, outputs a binding `[HEADHONCHO-DECISION]` ruling (`Acting CEO` under Autopilot) or 1-page options/dissent/recommendation Decision Brief (`Chief of Staff` under Hands-On), and logs to `.headhoncho.json`.
  - Ensure NONE of the skill files contain `CLAUDE_PLUGIN_ROOT`, `hookSpecificOutput`, or any local user home directory paths.

- [ ] Create branch skills `skills/headhoncho-charter/SKILL.md` and `skills/headhoncho-memory/SKILL.md`, plus native subagent specs `agents/headhoncho.md` and `agents/headhoncho-auditor.md`:
  - `skills/headhoncho-charter/SKILL.md`: Branch 3 skill for authoring/updating the Founder Charter, setting `hardBudgetCapUsd`, maintaining `alwaysConfirmActions`, recording explicit Chairman delegations, switching `autopilot` (`acting-ceo`) ↔ `hands-on` (`chief-of-staff`), and verifying `SafeGateNonOverridable` lock status.
  - `skills/headhoncho-memory/SKILL.md`: Branch 4 skill for the **3-Tier Memory Inspector** (`inspect`, `pin`, `edit`, `forget`, `reset`) across `preferences`, `insights`, `learnedSkills`, and `deadEnds`, auditing Hard Compliance Compartment Wall isolation (`commercial`, `cmmc`, `finsec`, `hipaa`) and Anti-Memory-Poisoning Gate integrity.
  - `agents/headhoncho.md`: Native subagent spec (YAML frontmatter `name: headhoncho`, `description`) defining Mandate Mike / Michele's full Dual-Mode Executive contract, sole ownership of `.headhoncho.json`, Chairman's Veto constraints, and canonical `[HEADHONCHO-DECISION]` wire envelope.
  - `agents/headhoncho-auditor.md`: Read-only Charter, Chairman's Veto & Delta-Brief Auditor subagent (YAML frontmatter `name: headhoncho-auditor`, `description`) that audits decisions, `VV` claims, compliance compartments, and memory poisoning without modifying product source code.
  - Verify `AGENTS.md` and `skills/headhoncho/SKILL.md` parity via `node -e "const fs=require('fs'); const a=fs.readFileSync('AGENTS.md','utf8').trim(); const s=fs.readFileSync('skills/headhoncho/SKILL.md','utf8').replace(/^---[\s\S]*?---\s*/,'').trim(); if(a!==s) throw new Error('PARITY_MISMATCH'); if(a.split('\n').length>110) throw new Error('OVER_110'); console.log('PHASE1_PARITY_OK');"`.
