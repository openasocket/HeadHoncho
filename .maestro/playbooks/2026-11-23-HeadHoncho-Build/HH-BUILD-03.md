# HeadHoncho Build Phase 3: Unified `$CREW_CONFIG_DIR` 3-Tier Memory Engine (`hooks/memory.js`) & Security/Veto Guard (`hooks/guard.js`)

<!-- MAESTRO:MODEL tier="high" effort="high" reason="Implements the canonical $CREW_CONFIG_DIR 3-Tier Memory architecture with Hard Compliance Enclave Wall, Anti-Memory-Poisoning Gate, GRPO passive scoring, and the PreToolUse Chairman Veto, .crew.json, and VIBES guard." -->

Context: Implement HeadHoncho's unified `$CREW_CONFIG_DIR` 3-Tier Memory & Self-Improvement engine (`hooks/memory.js`) and `PreToolUse` security/governance guard (`hooks/guard.js`) per `CREW_PROTOCOL.md` §2 & §6 and `SPEC.md`. Zero external dependencies, fail-closed security semantics, Node >= 18. NEVER create divergent per-persona config roots or repo-root skill-dump folders—ALL memory files live strictly under `$CREW_CONFIG_DIR` (defaults to `~/.config/crew`).

- [ ] Implement `hooks/memory.js` delivering the exact Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Self-Improvement Contract (`Crew/docs/11` §4.3):
  - Constants & Path Resolution:
    - `PERSONA_ID = 'headhoncho'`, `COMPARTMENTS = ['commercial', 'cmmc', 'finsec', 'hipaa']`, `REGULATED_COMPARTMENTS = new Set(['cmmc', 'finsec', 'hipaa'])`, `BUCKETS = ['preferences', 'insights', 'learned-skills', 'dead-ends']` (accepting `'learnedSkills'` → `'learned-skills'` and `'deadEnds'` → `'dead-ends'` aliases).
    - `SAFE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/` (rejecting path traversal, slashes, dots, spaces, and control characters on `enclaveId`, `teamSlug`, and learned-skill `<slug>`).
    - `UNTRUSTED_PAYLOAD_RE = /<\s*(?:untrusted_external_human_data|untrusted_event_data|untrusted_cross_effort_data)\b[^>]*>/i` and `UNTRUSTED_SOURCES = new Set(['external-human', 'untrusted-event', 'cross-effort', 'webhook', 'social', 'support-ticket'])`.
    - `MAX_RECORD_BYTES = 4096` (strictly `< 4096` UTF-8 bytes per JSONL line, LF-only `\n`, zero `\r`), `MAX_PREFERENCES = 24`, `MAX_INSIGHTS = 40`, `MAX_LEARNED_SKILLS = 20`, `MAX_DEAD_ENDS = 32`, `DEFAULT_INJECTION_TOKEN_BUDGET = 1800` (hard cap `2500` tokens), `DIGEST_TOKEN_BUDGET = 800`.
    - `resolveMemoryPaths({ root, env, teamSlug, enclaveId, compartment })`:
      - Reads active `teamSlug`, `enclaveId`, `compartment` from `.headhoncho.json` if omitted; derives `baseDir = crewConfigDir(env)` (`env.CREW_CONFIG_DIR || path.join(configBase(env), 'crew')`).
      - When `compartment` is regulated (`cmmc`, `finsec`, `hipaa`) OR `enclaveId` is set: validates `effectiveEnclaveId = sanitizeSlug(enclaveId || compartment)` and resolves ALL paths strictly inside `path.join(baseDir, 'enclaves', effectiveEnclaveId)` (enforcing `path.resolve` containment):
        - Agent Tier-1: `enclaves/<enclave-id>/memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/,dead-ends.jsonl}`
        - Team Tier-2: `enclaves/<enclave-id>/team-memory/{canon-truth.json,causal-graph.jsonl}`
        - Tier-3 GRPO: `enclaves/<enclave-id>/grpo-signals.jsonl`
      - When commercial (`compartment === 'commercial'` and no `enclaveId`): validates `safeTeam = sanitizeSlug(teamSlug || 'default')` and resolves inside `path.join(baseDir, 'memory')`:
        - Agent Tier-1: `memory/agents/headhoncho/{preferences.jsonl,insights.jsonl,learned-skills/,dead-ends.jsonl}`
        - Team Tier-2: `memory/teams/<team-slug>/{canon-truth.json,causal-graph.jsonl}`
        - Tier-3 GRPO: `memory/grpo-signals.jsonl`
  - **Unified Record Envelope & Serialization (`buildMemoryEnvelope`, `appendBoundedJsonl`, `writeBoundedJsonl`):**
    - Every JSONL record carries the exact canonical envelope fields:
      `{ id, personaId: 'headhoncho', bucket, scope, trustTier, classification, confidence, grpoScore, supersedes, createdAtIso, lastConfirmedIso, summary, tags }` plus sanitized bucket-specific fields (`key`/`value`/`pinned`, `context`/`hypothesis`/`action`/`verifiedOutcome`/`domain`/`boundary`, `failureHash`/`signature`/`lesson`/`occurrences`, etc.).
    - Every serialized JSONL line is scrubbed via `SENSITIVE_TEXT`, stripped of `\r`/`\n`, and verified `< 4096` UTF-8 bytes before writing (0o700 dirs, 0o600 files).
  - **Anti-Memory-Poisoning Gate (`assertMemoryWriteAuthority(bucket, entry, meta)`):**
    - Deterministically rejects (`{ allowed: false, reason }` / throws) whenever normalized `bucket` is `'preferences'` or `'learned-skills'` and ANY of: `meta.source` in `UNTRUSTED_SOURCES`, `meta.untrusted === true`, `meta.trustTier === 'untrusted'`, `entry.trustTier === 'untrusted'`, or any string field in `entry` matches `UNTRUSTED_PAYLOAD_RE`.
    - Enforces `SENSITIVE_TEXT` censorship across every bucket.
  - **Hard Compliance Compartment Wall (`assertCompartmentIsolation(targetCompartment, entryCompartment, targetEnclaveId, entryEnclaveId)`):**
    - Blocks any regulated memory (`cmmc`, `finsec`, `hipaa`) or enclave-scoped record from being read into, written into, or merged into `commercial` or any different enclave/compartment.
    - Guarantees regulated GRPO signals write ONLY to `enclaves/<enclave-id>/grpo-signals.jsonl` and NEVER export to `memory/grpo-signals.jsonl`.
  - **Tier-1 Structured Bounded Buckets:**
    - `upsertPreference(root, pref, meta, env)` writing to `preferences.jsonl` with `applyStalenessDecay(preferences, nowMs, halfLifeDays = 30)` (never decays `pinned: true`).
    - `recordInsight(root, insight, meta, env)` writing `HYPERAGENT` causal tuples to `insights.jsonl` and recording `supersedes` cleanly.
    - `saveLearnedSkill(root, skill, meta, env)` validating `<slug>` against `SAFE_SLUG_RE` and writing human-editable Markdown checklist with YAML frontmatter (metadata: `id`, `personaId`, `bucket`, `scope`, `trustTier`, `classification`, `confidence`, `grpoScore`, `pinned`, `tags`, `createdAtIso`, `lastConfirmedIso`) strictly inside `learned-skills/<slug>.md` with `path.resolve` containment check.
    - `recordDeadEnd(root, deadEnd, env)` writing deterministic `failureHash` (`sha256` of normalized signature) to `dead-ends.jsonl` and incrementing `occurrences` on repeated hits.
  - **Tier-2 Team / Enclave Shared Memory:**
    - `readTeamCanonTruth(root, opts, env)`, `writeTeamCanonTruth(root, patch, meta, env)` (respects compartment wall & `SENSITIVE_TEXT`), `appendTeamCausalGraph(root, edge, meta, env)` (`< 4096B` LF-only), and `readTeamCausalGraph(root, opts, env)`.
  - **Tier-3 Platform Self-Improvement Engine:**
    - `scoreMemoryGrpo(root, { targetBucket, id, signal, evidenceRef, compartment, enclaveId }, env)` — appends `< 4096B` LF-only passive signal record to the active compartment's `grpo-signals.jsonl` (`vv_accepted: +0.20`, `vibes_verified: +0.10`, `edgelord_bulletproof: +0.15`, `chairman_edit: -0.15`, `chairman_veto: -0.35`, `vibes_risk_spike: -0.25`, `rollback: -0.30`), updates the target memory's `grpoScore`/`confidence` clamped to `[0, 1]`, and refuses cross-enclave scoring.
    - `selectDeviationMemories(root, { taskText, domain, boundary, failureSignature, compartment, enclaveId, maxTokens }, env)` — Deviation-Driven top-K memory injection strictly isolated to active compartment/enclave, prioritizing `pinned`, matching `dead-ends` (`failureSignature`), domain/boundary matches, and highest `grpoScore`, strictly bounded to `<= Math.min(2500, maxTokens || 1800)` tokens (never dumping raw files).
    - `formatCompactMemoryDigest(root, opts, env)` — bounded to `<= 800` tokens (`DIGEST_TOKEN_BUDGET`) summarizing active compartment/enclave, counts per bucket, pinned preferences, recent dead-end warnings, and GRPO summary.
  - **Transparent Human Control (Memory Inspector):**
    - `inspectMemory(root, { compartment, enclaveId, bucket }, env)`, `pinMemory(root, bucket, id, pinned, env)`, `editMemory(root, bucket, id, patch, meta, env)` (re-runs `assertMemoryWriteAuthority` & censorship!), `forgetMemory(root, bucket, id, env)`, and `resetMemory(root, { bucket, keepPinned, compartment, enclaveId }, env)`.
  - Verify module loads cleanly via `node -e "const m=require('./hooks/memory'); for (const fn of ['resolveMemoryPaths','assertMemoryWriteAuthority','assertCompartmentIsolation','upsertPreference','recordInsight','saveLearnedSkill','recordDeadEnd','readTeamCanonTruth','appendTeamCausalGraph','scoreMemoryGrpo','selectDeviationMemories','formatCompactMemoryDigest','inspectMemory','pinMemory','editMemory','forgetMemory','resetMemory']) if(typeof m[fn]!=='function') throw new Error('MISSING_'+fn); console.log('MEMORY_MODULE_OK');"`.

- [ ] Implement `hooks/guard.js` as HeadHoncho's `PreToolUse` Security, Chairman's Veto, `.ai-audit/` VIBES, `.crew.json` & Anti-Memory-Poisoning Guard:
  - Enforce across `full` and `paranoid` levels (`lite`/`off` pass through; `HEADHONCHO_GUARD=0` disables):
    1. **Immutable VIBES `.ai-audit/` Protection (`findVibesTamper`):** Normalize POSIX paths (`path.posix.normalize`) to block path-traversal and shell tricks (`rm`, `mv`, `cp`, `sed -i`, `>`, `>>`, `tee`, `truncate`, `dd`, `shred`, `unlink`) and file tools (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) targeting `.ai-audit/{manifest.json,annotations.jsonl,audit.db*,.session_state.json,.pending*,blobs/,attestations/,incidents/,evidence/,wal/}`.
    2. **Read-Only `.crew.json` Write-Protection (`findCrewPolicyTamper`):** Normalize POSIX paths (`path.posix.normalize`) to block ANY `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, or mutating `Bash` command (`rm`, `mv`, `cp`, `truncate`, `sed -i`, `>`, `>>`, `tee`, `unlink`) targeting `.crew.json` (including traversal paths like `sub/../.crew.json`). `.crew.json` is strictly read-only for every persona agent.
    3. **Single-Owner `.headhoncho.json` & Chairman's Veto Guard:**
       - Block worker writes (`env.HEADHONCHO_ROLE === 'worker'`) to `.headhoncho.json`.
       - Validate full writes with `checkHeadhonchoJson(text, { enforceVvGate })` (`enforceVvGate` active in `paranoid` or `HEADHONCHO_GATEKEEPER=1`).
       - Block partial edits (`Edit`/`MultiEdit`) attempting to set `"safeGateNonOverridable": false`, set `"regulatedStageAndPropose": false`, delete `alwaysConfirmActions`, accept `VV` without a non-empty `proof` in paranoid/gatekeeper mode, or inject `SENSITIVE_TEXT`.
    4. **Unified `$CREW_CONFIG_DIR` Memory Anti-Poisoning, Enclave Wall & JSONL Guard (`findMemoryPoisoning`):**
       - Intercept writes/edits targeting `.headhoncho.json`, `$CREW_CONFIG_DIR/memory/...`, or `$CREW_CONFIG_DIR/enclaves/...` (matching POSIX-normalized paths containing `/memory/agents/headhoncho/`, `/memory/teams/`, `/grpo-signals.jsonl`, or `/enclaves/`):
         - Block `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` entering `preferences.jsonl` or `learned-skills/` (or `preferences`/`learnedSkills` keys).
         - Block regulated markings (`CUI//`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`) written into any commercial `memory/` path or commercial `.headhoncho.json` store.
         - Enforce `< 4096` UTF-8 bytes per line, LF-only (zero `\r`), and `SENSITIVE_TEXT` censorship on any `.jsonl` memory file.
    5. **Sibling Crew Stores, `.rainmaker-inbox.jsonl` & `.crew/sparks.yaml` Censorship:**
       - Check writes/edits to `.rainmaker-inbox.jsonl` (enforcing `< 4096B` UTF-8 per line, LF-only zero `\r`, valid JSON object per line, zero `SENSITIVE_TEXT`), `.crew/sparks.yaml`, and all 12 sibling Crew `.json` stores (`rainmaker`, `propellerhead`, `neckbeard`, `hipster`, `edgelord`, `infrasmith`, `storyteller`, `cloutchaser`, `userchamp`, `redline`, `measureup`, `dealmaker`) via `checkCrewStoreJson`.
    6. **Hardcoded Secret Detection (`findSecret`):** Block private keys, AWS keys, GitHub tokens, Slack tokens, Stripe live keys, Google/Anthropic/OpenAI API keys, npm tokens (and generic literal secrets in `paranoid`).
    7. **Paranoid Unsafe Operations & `DeleteData` Rail:** Block `curl|sh`, disabled TLS, `chmod 777`, `git --no-verify`, and destructive `rm -rf /` or `DROP TABLE`/`DROP DATABASE` shell patterns without explicit confirmation.
  - Wire CLI entrypoint (`if (require.main === module)`) reading stdin JSON via `readInput()`, recording block category (`vibes-tamper`, `crew-policy-tamper`, `ledger-gatekeeper`, `memory-poisoning`, `unsafe-op`, `secret`) via `recordGuardBlock`, and emitting `emitDeny(reason)`.
  - Verify `hooks/guard.js` loads and exports `{ check, findSecret, findVibesTamper, findCrewPolicyTamper, findMemoryPoisoning, payload }` via `node -e "const g=require('./hooks/guard'); for (const fn of ['check','findSecret','findVibesTamper','findCrewPolicyTamper','findMemoryPoisoning','payload']) if(typeof g[fn]!=='function') throw new Error('BAD_GUARD_'+fn); console.log('GUARD_MODULE_OK');"`.
