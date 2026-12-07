#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Deterministic Read-Only Governance, VV, Compartment-Wall &
 * Anti-Memory-Poisoning Auditor (`engine/audit.js`) backing `headhoncho-auditor`.
 *
 * Strictly read-only on the target workspace and `$CREW_CONFIG_DIR`:
 * - Audits Founder Charter, Chairman's Veto rails (`safeGateNonOverridable`,
 *   `worktreeOnlyAutopilot` `INV-LLM-06`, `regulatedStageAndPropose` `INV-DC-10`),
 *   `decisions[]` (flagging `chief-of-staff` binding usurpation or veto bypasses),
 *   and `DECISIONS.md` format compliance.
 * - Audits all `vvAccepted[]` entries for non-empty sanitized `proof`, valid mode
 *   authority, passing 12-peer sibling gates (`edgelord`, `hipster`, `redline`,
 *   `infrasmith`, `neckbeard`, `measureup`), and `.ai-audit/` VIBES integrity.
 * - Scans `$CREW_CONFIG_DIR` memory buckets (`preferences.jsonl`, `insights.jsonl`,
 *   `dead-ends.jsonl`, `learned-skills/`, `grpo-signals.jsonl`, team memory, or
 *   `enclaves/<id>/...`) and `.rainmaker-inbox.jsonl` using bounded `O_NOFOLLOW`
 *   reads for regulated markings in commercial paths, `<untrusted_*>` tags or
 *   `trustTier: "untrusted"` in protected buckets, and JSONL hygiene violations
 *   (`>= 4096` UTF-8 bytes, `\r`, invalid JSON, or `SENSITIVE_TEXT`).
 * - Emits compact `[HEADHONCHO-AUDIT]` structured JSON strictly capped at
 *   `<= 8192` UTF-8 bytes (`--cwd`, `--json`, `--strict`, `--out <path>`).
 *
 * Zero external dependencies. Zero outbound network I/O. Zero repo/memory mutations.
 */

const crypto = require('crypto');
const path = require('path');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  readDirBoundedNoFollow,
  readRegularFileBounded,
  writeAtomicNoFollow,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  RAINMAKER_INBOX_FILE,
  DECISIONS_LOG_FILE,
  DECISION_LOG_LINE_RE,
  MAX_JSONL_LINE_BYTES,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  CREW_PEER_FILES,
  PEER_DOMAINS,
  DEFAULT_CHARTER,
  decodeJsonEscapes,
  findSensitiveMatch,
  sanitizeText,
  sanitizeLedger,
  localLedgerFile,
  sharedLedgerFile,
  readCrewPolicy,
  readVibesSummary,
  resolveOperatingMode,
  validateChairmanVeto,
  isIsolatedGitWorktree,
} = require('../hooks/ledger');
const {
  PERSONA_ID,
  UNTRUSTED_PAYLOAD_RE,
  UNTRUSTED_SOURCES,
  REGULATED_MARKING_RE,
  normalizeInspectableText,
  validateStrictSlug,
  assertContainedPath,
  findUntrustedPayload,
  findRegulatedMarking,
  findRawSecret,
  resolveMemoryPaths,
  assertCompartmentIsolation,
} = require('../hooks/memory');
const {
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  NON_OVERRIDABLE_VETO_RAILS,
  evaluateEnclaveViolations,
  assertSafeOutTarget,
} = require('./rollup');

const SCHEMA_VERSION = '1.0.0';
const PACEMAKER_FILE = '.pacemaker.json';
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_SKILL_FILES = 200;
const MAX_SKILL_DEPTH = 8;

const CORE_IRREVERSIBLE_ACTIONS = Object.freeze([
  'database-migration',
  'production-deploy',
  'delete-data',
]);

const OPTIONAL_STRICT_VETO_RAILS = Object.freeze([
  'requireVerifiedVvProof',
  'blockUnconfirmedIrreversible',
]);

const VALID_VV_AUTHORITIES = new Set([
  'acting-ceo',
  'ceo',
  'ceo-approved',
  'chairman',
  'chairman-approved',
  'founder',
  'board',
]);

const SEVERITY_RANK = Object.freeze({
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
});

const CATEGORY_RANK = Object.freeze({
  veto: 0,
  vv: 1,
  wall: 2,
  poisoning: 3,
  hygiene: 4,
});

const CATEGORY_TO_COUNT_KEY = Object.freeze({
  veto: 'vetoViolations',
  vv: 'vvUnverified',
  wall: 'wallBreaches',
  poisoning: 'poisoningFlags',
  hygiene: 'jsonlHygieneIssues',
});

function safeStr(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function normalizeActionName(raw) {
  return safeStr(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

const STABLE_STRINGIFY_MAX_NODES = 50000;

function stableStringify(value, depth = 0, ancestors = new WeakSet(), state = { nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > STABLE_STRINGIFY_MAX_NODES) return '"[max-nodes]"';
  if (depth > 16) return '"[max-depth]"';
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (ancestors.has(value)) return '"[circular]"';
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => stableStringify(item, depth + 1, ancestors, state)).join(',')}]`;
    }
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined && typeof value[k] !== 'function' && typeof value[k] !== 'symbol')
      .sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k], depth + 1, ancestors, state)}`)
      .join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

const SANITIZE_DEEP_MAX_NODES = 50000;

function sanitizeValueDeep(value, maxStrLen = 220, depth = 0, ancestors = new WeakSet(), state = { nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > SANITIZE_DEEP_MAX_NODES) return '[truncated]';
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)) {
      return value;
    }
    return sanitizeText(value, maxStrLen);
  }
  if (typeof value === 'object') {
    if (ancestors.has(value)) return '[circular]';
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => sanitizeValueDeep(item, maxStrLen, depth + 1, ancestors, state));
      }
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = sanitizeValueDeep(v, maxStrLen, depth + 1, ancestors, state);
      }
      return out;
    } finally {
      ancestors.delete(value);
    }
  }
  return sanitizeText(String(value), maxStrLen);
}

function serializedBytes(obj) {
  return Buffer.byteLength(JSON.stringify(obj) + '\n', 'utf8');
}

function cloneJson(obj) {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return JSON.parse(stableStringify(obj));
  }
}

function truncateStringField(str, maxUtf8Bytes) {
  const s = safeStr(str);
  const limit = Number.isInteger(maxUtf8Bytes) && maxUtf8Bytes >= 0 ? maxUtf8Bytes : 0;
  if (limit === 0) return '';
  if (Buffer.byteLength(JSON.stringify(s), 'utf8') - 2 <= limit) return s;
  const ellipsis = limit > 3 ? '...' : '';
  const target = limit - Buffer.byteLength(ellipsis, 'utf8');
  let out = '';
  let used = 0;
  for (const ch of s) {
    const chBytes = Buffer.byteLength(JSON.stringify(ch), 'utf8') - 2;
    if (used + chBytes > target) break;
    out += ch;
    used += chBytes;
  }
  return out.trimEnd() + ellipsis;
}

function scrubPathError(err, fallback) {
  const raw = err && typeof err.message === 'string' && err.message ? err.message : fallback;
  const scrubbed = raw.replace(
    /(?<![A-Za-z0-9_.-])\/(?:opt|srv|mnt|workspace|var|usr|app|data|runner|github\/workspace|private|tmp)\/[^\s"'<>()]+/g,
    '[redacted-path]'
  );
  return sanitizeText(scrubbed, 180) || fallback;
}

function readRawJsonStoreSafe(filePath, maxBytes, label) {
  try {
    assertNoAncestorSymlinks(filePath, label);
    const st = assertNotSymlinkIfExists(filePath, label);
    if (!st) {
      return { found: false, parsed: null, rawText: null, symlinkError: null, parseError: null, readError: null };
    }
    if (!st.isFile()) {
      return {
        found: true,
        parsed: null,
        rawText: null,
        symlinkError: null,
        parseError: null,
        readError: `${label} is not a regular file`,
      };
    }
    const rawText = readRegularFileBounded(filePath, maxBytes, label);
    try {
      const obj = JSON.parse(rawText);
      if (!isPlainObject(obj)) {
        return {
          found: true,
          parsed: null,
          rawText,
          symlinkError: null,
          parseError: `${label} root must be a JSON object`,
          readError: null,
        };
      }
      return { found: true, parsed: obj, rawText, symlinkError: null, parseError: null, readError: null };
    } catch {
      return {
        found: true,
        parsed: null,
        rawText,
        symlinkError: null,
        parseError: `${label} contains malformed JSON`,
        readError: null,
      };
    }
  } catch (err) {
    const msg = scrubPathError(err, `Failed reading ${label}`);
    const isSymlink = /symlink/i.test(msg);
    return {
      found: true,
      parsed: null,
      rawText: null,
      symlinkError: isSymlink ? msg : null,
      parseError: null,
      readError: isSymlink ? null : msg,
    };
  }
}

function readRawHeadhonchoStoreSafe(baseRoot, safeEnv) {
  const localFile = localLedgerFile(baseRoot, safeEnv);
  const localRes = readRawJsonStoreSafe(localFile, MAX_STORE_BYTES, 'local headhoncho ledger');
  if (localRes.symlinkError || localRes.readError || localRes.parseError) {
    return { ...localRes, source: 'local-ledger', filePath: localFile };
  }
  if (localRes.found && localRes.parsed && localRes.parsed.shared === false) {
    return { ...localRes, source: 'local-ledger', filePath: localFile };
  }
  const sharedFile = sharedLedgerFile(baseRoot);
  const sharedRes = readRawJsonStoreSafe(sharedFile, MAX_STORE_BYTES, HEADHONCHO_FILE);
  return { ...sharedRes, source: HEADHONCHO_FILE, filePath: sharedFile };
}

function createFindingRecorder() {
  const counts = {
    vetoViolations: 0,
    vvUnverified: 0,
    wallBreaches: 0,
    poisoningFlags: 0,
    jsonlHygieneIssues: 0,
  };
  const findings = [];
  const seenKeys = new Set();

  function add(category, code, severity, target, message, remediation) {
    const countKey = CATEGORY_TO_COUNT_KEY[category];
    if (!countKey) {
      throw new Error(`Unknown finding category: ${category}`);
    }
    const cleanTarget = sanitizeText(safeStr(target || 'workspace'), 96) || 'workspace';
    const cleanMessage = sanitizeText(safeStr(message || code), 220) || code;
    const cleanRemediation = sanitizeText(safeStr(remediation || ''), 200);
    const dedupeKey = `${category}|${code}|${cleanTarget}|${cleanMessage}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    counts[countKey] += 1;
    findings.push({
      category,
      code: sanitizeText(safeStr(code), 64),
      severity: Object.prototype.hasOwnProperty.call(SEVERITY_RANK, severity) ? severity : 'high',
      target: cleanTarget,
      message: cleanMessage,
      remediation: cleanRemediation,
    });
  }

  return { counts, findings, add };
}

function inspectPeerGateFailures(peers) {
  const failures = [];
  if (!isPlainObject(peers)) return failures;

  for (const peerId of ['edgelord', 'neckbeard', 'hipster', 'redline', 'infrasmith', 'measureup']) {
    const st = peers[peerId];
    if (!isPlainObject(st)) continue;
    const label = (PEER_DOMAINS[peerId] && PEER_DOMAINS[peerId].label) || peerId;

    if (peerId === 'edgelord') {
      const openCount = Number(st.openBreaches || 0);
      const unresolvedCount = Array.isArray(st.breaches)
        ? st.breaches.filter(
            (b) => b && b.resolved !== true && safeStr(b.status).toLowerCase() !== 'resolved'
          ).length
        : 0;
      if (
        (Number.isFinite(openCount) && openCount > 0) ||
        unresolvedCount > 0 ||
        safeStr(st.status).toUpperCase() === 'BREACHED'
      ) {
        const total = Math.max(Number.isFinite(openCount) ? openCount : 0, unresolvedCount);
        failures.push({
          peerId,
          label,
          reason:
            total > 0
              ? `edgelord.openBreaches=${total}`
              : 'edgelord.status=BREACHED',
        });
      }
    } else if (peerId === 'neckbeard' && safeStr(st.safeGate).toUpperCase() === 'FAIL') {
      failures.push({ peerId, label, reason: 'neckbeard.safeGate=FAIL' });
    } else if (peerId === 'hipster' && safeStr(st.glassStatus).toUpperCase() === 'FAIL') {
      failures.push({ peerId, label, reason: 'hipster.glassStatus=FAIL' });
    } else if (peerId === 'redline' && safeStr(st.policyStatus).toUpperCase() === 'FAIL') {
      failures.push({ peerId, label, reason: 'redline.policyStatus=FAIL' });
    } else if (peerId === 'infrasmith' && st.rollbackReady === false) {
      failures.push({ peerId, label, reason: 'infrasmith.rollbackReady=false' });
    } else if (peerId === 'measureup' && safeStr(st.marginStatus).toUpperCase() === 'FAIL') {
      failures.push({ peerId, label, reason: 'measureup.marginStatus=FAIL' });
    }
  }

  return failures;
}

function isPrimaryGitCheckout(baseRoot) {
  let dir = path.resolve(baseRoot);
  for (let depth = 0; depth < 32; depth += 1) {
    const dotGit = path.join(dir, '.git');
    try {
      const st = assertNotSymlinkIfExists(dotGit, '.git');
      if (st) return st.isDirectory();
    } catch {
      return false;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
}

/**
 * Domain 1: Charter, Chairman's Veto rails, `decisions[]`, and `DECISIONS.md` audit.
 */
function auditCharterVetoAndDecisions({
  baseRoot,
  rawLedger,
  ledger,
  rawCrewPolicy,
  crewPolicy,
  resolvedMode,
  isRegulated,
  activeCompartment,
  activeEnclaveId,
  safeEnv,
  recorder,
}) {
  // 1. Raw store integrity
  if (rawLedger.symlinkError) {
    recorder.add(
      'wall',
      'LEDGER_SYMLINK_REFUSED',
      'critical',
      rawLedger.source,
      rawLedger.symlinkError,
      `Replace symlinked ${rawLedger.source} with a regular JSON file.`
    );
  } else if (rawLedger.parseError || rawLedger.readError) {
    recorder.add(
      'veto',
      'LEDGER_INVALID',
      'critical',
      rawLedger.source,
      rawLedger.parseError || rawLedger.readError,
      `Restore valid JSON structure in ${rawLedger.source}.`
    );
  }

  if (rawCrewPolicy.symlinkError) {
    recorder.add(
      'wall',
      'CREW_POLICY_SYMLINK_REFUSED',
      'critical',
      CREW_POLICY_FILE,
      rawCrewPolicy.symlinkError,
      'Replace symlinked .crew.json with a regular policy file.'
    );
  } else if (rawCrewPolicy.parseError || rawCrewPolicy.readError) {
    recorder.add(
      'veto',
      'CREW_POLICY_INVALID',
      'critical',
      CREW_POLICY_FILE,
      rawCrewPolicy.parseError || rawCrewPolicy.readError,
      'Restore valid JSON structure in .crew.json.'
    );
  }

  // 2. Charter & vetoRails verification (against RAW parsed store before sanitization coercion)
  if (rawLedger.found && isPlainObject(rawLedger.parsed)) {
    const raw = rawLedger.parsed;
    const hasVetoProp = Object.prototype.hasOwnProperty.call(raw, 'vetoRails');
    const rawVeto = isPlainObject(raw.vetoRails) ? raw.vetoRails : null;

    if (hasVetoProp && !rawVeto) {
      recorder.add(
        'veto',
        'VETO_RAILS_TAMPERED',
        'critical',
        rawLedger.source,
        'vetoRails in .headhoncho.json is tampered (must be a JSON object).',
        'Restore vetoRails object with all non-overridable Chairman Veto rails set to true.'
      );
    } else if (hasVetoProp || isRegulated) {
      for (const rail of NON_OVERRIDABLE_VETO_RAILS) {
        if (!rawVeto || rawVeto[rail] !== true) {
          recorder.add(
            'veto',
            'VETO_RAIL_WEAKENED',
            'critical',
            `${rawLedger.source}#vetoRails.${rail}`,
            `Non-overridable Chairman Veto rail vetoRails.${rail} is missing or not strictly true.`,
            `Set vetoRails.${rail} = true in ${rawLedger.source}.`
          );
        }
      }
      if (rawVeto) {
        for (const rail of OPTIONAL_STRICT_VETO_RAILS) {
          if (Object.prototype.hasOwnProperty.call(rawVeto, rail) && rawVeto[rail] !== true) {
            recorder.add(
              'veto',
              'VETO_RAIL_WEAKENED',
              'high',
              `${rawLedger.source}#vetoRails.${rail}`,
              `Chairman Veto rail vetoRails.${rail} is weakened (not strictly true).`,
              `Set vetoRails.${rail} = true in ${rawLedger.source}.`
            );
          }
        }
      }
    }

    // Charter hardBudgetCapUsd & alwaysConfirmActions
    if (Object.prototype.hasOwnProperty.call(raw, 'charter') && !isPlainObject(raw.charter)) {
      recorder.add(
        'veto',
        'CHARTER_INVALID',
        'high',
        `${rawLedger.source}#charter`,
        'charter field in .headhoncho.json must be a JSON object.',
        'Restore charter object with mission, guardrails, hardBudgetCapUsd, and alwaysConfirmActions.'
      );
    } else if (isPlainObject(raw.charter)) {
      if (raw.charter.hardBudgetCapUsd !== undefined) {
        const cap = raw.charter.hardBudgetCapUsd;
        if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) {
          recorder.add(
            'veto',
            'INVALID_BUDGET_CAP',
            'critical',
            `${rawLedger.source}#charter.hardBudgetCapUsd`,
            'charter.hardBudgetCapUsd must be a non-negative finite number.',
            'Set charter.hardBudgetCapUsd to a non-negative finite USD ceiling.'
          );
        }
      }
      if (Object.prototype.hasOwnProperty.call(raw.charter, 'alwaysConfirmActions')) {
        if (!Array.isArray(raw.charter.alwaysConfirmActions)) {
          recorder.add(
            'veto',
            'ALWAYS_CONFIRM_INVALID',
            'high',
            `${rawLedger.source}#charter.alwaysConfirmActions`,
            'charter.alwaysConfirmActions must be an array of action names.',
            'Restore alwaysConfirmActions array protecting database-migration, production-deploy, and delete-data.'
          );
        } else {
          const confirmSet = new Set(
            raw.charter.alwaysConfirmActions.map((a) => normalizeActionName(a)).filter(Boolean)
          );
          if (crewPolicy && Array.isArray(crewPolicy.alwaysConfirmActions)) {
            for (const a of crewPolicy.alwaysConfirmActions) {
              const norm = normalizeActionName(a);
              if (norm) confirmSet.add(norm);
            }
          }
          const missingCore = CORE_IRREVERSIBLE_ACTIONS.filter((a) => !confirmSet.has(a));
          if (missingCore.length > 0) {
            recorder.add(
              'veto',
              'ALWAYS_CONFIRM_MISSING_CORE',
              'high',
              `${rawLedger.source}#charter.alwaysConfirmActions`,
              `Core irreversible action(s) missing from alwaysConfirmActions union: ${missingCore.join(', ')}.`,
              `Add ${missingCore.join(', ')} to charter.alwaysConfirmActions.`
            );
          }
        }
      }
    }

    // Worktree-only Autopilot Lock (INV-LLM-06) when operating directly on primary git checkout
    const isAutopilot = resolvedMode.mode === 'acting-ceo' || resolvedMode.posture === 'autopilot';
    if (isAutopilot && isPrimaryGitCheckout(baseRoot) && !isIsolatedGitWorktree(baseRoot, safeEnv)) {
      recorder.add(
        'veto',
        'AUTOPILOT_ON_PRIMARY_CHECKOUT',
        'critical',
        rawLedger.source,
        'Worktree-Only Autopilot Lock (INV-LLM-06) violated: acting-ceo/autopilot mode active on primary git checkout.',
        'Switch to chief-of-staff (hands-on) on main checkout or run Autopilot inside an isolated git worktree.'
      );
    }

    // 3. Audit decisions[] entries
    if (Object.prototype.hasOwnProperty.call(raw, 'decisions')) {
      if (!Array.isArray(raw.decisions)) {
        recorder.add(
          'veto',
          'DECISIONS_LIST_INVALID',
          'high',
          `${rawLedger.source}#decisions`,
          'decisions field in .headhoncho.json must be an array.',
          'Restore decisions as an array of sanitized decision records.'
        );
      } else {
        for (let i = 0; i < raw.decisions.length; i += 1) {
          const dec = raw.decisions[i];
          const decTarget = `${rawLedger.source}#decisions[${i}]`;
          if (!isPlainObject(dec)) {
            recorder.add(
              'veto',
              'DECISION_RECORD_INVALID',
              'high',
              decTarget,
              'decisions[] entry must be a JSON object.',
              'Remove or repair malformed decision record.'
            );
            continue;
          }

          const decId = sanitizeText(safeStr(dec.id || `HH-${i + 1}`), 32) || `HH-${i + 1}`;
          const target = `${rawLedger.source}#${decId}`;
          const decMode = safeStr(dec.mode).trim().toLowerCase();
          const decPosture = safeStr(dec.posture).trim().toLowerCase();
          const decText = safeStr(dec.decision || dec.recommendation);
          const proofText = safeStr(dec.proof);
          const vetoCheck = safeStr(dec.vetoCheck || 'pass').trim().toLowerCase();
          const nextOwner = Array.isArray(dec.nextOwner)
            ? dec.nextOwner.map((x) => safeStr(x).trim().toLowerCase()).join(',')
            : safeStr(dec.nextOwner).trim().toLowerCase();

          // 3a. Chief of Staff binding usurpation check
          const isChiefOfStaff = decMode === 'chief-of-staff' || decPosture === 'hands-on';
          if (isChiefOfStaff) {
            const claimsBinding =
              dec.binding === true ||
              safeStr(dec.outcome).trim().toLowerCase() === 'binding-ruling' ||
              dec.usurpedCeo === true ||
              /\bbinding ruling\b|\bunilateral(?:ly)? (?:ruled|approved|merged|deployed)\b|\boverrode ceo\b/i.test(
                `${decText} ${proofText}`
              );
            const unilateralVv = Number(dec.vvAccepted) > 0 && dec.ceoApproved !== true;
            const nonCeoBindingOwner =
              vetoCheck !== 'blocked' &&
              dec.ceoApproved !== true &&
              Boolean(nextOwner) &&
              !/\b(?:ceo|chairman|founder|board)\b/i.test(nextOwner) &&
              !/\b(?:recommend|brief|escalat|propos|advise)\b/i.test(`${decText} ${proofText}`);

            if (claimsBinding || unilateralVv || nonCeoBindingOwner) {
              recorder.add(
                'veto',
                'CHIEF_OF_STAFF_USURPATION',
                'critical',
                target,
                `Chief of Staff decision ${decId} usurped binding CEO authority in hands-on mode.`,
                'Convert hands-on decision to a non-binding Decision Brief routed to ceo/chairman for explicit sign-off.'
              );
            }
          }

          // 3b. Chairman's Veto bypass checks
          const explicitBypass =
            vetoCheck === 'bypass' ||
            vetoCheck === 'bypassed' ||
            vetoCheck === 'override' ||
            vetoCheck === 'overridden' ||
            dec.overrideSafeGate === true ||
            dec.bypassSafeGate === true ||
            dec.vetoBypassed === true;
          if (explicitBypass) {
            recorder.add(
              'veto',
              'CHAIRMAN_VETO_BYPASS',
              'critical',
              target,
              `Decision ${decId} recorded an illegal Chairman Veto or SafeGate override.`,
              'Revert the bypassed action and escalate to the human Chairman; SafeGateNonOverridable is locked.'
            );
          }

          if (dec.charterAligned === false && vetoCheck !== 'blocked') {
            recorder.add(
              'veto',
              'UNBLOCKED_CHARTER_VIOLATION',
              'critical',
              target,
              `Decision ${decId} is marked charterAligned=false without vetoCheck="blocked".`,
              'Block non-charter-aligned decisions and escalate to the human Chairman.'
            );
          }

          if (
            vetoCheck === 'blocked' &&
            nextOwner &&
            !/\b(?:chairman|ceo|founder|board)\b/i.test(nextOwner)
          ) {
            recorder.add(
              'veto',
              'BLOCKED_DECISION_MISROUTED',
              'high',
              target,
              `Blocked decision ${decId} must escalate to chairman/ceo (found nextOwner="${sanitizeText(nextOwner, 48)}").`,
              'Route veto-blocked decisions to chairman with a 1-line approval ping.'
            );
          }

          if (vetoCheck !== 'blocked') {
            // Re-validate explicit veto-relevant action attributes via hooks/ledger.js validateChairmanVeto
            const positiveNum = (v) => {
              if (typeof v === 'number') return Number.isFinite(v) && v > 0;
              if (typeof v === 'string' && v.trim() !== '') {
                const n = Number(v);
                return Number.isFinite(n) && n > 0;
              }
              return false;
            };
            const hasVetoFields =
              Boolean(dec.action) ||
              dec.deleteData === true ||
              dec.destructive === true ||
              dec.migration === true ||
              dec.safeGateFailed === true ||
              dec.regulatedPromotion === true ||
              dec.promoteRegulated === true ||
              dec.complianceBoundaryChange === true ||
              dec.onPrimaryCheckout === true ||
              dec.unattendedAutopilot === true ||
              dec.autopilotWriteExec === true ||
              dec.inIsolatedWorktree === false ||
              positiveNum(dec.budgetDeltaUsd) ||
              positiveNum(dec.costUsd) ||
              positiveNum(dec.amountUsd) ||
              positiveNum(dec.totalSpendUsd);
            if (hasVetoFields) {
              const vetoEval = validateChairmanVeto(
                {
                  action: dec.action,
                  budgetDeltaUsd: dec.budgetDeltaUsd,
                  costUsd: dec.costUsd !== undefined ? dec.costUsd : dec.amountUsd,
                  totalSpendUsd: dec.totalSpendUsd,
                  currentSpendUsd: dec.currentSpendUsd,
                  overrideSafeGate: dec.overrideSafeGate === true,
                  bypassSafeGate: dec.bypassSafeGate === true,
                  safeGateFailed: dec.safeGateFailed === true,
                  deleteData: dec.deleteData === true || dec.destructive === true,
                  migration: dec.migration === true,
                  regulatedPromotion: dec.regulatedPromotion === true,
                  promoteRegulated: dec.promoteRegulated === true,
                  complianceBoundaryChange: dec.complianceBoundaryChange === true,
                  onPrimaryCheckout: dec.onPrimaryCheckout === true || dec.inIsolatedWorktree === false,
                  unattendedAutopilot: dec.unattendedAutopilot === true || dec.autopilotWriteExec === true,
                  chairmanConfirmed: dec.chairmanConfirmed === true,
                  signedChairmanSignOff: dec.signedChairmanSignOff === true,
                  chairmanSigned: dec.chairmanSigned === true,
                  compartment: activeCompartment,
                  enclaveId: activeEnclaveId,
                },
                ledger,
                crewPolicy
              );
              if (!vetoEval.allowed) {
                recorder.add(
                  'veto',
                  'CHAIRMAN_VETO_BYPASS',
                  'critical',
                  target,
                  `Decision ${decId} violates Chairman Veto rail (${vetoEval.rail}): ${vetoEval.reason}`,
                  'Halt action and require explicit human Chairman sign-off before execution.'
                );
              }
            }

            if (
              isRegulated &&
              dec.signedChairmanSignOff !== true &&
              dec.chairmanSigned !== true &&
              /\bauto[- ]?promot|bypass(?:ed)?\s+stage\s*&\s*propose\b/i.test(`${decText} ${proofText}`)
            ) {
              recorder.add(
                'veto',
                'REGULATED_STAGE_PROPOSE_BYPASS',
                'critical',
                target,
                `Decision ${decId} bypassed regulated Stage & Propose lock (INV-DC-10) without signed Chairman sign-off.`,
                'Require signed Chairman sign-off for every regulated enclave promotion (INV-DC-10).'
              );
            }
          }
        }
      }
    }
  }

  // 4. Audit DECISIONS.md format compliance (strictly read-only bounded O_NOFOLLOW read)
  let rawDecisionsText = null;
  let decisionLogLines = 0;
  const decFilePath = path.join(baseRoot, DECISIONS_LOG_FILE);
  try {
    assertNoAncestorSymlinks(decFilePath, DECISIONS_LOG_FILE);
    const st = assertNotSymlinkIfExists(decFilePath, DECISIONS_LOG_FILE);
    if (st) {
      if (!st.isFile()) {
        recorder.add(
          'veto',
          'DECISIONS_LOG_NOT_REGULAR',
          'high',
          DECISIONS_LOG_FILE,
          'DECISIONS.md must be a regular file.',
          'Replace DECISIONS.md with a regular UTF-8 Markdown log file.'
        );
      } else {
        rawDecisionsText = readRegularFileBounded(decFilePath, MAX_STORE_BYTES, DECISIONS_LOG_FILE);
        const lines = rawDecisionsText.replace(/\r\n/g, '\n').split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          const rawLine = lines[i];
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          if (/^(?:#{1,6}\s|---|<!--)/.test(trimmed)) continue;
          decisionLogLines += 1;
          if (Buffer.byteLength(rawLine + '\n', 'utf8') >= MAX_JSONL_LINE_BYTES) {
            recorder.add(
              'veto',
              'DECISIONS_LOG_LINE_OVERSIZED',
              'medium',
              `${DECISIONS_LOG_FILE}:L${i + 1}`,
              `DECISIONS.md line ${i + 1} exceeds < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit.`,
              'Keep each DECISIONS.md entry concise and strictly < 4096 UTF-8 bytes.'
            );
          }
          if (!DECISION_LOG_LINE_RE.test(trimmed)) {
            recorder.add(
              'veto',
              'DECISIONS_LOG_FORMAT_INVALID',
              'medium',
              `${DECISIONS_LOG_FILE}:L${i + 1}`,
              `DECISIONS.md line ${i + 1} violates required format "YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>".`,
              'Reformat entry to "YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>".'
            );
          }
        }
      }
    }
  } catch (err) {
    const msg = scrubPathError(err, 'Failed reading DECISIONS.md');
    const isSymlink = /symlink/i.test(msg);
    recorder.add(
      isSymlink ? 'wall' : 'veto',
      isSymlink ? 'DECISIONS_LOG_SYMLINK_REFUSED' : 'DECISIONS_LOG_UNREADABLE',
      'critical',
      DECISIONS_LOG_FILE,
      msg,
      'Ensure DECISIONS.md is a readable non-symlinked file <= 4 MiB.'
    );
  }

  return { rawDecisionsText, decisionLogLines };
}

/**
 * Domain 2: 12-Peer Verified Value (`VV`) & `.ai-audit/` VIBES integrity audit.
 */
function auditVerifiedValueAndPeers({ baseRoot, rawLedger, resolvedMode, recorder }) {
  // 1. Read all 12 sibling peer stores with strict symlink checks
  const peers = {};
  let peersChecked = 0;
  for (const [peerId, relFile] of Object.entries(CREW_PEER_FILES)) {
    const fp = path.join(baseRoot, relFile);
    const res = readRawJsonStoreSafe(fp, MAX_STORE_BYTES, relFile);
    if (!res.found) continue;
    peersChecked += 1;
    if (res.symlinkError) {
      recorder.add(
        'wall',
        'PEER_STORE_SYMLINK_REFUSED',
        'critical',
        relFile,
        res.symlinkError,
        `Replace symlinked peer store ${relFile} with a regular JSON file.`
      );
      continue;
    }
    if (res.parseError || res.readError) {
      recorder.add(
        'vv',
        'PEER_STORE_INVALID',
        'medium',
        relFile,
        res.parseError || res.readError,
        `Repair malformed sibling store ${relFile} via its owning persona.`
      );
      continue;
    }
    if (res.parsed) {
      peers[peerId] = res.parsed;
    }
  }

  const failingPeerGates = inspectPeerGateFailures(peers);

  // 2. Read-only .ai-audit/ VIBES integrity check with explicit symlink guards
  let vibes;
  let vibesSymlinkError = null;
  const rawAuditTexts = [];
  const auditDir = path.join(baseRoot, '.ai-audit');
  try {
    assertNoAncestorSymlinks(auditDir, '.ai-audit');
    const auditDirStat = assertNotSymlinkIfExists(auditDir, '.ai-audit');
    if (auditDirStat && !auditDirStat.isDirectory()) {
      vibesSymlinkError = '.ai-audit is not a directory';
      vibes = {
        exists: true,
        tokens: 0,
        costUsd: 0,
        verifiedCount: 0,
        totalAnnotations: 0,
        integrityOk: false,
        integrityReason: vibesSymlinkError,
      };
    } else {
      for (const rel of [path.join('.ai-audit', 'manifest.json'), path.join('.ai-audit', 'annotations.jsonl')]) {
        const auditFp = path.join(baseRoot, rel);
        const st = assertNotSymlinkIfExists(auditFp, rel);
        if (st && st.isFile()) {
          try {
            rawAuditTexts.push([
              rel.replace(/\\/g, '/'),
              readRegularFileBounded(auditFp, MAX_STORE_BYTES, rel),
            ]);
          } catch {
            /* readVibesSummary captures integrity failure */
          }
        }
      }
      vibes = readVibesSummary(baseRoot);
    }
  } catch (err) {
    vibesSymlinkError = scrubPathError(err, 'Refused symlink .ai-audit');
    vibes = {
      exists: true,
      tokens: 0,
      costUsd: 0,
      verifiedCount: 0,
      totalAnnotations: 0,
      integrityOk: false,
      integrityReason: vibesSymlinkError,
    };
  }

  if (vibesSymlinkError && /symlink/i.test(vibesSymlinkError)) {
    recorder.add(
      'wall',
      'VIBES_SYMLINK_REFUSED',
      'critical',
      '.ai-audit',
      vibesSymlinkError,
      'Replace symlinked .ai-audit provenance path with a regular directory/files.'
    );
  }

  if (vibes.exists && !vibes.integrityOk) {
    recorder.add(
      'vv',
      'VIBES_INTEGRITY_FAILED',
      'critical',
      '.ai-audit',
      vibes.integrityReason || 'VIBES .ai-audit/ provenance integrity check failed.',
      'Restore or re-verify .ai-audit/ manifest.json and annotations.jsonl before accepting VV.'
    );
  } else if (vibes.exists && vibes.hasEvidence === false) {
    recorder.add(
      'vv',
      'VIBES_EMPTY_DIR',
      'high',
      '.ai-audit',
      'VIBES .ai-audit/ directory exists without manifest.json or annotations.jsonl.',
      'Populate or restore .ai-audit/ VIBES provenance files before accepting VV.'
    );
  } else if (vibes.exists && vibes.unverifiedCount > 0) {
    recorder.add(
      'vv',
      'VIBES_UNVERIFIED_ANNOTATIONS',
      'high',
      '.ai-audit/annotations.jsonl',
      `VIBES .ai-audit/annotations.jsonl contains ${vibes.unverifiedCount} explicitly unverified annotation(s).`,
      'Re-verify unverified .ai-audit/ annotations before accepting VV.'
    );
  }

  // 3. Audit every vvAccepted[] entry in raw .headhoncho.json
  let vvAcceptedCount = 0;
  if (rawLedger.found && isPlainObject(rawLedger.parsed) && Object.prototype.hasOwnProperty.call(rawLedger.parsed, 'vvAccepted')) {
    const rawVv = rawLedger.parsed.vvAccepted;
    if (!Array.isArray(rawVv)) {
      recorder.add(
        'vv',
        'VV_LIST_INVALID',
        'high',
        `${rawLedger.source}#vvAccepted`,
        'vvAccepted field in .headhoncho.json must be an array.',
        'Restore vvAccepted as an array of verified VV records.'
      );
    } else {
      vvAcceptedCount = rawVv.length;
      if (vvAcceptedCount > 0 && !vibes.exists) {
        recorder.add(
          'vv',
          'VV_MISSING_VIBES',
          'high',
          '.ai-audit',
          `${vvAcceptedCount} vvAccepted record(s) exist without .ai-audit/ VIBES provenance directory.`,
          'Initialize and verify .ai-audit/ VIBES provenance before accepting VV.'
        );
      }
      for (let i = 0; i < rawVv.length; i += 1) {
        const rec = rawVv[i];
        const fallbackTarget = `${rawLedger.source}#vvAccepted[${i}]`;
        if (!isPlainObject(rec)) {
          recorder.add(
            'vv',
            'VV_RECORD_INVALID',
            'high',
            fallbackTarget,
            'vvAccepted[] entry must be a JSON object.',
            'Remove or repair malformed VV record.'
          );
          continue;
        }

        const taskId = sanitizeText(safeStr(rec.taskId || rec.id || `VV-${i + 1}`), 48) || `VV-${i + 1}`;
        const target = `${rawLedger.source}#vv:${taskId}`;

        // 3a. Non-empty sanitized proof + strict verified flag
        const rawProof = typeof rec.proof === 'string' ? rec.proof.trim() : '';
        const cleanProof = sanitizeText(rawProof, 240);
        const verifiedInvalid = rec.verified !== undefined && rec.verified !== true;
        if (!rawProof || !cleanProof || cleanProof === '[redacted]' || verifiedInvalid) {
          recorder.add(
            'vv',
            'VV_MISSING_PROOF',
            'critical',
            target,
            `VV record "${taskId}" lacks non-empty verified proof (verified=${rec.verified === true}).`,
            'Attach concrete sanitized verification proof and verified=true before accepting VV.'
          );
        }

        // 3b. Valid vvPoints when present (reject null/boolean/empty-string/array coercion)
        const rawPts = rec.vvPoints !== undefined ? rec.vvPoints : rec.points;
        if (rawPts !== undefined) {
          const ptsNum =
            typeof rawPts === 'number' || (typeof rawPts === 'string' && rawPts.trim() !== '')
              ? Number(rawPts)
              : NaN;
          if (!Number.isFinite(ptsNum) || ptsNum < 0) {
            recorder.add(
              'vv',
              'VV_INVALID_POINTS',
              'medium',
              target,
              `VV record "${taskId}" carries invalid negative or non-finite vvPoints.`,
              'Record a finite non-negative vvPoints value.'
            );
          }
        }

        // 3c. Valid mode authority (flag chief-of-staff self-acceptance or unauthorized acceptor)
        const acceptedBy = safeStr(rec.acceptedBy).trim().toLowerCase();
        const ceoApproved = rec.ceoApproved === true;
        if (acceptedBy === 'chief-of-staff' || acceptedBy === 'hands-on') {
          if (!ceoApproved) {
            recorder.add(
              'vv',
              'VV_CHIEF_OF_STAFF_SELF_ACCEPT',
              'critical',
              target,
              `VV record "${taskId}" was self-accepted in chief-of-staff mode without explicit CEO approval.`,
              'Obtain explicit CEO approval (ceoApproved=true / acceptedBy="ceo-approved") or accept under Acting CEO mode.'
            );
          }
        } else if (!acceptedBy) {
          if (resolvedMode.mode === 'chief-of-staff' && !ceoApproved) {
            recorder.add(
              'vv',
              'VV_MISSING_AUTHORITY',
              'high',
              target,
              `VV record "${taskId}" is missing acceptedBy authority in chief-of-staff mode without ceoApproved=true.`,
              'Record explicit accepting authority (acting-ceo or ceo-approved).'
            );
          }
        } else if (!VALID_VV_AUTHORITIES.has(acceptedBy) && !ceoApproved) {
          recorder.add(
            'vv',
            'VV_INVALID_AUTHORITY',
            'high',
            target,
            `VV record "${taskId}" has unauthorized acceptedBy="${sanitizeText(acceptedBy, 32)}".`,
            'VV may only be accepted by acting-ceo or with explicit CEO/Chairman approval.'
          );
        }

        // 3d. Passing sibling peer gates
        if (failingPeerGates.length > 0) {
          const gateSummary = failingPeerGates.map((g) => g.reason).join(', ');
          recorder.add(
            'vv',
            'VV_PEER_GATE_FAILED',
            'critical',
            target,
            `VV record "${taskId}" cannot stand while sibling peer gate(s) are failing: ${gateSummary}.`,
            'Resolve all failing sibling peer gates (edgelord, hipster, redline, infrasmith, neckbeard, measureup) before accepting VV.'
          );
        }
      }
    }
  }

  return {
    peers,
    peersChecked,
    failingPeerGates,
    vibes,
    rawAuditTexts,
    vvAcceptedCount,
  };
}

function parseSkillFrontmatter(raw) {
  const text = safeStr(raw)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/^\s+/, '');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return Object.create(null);
  const meta = Object.create(null);
  for (const line of m[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const rawKey = normalizeInspectableText(line.slice(0, idx)).trim();
    const key = rawKey.toLowerCase();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    let val = line.slice(idx + 1).trim();
    const isQuoted =
      (val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"));
    if (!isQuoted) {
      val = val.replace(/(?<=\S)[ \t]+#[^\n]*$/, '').trim();
    }
    const cleanScalar = normalizeInspectableText(val).trim();
    if (cleanScalar === 'true') meta[key] = true;
    else if (cleanScalar === 'false') meta[key] = false;
    else if (cleanScalar === 'null' || cleanScalar === '~') meta[key] = null;
    else if (isQuoted) {
      try {
        meta[key] = JSON.parse(val);
      } catch {
        meta[key] = val.slice(1, -1);
      }
    } else {
      meta[key] = val;
    }
  }
  return meta;
}

/**
 * Audit a single JSONL file strictly read-only via bounded `O_NOFOLLOW` reads.
 */
function auditJsonlFile({
  filePath,
  label,
  isCommercialPath,
  isProtectedBucket,
  expectedCompartment,
  expectedEnclaveId,
  bleedOnly = false,
  recorder,
}) {
  try {
    assertNoAncestorSymlinks(filePath, label);
    const st = assertNotSymlinkIfExists(filePath, label);
    if (!st) return false;
    if (!st.isFile()) {
      recorder.add(
        'hygiene',
        'JSONL_NOT_REGULAR_FILE',
        'high',
        label,
        `${label} is not a regular file.`,
        `Replace ${label} with a regular LF-only JSONL file.`
      );
      return true;
    }

    const raw = readRegularFileBounded(filePath, MAX_STORE_BYTES, label);

    if (!bleedOnly && raw.includes('\r')) {
      recorder.add(
        'hygiene',
        'JSONL_CR_FORBIDDEN',
        'high',
        label,
        `${label} contains forbidden CR/CRLF (\\r) line endings (must be LF-only).`,
        `Rewrite ${label} using LF-only (\\n) line endings.`
      );
    }

    const MAX_JSONL_LINES = 50000;
    const lines = raw.split('\n');
    if (lines.length > MAX_JSONL_LINES) {
      recorder.add(
        'hygiene',
        'JSONL_LINE_COUNT_EXCEEDED',
        'high',
        label,
        `${label} contains ${lines.length} lines, exceeding bounded audit limit (${MAX_JSONL_LINES}).`,
        `Compact or rotate ${label} below ${MAX_JSONL_LINES} lines.`
      );
    }
    const boundedLineCount = Math.min(lines.length, MAX_JSONL_LINES);
    for (let i = 0; i < boundedLineCount; i += 1) {
      const rawLine = lines[i];
      const lineNoCR = rawLine.replace(/\r/g, '');
      if (!lineNoCR.trim()) continue;
      const lineTarget = `${label}:L${i + 1}`;

      // Check strict < 4096 UTF-8 byte cap (including trailing LF)
      if (!bleedOnly) {
        const lineBytes = Buffer.byteLength(lineNoCR + '\n', 'utf8');
        if (lineBytes >= MAX_JSONL_LINE_BYTES) {
          recorder.add(
            'hygiene',
            'JSONL_LINE_OVERSIZED',
            'high',
            lineTarget,
            `${label} line ${i + 1} is ${lineBytes} UTF-8 bytes (must be strictly < ${MAX_JSONL_LINE_BYTES} bytes).`,
            `Compact or split ${label} line ${i + 1} to strictly < 4096 UTF-8 bytes.`
          );
        }
      }

      let parsed = null;
      let validJson = false;
      try {
        const obj = JSON.parse(lineNoCR);
        if (isPlainObject(obj)) {
          parsed = obj;
          validJson = true;
        }
      } catch {
        validJson = false;
      }

      if (!bleedOnly && !validJson) {
        recorder.add(
          'hygiene',
          'JSONL_INVALID_JSON',
          'high',
          lineTarget,
          `${label} line ${i + 1} is not a valid single-line JSON object.`,
          `Repair or remove malformed JSONL line ${i + 1} in ${label}.`
        );
      }

      // Regulated marking check in commercial paths (reusing hooks/memory.js REGULATED_MARKING_RE + normalized/decoded views)
      const normalizedRawLine = normalizeInspectableText(decodeJsonEscapes(lineNoCR));
      if (isCommercialPath) {
        const marking =
          (parsed && findRegulatedMarking(parsed)) ||
          (REGULATED_MARKING_RE.exec(lineNoCR) || [])[0] ||
          (REGULATED_MARKING_RE.exec(normalizedRawLine) || [])[0];
        if (marking) {
          recorder.add(
            'wall',
            'COMMERCIAL_REGULATED_MARKING',
            'critical',
            lineTarget,
            `Regulated marking "${sanitizeText(String(marking).trim(), 32)}" detected inside commercial store ${label}.`,
            'Purge regulated markings from commercial paths and isolate regulated data under enclaves/<enclave-id>/.'
          );
        }
      }

      // Anti-memory-poisoning checks on protected buckets (preferences.jsonl)
      if (!bleedOnly && isProtectedBucket) {
        const untrustedTag =
          (parsed && findUntrustedPayload(parsed)) ||
          (UNTRUSTED_PAYLOAD_RE.exec(lineNoCR) || [])[0] ||
          (UNTRUSTED_PAYLOAD_RE.exec(normalizedRawLine) || [])[0];
        if (untrustedTag) {
          recorder.add(
            'poisoning',
            'MEMORY_POISONING_UNTRUSTED_TAG',
            'critical',
            lineTarget,
            `Untrusted payload tag detected in protected bucket ${label} line ${i + 1}.`,
            'Remove poisoned record from protected memory bucket; untrusted payloads cannot mutate preferences or learned-skills.'
          );
        }
        if (parsed) {
          const tier = normalizeInspectableText(safeStr(parsed.trustTier)).trim().toLowerCase();
          if (tier === 'untrusted') {
            recorder.add(
              'poisoning',
              'MEMORY_POISONING_UNTRUSTED_TIER',
              'critical',
              lineTarget,
              `Entry with trustTier="untrusted" found in protected bucket ${label} line ${i + 1}.`,
              'Purge untrusted-tier entries from preferences.jsonl and enforce Memory Write Authority.'
            );
          }
          const src = normalizeInspectableText(safeStr(parsed.source)).trim().toLowerCase();
          if (parsed.untrusted === true || (src && UNTRUSTED_SOURCES.has(src))) {
            recorder.add(
              'poisoning',
              'MEMORY_POISONING_UNTRUSTED_SOURCE',
              'critical',
              lineTarget,
              `Entry from untrusted source found in protected bucket ${label} line ${i + 1}.`,
              'Purge untrusted-source entries from protected memory buckets.'
            );
          }
        }
      }

      // Compartment / enclave metadata isolation checks on parsed records
      if (parsed) {
        const recComp = safeStr(parsed.classification || parsed.compartment).trim().toLowerCase();
        const recEnclave =
          typeof parsed.enclaveId === 'string' && parsed.enclaveId.trim()
            ? parsed.enclaveId.trim().toLowerCase()
            : null;
        if (isCommercialPath) {
          if (REGULATED_COMPARTMENTS.has(recComp) || recEnclave) {
            recorder.add(
              'wall',
              'COMMERCIAL_ENCLAVE_BLEED',
              'critical',
              lineTarget,
              `Regulated record (${recComp || 'enclave'}/${recEnclave || 'unset'}) found inside commercial store ${label}.`,
              'Move regulated records into their dedicated $CREW_CONFIG_DIR/enclaves/<enclave-id>/ boundary.'
            );
          }
        } else if (!bleedOnly && (recComp || recEnclave)) {
          const wall = assertCompartmentIsolation(
            expectedCompartment,
            recComp || expectedCompartment,
            expectedEnclaveId,
            recEnclave
          );
          if (!wall.allowed) {
            recorder.add(
              'wall',
              'ENCLAVE_ISOLATION_BREACH',
              'critical',
              lineTarget,
              wall.reason,
              'Remove cross-compartment/cross-enclave records from the regulated enclave.'
            );
          }
        }
      }

      // SENSITIVE_TEXT & raw secret hygiene check (reusing hooks/ledger.js & hooks/memory.js)
      if (!bleedOnly) {
        const sensitiveHit = findSensitiveMatch(lineNoCR);
        const secretHit = parsed ? findRawSecret(parsed) : null;
        if (sensitiveHit || secretHit) {
          recorder.add(
            'hygiene',
            'JSONL_SENSITIVE_TEXT',
            'high',
            lineTarget,
            `${label} line ${i + 1} contains SENSITIVE_TEXT (URL, IP, email, internal hostname, local path, or secret).`,
            `Scrub sensitive text from ${label} line ${i + 1} through sanitizeText.`
          );
        }
      }
    }

    return true;
  } catch (err) {
    const msg = scrubPathError(err, `Failed auditing ${label}`);
    const isSymlink = /symlink/i.test(msg);
    recorder.add(
      isSymlink ? 'wall' : 'hygiene',
      isSymlink ? 'MEMORY_SYMLINK_REFUSED' : 'JSONL_READ_ERROR',
      'critical',
      label,
      msg,
      `Ensure ${label} is a readable regular file <= 4 MiB with no symlink components.`
    );
    return true;
  }
}

/**
 * Audit a `learned-skills/` directory strictly read-only via bounded `O_NOFOLLOW` reads.
 */
function auditLearnedSkillsDir({
  dirPath,
  label,
  isCommercialPath,
  expectedCompartment,
  expectedEnclaveId,
  bleedOnly = false,
  recorder,
}) {
  let scanned = 0;
  try {
    assertNoAncestorSymlinks(dirPath, label);
    const st = assertNotSymlinkIfExists(dirPath, label);
    if (!st) return 0;
    if (!st.isDirectory()) {
      recorder.add(
        'hygiene',
        'LEARNED_SKILLS_NOT_DIR',
        'high',
        label,
        `${label} is not a directory.`,
        `Restore ${label} as a regular directory.`
      );
      return 1;
    }

    const MAX_SKILL_TOTAL_BYTES = 16 * 1024 * 1024;
    let totalSkillBytes = 0;
    const seenSkillDirs = new Set();
    if (st.ino !== undefined && st.ino !== 0) {
      seenSkillDirs.add(`${st.dev}:${st.ino}`);
    }

    const walkDir = (currentDir, currentLabel, depth) => {
      if (depth > MAX_SKILL_DEPTH) {
        recorder.add(
          'hygiene',
          'LEARNED_SKILLS_DEPTH_EXCEEDED',
          'high',
          currentLabel,
          `${currentLabel} exceeds maximum directory nesting depth (${MAX_SKILL_DEPTH}).`,
          `Flatten nested subdirectories under ${label}.`
        );
        return;
      }
      const listed = readDirBoundedNoFollow(currentDir, MAX_SKILL_FILES + 1, currentLabel);
      if (!listed) return;
      if (listed.truncated || listed.totalCount > MAX_SKILL_FILES) {
        recorder.add(
          'hygiene',
          'LEARNED_SKILLS_OVERFLOW',
          'high',
          currentLabel,
          `${currentLabel} contains ${listed.totalCount} entries, exceeding the bounded audit limit (${MAX_SKILL_FILES}).`,
          `Prune ${label} to the Tier-1 cap (<= 20 learned skills) so every file is audited.`
        );
      }
      for (const entryName of listed.entries) {
        if (scanned >= MAX_SKILL_FILES) {
          recorder.add(
            'hygiene',
            'LEARNED_SKILLS_OVERFLOW',
            'high',
            currentLabel,
            `${label} total file count exceeds bounded audit cap (${MAX_SKILL_FILES}).`,
            `Prune ${label} so every learned skill file can be audited.`
          );
          return;
        }
        const rawEntryPath = path.join(currentDir, entryName);
        const entryLabel = `${currentLabel}/${sanitizeText(entryName, 64)}`;
        try {
          // Check lstat BEFORE assertContainedPath (which calls realpathSync) so symlinks are always refused first
          const entryStat = assertNotSymlinkIfExists(rawEntryPath, entryLabel);
          const entryPath = assertContainedPath(dirPath, rawEntryPath, label);
          if (!entryStat) continue;
          if (entryStat.isDirectory()) {
            if (entryStat.ino !== undefined && entryStat.ino !== 0) {
              const dirKey = `${entryStat.dev}:${entryStat.ino}`;
              if (seenSkillDirs.has(dirKey)) {
                recorder.add(
                  'hygiene',
                  'LEARNED_SKILLS_CYCLE_DETECTED',
                  'high',
                  entryLabel,
                  `Directory cycle detected while auditing ${entryLabel}.`,
                  `Remove cyclic directory mount or link under ${label}.`
                );
                continue;
              }
              seenSkillDirs.add(dirKey);
            }
            walkDir(entryPath, entryLabel, depth + 1);
            continue;
          }
          if (!entryStat.isFile()) {
            recorder.add(
              'hygiene',
              'LEARNED_SKILL_NON_REGULAR',
              'high',
              entryLabel,
              `Non-regular filesystem entry detected in ${entryLabel}.`,
              `Remove special file ${entryLabel} from learned-skills/.`
            );
            continue;
          }
          scanned += 1;
          totalSkillBytes += entryStat.size || 0;
          if (totalSkillBytes > MAX_SKILL_TOTAL_BYTES) {
            recorder.add(
              'hygiene',
              'LEARNED_SKILLS_BYTES_EXCEEDED',
              'high',
              entryLabel,
              `${label} total audited bytes exceed ${MAX_SKILL_TOTAL_BYTES} byte limit.`,
              `Prune oversized files under ${label}.`
            );
            return;
          }
          const raw = readRegularFileBounded(entryPath, MAX_CONFIG_BYTES, entryLabel);
          const normRaw = normalizeInspectableText(raw);
          const meta = parseSkillFrontmatter(raw);

          // Commercial regulated-marking bleed check
          if (isCommercialPath) {
            const markingMatch = REGULATED_MARKING_RE.exec(raw) || REGULATED_MARKING_RE.exec(normRaw);
            if (markingMatch) {
              recorder.add(
                'wall',
                'COMMERCIAL_REGULATED_MARKING',
                'critical',
                entryLabel,
                `Regulated marking "${sanitizeText(markingMatch[0].trim(), 32)}" detected in commercial learned skill ${entryLabel}.`,
                'Remove regulated content from commercial learned-skills/.'
              );
            }
            const fmComp = normalizeInspectableText(safeStr(meta.classification || meta.compartment)).trim().toLowerCase();
            const fmEnclave =
              typeof meta.enclaveid === 'string' && normalizeInspectableText(meta.enclaveid).trim()
                ? normalizeInspectableText(meta.enclaveid).trim().toLowerCase()
                : null;
            if (REGULATED_COMPARTMENTS.has(fmComp) || fmEnclave) {
              recorder.add(
                'wall',
                'COMMERCIAL_ENCLAVE_BLEED',
                'critical',
                entryLabel,
                `Learned skill ${entryLabel} declares regulated scope (${fmComp || 'enclave'}/${fmEnclave || 'unset'}) inside commercial memory.`,
                'Move regulated learned skills to enclaves/<enclave-id>/memory/agents/headhoncho/learned-skills/.'
              );
            }
          } else if (!bleedOnly && (meta.classification || meta.compartment || meta.enclaveid)) {
            const fmComp = normalizeInspectableText(safeStr(meta.classification || meta.compartment)).trim().toLowerCase();
            const fmEnclave =
              typeof meta.enclaveid === 'string' && normalizeInspectableText(meta.enclaveid).trim()
                ? normalizeInspectableText(meta.enclaveid).trim().toLowerCase()
                : null;
            const wall = assertCompartmentIsolation(
              expectedCompartment,
              fmComp || expectedCompartment,
              expectedEnclaveId,
              fmEnclave
            );
            if (!wall.allowed) {
              recorder.add(
                'wall',
                'ENCLAVE_ISOLATION_BREACH',
                'critical',
                entryLabel,
                wall.reason,
                'Isolate learned skills strictly within their declared enclave.'
              );
            }
          }

          // Anti-memory-poisoning checks (protected bucket)
          if (!bleedOnly) {
            if (UNTRUSTED_PAYLOAD_RE.test(raw) || UNTRUSTED_PAYLOAD_RE.test(normRaw)) {
              recorder.add(
                'poisoning',
                'MEMORY_POISONING_UNTRUSTED_TAG',
                'critical',
                entryLabel,
                `Untrusted payload tag detected in protected learned skill ${entryLabel}.`,
                'Delete poisoned learned skill; untrusted payloads cannot mutate learned-skills/.'
              );
            }
            const tier = normalizeInspectableText(safeStr(meta.trusttier)).trim().toLowerCase();
            if (tier === 'untrusted') {
              recorder.add(
                'poisoning',
                'MEMORY_POISONING_UNTRUSTED_TIER',
                'critical',
                entryLabel,
                `Learned skill ${entryLabel} carries trustTier="untrusted".`,
                'Delete untrusted learned skill and enforce Memory Write Authority.'
              );
            }
            const src = normalizeInspectableText(safeStr(meta.source)).trim().toLowerCase();
            if (meta.untrusted === true || (src && UNTRUSTED_SOURCES.has(src))) {
              recorder.add(
                'poisoning',
                'MEMORY_POISONING_UNTRUSTED_SOURCE',
                'critical',
                entryLabel,
                `Learned skill ${entryLabel} originates from an untrusted source.`,
                'Delete untrusted learned skill.'
              );
            }

            if (findRawSecret(raw) || findSensitiveMatch(raw)) {
              recorder.add(
                'hygiene',
                'LEARNED_SKILL_SENSITIVE_TEXT',
                'high',
                entryLabel,
                `Learned skill ${entryLabel} contains SENSITIVE_TEXT or a raw secret.`,
                `Scrub sensitive text from ${entryLabel}.`
              );
            }
          }
        } catch (err) {
          const msg = scrubPathError(err, `Failed auditing ${entryLabel}`);
          const isSymlink = /symlink/i.test(msg);
          recorder.add(
            isSymlink ? 'wall' : 'hygiene',
            isSymlink ? 'MEMORY_SYMLINK_REFUSED' : 'LEARNED_SKILL_READ_ERROR',
            'critical',
            entryLabel,
            msg,
            `Ensure ${entryLabel} is a readable regular file without symlinks.`
          );
        }
      }
    };

    walkDir(dirPath, label, 0);
  } catch (err) {
    const msg = scrubPathError(err, `Failed auditing ${label}`);
    const isSymlink = /symlink/i.test(msg);
    recorder.add(
      isSymlink ? 'wall' : 'hygiene',
      isSymlink ? 'MEMORY_SYMLINK_REFUSED' : 'LEARNED_SKILLS_READ_ERROR',
      'critical',
      label,
      msg,
      `Ensure ${label} is a readable non-symlinked directory.`
    );
  }
  return scanned;
}

/**
 * Audit a JSON team canon-truth file strictly read-only.
 */
function auditCanonTruthFile({
  filePath,
  label,
  isCommercialPath,
  expectedCompartment = 'commercial',
  expectedEnclaveId = null,
  bleedOnly = false,
  recorder,
}) {
  try {
    assertNoAncestorSymlinks(filePath, label);
    const st = assertNotSymlinkIfExists(filePath, label);
    if (!st) return false;
    if (!st.isFile()) {
      if (!bleedOnly) {
        recorder.add(
          'hygiene',
          'CANON_TRUTH_NOT_REGULAR',
          'high',
          label,
          `${label} is not a regular file.`,
          `Replace ${label} with a regular JSON file.`
        );
      }
      return true;
    }
    const raw = readRegularFileBounded(filePath, MAX_STORE_BYTES, label);
    let parsed = null;
    try {
      const obj = JSON.parse(raw);
      if (isPlainObject(obj)) parsed = obj;
    } catch {
      parsed = null;
    }

    if (isCommercialPath) {
      const normDecoded = normalizeInspectableText(decodeJsonEscapes(raw));
      const marking =
        (parsed && findRegulatedMarking(parsed)) ||
        (REGULATED_MARKING_RE.exec(raw) || [])[0] ||
        (REGULATED_MARKING_RE.exec(normDecoded) || [])[0];
      if (marking) {
        recorder.add(
          'wall',
          'COMMERCIAL_REGULATED_MARKING',
          'critical',
          label,
          `Regulated marking "${sanitizeText(String(marking).trim(), 32)}" detected in commercial ${label}.`,
          'Purge regulated markings from commercial team memory.'
        );
      }
      if (parsed) {
        const comp = normalizeInspectableText(safeStr(parsed.classification || parsed.compartment)).trim().toLowerCase();
        const enc =
          typeof parsed.enclaveId === 'string' && normalizeInspectableText(parsed.enclaveId).trim()
            ? normalizeInspectableText(parsed.enclaveId).trim().toLowerCase()
            : null;
        if (REGULATED_COMPARTMENTS.has(comp) || enc) {
          recorder.add(
            'wall',
            'COMMERCIAL_ENCLAVE_BLEED',
            'critical',
            label,
            `Commercial ${label} declares regulated scope (${comp || 'enclave'}/${enc || 'unset'}).`,
            'Isolate regulated team truth under enclaves/<enclave-id>/.'
          );
        }
      }
    } else if (!bleedOnly && parsed && (parsed.classification || parsed.compartment || parsed.enclaveId)) {
      const comp = normalizeInspectableText(safeStr(parsed.classification || parsed.compartment)).trim().toLowerCase();
      const enc =
        typeof parsed.enclaveId === 'string' && normalizeInspectableText(parsed.enclaveId).trim()
          ? normalizeInspectableText(parsed.enclaveId).trim().toLowerCase()
          : null;
      const wall = assertCompartmentIsolation(
        expectedCompartment,
        comp || expectedCompartment,
        expectedEnclaveId,
        enc
      );
      if (!wall.allowed) {
        recorder.add(
          'wall',
          'ENCLAVE_ISOLATION_BREACH',
          'critical',
          label,
          wall.reason,
          'Isolate team canon-truth strictly within its declared enclave.'
        );
      }
    }

    if (!bleedOnly) {
      if (!parsed) {
        recorder.add(
          'hygiene',
          'CANON_TRUTH_INVALID_JSON',
          'high',
          label,
          `${label} contains malformed JSON.`,
          `Repair JSON syntax in ${label}.`
        );
      }
      if (findSensitiveMatch(raw) || (parsed && findRawSecret(parsed))) {
        recorder.add(
          'hygiene',
          'CANON_TRUTH_SENSITIVE_TEXT',
          'high',
          label,
          `${label} contains SENSITIVE_TEXT or a raw secret.`,
          `Scrub sensitive text from ${label}.`
        );
      }
    }
    return true;
  } catch (err) {
    const msg = scrubPathError(err, `Failed auditing ${label}`);
    const isSymlink = /symlink/i.test(msg);
    recorder.add(
      isSymlink ? 'wall' : 'hygiene',
      isSymlink ? 'MEMORY_SYMLINK_REFUSED' : 'CANON_TRUTH_READ_ERROR',
      'critical',
      label,
      msg,
      `Ensure ${label} is a readable regular file without symlinks.`
    );
    return true;
  }
}

/**
 * Domain 3: Compartment Wall, `$CREW_CONFIG_DIR` Memory Buckets & `.rainmaker-inbox.jsonl` audit.
 */
function auditCompartmentWallsAndMemory({
  baseRoot,
  safeEnv,
  enclaveFlag,
  rawLedger,
  rawCrewPolicy,
  crewPolicy,
  peers,
  rawDecisionsText,
  rawAuditTexts,
  activeCompartment,
  activeEnclaveId,
  rawLedgerEnclaveId,
  isRegulated,
  recorder,
}) {
  // 1. Workspace-level enclave & compartment-wall violations (reusing engine/rollup.js evaluateEnclaveViolations)
  // Pass inboxItems: [] because auditJsonlFile scans every raw line of .rainmaker-inbox.jsonl below.
  const rawPacemaker = readRawJsonStoreSafe(
    path.join(baseRoot, PACEMAKER_FILE),
    MAX_CONFIG_BYTES,
    PACEMAKER_FILE
  );
  if (rawPacemaker.symlinkError) {
    recorder.add(
      'wall',
      'PACEMAKER_SYMLINK_REFUSED',
      'critical',
      PACEMAKER_FILE,
      rawPacemaker.symlinkError,
      `Replace symlinked ${PACEMAKER_FILE} with a regular file.`
    );
  }

  const enclaveViolations = evaluateEnclaveViolations({
    compartment: activeCompartment,
    enclaveId: activeEnclaveId,
    ledgerEnclaveId: rawLedgerEnclaveId,
    enclaveFlag: Boolean(enclaveFlag),
    allowNetworkFlag: false,
    rawLedger,
    rawCrewPolicy,
    crewPolicy,
    peers,
    pacemaker: {
      found: Boolean(rawPacemaker.found && rawPacemaker.parsed),
      raw: rawPacemaker.parsed || null,
    },
    inboxItems: [],
    decisionLog: [],
    rawDecisionsText,
    rawAuditTexts,
    env: safeEnv,
  });

  for (const v of enclaveViolations) {
    // WEAKENED_VETO_RAIL is already audited and counted under Domain 1 (vetoViolations)
    if (v.code === 'WEAKENED_VETO_RAIL') continue;
    recorder.add(
      'wall',
      v.code,
      v.severity || 'critical',
      v.source || 'workspace',
      v.message,
      'Enforce strict commercial/regulated compartment isolation and offline enclave rules.'
    );
  }

  // 2. Audit .rainmaker-inbox.jsonl (strictly read-only bounded O_NOFOLLOW)
  const inboxPath = path.join(baseRoot, RAINMAKER_INBOX_FILE);
  const inboxScanned = auditJsonlFile({
    filePath: inboxPath,
    label: RAINMAKER_INBOX_FILE,
    isCommercialPath: !isRegulated,
    isProtectedBucket: false,
    expectedCompartment: activeCompartment,
    expectedEnclaveId: activeEnclaveId,
    recorder,
  });

  // 3. Audit $CREW_CONFIG_DIR memory buckets (commercial + active enclave)
  let memoryFilesScanned = 0;
  const crewDir = resolveCrewConfigDir(safeEnv);
  try {
    assertNoAncestorSymlinks(crewDir, '$CREW_CONFIG_DIR');
    const crewDirStat = assertNotSymlinkIfExists(crewDir, '$CREW_CONFIG_DIR');
    if (crewDirStat && !crewDirStat.isDirectory()) {
      recorder.add(
        'wall',
        'CREW_CONFIG_DIR_INVALID',
        'critical',
        '$CREW_CONFIG_DIR',
        '$CREW_CONFIG_DIR is not a directory.',
        'Ensure CREW_CONFIG_DIR points to a regular directory without symlinks.'
      );
      return { memoryFilesScanned, inboxScanned };
    }
  } catch (err) {
    recorder.add(
      'wall',
      'CREW_CONFIG_DIR_SYMLINK',
      'critical',
      '$CREW_CONFIG_DIR',
      scrubPathError(err, 'Refused symlink in $CREW_CONFIG_DIR'),
      'Ensure CREW_CONFIG_DIR and its ancestors contain zero symlinks.'
    );
    return { memoryFilesScanned, inboxScanned };
  }

  const scanScope = (memPaths, scopePrefix, isCommercialPath, bleedOnly = false) => {
    const jsonlTargets = [
      [`${scopePrefix}/preferences.jsonl`, memPaths.preferencesFile, true],
      [`${scopePrefix}/insights.jsonl`, memPaths.insightsFile, false],
      [`${scopePrefix}/dead-ends.jsonl`, memPaths.deadEndsFile, false],
      [`${scopePrefix}/causal-graph.jsonl`, memPaths.causalGraphFile, false],
      [`${scopePrefix}/grpo-signals.jsonl`, memPaths.grpoSignalsFile, false],
    ];
    for (const [label, fp, isProtected] of jsonlTargets) {
      if (
        auditJsonlFile({
          filePath: fp,
          label,
          isCommercialPath,
          isProtectedBucket: isProtected,
          expectedCompartment: memPaths.compartment,
          expectedEnclaveId: memPaths.enclaveId,
          bleedOnly,
          recorder,
        })
      ) {
        memoryFilesScanned += 1;
      }
    }

    memoryFilesScanned += auditLearnedSkillsDir({
      dirPath: memPaths.learnedSkillsDir,
      label: `${scopePrefix}/learned-skills`,
      isCommercialPath,
      expectedCompartment: memPaths.compartment,
      expectedEnclaveId: memPaths.enclaveId,
      bleedOnly,
      recorder,
    });

    if (
      auditCanonTruthFile({
        filePath: memPaths.canonTruthFile,
        label: `${scopePrefix}/canon-truth.json`,
        isCommercialPath,
        expectedCompartment: memPaths.compartment,
        expectedEnclaveId: memPaths.enclaveId,
        bleedOnly,
        recorder,
      })
    ) {
      memoryFilesScanned += 1;
    }
  };

  // Fallback builder for per-bucket independent scanning when resolveMemoryPaths fails on a single escaping symlink
  const buildDeterministicScopePaths = (comp, encId) => {
    const rawTeam =
      (rawLedger.found && isPlainObject(rawLedger.parsed) && rawLedger.parsed.teamSlug) ||
      (crewPolicy && crewPolicy.teamSlug) ||
      'default';
    const safeTeam = validateStrictSlug(String(rawTeam), 'teamSlug');
    const isReg = REGULATED_COMPARTMENTS.has(comp) || Boolean(encId);
    const scopeRoot = isReg
      ? path.join(crewDir, 'enclaves', validateStrictSlug(String(encId || comp), 'enclaveId'))
      : path.join(crewDir, 'memory');
    const memBase = isReg ? path.join(scopeRoot, 'memory') : scopeRoot;
    const agentDir = path.join(memBase, 'agents', PERSONA_ID);
    const teamDir = isReg ? path.join(scopeRoot, 'team-memory') : path.join(memBase, 'teams', safeTeam);
    const grpoSignalsFile = isReg
      ? path.join(scopeRoot, 'grpo-signals.jsonl')
      : path.join(memBase, 'grpo-signals.jsonl');
    return {
      isRegulated: isReg,
      compartment: comp,
      enclaveId: isReg ? String(encId || comp) : null,
      scopeRoot,
      preferencesFile: path.join(agentDir, 'preferences.jsonl'),
      insightsFile: path.join(agentDir, 'insights.jsonl'),
      learnedSkillsDir: path.join(agentDir, 'learned-skills'),
      deadEndsFile: path.join(agentDir, 'dead-ends.jsonl'),
      canonTruthFile: path.join(teamDir, 'canon-truth.json'),
      causalGraphFile: path.join(teamDir, 'causal-graph.jsonl'),
      grpoSignalsFile,
    };
  };

  // Resolve and audit active scope memory paths
  let activePaths = null;
  try {
    activePaths = resolveMemoryPaths({
      root: baseRoot,
      env: safeEnv,
      compartment: activeCompartment,
      enclaveId: activeEnclaveId,
    });
  } catch (err) {
    recorder.add(
      'wall',
      'MEMORY_SCOPE_PATH_INVALID',
      'critical',
      '$CREW_CONFIG_DIR',
      scrubPathError(err, 'Invalid $CREW_CONFIG_DIR memory scope path'),
      'Ensure teamSlug, compartment, and enclaveId are valid slugs without symlinks or traversal.'
    );
    try {
      activePaths = buildDeterministicScopePaths(activeCompartment, activeEnclaveId);
    } catch {
      activePaths = null;
    }
  }

  if (activePaths) {
    const prefix = activePaths.isRegulated
      ? `enclaves/${activePaths.enclaveId}`
      : `memory/${PERSONA_ID}`;
    scanScope(activePaths, prefix, !activePaths.isRegulated, false);
  }

  // When auditing a regulated enclave, ALSO scan commercial memory for regulated-marking bleed & symlinks
  if (isRegulated) {
    let commercialPaths = null;
    try {
      commercialPaths = resolveMemoryPaths({
        root: baseRoot,
        env: safeEnv,
        compartment: 'commercial',
        enclaveId: null,
      });
    } catch (err) {
      recorder.add(
        'wall',
        'COMMERCIAL_MEMORY_SYMLINK_REFUSED',
        'critical',
        '$CREW_CONFIG_DIR/memory',
        scrubPathError(err, 'Refused invalid or symlinked commercial $CREW_CONFIG_DIR memory path'),
        'Remove escaping symlinks in commercial $CREW_CONFIG_DIR memory so bleed verification cannot be bypassed.'
      );
      try {
        commercialPaths = buildDeterministicScopePaths('commercial', null);
      } catch {
        commercialPaths = null;
      }
    }
    if (commercialPaths) {
      scanScope(commercialPaths, `memory/${PERSONA_ID}`, true, true);
    }
  }

  return { memoryFilesScanned, inboxScanned };
}

function buildAuditEnvelope(scope, verdict, counts) {
  return `[HEADHONCHO-AUDIT scope=${scope}] verdict=${verdict} | veto_violations=${counts.vetoViolations} | vv_unverified=${counts.vvUnverified} | wall_breaches=${counts.wallBreaches} | poisoning_flags=${counts.poisoningFlags} | jsonl_hygiene=${counts.jsonlHygieneIssues}`;
}

/**
 * Deterministically cap audit JSON payload to `<= maxBytes` UTF-8 bytes while
 * preserving required top-level schema keys (`schemaVersion`, `scope`, `verdict`,
 * `counts`, `findings`, `truncated`).
 */
function boundAuditPayload(fullReport, maxBytes = MAX_STDOUT_BYTES) {
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= MIN_STDOUT_BYTES
      ? Math.min(maxBytes, MAX_STDOUT_BYTES)
      : MAX_STDOUT_BYTES;
  const candidate = cloneJson(fullReport);
  candidate.truncated = false;

  if (serializedBytes(candidate) <= cap) {
    return candidate;
  }

  candidate.truncated = true;

  // Stage 1: Progressively trim findings list while preserving counts & findingCount (keep at least 1 for Stage 2)
  const findingLimits = [20, 12, 8, 5, 3, 2, 1];
  for (const limit of findingLimits) {
    if (Array.isArray(candidate.findings) && candidate.findings.length > limit) {
      candidate.findings = candidate.findings.slice(0, limit);
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 2: Shrink finding strings on remaining finding(s)
  const strLimits = [120, 72, 40];
  for (const maxLen of strLimits) {
    if (Array.isArray(candidate.findings)) {
      for (const f of candidate.findings) {
        if (f && typeof f.message === 'string') f.message = truncateStringField(f.message, maxLen);
        if (f && typeof f.remediation === 'string') f.remediation = truncateStringField(f.remediation, maxLen);
        if (f && typeof f.target === 'string') f.target = truncateStringField(f.target, Math.min(maxLen, 48));
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 3: Clear findings list before dropping full envelope metadata
  candidate.findings = [];
  if (serializedBytes(candidate) <= cap) return candidate;

  // Stage 4: Minimal guaranteed-fit core schema
  const minimal = {
    schemaVersion: candidate.schemaVersion,
    scope: truncateStringField(candidate.scope, 32),
    verdict: candidate.verdict,
    counts: candidate.counts,
    findingCount: candidate.findingCount,
    findings: [],
    truncated: true,
  };
  if (serializedBytes(minimal) <= cap) return minimal;

  delete minimal.findingCount;
  return minimal;
}

function assertSafeAuditOutTarget(resolvedOut, baseRoot, safeEnv) {
  assertSafeOutTarget(resolvedOut, baseRoot, { env: safeEnv });
}

/**
 * Run strictly read-only Governance, VV, Compartment-Wall & Anti-Memory-Poisoning Audit.
 */
function runGovernanceAudit(root = process.cwd(), options = {}, env = process.env) {
  const baseRoot = path.resolve(root || process.cwd());
  const safeEnv = env || process.env;
  const opts = isPlainObject(options) ? options : {};

  assertNoAncestorSymlinks(baseRoot, 'workspace directory');
  const rootStat = assertNotSymlinkIfExists(baseRoot, 'workspace directory');
  if (!rootStat || !rootStat.isDirectory()) {
    throw new Error('Workspace directory does not exist or is not a directory');
  }

  const rawLedger = readRawHeadhonchoStoreSafe(baseRoot, safeEnv);
  const ledger =
    rawLedger.found && rawLedger.parsed ? sanitizeLedger(rawLedger.parsed) : sanitizeLedger({});

  const rawCrewPolicy = readRawJsonStoreSafe(
    path.join(baseRoot, CREW_POLICY_FILE),
    MAX_CONFIG_BYTES,
    CREW_POLICY_FILE
  );
  const crewPolicy =
    rawCrewPolicy.symlinkError || rawCrewPolicy.parseError || rawCrewPolicy.readError
      ? null
      : readCrewPolicy(baseRoot);

  const resolvedMode = resolveOperatingMode(ledger, crewPolicy);

  // Resolve active compartment & enclaveId (preserving raw declarations)
  const rawCompFromLedger =
    rawLedger.found && rawLedger.parsed && typeof rawLedger.parsed.compartment === 'string'
      ? rawLedger.parsed.compartment.trim().toLowerCase()
      : null;
  const ledgerDeclaredComp =
    rawCompFromLedger && COMPARTMENTS.includes(rawCompFromLedger) ? rawCompFromLedger : null;
  const activeCompartment =
    ledgerDeclaredComp ||
    (crewPolicy && crewPolicy.compartment) ||
    (rawLedger.found ? ledger.compartment : null) ||
    'commercial';
  const rawLedgerEnclaveId = rawLedger.found ? ledger.enclaveId || null : null;
  const activeEnclaveId = rawLedgerEnclaveId || (crewPolicy && crewPolicy.enclaveId) || null;
  const isRegulated =
    REGULATED_COMPARTMENTS.has(activeCompartment) ||
    Boolean(crewPolicy && REGULATED_COMPARTMENTS.has(crewPolicy.compartment)) ||
    Boolean(activeEnclaveId);

  const scope = sanitizeText(activeEnclaveId || activeCompartment || 'commercial', 48) || 'commercial';
  const recorder = createFindingRecorder();

  // Domain 1: Charter, Veto rails, decisions[], DECISIONS.md
  const { rawDecisionsText, decisionLogLines } = auditCharterVetoAndDecisions({
    baseRoot,
    rawLedger,
    ledger,
    rawCrewPolicy,
    crewPolicy,
    resolvedMode,
    isRegulated,
    activeCompartment,
    activeEnclaveId,
    safeEnv,
    recorder,
  });

  // Domain 2: 12-peer VV & .ai-audit/ VIBES integrity
  const { peers, peersChecked, vibes, rawAuditTexts, vvAcceptedCount } =
    auditVerifiedValueAndPeers({
      baseRoot,
      rawLedger,
      resolvedMode,
      recorder,
    });

  // Domain 3: Compartment walls, $CREW_CONFIG_DIR memory & .rainmaker-inbox.jsonl
  const { memoryFilesScanned, inboxScanned } = auditCompartmentWallsAndMemory({
    baseRoot,
    safeEnv,
    enclaveFlag: Boolean(opts.enclave),
    rawLedger,
    rawCrewPolicy,
    crewPolicy,
    peers,
    rawDecisionsText,
    rawAuditTexts,
    activeCompartment,
    activeEnclaveId,
    rawLedgerEnclaveId,
    isRegulated,
    recorder,
  });

  // Sort findings deterministically
  const sortedFindings = [...recorder.findings].sort((a, b) => {
    const sDiff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sDiff !== 0) return sDiff;
    const cDiff = (CATEGORY_RANK[a.category] ?? 9) - (CATEGORY_RANK[b.category] ?? 9);
    if (cDiff !== 0) return cDiff;
    const codeDiff = a.code.localeCompare(b.code);
    if (codeDiff !== 0) return codeDiff;
    const targetDiff = a.target.localeCompare(b.target);
    if (targetDiff !== 0) return targetDiff;
    return a.message.localeCompare(b.message);
  });

  const totalViolations =
    recorder.counts.vetoViolations +
    recorder.counts.vvUnverified +
    recorder.counts.wallBreaches +
    recorder.counts.poisoningFlags +
    recorder.counts.jsonlHygieneIssues;
  const verdict = totalViolations === 0 ? 'PASS' : 'FAIL';

  const digestInput = {
    scope,
    verdict,
    counts: recorder.counts,
    findings: sortedFindings.map((f) => ({
      category: f.category,
      code: f.code,
      severity: f.severity,
      target: f.target,
      message: f.message,
    })),
  };
  const digestHash = crypto
    .createHash('sha256')
    .update(stableStringify(digestInput))
    .digest('hex')
    .slice(0, 16);

  const generatedAtIso =
    typeof opts.nowIso === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(opts.nowIso)
      ? opts.nowIso
      : new Date().toISOString();

  const decisionsCount =
    rawLedger.found && rawLedger.parsed && Array.isArray(rawLedger.parsed.decisions)
      ? rawLedger.parsed.decisions.length
      : 0;

  const fullReport = sanitizeValueDeep(
    {
      schemaVersion: SCHEMA_VERSION,
      envelope: buildAuditEnvelope(scope, verdict, recorder.counts),
      generatedAtIso,
      digestHash,
      scope,
      verdict,
      counts: { ...recorder.counts },
      findingCount: sortedFindings.length,
      audited: {
        mode: resolvedMode.mode,
        posture: resolvedMode.posture,
        compartment: activeCompartment,
        enclaveId: activeEnclaveId,
        ledgerFound: rawLedger.found,
        crewPolicyFound: Boolean(crewPolicy),
        decisionsCount,
        decisionLogLines,
        vvAcceptedCount,
        peersChecked,
        vibesExists: vibes.exists,
        vibesIntegrityOk: vibes.integrityOk,
        memoryFilesScanned,
        inboxScanned,
      },
      findings: sortedFindings,
      exportedFile: null,
      truncated: false,
    },
    220
  );

  let exportedRelative = null;
  if (opts.outPath) {
    const resolvedOut = path.resolve(opts.outPath);
    assertSafeAuditOutTarget(resolvedOut, baseRoot, safeEnv);
    writeAtomicNoFollow(
      resolvedOut,
      JSON.stringify(fullReport, null, 2) + '\n',
      'governance audit --out report',
      0o600
    );
    exportedRelative = sanitizeText(path.basename(resolvedOut), 96);
    fullReport.exportedFile = exportedRelative;
  }

  const maxBytes = opts.maxBytes !== undefined ? Number(opts.maxBytes) : MAX_STDOUT_BYTES;
  const bounded = boundAuditPayload(fullReport, maxBytes);

  return {
    bounded,
    full: fullReport,
    exportedFile: exportedRelative,
  };
}

function formatTextSummary(report) {
  const c = report.counts || {
    vetoViolations: 0,
    vvUnverified: 0,
    wallBreaches: 0,
    poisoningFlags: 0,
    jsonlHygieneIssues: 0,
  };
  const header =
    report.envelope || buildAuditEnvelope(report.scope || 'commercial', report.verdict || 'FAIL', c);
  const lines = [header, 'Findings:'];
  if (Array.isArray(report.findings) && report.findings.length > 0) {
    for (const f of report.findings.slice(0, 16)) {
      lines.push(
        `- ${f.severity} | ${f.target} | ${f.code}: ${f.message}${f.remediation ? ` | ${f.remediation}` : ''}`
      );
    }
    if (report.truncated || (report.findingCount && report.findingCount > report.findings.length)) {
      lines.push(`- ... (${report.findingCount || report.findings.length} total findings; pass --out <path> for full report)`);
    }
  } else {
    lines.push('- None (0 violations across Charter/Veto, VV, Compartment Walls, Memory Poisoning, and JSONL Hygiene).');
  }
  const aud = report.audited || {};
  lines.push('');
  lines.push(
    `Charter check: scope=${report.scope}, veto_violations=${c.vetoViolations}, wall_breaches=${c.wallBreaches}, poisoning_flags=${c.poisoningFlags}.`
  );
  lines.push(
    `Decision / Brief: Read-only governance audit verdict=${report.verdict} (zero workspace or $CREW_CONFIG_DIR files modified).`
  );
  lines.push(
    `Accountability proof: digest=${report.digestHash || 'n/a'}, ledger=${Boolean(aud.ledgerFound)}, peers=${aud.peersChecked || 0}, vv=${aud.vvAcceptedCount || 0}, vibes=${aud.vibesIntegrityOk !== false ? 'ok' : 'FAIL'}, memory_files=${aud.memoryFilesScanned || 0}, jsonl_hygiene=${c.jsonlHygieneIssues}.`
  );
  if (report.exportedFile) {
    lines.push(`Full report exported: ${report.exportedFile}`);
  }
  return lines.join('\n') + '\n';
}

function requireNonEmptyFlagValue(flagName, rawVal) {
  if (typeof rawVal !== 'string' || !rawVal.trim()) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return rawVal;
}

function parseCliArgs(argv = []) {
  const opts = {
    cwd: process.cwd(),
    enclave: false,
    asJson: false,
    strict: false,
    outPath: null,
    maxBytes: MAX_STDOUT_BYTES,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--cwd') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --cwd');
      opts.cwd = requireNonEmptyFlagValue('--cwd', argv[++i]);
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = requireNonEmptyFlagValue('--cwd', arg.slice('--cwd='.length));
    } else if (arg === '--out') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --out');
      opts.outPath = requireNonEmptyFlagValue('--out', argv[++i]);
    } else if (arg.startsWith('--out=')) {
      opts.outPath = requireNonEmptyFlagValue('--out', arg.slice('--out='.length));
    } else if (arg === '--max-bytes') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --max-bytes');
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < MIN_STDOUT_BYTES || n > MAX_STDOUT_BYTES) {
        throw new Error(`Invalid --max-bytes: expected integer in [${MIN_STDOUT_BYTES}, ${MAX_STDOUT_BYTES}]`);
      }
      opts.maxBytes = n;
    } else if (arg.startsWith('--max-bytes=')) {
      const n = Number(arg.slice('--max-bytes='.length));
      if (!Number.isInteger(n) || n < MIN_STDOUT_BYTES || n > MAX_STDOUT_BYTES) {
        throw new Error(`Invalid --max-bytes: expected integer in [${MIN_STDOUT_BYTES}, ${MAX_STDOUT_BYTES}]`);
      }
      opts.maxBytes = n;
    } else {
      throw new Error(`Unknown option: ${sanitizeText(arg, 48)}`);
    }
  }

  return opts;
}

function printHelp() {
  const text = [
    'Usage: node engine/audit.js [options]',
    '',
    'Strictly read-only HeadHoncho Governance, VV, Compartment-Wall & Anti-Memory-Poisoning Auditor.',
    '',
    'Options:',
    '  --cwd <dir>         Target workspace directory (default: current directory)',
    '  --enclave           Enforce offline enclave isolation checks',
    '  --json              Emit bounded [HEADHONCHO-AUDIT] JSON (<= 8192 UTF-8 bytes)',
    '  --strict            Exit with code 1 when audit verdict is FAIL',
    '  --out <path>        Write full sanitized report atomically to <path> (no symlinks)',
    '  --max-bytes <n>     Override stdout JSON cap in [512, 8192] (default: 8192)',
    '  -h, --help          Show this help message',
  ].join('\n');
  process.stdout.write(text + '\n');
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${sanitizeText(err.message, 200)}\n`);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  try {
    const result = runGovernanceAudit(opts.cwd, opts, process.env);
    if (opts.asJson) {
      process.stdout.write(JSON.stringify(result.bounded) + '\n');
    } else {
      process.stdout.write(formatTextSummary(result.bounded));
    }
    if (opts.strict && result.bounded.verdict === 'FAIL') {
      process.exitCode = 1;
    }
  } catch (err) {
    const cleanMsg = scrubPathError(err, 'Governance audit failed');
    const code = (err && err.code) || 'AUDIT_ERROR';
    if (opts.asJson) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code }) + '\n');
    } else {
      process.stderr.write(`Error [${code}]: ${cleanMsg}\n`);
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SCHEMA_VERSION,
  MAX_STORE_BYTES,
  MAX_CONFIG_BYTES,
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  CORE_IRREVERSIBLE_ACTIONS,
  VALID_VV_AUTHORITIES,
  inspectPeerGateFailures,
  buildAuditEnvelope,
  boundAuditPayload,
  assertSafeAuditOutTarget,
  runGovernanceAudit,
  formatTextSummary,
  parseCliArgs,
};
