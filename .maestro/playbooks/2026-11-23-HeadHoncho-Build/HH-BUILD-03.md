# HeadHoncho Build Phase 3: Standardized 3-Tier Memory Engine (`hooks/memory.js`) & Security/Veto Guard (`hooks/guard.js`)

<!-- MAESTRO:MODEL tier="high" effort="high" reason="Implements the security-critical 3-Tier Memory contract with Compliance Compartment Wall, Anti-Memory-Poisoning Gate, GRPO passive scoring, and the PreToolUse Chairman Veto and VIBES guard." -->

Context: Implement HeadHoncho's standardized 3-Tier Memory & Self-Improvement module (`hooks/memory.js`) and `PreToolUse` security/governance guard (`hooks/guard.js`) per `CREW_PROTOCOL.md` and `SPEC.md`. Zero external dependencies, fail-closed security semantics, Node >= 18.

- [ ] Implement `hooks/memory.js` delivering the full 3-Tier Memory & Self-Improvement Framework:
  - Constants:
    - `COMPARTMENTS = ['commercial', 'cmmc', 'finsec', 'hipaa']` and `REGULATED_COMPARTMENTS = new Set(['cmmc', 'finsec', 'hipaa'])`.
    - `UNTRUSTED_PAYLOAD_RE = /<\s*(?:untrusted_external_human_data|untrusted_event_data|untrusted_cross_effort_data)\b[^>]*>/i` and `UNTRUSTED_SOURCES = new Set(['external-human', 'untrusted-event', 'cross-effort', 'webhook', 'social', 'support-ticket'])`.
    - Bounds: `MAX_PREFERENCES = 24`, `MAX_INSIGHTS = 40`, `MAX_LEARNED_SKILLS = 20`, `MAX_DEAD_ENDS = 32`, `DEFAULT_INJECTION_TOKEN_BUDGET = 1800` (approx `chars / 4`, hard cap `2500` tokens), `DIGEST_TOKEN_BUDGET = 800`.
  - **Anti-Memory-Poisoning Gate (`assertMemoryWriteAuthority(bucket, entry, meta)`):**
    - Deterministically throws/returns `{ allowed: false, reason }` whenever `bucket` is `'preferences'` or `'learnedSkills'` and either `meta.source` is in `UNTRUSTED_SOURCES`, `meta.untrusted === true`, or any string field in `entry` matches `UNTRUSTED_PAYLOAD_RE`.
    - Also enforces `SENSITIVE_TEXT` censorship from `./ledger` across every memory bucket.
  - **Hard Compliance Compartment Wall (`assertCompartmentIsolation(targetCompartment, entryCompartment)`):**
    - Blocks any regulated memory (`cmmc`, `finsec`, `hipaa`) from being read into, written into, or merged into `commercial` or a different regulated compartment (`entryCompartment !== targetCompartment` throws/denies when either side is regulated).
  - **Tier 1 Structured Bounded Buckets:**
    - `upsertPreference(root, pref, meta, env)` — stores `{ id, key, value, confidence (0..1), pinned, compartment, updatedAt }` with anti-rut staleness decay helper `applyStalenessDecay(preferences, nowMs, halfLifeDays = 30)` (never decays `pinned: true` items).
    - `recordInsight(root, insight, meta, env)` — stores `HYPERAGENT` causal tuple `{ id, context, hypothesis, action, verifiedOutcome, supersedes, score, domain, boundary, compartment, createdAt }`; marks superseded insight IDs cleanly.
    - `saveLearnedSkill(root, skill, meta, env)` — stores bounded checklist metadata `{ id, title, domain, trigger, steps[], score, pinned, compartment, updatedAt }` and optionally syncs human-editable Markdown checklist under `.headhoncho-skills/<id>.md` (sanitized slug only, path containment enforced).
    - `recordDeadEnd(root, deadEnd, env)` — computes deterministic `failureHash` (`sha256` of normalized signature) for cross-session `INV-15` failure memory, incrementing `occurrences` on repeated hits.
  - **Tier 3 Self-Improvement Engine:**
    - `scoreMemoryGrpo(root, { targetBucket, id, signal }, env)` — Training-Free GRPO passive scoring adjusting `score`/`confidence` from objective reality signals (`vv_accepted: +0.20`, `vibes_verified: +0.10`, `edgelord_bulletproof: +0.15`, `chairman_edit: -0.15`, `chairman_veto: -0.35`, `vibes_risk_spike: -0.25`, `rollback: -0.30`, clamped to `[0, 1]`).
    - `selectDeviationMemories(root, { taskText, domain, boundary, failureSignature, compartment, maxTokens }, env)` — Deviation-Driven Memory Injection returning top-K relevant memories (filtering strictly through `assertCompartmentIsolation`, boosting `pinned`, `deadEnds` matching `failureSignature`, and highest GRPO `score`) within the `1,500–2,500` token ceiling, plus `formatCompactMemoryDigest(root, opts, env)` bounded to `<= 800` tokens.
  - **Transparent Human Control (Memory Inspector):**
    - `inspectMemory(root, { compartment, bucket }, env)`, `pinMemory(root, bucket, id, pinned, env)`, `editMemory(root, bucket, id, patch, env)`, `forgetMemory(root, bucket, id, env)`, and `resetMemory(root, { bucket, keepPinned }, env)`.
  - Verify module loads cleanly via `node -e "require('./hooks/memory'); console.log('MEMORY_MODULE_OK');"`.

- [ ] Implement `hooks/guard.js` as HeadHoncho's `PreToolUse` Security, Chairman's Veto, VIBES & Anti-Poisoning Guard:
  - Enforce across `full` and `paranoid` levels (`lite`/`off` pass through; `HEADHONCHO_GUARD=0` disables):
    1. **Immutable VIBES `.ai-audit/` Protection:** Normalize POSIX paths (`path.posix.normalize`) to block path-traversal and shell tricks (`rm`, `mv`, `cp`, `sed -i`, `>`, `>>`, `tee`, `truncate`) and file tools (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) targeting `.ai-audit/{manifest.json,annotations.jsonl,audit.db*,.session_state.json,.pending*,blobs/,attestations/,incidents/,evidence/,wal/}`.
    2. **Single-Owner `.headhoncho.json` & Chairman's Veto Guard:**
       - Block worker writes (`env.HEADHONCHO_ROLE === 'worker'`) to `.headhoncho.json`.
       - Validate full writes with `checkHeadhonchoJson(text, { enforceVvGate })` (`enforceVvGate` active in `paranoid` or `HEADHONCHO_GATEKEEPER=1`).
       - Block partial edits (`Edit`/`MultiEdit`) attempting to set `"safeGateNonOverridable": false`, delete `alwaysConfirmActions`, accept `VV` without a non-empty `proof` in paranoid/gatekeeper mode, or inject `SENSITIVE_TEXT` (URLs, IPs, emails, internal hosts, local paths).
    3. **Anti-Memory-Poisoning & Compartment Wall Guard:**
       - Block any write/edit to `.headhoncho.json` or `.headhoncho-skills/` that embeds `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` into `preferences` or `learnedSkills`, or attempts to write regulated markers (`CUI//`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`) into a `commercial` compartment store.
    4. **Sibling Crew Store Censorship:** Check writes/edits to `.rainmaker-inbox.jsonl` and all 12 sibling Crew `.json` stores via `checkCrewStoreJson`.
    5. **Hardcoded Secret Detection:** Block private keys, AWS keys, GitHub tokens, Slack tokens, Stripe live keys, Google/Anthropic/OpenAI API keys, npm tokens (and generic literal secrets in `paranoid`).
    6. **Paranoid Unsafe Operations & `DeleteData` Rail:** Block `curl|sh`, disabled TLS, `chmod 777`, `git --no-verify`, and destructive `rm -rf /` or `DROP TABLE`/`DROP DATABASE` shell patterns without explicit confirmation.
  - Wire CLI entrypoint (`if (require.main === module)`) reading stdin JSON via `readInput()`, recording block category via `recordGuardBlock`, and emitting `emitDeny(reason)`.
  - Verify `hooks/guard.js` loads and exports `{ check, findSecret, findVibesTamper, findMemoryPoisoning, payload }` via `node -e "const g=require('./hooks/guard'); if(typeof g.check!=='function') throw new Error('BAD_GUARD'); console.log('GUARD_MODULE_OK');"`.
