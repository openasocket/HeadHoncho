# HeadHoncho Build Phase 5: Comprehensive Unit, Hostile Security, 3-Tier Memory & Portability Tests

<!-- MAESTRO:MODEL tier="high" effort="high" reason="Writes thorough unit and adversarial regression tests covering Chairman Veto enforcement, Anti-Memory-Poisoning Gate, Compliance Compartment Wall, Delta-Only Briefs, and 8-harness portability parity." -->

Context: Build a comprehensive, zero-dependency `node:test` test suite under `test/` verifying every HeadHoncho gate, hostile attack vector, 3-Tier Memory invariant, and 8-harness manifest contract. Do not use happy-path-only mocks—exercise real temp git repositories, real stdin/stdout hook invocations, and hostile payloads.

- [ ] Create `test/hooks.test.js` testing `hooks/lib.js`, `hooks/ledger.js`, `hooks/ensemble.js`, `hooks/guard.js`, `hooks/prompt.js`, `hooks/session-start.js`, and `hooks/subagent-start.js`:
  - Test persona switching (`mike`/`michael` ↔ `michele`), dual-mode switching (`autopilot`/`acting-ceo` ↔ `hands-on`/`chief-of-staff`), and isolated per-session `HEADHONCHO_STATE_DIR` levels (`lite`, `full`, `paranoid`, `ultra`, `off`).
  - Test `.headhoncho.json` read/write, strict censorship (rejecting URLs, IPv4, emails, internal hostnames, absolute local paths, secrets), and `share off` ↔ `share on` (relocating to `~/.config/headhoncho/projects/` and updating `.git/info/exclude`).
  - Test **Chairman's Veto** enforcement in both `ledger.js` (`validateChairmanVeto`) and `guard.js`:
    - Blocks setting `vetoRails.safeGateNonOverridable = false` via Write or Edit.
    - Blocks exceeding `hardBudgetCapUsd` or running `DeleteData` / `alwaysConfirmActions` without explicit delegation.
    - Blocks accepting `VV` when `proof` is empty or `.edgelord.json` reports `openBreaches > 0`.
  - Test **60-second Delta-Only Board Brief** (`computeDeltaBrief`): first run emits concise brief and stores digest snapshot; immediate re-run with no changes returns `{ changed: false, brief: 'No change' }`; adding a decision or `VV` record produces a fresh delta brief.
  - Test canonical `[HEADHONCHO-DECISION]` wire formatting, VIBES `.ai-audit/` tamper protection (including path traversal `.ai-audit/iocs.d/../manifest.json` and `sed -i`), `HEADHONCHO_ROLE=worker` write denial, and 13-persona `detectCrewEnsemble` singleton vs. multi-peer leader election.

- [ ] Create `test/memory.test.js` testing the entire Standardized 3-Tier Memory & Self-Improvement Framework (`hooks/memory.js` + `hooks/guard.js`):
  - Test all 4 Tier-1 bounded buckets (`preferences`, `insights` with `HYPERAGENT` causal tuple + supersession, `learnedSkills`, `deadEnds` with `INV-15` failureHash deduplication & occurrence counting) and verify bounding caps never grow unbounded.
  - Test **Anti-Rut Staleness Decay** (`applyStalenessDecay`): unpinned preferences decay over time while `pinned: true` preferences retain confidence.
  - Test **Hard Compliance Compartment Wall**: verify `cmmc`, `finsec`, and `hipaa` memories cannot be read into, written into, or merged into `commercial` (or each other), and verify `guard.js` blocks regulated markings (`CUI//`, `HIPAA-PHI`, `PCI-PAN`) written to a `commercial` store.
  - Test **Anti-Memory-Poisoning Gate (`Memory Write Authority`)**: fire hostile payloads containing `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` (and untrusted source metadata `external-human`, `webhook`, `cross-effort`) against `upsertPreference`, `saveLearnedSkill`, and `guard.js`—assert 100% deterministic rejection.
  - Test **Deviation-Driven Memory Injection & Digest Budget**: populate 30+ memories and assert `selectDeviationMemories` respects the `1,500–2,500` token ceiling, prioritizes matching `failureSignature`/domain/`pinned` items, and `formatCompactMemoryDigest` stays `<= 800` tokens.
  - Test **Training-Free GRPO Passive Scoring** (`vv_accepted` boosts score, `chairman_veto` / `rollback` penalizes score, clamped `[0, 1]`) and **Memory Inspector** (`inspect`, `pin`, `edit`, `forget`, `reset` preserving pinned items when `keepPinned: true`).

- [ ] Create `test/portable.test.js` enforcing repository layout, ruleset parity, 8-harness manifests, installer coexistence, and zero-local-path hygiene:
  - Assert `hooks/hooks.json` does NOT exist and `hooks/claude-hooks.json` DOES exist; assert `plugin.json`, `skills/plugin.json`, and `.github/plugin/plugin.json` have NO `hooks` key; assert `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json` reference `hooks/claude-hooks.json`; assert `.grok-plugin/marketplace.json` points to `./skills`; assert `gemini-extension.json` sets `contextFileName: 'AGENTS.md'`.
  - Assert `AGENTS.md` is `<= 110` lines and byte-for-byte identical to `skills/headhoncho/SKILL.md` after frontmatter, with zero `CLAUDE_PLUGIN_ROOT` or `hookSpecificOutput` terms across `AGENTS.md` and all `skills/*/SKILL.md`.
  - Assert Shared Pitch matches verbatim across `package.json`, all harness manifests, and `README.md` (update `README.md` if needed so the exact Shared Pitch sentence is present verbatim).
  - Assert zero local user home paths (`/Users/...`, `/home/...`) across all committed docs, specs, agents, and skills.
  - Assert `mergeGrokEnabledPluginsToml` preserves existing sibling Crew plugins (`rainmaker`, `neckbeard`, `propellerhead`, `hipster`, `edgelord`) while adding `headhoncho` without duplicating `enabled = [...]`, and assert `syncAllHarnesses({ dryRun: true })` executes cleanly.
  - Assert `.opencode/plugins/headhoncho.mjs` and `pi-extension/index.js` import cleanly via dynamic ESM `import()`.

- [ ] Run the full verification suite (`npm test && node scripts/install-all.js --dry-run --json`) and fix any failures until 100% of tests pass with zero warnings or skipped assertions.

## Manual Follow-Up (not executed by Auto Run)

- Generate visual assets (`assets/logo.png`, `assets/logo-dark.png`, `assets/hero.png`, `assets/badge.svg`, `assets/seal.svg`, `assets/mike.png`, `assets/michele.png`) in the locked Dual Adaptive palette (**Boardroom Ivory** light / **Walnut & Brass** dark, Didot `C✦` / `Crew✦` display harmony) and embed them in `README.md`.
- Run `node scripts/install-all.js` (without `--dry-run`) when ready to register HeadHoncho across local harnesses.
