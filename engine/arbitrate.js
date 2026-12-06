#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Deterministic `INV-LLM-06` Worktree Pre-Flight & `[CREW-PUSHBACK]`
 * Arbitration CLI (`engine/arbitrate.js`).
 *
 * Runs strictly ON DEMAND (0 standby hook bytes).
 *
 * Composes `hooks/ledger.js`, `engine/audit.js`, `engine/rollup.js`, and
 * `lib/fs-safe.js` directly — zero duplicated arbitration, veto, or peer-gate
 * logic, zero raw `fs` imports, zero network imports, and strictly bounded
 * (`<= 8192` UTF-8 bytes) JSON output.
 *
 * Capabilities:
 * 1. `--preflight-autopilot --json` (`INV-LLM-06` gate):
 *    Verifies isolated git worktree (`isIsolatedGitWorktree` +
 *    `checkWorktreeAutopilotLock`), dedicated isolation env vars
 *    (`CREW_PORT_BASE`, `CREW_DB_PATH`, `CREW_TMP_DIR`), non-overridable
 *    Chairman's Veto rails (`validateChairmanVeto` + raw tamper check),
 *    regulated compartment `Stage & Propose` lock (`INV-DC-10`), and active
 *    peer gates (`edgelord`, `neckbeard`, `hipster`, `redline`, `infrasmith`,
 *    `measureup`). Exits `0` on report, `1` when `--strict` and `!allowed`.
 * 2. `--pushback <text>` / `--file <path>` (`--dry-run` default; `--record` opt-in):
 *    Evaluates a canonical `[CREW-PUSHBACK]` block or `<peerA> vs <peerB>: <conflict>`
 *    shorthand against `.headhoncho.json`, `.crew.json`, and active sibling peer
 *    stores via `parseCrewPushback` and `arbitratePushback` without mutating
 *    `.headhoncho.json` unless `--record` is explicitly passed.
 */

const path = require('path');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
} = require('../lib/fs-safe');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  SAFE_SLUG_RE,
  CREW_PEER_FILES,
  PEER_DOMAINS,
  localLedgerFile,
  sharedLedgerFile,
  normalizeUnicode,
  sanitizeLedger,
  sanitizeText,
  resolveOperatingMode,
  readLedger,
  readCrewPolicy,
  readCrewPeerStores,
  isIsolatedGitWorktree,
  checkWorktreeAutopilotLock,
  validateChairmanVeto,
  parseCrewPushback,
  arbitratePushback,
  recordDecision,
  formatMobileApprovalPing,
} = require('../hooks/ledger');
const { normalizeMode, postureForMode } = require('../hooks/lib');
const {
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  NON_OVERRIDABLE_VETO_RAILS,
} = require('./rollup');
const { inspectPeerGateFailures } = require('./audit');

const SCHEMA_VERSION = '1.0.0';
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const MAX_PUSHBACK_FILE_BYTES = 64 * 1024;

const ISOLATION_ENV_VARS = Object.freeze([
  'CREW_PORT_BASE',
  'CREW_DB_PATH',
  'CREW_TMP_DIR',
]);

const GATE_PEER_IDS = Object.freeze([
  'edgelord',
  'neckbeard',
  'hipster',
  'redline',
  'infrasmith',
  'measureup',
]);

const VALID_SEVERITIES = new Set(['critical', 'strategic', 'hard-block']);
const FORBIDDEN_PEER_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

const SHORTHAND_PUSHBACK_RE =
  /^\s*([a-z][a-z0-9_-]{0,31})\s+vs\.?\s+([a-z][a-z0-9_-]{0,31})(?:\s*[\[(]\s*(critical|strategic|hard-block)\s*[\])])?(?:\s*[:\-–—]\s*([\s\S]+))?\s*$/i;

function utf8Bytes(str) {
  return Buffer.byteLength(String(str || ''), 'utf8');
}

function serializedBytes(obj) {
  return utf8Bytes(JSON.stringify(obj) + '\n');
}

/**
 * Truncate a UTF-8 string strictly to `<= maxBytes` without splitting
 * multi-byte UTF-8 sequences or UTF-16 surrogate pairs.
 */
function truncateUtf8Safe(text, maxBytes) {
  const s = String(text || '');
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return '';
  if (utf8Bytes(s) <= maxBytes) return s;

  let bytes = 0;
  let end = 0;
  for (const ch of s) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > maxBytes) break;
    bytes += chBytes;
    end += ch.length;
  }
  return s.slice(0, end);
}

function scrubError(err, fallback = 'Operation failed') {
  const raw = err && typeof err.message === 'string' && err.message.trim()
    ? err.message
    : fallback;
  return sanitizeText(raw, 200) || fallback;
}

function createCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function readRawJsonStoreSafe(filePath, maxBytes, label) {
  let st = null;
  try {
    st = assertNotSymlinkIfExists(filePath, label);
  } catch (err) {
    return {
      found: true,
      parsed: null,
      symlinkError: scrubError(err, `Refused symlink ${label}`),
      parseError: null,
      readError: null,
    };
  }
  if (!st) {
    return {
      found: false,
      parsed: null,
      symlinkError: null,
      parseError: null,
      readError: null,
    };
  }
  if (!st.isFile()) {
    return {
      found: true,
      parsed: null,
      symlinkError: null,
      parseError: null,
      readError: `${label} must be a regular file`,
    };
  }
  let rawText = '';
  try {
    rawText = readRegularFileBounded(filePath, maxBytes, label);
  } catch (err) {
    const msg = scrubError(err, `Failed reading ${label}`);
    return {
      found: true,
      parsed: null,
      symlinkError: /symlink/i.test(msg) ? msg : null,
      parseError: null,
      readError: /symlink/i.test(msg) ? null : msg,
    };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (!isPlainObject(parsed)) {
      return {
        found: true,
        parsed: null,
        symlinkError: null,
        parseError: `${label} root must be a JSON object`,
        readError: null,
      };
    }
    return {
      found: true,
      parsed,
      symlinkError: null,
      parseError: null,
      readError: null,
    };
  } catch {
    return {
      found: true,
      parsed: null,
      symlinkError: null,
      parseError: `Invalid JSON in ${label}`,
      readError: null,
    };
  }
}

/**
 * Inspect the raw HeadHoncho ledger store (local private store if `shared: false`,
 * otherwise shared `.headhoncho.json`) before `sanitizeLedger` coerces tampered
 * `vetoRails` back to `true`.
 */
function readRawLedgerSafe(cwd, env) {
  const localPath = localLedgerFile(cwd, env);
  const localRes = readRawJsonStoreSafe(localPath, MAX_STORE_BYTES, 'local headhoncho ledger');
  if (localRes.found) {
    if (localRes.symlinkError || localRes.parseError || localRes.readError) {
      return { ...localRes, source: 'local-ledger' };
    }
    if (localRes.parsed && localRes.parsed.shared === false) {
      return { ...localRes, source: 'local-ledger' };
    }
  }
  const sharedPath = sharedLedgerFile(cwd);
  const sharedRes = readRawJsonStoreSafe(sharedPath, MAX_STORE_BYTES, HEADHONCHO_FILE);
  return { ...sharedRes, source: HEADHONCHO_FILE };
}

function resolveStrictCompartmentAndEnclave(rawLedger, rawCrewPolicy, ledger, crewPolicy, opts, env) {
  const safeEnv = env || process.env;
  const integrityIssues = [];

  let cliCompartment = null;
  if (opts.compartment !== undefined && opts.compartment !== null && opts.compartment !== '') {
    const norm = String(opts.compartment).trim().toLowerCase();
    if (!COMPARTMENTS.includes(norm)) {
      throw createCodedError(
        'INVALID_ARGS',
        `Invalid --compartment "${sanitizeText(norm, 32)}". Expected one of: ${COMPARTMENTS.join(', ')}.`
      );
    }
    cliCompartment = norm;
  }

  let envEnclaveFlag =
    String(safeEnv.CREW_ENCLAVE || '').trim().toLowerCase() === '1' ||
    String(safeEnv.CREW_ENCLAVE || '').trim().toLowerCase() === 'true' ||
    String(safeEnv.HEADHONCHO_ENCLAVE || '').trim().toLowerCase() === '1' ||
    String(safeEnv.HEADHONCHO_ENCLAVE || '').trim().toLowerCase() === 'true';
  const envEnclaveId =
    typeof safeEnv.CREW_ENCLAVE_ID === 'string' && safeEnv.CREW_ENCLAVE_ID.trim()
      ? sanitizeText(safeEnv.CREW_ENCLAVE_ID.trim(), 64)
      : null;

  let rawUnrecognizedComp = false;
  let rawEnclaveFlag = false;
  let rawInvalidEnclaveId = false;

  const storeEntries = [
    { raw: rawLedger, label: HEADHONCHO_FILE, rail: 'LedgerIntegrity' },
    { raw: rawCrewPolicy, label: CREW_POLICY_FILE, rail: 'PolicyIntegrity' },
  ];

  const regulatedCandidates = [];
  for (const { raw, label, rail } of storeEntries) {
    if (!raw || !raw.found || !isPlainObject(raw.parsed)) continue;
    if (raw.parsed.enclave === true) {
      rawEnclaveFlag = true;
    }
    if (raw.parsed.compartment !== undefined && raw.parsed.compartment !== null && raw.parsed.compartment !== '') {
      const c = String(raw.parsed.compartment).trim().toLowerCase();
      if (REGULATED_COMPARTMENTS.has(c)) {
        regulatedCandidates.push(c);
      } else if (!COMPARTMENTS.includes(c)) {
        rawUnrecognizedComp = true;
        integrityIssues.push({
          rail,
          reason: `Unrecognized compartment "${sanitizeText(c, 32)}" in ${label} (fail-closed).`,
        });
      }
    }
    if (raw.parsed.enclaveId !== undefined && raw.parsed.enclaveId !== null && raw.parsed.enclaveId !== '') {
      const rawEid = String(raw.parsed.enclaveId).trim();
      if (!SAFE_SLUG_RE.test(rawEid)) {
        rawInvalidEnclaveId = true;
        integrityIssues.push({
          rail,
          reason: `Invalid enclaveId in ${label} (fail-closed).`,
        });
      }
    }
  }

  for (const c of [ledger && ledger.compartment, crewPolicy && crewPolicy.compartment, cliCompartment]) {
    if (!c) continue;
    const norm = String(c).trim().toLowerCase();
    if (REGULATED_COMPARTMENTS.has(norm)) {
      regulatedCandidates.push(norm);
    }
  }

  const activeCompartment = regulatedCandidates[0] || cliCompartment || 'commercial';
  const activeEnclave =
    (ledger && ledger.enclaveId) ||
    (crewPolicy && crewPolicy.enclaveId) ||
    envEnclaveId ||
    (opts.enclave === true || envEnclaveFlag || rawEnclaveFlag ? 'enclave-cli' : null);

  const isRegulated =
    opts.enclave === true ||
    envEnclaveFlag ||
    rawEnclaveFlag ||
    rawUnrecognizedComp ||
    rawInvalidEnclaveId ||
    REGULATED_COMPARTMENTS.has(activeCompartment) ||
    Boolean(activeEnclave);

  return {
    activeCompartment,
    activeEnclave,
    isRegulated,
    integrityIssues,
  };
}

/**
 * Inspect the 6 active peer gates (`edgelord`, `neckbeard`, `hipster`, `redline`,
 * `infrasmith`, `measureup`), composing `readCrewPeerStores` and
 * `engine/audit.js` `inspectPeerGateFailures`, plus fail-closed store integrity checks.
 */
function collectFailingPeerGates(cwd) {
  const failing = [];
  const seenPeers = new Set();

  for (const peerId of GATE_PEER_IDS) {
    const relFile = CREW_PEER_FILES[peerId];
    if (!relFile) continue;
    const fp = path.join(cwd, relFile);
    const res = readRawJsonStoreSafe(fp, MAX_STORE_BYTES, relFile);
    if (res.found && (res.symlinkError || res.parseError || res.readError)) {
      const label =
        (Object.prototype.hasOwnProperty.call(PEER_DOMAINS, peerId) && PEER_DOMAINS[peerId].label) ||
        peerId;
      const errDetail = res.symlinkError || res.parseError || res.readError;
      failing.push({
        peerId,
        label,
        reason: `${peerId} store fail-closed (${errDetail})`,
      });
      seenPeers.add(peerId);
    }
  }

  const { peers } = readCrewPeerStores(cwd);
  for (const item of inspectPeerGateFailures(peers)) {
    if (!seenPeers.has(item.peerId)) {
      failing.push(item);
      seenPeers.add(item.peerId);
    }
  }

  return { peers, failingPeers: failing };
}

function pushUnique(arr, value) {
  if (value && !arr.includes(value)) arr.push(value);
}

/**
 * Deterministic `INV-LLM-06` Autopilot pre-flight gate.
 *
 * Verifies:
 * 1. Isolated git worktree (`isIsolatedGitWorktree` + `checkWorktreeAutopilotLock`)
 * 2. Dedicated isolation env vars (`CREW_PORT_BASE`, `CREW_DB_PATH`, `CREW_TMP_DIR`)
 * 3. Non-overridable Chairman's Veto rails (`validateChairmanVeto` + raw tamper checks)
 * 4. Regulated compartment `Stage & Propose` (`INV-DC-10`)
 * 5. Active peer gates (`edgelord`, `neckbeard`, `hipster`, `redline`, `infrasmith`, `measureup`)
 */
function runPreflightAutopilot(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const cwd = path.resolve(String(opts.cwd || process.cwd()));
  const env = isPlainObject(opts.env) ? opts.env : process.env;

  const rawLedger = readRawLedgerSafe(cwd, env);
  const crewPolicyPath = path.join(cwd, CREW_POLICY_FILE);
  const rawCrewPolicy = readRawJsonStoreSafe(crewPolicyPath, MAX_STORE_BYTES, CREW_POLICY_FILE);
  const ledger = readLedger(cwd, env) || sanitizeLedger({});
  const crewPolicy = readCrewPolicy(cwd);
  const resolved = resolveOperatingMode(ledger, crewPolicy);

  let mode = resolved.mode;
  let posture = resolved.posture;
  let modeSource = resolved.source;
  if (opts.mode) {
    const norm = normalizeMode(opts.mode);
    if (!norm) {
      throw createCodedError(
        'INVALID_ARGS',
        `Invalid --mode "${sanitizeText(String(opts.mode), 32)}". Expected acting-ceo|autopilot or chief-of-staff|hands-on.`
      );
    }
    mode = norm;
    posture = postureForMode(norm);
    modeSource = 'cli';
  }

  const compRes = resolveStrictCompartmentAndEnclave(
    rawLedger,
    rawCrewPolicy,
    ledger,
    crewPolicy,
    opts,
    env
  );
  const activeCompartment = compRes.activeCompartment;
  const activeEnclave = compRes.activeEnclave;
  const isRegulated = compRes.isRegulated;

  const effectiveLedger = {
    ...ledger,
    compartment: activeCompartment,
    enclaveId: activeEnclave,
  };

  // 1. Isolated git worktree & resource isolation env vars (INV-LLM-06)
  const isolatedWorktree = isIsolatedGitWorktree(cwd, env);
  const worktreeLock = checkWorktreeAutopilotLock(
    cwd,
    { posture: 'autopilot', mode: 'acting-ceo' },
    env
  );
  const worktreeIsolated = Boolean(isolatedWorktree && worktreeLock.isWorktree);

  const missingIsolationEnv = [];
  if (!worktreeLock.resourceIsolation.portBase) missingIsolationEnv.push('CREW_PORT_BASE');
  if (!worktreeLock.resourceIsolation.dbPath) missingIsolationEnv.push('CREW_DB_PATH');
  if (!worktreeLock.resourceIsolation.tmpDir) missingIsolationEnv.push('CREW_TMP_DIR');

  const blockedRails = [];
  const reasons = [];

  for (const issue of compRes.integrityIssues) {
    pushUnique(blockedRails, issue.rail);
    reasons.push(issue.reason);
  }

  // 2. Raw ledger & .crew.json integrity & non-overridable Chairman's Veto rails
  if (rawCrewPolicy.found && (rawCrewPolicy.symlinkError || rawCrewPolicy.parseError || rawCrewPolicy.readError)) {
    pushUnique(blockedRails, 'PolicyIntegrity');
    reasons.push(
      rawCrewPolicy.symlinkError || rawCrewPolicy.parseError || rawCrewPolicy.readError
    );
  } else if (rawCrewPolicy.found && isPlainObject(rawCrewPolicy.parsed)) {
    const rawCap = rawCrewPolicy.parsed.missionBudgetCapUsd;
    if (
      rawCap !== undefined &&
      rawCap !== null &&
      (typeof rawCap !== 'number' || !Number.isFinite(rawCap) || rawCap < 0)
    ) {
      pushUnique(blockedRails, 'PolicyIntegrity');
      reasons.push('missionBudgetCapUsd in .crew.json must be a finite non-negative number.');
    }
  }

  if (rawLedger.found && (rawLedger.symlinkError || rawLedger.parseError || rawLedger.readError)) {
    pushUnique(blockedRails, 'LedgerIntegrity');
    reasons.push(
      rawLedger.symlinkError || rawLedger.parseError || rawLedger.readError
    );
  } else if (rawLedger.found && isPlainObject(rawLedger.parsed)) {
    const raw = rawLedger.parsed;
    const hasVetoProp = Object.prototype.hasOwnProperty.call(raw, 'vetoRails');
    if (hasVetoProp && !isPlainObject(raw.vetoRails)) {
      pushUnique(blockedRails, 'SafeGateNonOverridable');
      pushUnique(blockedRails, 'WorktreeOnlyAutopilot');
      pushUnique(blockedRails, 'regulatedStageAndPropose');
      reasons.push('vetoRails in .headhoncho.json is tampered (must be an object).');
    } else if (isPlainObject(raw.vetoRails)) {
      for (const railKey of NON_OVERRIDABLE_VETO_RAILS) {
        if (raw.vetoRails[railKey] !== true) {
          const v = validateChairmanVeto(
            { action: 'autopilot-write' },
            { vetoRails: { [railKey]: false } },
            crewPolicy
          );
          if (!v.allowed) {
            pushUnique(blockedRails, v.rail);
            reasons.push(v.reason);
          }
        }
      }
    }

    if (
      isPlainObject(raw.charter) &&
      raw.charter.hardBudgetCapUsd !== undefined &&
      (typeof raw.charter.hardBudgetCapUsd !== 'number' ||
        !Number.isFinite(raw.charter.hardBudgetCapUsd) ||
        raw.charter.hardBudgetCapUsd < 0)
    ) {
      const capCheck = validateChairmanVeto(
        { action: 'autopilot-write' },
        { charter: { hardBudgetCapUsd: raw.charter.hardBudgetCapUsd } },
        crewPolicy
      );
      if (!capCheck.allowed) {
        pushUnique(blockedRails, capCheck.rail);
        reasons.push(capCheck.reason);
      }
    }
  }

  // Validate INV-LLM-06 worktree rail via hooks/ledger.js validateChairmanVeto
  const worktreeVeto = validateChairmanVeto(
    {
      action: 'autopilot-write',
      unattendedAutopilot: true,
      inIsolatedWorktree: worktreeIsolated,
      cwd,
      env,
    },
    effectiveLedger,
    crewPolicy
  );
  if (!worktreeVeto.allowed) {
    pushUnique(blockedRails, worktreeVeto.rail);
    reasons.push(worktreeVeto.reason);
  }

  if (missingIsolationEnv.length > 0) {
    pushUnique(blockedRails, 'WorktreeResourceIsolation');
    reasons.push(
      `INV-LLM-06 resource isolation incomplete: missing ${missingIsolationEnv.join(', ')}.`
    );
  }

  // 3. Regulated compartment Stage & Propose lock (INV-DC-10)
  if (isRegulated) {
    const regVeto = validateChairmanVeto(
      {
        action: 'regulated-promote',
        regulatedPromotion: true,
        compartment: activeCompartment,
        enclaveId: activeEnclave || 'enclave-cli',
        signedChairmanSignOff: false,
      },
      effectiveLedger,
      crewPolicy
    );
    if (!regVeto.allowed) {
      pushUnique(blockedRails, regVeto.rail);
      reasons.push(regVeto.reason);
    }
  }

  // 4. Optional explicit action/budget pre-flight check via validateChairmanVeto
  if (opts.action || opts.budgetDeltaUsd !== undefined) {
    const actionVeto = validateChairmanVeto(
      {
        action: opts.action || 'autopilot-write',
        ...(opts.budgetDeltaUsd !== undefined ? { budgetDeltaUsd: opts.budgetDeltaUsd } : {}),
        compartment: activeCompartment,
        enclaveId: activeEnclave,
        cwd,
        env,
      },
      effectiveLedger,
      crewPolicy
    );
    if (!actionVeto.allowed) {
      pushUnique(blockedRails, actionVeto.rail);
      reasons.push(actionVeto.reason);
    }
  }

  // 5. Active peer gates (edgelord, neckbeard, hipster, redline, infrasmith, measureup)
  const { failingPeers } = collectFailingPeerGates(cwd);
  if (failingPeers.length > 0) {
    const hasSafeGatePeerFail = failingPeers.some(
      (p) => p.peerId === 'edgelord' || p.peerId === 'neckbeard'
    );
    if (hasSafeGatePeerFail) {
      const sgVeto = validateChairmanVeto(
        { action: 'autopilot-write', safeGateFailed: true },
        effectiveLedger,
        crewPolicy
      );
      if (!sgVeto.allowed) {
        pushUnique(blockedRails, sgVeto.rail);
      }
    }
    for (const fp of failingPeers) {
      reasons.push(`Peer gate FAIL: ${fp.reason}`);
    }
  }

  const allowed =
    worktreeIsolated &&
    missingIsolationEnv.length === 0 &&
    blockedRails.length === 0 &&
    failingPeers.length === 0;

  const enclaveTag = activeEnclave
    ? `${activeCompartment}/${activeEnclave}`
    : activeCompartment;

  let mobilePing = null;
  if (!allowed) {
    const summaryParts = [];
    if (blockedRails.length > 0) summaryParts.push(blockedRails.slice(0, 3).join(', '));
    if (failingPeers.length > 0) {
      summaryParts.push(`peers:${failingPeers.map((p) => p.peerId).slice(0, 3).join(',')}`);
    }
    mobilePing = formatMobileApprovalPing({
      what: `Autopilot pre-flight blocked (${summaryParts.join('; ') || 'INV-LLM-06'})`,
      where: `${enclaveTag}/preflight-autopilot`,
      diffLink: 'diff:.headhoncho.json#INV-LLM-06',
    });
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    action: 'preflight-autopilot',
    invariant: 'INV-LLM-06',
    allowed,
    mode,
    posture,
    modeSource,
    compartment: activeCompartment,
    enclaveId: activeEnclave,
    regulated: isRegulated,
    worktreeIsolated,
    missingIsolationEnv,
    blockedRails,
    failingPeers,
    reasons: reasons.map((r) => sanitizeText(r, 200)),
    mobilePing,
    truncated: false,
  };
}

/**
 * Parse either a canonical `[CREW-PUSHBACK ...]` block (composed directly from
 * `hooks/ledger.js` `parseCrewPushback`) OR a shorthand `<peerA> vs <peerB>: <conflict>`
 * string. Fails closed with `INVALID_PUSHBACK` on malformed input.
 */
function normalizePushbackInput(rawInput, overrides = {}) {
  const ov = isPlainObject(overrides) ? overrides : {};
  const raw = String(rawInput || '').trim();
  if (!raw) {
    throw createCodedError(
      'INVALID_PUSHBACK',
      'Empty pushback input. Provide a canonical [CREW-PUSHBACK ...] block or "<peerA> vs <peerB>: <conflict>".'
    );
  }

  let parsed = null;
  if (/\[CREW-PUSHBACK\b/i.test(raw)) {
    parsed = parseCrewPushback(raw);
    if (!parsed) {
      throw createCodedError(
        'INVALID_PUSHBACK',
        'Malformed [CREW-PUSHBACK] block: header requires valid from=<persona> and severity=critical|strategic|hard-block.'
      );
    }
  } else {
    const m = SHORTHAND_PUSHBACK_RE.exec(raw);
    if (!m) {
      throw createCodedError(
        'INVALID_PUSHBACK',
        'Unrecognized pushback format. Expected a canonical [CREW-PUSHBACK ...] block or "<peerA> vs <peerB>: <conflict>".'
      );
    }
    const from = sanitizeText(m[1].toLowerCase(), 32);
    const vs = sanitizeText(m[2].toLowerCase(), 32);
    if (FORBIDDEN_PEER_NAMES.has(from) || FORBIDDEN_PEER_NAMES.has(vs)) {
      throw createCodedError(
        'INVALID_PUSHBACK',
        'Invalid peer identifier in pushback input.'
      );
    }
    const inlineSeverity = m[3] ? m[3].toLowerCase() : null;
    const conflictText = sanitizeText(m[4] || `${from} vs ${vs} governance conflict`, 240);
    parsed = {
      id: sanitizeText(String(ov.id || 'PB-01'), 32) || 'PB-01',
      from,
      vs,
      severity: inlineSeverity || 'strategic',
      action: null,
      conflict: conflictText,
      evidence: sanitizeText(
        String(ov.evidence || 'Submitted via engine/arbitrate.js CLI'),
        240
      ),
      recommendation: sanitizeText(String(ov.recommendation || ''), 240),
    };
  }

  if (FORBIDDEN_PEER_NAMES.has(parsed.from) || (parsed.vs && FORBIDDEN_PEER_NAMES.has(parsed.vs))) {
    throw createCodedError('INVALID_PUSHBACK', 'Invalid peer identifier in pushback input.');
  }

  if (ov.severity !== undefined && ov.severity !== null) {
    const sev = String(ov.severity).trim().toLowerCase();
    if (!VALID_SEVERITIES.has(sev)) {
      throw createCodedError(
        'INVALID_ARGS',
        `Invalid --severity "${sanitizeText(sev, 32)}". Expected critical, strategic, or hard-block.`
      );
    }
    if (parsed.severity === 'hard-block' && sev !== 'hard-block') {
      throw createCodedError(
        'INVALID_ARGS',
        'Cannot downgrade severity=hard-block via --severity override.'
      );
    }
    parsed.severity = sev;
  }

  if (ov.action) {
    parsed.action = sanitizeText(normalizeUnicode(String(ov.action)), 64)
      .toLowerCase()
      .replace(/[\s_]+/g, '-');
  }

  if (ov.budgetDeltaUsd !== undefined) {
    if (
      ov.budgetDeltaUsd === null ||
      (typeof ov.budgetDeltaUsd === 'string' && ov.budgetDeltaUsd.trim() === '')
    ) {
      throw createCodedError('INVALID_ARGS', 'Invalid --budget-delta: expected a finite number.');
    }
    const num = Number(ov.budgetDeltaUsd);
    if (!Number.isFinite(num)) {
      throw createCodedError('INVALID_ARGS', 'Invalid --budget-delta: expected a finite number.');
    }
    parsed.budgetDeltaUsd = num;
  }

  return parsed;
}

/**
 * Evaluate a canonical `[CREW-PUSHBACK]` block or `<peerA> vs <peerB>: <conflict>`
 * string against `.headhoncho.json`, `.crew.json`, and active sibling peer stores.
 *
 * Strictly non-mutating (`dryRun: true`) unless `options.record === true`.
 */
function runPushbackArbitration(rawPushback, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const cwd = path.resolve(String(opts.cwd || process.cwd()));
  const env = isPlainObject(opts.env) ? opts.env : process.env;
  const record = opts.record === true;
  const dryRun = !record;

  const parsed = normalizePushbackInput(rawPushback, {
    id: opts.id,
    severity: opts.severity,
    action: opts.action,
    budgetDeltaUsd: opts.budgetDeltaUsd,
    evidence: opts.evidence,
    recommendation: opts.recommendation,
  });

  const rawLedger = readRawLedgerSafe(cwd, env);
  const rawCrewPolicy = readRawJsonStoreSafe(
    path.join(cwd, CREW_POLICY_FILE),
    MAX_STORE_BYTES,
    CREW_POLICY_FILE
  );
  const baseLedger = readLedger(cwd, env) || sanitizeLedger({});
  const crewPolicy = readCrewPolicy(cwd);
  const { peers } = readCrewPeerStores(cwd);

  const compRes = resolveStrictCompartmentAndEnclave(
    rawLedger,
    rawCrewPolicy,
    baseLedger,
    crewPolicy,
    opts,
    env
  );

  let effectiveLedger = {
    ...baseLedger,
    compartment: compRes.activeCompartment,
    enclaveId: compRes.activeEnclave,
  };
  if (opts.mode) {
    const normMode = normalizeMode(opts.mode);
    if (!normMode) {
      throw createCodedError(
        'INVALID_ARGS',
        `Invalid --mode "${sanitizeText(String(opts.mode), 32)}". Expected acting-ceo|autopilot or chief-of-staff|hands-on.`
      );
    }
    effectiveLedger = {
      ...effectiveLedger,
      mode: normMode,
      posture: postureForMode(normMode),
      modeOverride: true,
    };
  }

  const resolved = resolveOperatingMode(effectiveLedger, crewPolicy);
  const arb = arbitratePushback(parsed, effectiveLedger, peers, crewPolicy);

  let recorded = false;
  let finalDecision = arb.decision;
  if (record) {
    const persisted = recordDecision(cwd, arb.decision, env);
    recorded = true;
    finalDecision = persisted.decision;
  }

  const activeEnclave = compRes.activeEnclave;
  const activeCompartment = compRes.activeCompartment;
  const enclaveTag = activeEnclave
    ? `${activeCompartment}/${activeEnclave}`
    : activeCompartment;

  let mobilePing = null;
  if (arb.vetoCheck === 'blocked' || arb.outcome === 'escalate-to-chairman') {
    mobilePing = formatMobileApprovalPing({
      what: `${arb.rail || 'ChairmanVeto'}: ${finalDecision.topic || arb.reason || 'Chairman approval needed'}`,
      where: `${enclaveTag}/${finalDecision.id}`,
      diffLink: `diff:.headhoncho.json#${finalDecision.id}`,
    });
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    action: 'arbitrate',
    dryRun,
    recorded,
    mode: resolved.mode,
    posture: resolved.posture,
    pushback: {
      id: parsed.id,
      from: parsed.from,
      vs: parsed.vs || null,
      severity: parsed.severity,
      conflict: parsed.conflict,
    },
    outcome: arb.outcome,
    binding: arb.binding,
    vetoCheck: arb.vetoCheck,
    rail: arb.rail || null,
    nextOwner: arb.nextOwner,
    favoredPeer: arb.favoredPeer || null,
    opposingPeer: arb.opposingPeer || null,
    ...(Array.isArray(arb.options) ? { options: arb.options } : {}),
    decision: finalDecision,
    envelope: arb.envelope,
    mobilePing,
    truncated: false,
  };
}

function readPushbackFileSafe(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  assertNoAncestorSymlinks(resolved, 'pushback file');
  return readRegularFileBounded(resolved, MAX_PUSHBACK_FILE_BYTES, 'pushback file');
}

/**
 * Deterministically cap any CLI JSON payload to `<= maxBytes` UTF-8 bytes
 * without losing required top-level contract fields.
 */
function boundJsonPayload(payload, maxBytes = MAX_STDOUT_BYTES) {
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= MIN_STDOUT_BYTES
      ? Math.min(maxBytes, MAX_STDOUT_BYTES)
      : MAX_STDOUT_BYTES;
  const candidate = JSON.parse(JSON.stringify(payload));
  candidate.truncated = false;

  if (serializedBytes(candidate) <= cap) {
    return candidate;
  }

  candidate.truncated = true;

  // Stage 1: Trim secondary verbose arrays/fields
  if (Array.isArray(candidate.reasons)) {
    for (const limit of [6, 3, 1, 0]) {
      candidate.reasons = candidate.reasons
        .slice(0, limit)
        .map((r) => truncateUtf8Safe(r, 96));
      if (serializedBytes(candidate) <= cap) return candidate;
    }
  }

  if (Array.isArray(candidate.options)) {
    candidate.options = candidate.options.slice(0, 2).map((o) => truncateUtf8Safe(o, 96));
    if (serializedBytes(candidate) <= cap) return candidate;
    delete candidate.options;
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (candidate.pushback && typeof candidate.pushback.conflict === 'string') {
    candidate.pushback.conflict = truncateUtf8Safe(candidate.pushback.conflict, 96);
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (typeof candidate.envelope === 'string') {
    for (const lim of [1024, 512, 256, 128]) {
      candidate.envelope = truncateUtf8Safe(candidate.envelope, lim);
      if (serializedBytes(candidate) <= cap) return candidate;
    }
  }

  if (isPlainObject(candidate.decision)) {
    for (const field of ['decision', 'dissentNoted', 'topic', 'proof']) {
      if (typeof candidate.decision[field] === 'string') {
        candidate.decision[field] = truncateUtf8Safe(candidate.decision[field], 64);
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (Array.isArray(candidate.failingPeers)) {
    candidate.failingPeers = candidate.failingPeers.slice(0, 6).map((p) => ({
      peerId: p.peerId,
      reason: truncateUtf8Safe(p.reason, 48),
    }));
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 2: Minimal guaranteed-fit summary preserving contract keys (strictly <= cap)
  if (candidate.action === 'preflight-autopilot') {
    const minimal = {
      schemaVersion: SCHEMA_VERSION,
      action: 'preflight-autopilot',
      allowed: Boolean(candidate.allowed),
      mode: candidate.mode,
      posture: candidate.posture,
      compartment: candidate.compartment || 'commercial',
      worktreeIsolated: Boolean(candidate.worktreeIsolated),
      missingIsolationEnv: Array.isArray(candidate.missingIsolationEnv)
        ? candidate.missingIsolationEnv.slice(0, 3)
        : [],
      blockedRails: Array.isArray(candidate.blockedRails)
        ? candidate.blockedRails.slice(0, 4)
        : [],
      failingPeers: Array.isArray(candidate.failingPeers)
        ? candidate.failingPeers.slice(0, 3).map((p) => ({ peerId: p.peerId }))
        : [],
      mobilePing: candidate.mobilePing ? truncateUtf8Safe(candidate.mobilePing, 96) : null,
      truncated: true,
    };
    if (serializedBytes(minimal) <= cap) return minimal;
    minimal.mobilePing = minimal.mobilePing ? truncateUtf8Safe(minimal.mobilePing, 48) : null;
    if (serializedBytes(minimal) <= cap) return minimal;
    minimal.failingPeers = minimal.failingPeers.slice(0, 2);
    minimal.blockedRails = minimal.blockedRails.slice(0, 2);
    if (serializedBytes(minimal) <= cap) return minimal;
    minimal.mobilePing = null;
    if (serializedBytes(minimal) <= cap) return minimal;
    minimal.failingPeers = [];
    minimal.blockedRails = minimal.blockedRails.slice(0, 1);
    return minimal;
  }

  const minimalArb = {
    schemaVersion: SCHEMA_VERSION,
    action: 'arbitrate',
    dryRun: Boolean(candidate.dryRun),
    recorded: Boolean(candidate.recorded),
    outcome: candidate.outcome,
    binding: Boolean(candidate.binding),
    vetoCheck: candidate.vetoCheck,
    decision: isPlainObject(candidate.decision)
      ? {
          id: truncateUtf8Safe(candidate.decision.id || '', 24),
          mode: candidate.decision.mode,
          vetoCheck: candidate.decision.vetoCheck,
          nextOwner: truncateUtf8Safe(candidate.decision.nextOwner || '', 32),
        }
      : null,
    envelope: candidate.envelope ? truncateUtf8Safe(candidate.envelope, 96) : '',
    mobilePing: candidate.mobilePing ? truncateUtf8Safe(candidate.mobilePing, 96) : null,
    truncated: true,
  };
  if (serializedBytes(minimalArb) <= cap) return minimalArb;
  minimalArb.envelope = minimalArb.envelope ? truncateUtf8Safe(minimalArb.envelope, 48) : '';
  minimalArb.mobilePing = minimalArb.mobilePing ? truncateUtf8Safe(minimalArb.mobilePing, 48) : null;
  if (serializedBytes(minimalArb) <= cap) return minimalArb;
  minimalArb.envelope = '';
  minimalArb.mobilePing = null;
  if (serializedBytes(minimalArb) <= cap) return minimalArb;
  if (minimalArb.decision) {
    minimalArb.decision.nextOwner = truncateUtf8Safe(minimalArb.decision.nextOwner || '', 16);
  }
  return minimalArb;
}

function formatTextOutput(result) {
  if (result.action === 'preflight-autopilot') {
    const comp = result.compartment || 'unknown';
    const lines = [
      `HeadHoncho INV-LLM-06 Autopilot Pre-Flight: ${result.allowed ? 'ALLOWED' : 'BLOCKED'}`,
      `Mode: ${result.mode} [${result.posture}] | Compartment: ${result.enclaveId ? `${comp}/${result.enclaveId}` : comp}`,
      `Worktree Isolated: ${result.worktreeIsolated ? 'yes' : 'no'}`,
      `Missing Isolation Env: ${(result.missingIsolationEnv || []).length ? result.missingIsolationEnv.join(', ') : 'none'}`,
      `Blocked Rails: ${(result.blockedRails || []).length ? result.blockedRails.join(', ') : 'none'}`,
      `Failing Peer Gates: ${(result.failingPeers || []).length ? result.failingPeers.map((p) => p.reason || p.peerId).join('; ') : 'none'}`,
    ];
    if (result.mobilePing) {
      lines.push(`Mobile Ping: ${result.mobilePing}`);
    }
    return lines.join('\n') + '\n';
  }

  if (result.action === 'arbitrate') {
    const lines = [
      `HeadHoncho Arbitration [${result.dryRun ? 'dry-run' : 'recorded'}] | outcome=${result.outcome} | binding=${result.binding} | vetoCheck=${result.vetoCheck}`,
      result.envelope || '',
    ];
    if (result.mobilePing) {
      lines.push(`Mobile Ping: ${result.mobilePing}`);
    }
    return lines.join('\n') + '\n';
  }

  return JSON.stringify(result) + '\n';
}

function requireNonEmptyFlagValue(flag, value) {
  const s = String(value || '').trim();
  if (!s || s.startsWith('--')) {
    throw createCodedError('INVALID_ARGS', `Missing value for ${flag}`);
  }
  return s;
}

function parseMaxBytes(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_STDOUT_BYTES || n > MAX_STDOUT_BYTES) {
    throw createCodedError(
      'INVALID_ARGS',
      `Invalid --max-bytes: expected integer in [${MIN_STDOUT_BYTES}, ${MAX_STDOUT_BYTES}]`
    );
  }
  return n;
}

function parseCliArgs(argv = []) {
  const opts = {
    action: null,
    pushbackText: null,
    pushbackFile: null,
    dryRun: true,
    record: false,
    strict: false,
    asJson: false,
    enclave: false,
    cwd: process.cwd(),
    mode: null,
    compartment: null,
    severity: null,
    vetoAction: null,
    budgetDeltaUsd: undefined,
    maxBytes: MAX_STDOUT_BYTES,
    help: false,
  };

  const setAction = (nextAction) => {
    if (opts.action && opts.action !== nextAction) {
      throw createCodedError(
        'INVALID_ARGS',
        `Conflicting actions: --${opts.action} and --${nextAction}`
      );
    }
    opts.action = nextAction;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--preflight-autopilot') {
      setAction('preflight-autopilot');
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
      opts.record = false;
    } else if (arg === '--record') {
      opts.record = true;
      opts.dryRun = false;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--pushback') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --pushback');
      }
      if (opts.pushbackFile) {
        throw createCodedError('INVALID_ARGS', 'Conflicting inputs: --pushback and --file');
      }
      opts.pushbackText = requireNonEmptyFlagValue('--pushback', argv[++i]);
      setAction('arbitrate');
    } else if (arg.startsWith('--pushback=')) {
      if (opts.pushbackFile) {
        throw createCodedError('INVALID_ARGS', 'Conflicting inputs: --pushback and --file');
      }
      opts.pushbackText = requireNonEmptyFlagValue('--pushback', arg.slice('--pushback='.length));
      setAction('arbitrate');
    } else if (arg === '--file') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --file');
      }
      if (opts.pushbackText) {
        throw createCodedError('INVALID_ARGS', 'Conflicting inputs: --pushback and --file');
      }
      opts.pushbackFile = requireNonEmptyFlagValue('--file', argv[++i]);
      setAction('arbitrate');
    } else if (arg.startsWith('--file=')) {
      if (opts.pushbackText) {
        throw createCodedError('INVALID_ARGS', 'Conflicting inputs: --pushback and --file');
      }
      opts.pushbackFile = requireNonEmptyFlagValue('--file', arg.slice('--file='.length));
      setAction('arbitrate');
    } else if (arg === '--cwd') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --cwd');
      }
      opts.cwd = requireNonEmptyFlagValue('--cwd', argv[++i]);
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = requireNonEmptyFlagValue('--cwd', arg.slice('--cwd='.length));
    } else if (arg === '--mode') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --mode');
      }
      opts.mode = requireNonEmptyFlagValue('--mode', argv[++i]);
    } else if (arg.startsWith('--mode=')) {
      opts.mode = requireNonEmptyFlagValue('--mode', arg.slice('--mode='.length));
    } else if (arg === '--compartment') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --compartment');
      }
      opts.compartment = requireNonEmptyFlagValue('--compartment', argv[++i]);
    } else if (arg.startsWith('--compartment=')) {
      opts.compartment = requireNonEmptyFlagValue('--compartment', arg.slice('--compartment='.length));
    } else if (arg === '--severity') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --severity');
      }
      opts.severity = requireNonEmptyFlagValue('--severity', argv[++i]);
    } else if (arg.startsWith('--severity=')) {
      opts.severity = requireNonEmptyFlagValue('--severity', arg.slice('--severity='.length));
    } else if (arg === '--action') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --action');
      }
      opts.vetoAction = requireNonEmptyFlagValue('--action', argv[++i]);
    } else if (arg.startsWith('--action=')) {
      opts.vetoAction = requireNonEmptyFlagValue('--action', arg.slice('--action='.length));
    } else if (arg === '--budget-delta') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --budget-delta');
      }
      const rawVal = requireNonEmptyFlagValue('--budget-delta', argv[++i]);
      const num = Number(rawVal);
      if (!Number.isFinite(num)) {
        throw createCodedError('INVALID_ARGS', 'Invalid --budget-delta: expected finite number');
      }
      opts.budgetDeltaUsd = num;
    } else if (arg.startsWith('--budget-delta=')) {
      const rawVal = requireNonEmptyFlagValue('--budget-delta', arg.slice('--budget-delta='.length));
      const num = Number(rawVal);
      if (!Number.isFinite(num)) {
        throw createCodedError('INVALID_ARGS', 'Invalid --budget-delta: expected finite number');
      }
      opts.budgetDeltaUsd = num;
    } else if (arg === '--max-bytes') {
      if (i + 1 >= argv.length) {
        throw createCodedError('INVALID_ARGS', 'Missing value for --max-bytes');
      }
      opts.maxBytes = parseMaxBytes(argv[++i]);
    } else if (arg.startsWith('--max-bytes=')) {
      opts.maxBytes = parseMaxBytes(arg.slice('--max-bytes='.length));
    } else {
      throw createCodedError('INVALID_ARGS', `Unknown option: ${sanitizeText(arg, 48)}`);
    }
  }

  return opts;
}

function printHelp() {
  const text = [
    'Usage: node engine/arbitrate.js [options]',
    '',
    'HeadHoncho Deterministic INV-LLM-06 Worktree Pre-Flight & [CREW-PUSHBACK] Arbitration CLI.',
    '',
    'Actions:',
    '  --preflight-autopilot  Verify INV-LLM-06 worktree, isolation env, veto rails, enclave, & peer gates',
    '  --pushback <text>      Evaluate canonical [CREW-PUSHBACK] block or "<peerA> vs <peerB>: <conflict>"',
    '  --file <path>          Read pushback text from a regular non-symlinked file (<= 64 KiB)',
    '',
    'Options:',
    '  --dry-run              Evaluate arbitration without mutating .headhoncho.json (default)',
    '  --record               Persist arbitration decision into .headhoncho.json via recordDecision',
    '  --strict               Exit 1 if pre-flight is blocked (!allowed) or arbitration vetoCheck=blocked',
    '  --cwd <dir>            Workspace directory to inspect (default: current working directory)',
    '  --mode <mode>          Override operating mode (acting-ceo|autopilot|chief-of-staff|hands-on)',
    '  --compartment <name>   Override compartment (commercial|cmmc|finsec|hipaa)',
    '  --enclave              Enforce regulated enclave Stage & Propose lock (INV-DC-10)',
    '  --severity <level>     Override pushback severity (critical|strategic|hard-block)',
    '  --action <name>        Explicit action name for Chairman Veto check',
    '  --budget-delta <usd>   Budget delta in USD for hardBudgetCapUsd check',
    '  --max-bytes <n>        Cap JSON stdout in [512, 8192] UTF-8 bytes (default: 8192)',
    '  --json                 Emit bounded JSON output (<= 8192 UTF-8 bytes)',
    '  -h, --help             Show this help message',
  ].join('\n');
  process.stdout.write(text + '\n');
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const cleanMsg = scrubError(err, 'Invalid CLI arguments');
    if (argv.includes('--json')) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code: 'INVALID_ARGS' }) + '\n');
    } else {
      process.stderr.write(`Error: ${cleanMsg}\n`);
    }
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  if (!opts.action) {
    const msg = 'Missing required action: specify --preflight-autopilot, --pushback <text>, or --file <path>.';
    if (opts.asJson) {
      process.stdout.write(JSON.stringify({ error: msg, code: 'INVALID_ARGS' }) + '\n');
    } else {
      process.stderr.write(`Error: ${msg}\n`);
    }
    process.exitCode = 2;
    return;
  }

  try {
    let result;
    if (opts.action === 'preflight-autopilot') {
      result = runPreflightAutopilot({
        cwd: opts.cwd,
        env: process.env,
        mode: opts.mode,
        compartment: opts.compartment,
        enclave: opts.enclave,
        action: opts.vetoAction,
        budgetDeltaUsd: opts.budgetDeltaUsd,
      });
    } else {
      const rawText = opts.pushbackFile
        ? readPushbackFileSafe(opts.pushbackFile)
        : opts.pushbackText;
      result = runPushbackArbitration(rawText, {
        cwd: opts.cwd,
        env: process.env,
        record: opts.record,
        mode: opts.mode,
        compartment: opts.compartment,
        enclave: opts.enclave,
        severity: opts.severity,
        action: opts.vetoAction,
        budgetDeltaUsd: opts.budgetDeltaUsd,
      });
    }

    const bounded = boundJsonPayload(result, opts.maxBytes);
    if (opts.asJson) {
      process.stdout.write(JSON.stringify(bounded) + '\n');
    } else {
      const rawTextOut = formatTextOutput(bounded);
      const cappedText =
        utf8Bytes(rawTextOut) <= opts.maxBytes
          ? rawTextOut
          : truncateUtf8Safe(rawTextOut, Math.max(0, opts.maxBytes - 1)) + '\n';
      process.stdout.write(cappedText);
    }

    if (opts.strict) {
      if (opts.action === 'preflight-autopilot' && !result.allowed) {
        process.exitCode = 1;
      } else if (opts.action === 'arbitrate' && result.vetoCheck === 'blocked') {
        process.exitCode = 1;
      }
    }
  } catch (err) {
    const code = (err && err.code) || 'ARBITRATE_ERROR';
    const cleanMsg = scrubError(err, 'Arbitration command failed');
    if (opts.asJson) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code }) + '\n');
    } else {
      process.stderr.write(`Error [${code}]: ${cleanMsg}\n`);
    }
    process.exitCode =
      code === 'INVALID_ARGS' || code === 'INVALID_PUSHBACK' ? 2 : 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SCHEMA_VERSION,
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  MAX_PUSHBACK_FILE_BYTES,
  ISOLATION_ENV_VARS,
  GATE_PEER_IDS,
  NON_OVERRIDABLE_VETO_RAILS,
  runPreflightAutopilot,
  normalizePushbackInput,
  runPushbackArbitration,
  readPushbackFileSafe,
  boundJsonPayload,
  truncateUtf8Safe,
  formatTextOutput,
  parseCliArgs,
};
