'use strict';
// Unified $CREW_CONFIG_DIR 3-Tier Memory & Self-Improvement Engine (`hooks/memory.js`)
// Implements Crew/docs/11 Section 4.3 & CREW_PROTOCOL.md Section 6:
//   - Tier 1: Agent-Local 4 Bounded Buckets (preferences, insights, learned-skills, dead-ends)
//   - Tier 2: Team / Enclave Shared Memory (canon-truth.json, causal-graph.jsonl)
//   - Tier 3: Training-Free GRPO Passive Scoring (grpo-signals.jsonl) & Deviation-Driven Top-K Injection
//   - Hard Compliance Compartment Wall (enclaves/<enclave-id>/ for cmmc, finsec, hipaa)
//   - Anti-Memory-Poisoning Gate (Memory Write Authority) & SENSITIVE_TEXT censorship
//   - Transparent Human Control Memory Inspector (inspect, pin, edit, forget, reset)
// Zero external dependencies, zero network calls, Node >= 18.

const fs = require('fs');
const path = require('path');
const { createHash, randomBytes } = require('crypto');
const {
  readDirBoundedNoFollow,
  readRegularFileBounded,
  appendFileNoFollow,
  isPlainObject,
} = require('../lib/fs-safe');
const {
  crewConfigDir,
  atomicWriteFile,
  estimateTokens,
  truncateToTokenBudget,
} = require('./lib');
const {
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  SAFE_SLUG_RE,
  SENSITIVE_TEXT,
  stripInvisibleChars,
  normalizeUnicode,
  findSensitiveMatch,
  sanitizeText,
  sanitizeStringList,
  readLedger,
  readCrewPolicy,
} = require('./ledger');

const PERSONA_ID = 'headhoncho';
const BUCKETS = Object.freeze(['preferences', 'insights', 'learned-skills', 'dead-ends']);

const UNTRUSTED_PAYLOAD_RE =
  /<\s*(?:\/\s*)?untrusted_[a-z0-9_-]+(?:\b[^<>]*)?>?/i;

const UNTRUSTED_SOURCES = new Set([
  'external-human',
  'untrusted-event',
  'cross-effort',
  'webhook',
  'social',
  'support-ticket',
]);

const REGULATED_MARKING_RE =
  /(?:^|[^A-Za-z0-9_])(?:CUI\/\/|(?:ITAR|HIPAA-PHI|PCI-PAN)(?![A-Za-z0-9_]))/i;

const HARDCODED_SECRET_RE =
  /(?:-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|rk_live_[0-9A-Za-z]{20,}|pk_live_[0-9A-Za-z]{20,})\b)/;

const MAX_RECORD_BYTES = 4096;
const MAX_MEMORY_FILE_BYTES = 4 * 1024 * 1024;
const MAX_SKILL_FILE_BYTES = 1024 * 1024;
const MAX_PREFERENCES = 24;
const MAX_INSIGHTS = 40;
const MAX_LEARNED_SKILLS = 20;
const MAX_DEAD_ENDS = 32;
const DEFAULT_INJECTION_TOKEN_BUDGET = 1800;
const MAX_INJECTION_TOKEN_BUDGET = 2500;
const DIGEST_TOKEN_BUDGET = 800;

const TRUST_TIERS = Object.freeze([
  'verified-human',
  'deterministic-oracle',
  'agent-distilled',
  'untrusted',
]);

const GRPO_SIGNAL_DELTAS = Object.freeze({
  vv_accepted: 0.2,
  vibes_verified: 0.1,
  edgelord_bulletproof: 0.15,
  chairman_edit: -0.15,
  chairman_veto: -0.35,
  vibes_risk_spike: -0.25,
  rollback: -0.3,
});

const PROTECTED_WRITE_BUCKETS = new Set(['preferences', 'learned-skills']);

function clamp01(value, fallback = 0.5) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function round4(value) {
  return Math.round(Number(value) * 10000) / 10000;
}

function sanitizeIso(raw) {
  if (typeof raw === 'string' && raw.trim()) {
    const d = new Date(raw.trim());
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function normalizeBucket(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  if (v === 'learnedSkills') return 'learned-skills';
  if (v === 'deadEnds') return 'dead-ends';
  const low = v.toLowerCase().replace(/[\s_]+/g, '-');
  if (low === 'preferences' || low === 'preference' || low === 'prefs' || low === 'pref') {
    return 'preferences';
  }
  if (low === 'insights' || low === 'insight') {
    return 'insights';
  }
  if (
    low === 'learned-skills' ||
    low === 'learnedskills' ||
    low === 'learned-skill' ||
    low === 'learnedskill' ||
    low === 'skills' ||
    low === 'skill'
  ) {
    return 'learned-skills';
  }
  if (low === 'dead-ends' || low === 'deadends' || low === 'dead-end' || low === 'deadend') {
    return 'dead-ends';
  }
  return null;
}

function normalizeCompartment(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const v = String(raw).trim().toLowerCase();
  return COMPARTMENTS.includes(v) ? v : null;
}

function validateStrictSlug(raw, label = 'slug') {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid ${label}: expected string matching ${SAFE_SLUG_RE}`);
  }
  if (raw.includes('\0') || /[\r\n/\\]/.test(raw) || raw.includes('..')) {
    throw new Error(`Invalid ${label} "${raw}": path traversal or control characters rejected`);
  }
  if (!SAFE_SLUG_RE.test(raw)) {
    throw new Error(`Invalid ${label} "${raw}": must match ${SAFE_SLUG_RE}`);
  }
  return raw;
}

function assertContainedPath(parentDir, targetPath, label = 'path', allowEqual = false) {
  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedParent, resolvedTarget);
  if (rel === '') {
    if (allowEqual) return resolvedTarget;
    throw new Error(`Path containment violation (${label}): target equals container`);
  }
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path containment violation (${label}): escapes ${resolvedParent}`);
  }
  try {
    if (fs.existsSync(resolvedParent) && fs.existsSync(resolvedTarget)) {
      const realParent = fs.realpathSync(resolvedParent);
      const realTarget = fs.realpathSync(resolvedTarget);
      const realRel = path.relative(realParent, realTarget);
      if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
        throw new Error(`Symlink containment violation (${label}): escapes ${realParent}`);
      }
    }
  } catch (err) {
    if (err && /containment violation/i.test(err.message)) throw err;
  }
  return resolvedTarget;
}

function normalizeInspectableText(raw) {
  if (typeof raw !== 'string') return '';
  return normalizeUnicode(stripInvisibleChars(raw));
}

function collectStrings(value, out = [], depth = 0) {
  if (value === null || value === undefined) return out;
  const maxDepth = 64;
  const maxNodes = 20000;
  const stack = [[value, depth]];
  const seen = new WeakSet();
  let visited = 0;

  while (stack.length > 0 && visited < maxNodes) {
    const [cur, d] = stack.pop();
    if (cur === null || cur === undefined || d > maxDepth) continue;
    visited += 1;
    if (typeof cur === 'string') {
      out.push(cur);
      continue;
    }
    if (typeof cur !== 'object') continue;
    if (seen.has(cur)) continue;
    seen.add(cur);
    if (Array.isArray(cur)) {
      for (let i = cur.length - 1; i >= 0; i -= 1) {
        stack.push([cur[i], d + 1]);
      }
    } else {
      const keys = Object.keys(cur);
      for (let i = keys.length - 1; i >= 0; i -= 1) {
        const key = keys[i];
        out.push(key);
        stack.push([cur[key], d + 1]);
      }
    }
  }
  return out;
}

function findUntrustedPayload(value) {
  const strings = collectStrings(value);
  for (const s of strings) {
    const m = UNTRUSTED_PAYLOAD_RE.exec(s) || UNTRUSTED_PAYLOAD_RE.exec(normalizeInspectableText(s));
    if (m) return m[0];
  }
  return null;
}

function findRegulatedMarking(value) {
  const strings = collectStrings(value);
  for (const s of strings) {
    const m = REGULATED_MARKING_RE.exec(s) || REGULATED_MARKING_RE.exec(normalizeInspectableText(s));
    if (m) return m[0].trim();
  }
  return null;
}

function findRawSecret(value) {
  const strings = collectStrings(value);
  for (const s of strings) {
    const m = HARDCODED_SECRET_RE.exec(s);
    if (m) return m[0];
  }
  return null;
}

const SANITIZE_DEEP_MAX_NODES = 10000;

function sanitizeDeep(value, maxLen = 320, depth = 0, ancestors = new WeakSet(), state = { nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > SANITIZE_DEEP_MAX_NODES) return '[truncated]';
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeText(value, maxLen);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'object') {
    if (ancestors.has(value)) return '[circular]';
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        return value.slice(0, 64).map((item) => sanitizeDeep(item, maxLen, depth + 1, ancestors, state));
      }
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        const cleanKey = sanitizeText(String(k), 64);
        if (!cleanKey) continue;
        out[cleanKey] = sanitizeDeep(v, maxLen, depth + 1, ancestors, state);
      }
      return out;
    } finally {
      ancestors.delete(value);
    }
  }
  return String(value);
}

function resolveMemoryPaths(opts = {}, legacyEnv = undefined) {
  const cfg =
    typeof opts === 'string'
      ? { root: opts, env: legacyEnv || process.env }
      : opts && typeof opts === 'object'
        ? opts
        : {};

  const root = cfg.root || process.cwd();
  const safeEnv = cfg.env || process.env;
  const baseDir = path.resolve(crewConfigDir(safeEnv));

  const ledger = readLedger(root, safeEnv);
  const crewPolicy = readCrewPolicy(root);

  let effectiveCompartment;
  if (cfg.compartment !== undefined && cfg.compartment !== null && cfg.compartment !== '') {
    const norm = normalizeCompartment(cfg.compartment);
    if (!norm) {
      throw new Error(
        `Invalid compartment "${cfg.compartment}". Expected one of: ${COMPARTMENTS.join(', ')}`
      );
    }
    effectiveCompartment = norm;
  } else {
    effectiveCompartment =
      normalizeCompartment(ledger && ledger.compartment) ||
      normalizeCompartment(crewPolicy && crewPolicy.compartment) ||
      'commercial';
  }

  let rawEnclave;
  if (cfg.enclaveId !== undefined) {
    rawEnclave = cfg.enclaveId;
  } else if (cfg.compartment !== undefined && effectiveCompartment === 'commercial') {
    rawEnclave = null;
  } else if (
    cfg.compartment !== undefined &&
    REGULATED_COMPARTMENTS.has(effectiveCompartment) &&
    ledger &&
    ledger.compartment !== effectiveCompartment
  ) {
    rawEnclave = null;
  } else {
    rawEnclave =
      (ledger && ledger.enclaveId) || (crewPolicy && crewPolicy.enclaveId) || null;
  }

  let rawTeam;
  if (cfg.teamSlug !== undefined && cfg.teamSlug !== null && cfg.teamSlug !== '') {
    rawTeam = cfg.teamSlug;
  } else {
    rawTeam =
      (ledger && ledger.teamSlug) || (crewPolicy && crewPolicy.teamSlug) || 'default';
  }
  const safeTeam = validateStrictSlug(String(rawTeam), 'teamSlug');

  const isRegulated =
    REGULATED_COMPARTMENTS.has(effectiveCompartment) ||
    (rawEnclave !== null && rawEnclave !== undefined && rawEnclave !== '');

  if (isRegulated) {
    const effectiveEnclaveId = validateStrictSlug(
      rawEnclave !== null && rawEnclave !== undefined && rawEnclave !== ''
        ? String(rawEnclave)
        : effectiveCompartment,
      'enclaveId'
    );
    const enclavesBase = path.resolve(baseDir, 'enclaves');
    const scopeRoot = assertContainedPath(
      enclavesBase,
      path.join(enclavesBase, effectiveEnclaveId),
      'enclaveRoot'
    );
    const agentDir = assertContainedPath(
      scopeRoot,
      path.join(scopeRoot, 'memory', 'agents', PERSONA_ID),
      'enclaveAgentDir'
    );
    const preferencesFile = assertContainedPath(
      agentDir,
      path.join(agentDir, 'preferences.jsonl'),
      'preferencesFile'
    );
    const insightsFile = assertContainedPath(
      agentDir,
      path.join(agentDir, 'insights.jsonl'),
      'insightsFile'
    );
    const learnedSkillsDir = assertContainedPath(
      agentDir,
      path.join(agentDir, 'learned-skills'),
      'learnedSkillsDir'
    );
    const deadEndsFile = assertContainedPath(
      agentDir,
      path.join(agentDir, 'dead-ends.jsonl'),
      'deadEndsFile'
    );
    const teamDir = assertContainedPath(
      scopeRoot,
      path.join(scopeRoot, 'team-memory'),
      'enclaveTeamDir'
    );
    const canonTruthFile = assertContainedPath(
      teamDir,
      path.join(teamDir, 'canon-truth.json'),
      'canonTruthFile'
    );
    const causalGraphFile = assertContainedPath(
      teamDir,
      path.join(teamDir, 'causal-graph.jsonl'),
      'causalGraphFile'
    );
    const grpoSignalsFile = assertContainedPath(
      scopeRoot,
      path.join(scopeRoot, 'grpo-signals.jsonl'),
      'grpoSignalsFile'
    );

    return {
      baseDir,
      scopeRoot,
      isRegulated: true,
      compartment: effectiveCompartment,
      enclaveId: effectiveEnclaveId,
      teamSlug: safeTeam,
      scope: 'enclave',
      agentDir,
      preferencesFile,
      insightsFile,
      learnedSkillsDir,
      deadEndsFile,
      teamDir,
      canonTruthFile,
      causalGraphFile,
      grpoSignalsFile,
      buckets: {
        preferences: preferencesFile,
        insights: insightsFile,
        'learned-skills': learnedSkillsDir,
        'dead-ends': deadEndsFile,
      },
      team: {
        dir: teamDir,
        canonTruth: canonTruthFile,
        causalGraph: causalGraphFile,
      },
      grpo: grpoSignalsFile,
    };
  }

  const memoryRoot = assertContainedPath(baseDir, path.join(baseDir, 'memory'), 'memoryRoot');
  const agentDir = assertContainedPath(
    memoryRoot,
    path.join(memoryRoot, 'agents', PERSONA_ID),
    'commercialAgentDir'
  );
  const preferencesFile = assertContainedPath(
    agentDir,
    path.join(agentDir, 'preferences.jsonl'),
    'preferencesFile'
  );
  const insightsFile = assertContainedPath(
    agentDir,
    path.join(agentDir, 'insights.jsonl'),
    'insightsFile'
  );
  const learnedSkillsDir = assertContainedPath(
    agentDir,
    path.join(agentDir, 'learned-skills'),
    'learnedSkillsDir'
  );
  const deadEndsFile = assertContainedPath(
    agentDir,
    path.join(agentDir, 'dead-ends.jsonl'),
    'deadEndsFile'
  );
  const teamsBase = assertContainedPath(memoryRoot, path.join(memoryRoot, 'teams'), 'teamsBase');
  const teamDir = assertContainedPath(
    teamsBase,
    path.join(teamsBase, safeTeam),
    'commercialTeamDir'
  );
  const canonTruthFile = assertContainedPath(
    teamDir,
    path.join(teamDir, 'canon-truth.json'),
    'canonTruthFile'
  );
  const causalGraphFile = assertContainedPath(
    teamDir,
    path.join(teamDir, 'causal-graph.jsonl'),
    'causalGraphFile'
  );
  const grpoSignalsFile = assertContainedPath(
    memoryRoot,
    path.join(memoryRoot, 'grpo-signals.jsonl'),
    'grpoSignalsFile'
  );

  return {
    baseDir,
    scopeRoot: memoryRoot,
    isRegulated: false,
    compartment: 'commercial',
    enclaveId: null,
    teamSlug: safeTeam,
    scope: 'agent',
    agentDir,
    preferencesFile,
    insightsFile,
    learnedSkillsDir,
    deadEndsFile,
    teamDir,
    canonTruthFile,
    causalGraphFile,
    grpoSignalsFile,
    buckets: {
      preferences: preferencesFile,
      insights: insightsFile,
      'learned-skills': learnedSkillsDir,
      'dead-ends': deadEndsFile,
    },
    team: {
      dir: teamDir,
      canonTruth: canonTruthFile,
      causalGraph: causalGraphFile,
    },
    grpo: grpoSignalsFile,
  };
}

// Anti-Memory-Poisoning Gate (Memory Write Authority)
function assertMemoryWriteAuthority(bucket, entry = {}, meta = {}) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const deny = (reason) => {
    if (m.throwOnDeny === true) {
      throw new Error(reason);
    }
    return { allowed: false, reason };
  };

  const normalized = normalizeBucket(bucket);
  const allowTeamOrGrpo =
    bucket === 'team-canon-truth' ||
    bucket === 'team-causal-graph' ||
    bucket === 'grpo-signals';
  if (!normalized && !allowTeamOrGrpo) {
    return deny(`Memory Write Authority rejected unknown bucket "${bucket}".`);
  }

  const effectiveBucket = normalized || bucket;

  // Hardcoded secret check across every bucket
  const rawSecret = findRawSecret(entry);
  if (rawSecret) {
    return deny(
      `Memory Write Authority blocked hardcoded secret in "${effectiveBucket}" ("${rawSecret.slice(0, 16)}...").`
    );
  }

  // Optional strict SENSITIVE_TEXT rejection across every bucket
  if (m.rejectSensitive === true) {
    const strings = collectStrings(entry);
    for (const s of strings) {
      const sensitive = findSensitiveMatch(s);
      if (sensitive) {
        return deny(
          `Memory Write Authority blocked SENSITIVE_TEXT in "${effectiveBucket}" ("${sensitive.slice(0, 24)}...").`
        );
      }
    }
  }

  // Strict Anti-Memory-Poisoning Gate for preferences and learned-skills
  if (PROTECTED_WRITE_BUCKETS.has(effectiveBucket)) {
    const metaSource = normalizeInspectableText(String(m.source || '')).trim().toLowerCase();
    if (metaSource && UNTRUSTED_SOURCES.has(metaSource)) {
      return deny(
        `Memory Write Authority blocked untrusted source "${metaSource}" from mutating "${effectiveBucket}".`
      );
    }
    if (m.untrusted === true) {
      return deny(
        `Memory Write Authority blocked untrusted write (meta.untrusted=true) to "${effectiveBucket}".`
      );
    }
    const metaTier = normalizeInspectableText(String(m.trustTier || '')).trim().toLowerCase();
    if (metaTier === 'untrusted') {
      return deny(
        `Memory Write Authority blocked untrusted trustTier (meta.trustTier=untrusted) from mutating "${effectiveBucket}".`
      );
    }
    const entryTier =
      entry && typeof entry === 'object'
        ? normalizeInspectableText(String(entry.trustTier || '')).trim().toLowerCase()
        : '';
    if (entryTier === 'untrusted') {
      return deny(
        `Memory Write Authority blocked untrusted entry (entry.trustTier=untrusted) from mutating "${effectiveBucket}".`
      );
    }
    const untrustedTag = findUntrustedPayload(entry) || findUntrustedPayload(m);
    if (untrustedTag) {
      return deny(
        `Memory Write Authority blocked untrusted payload marker ${untrustedTag} from mutating "${effectiveBucket}".`
      );
    }
  }

  return { allowed: true, bucket: effectiveBucket };
}

// Hard Compliance Compartment Wall
function assertCompartmentIsolation(
  targetCompartment,
  entryCompartment,
  targetEnclaveId = null,
  entryEnclaveId = null
) {
  const targetComp = normalizeCompartment(targetCompartment || 'commercial');
  if (!targetComp) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: invalid target compartment "${targetCompartment}".`,
    };
  }
  const entryComp =
    entryCompartment !== undefined && entryCompartment !== null && entryCompartment !== ''
      ? normalizeCompartment(entryCompartment)
      : targetComp;
  if (!entryComp) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: invalid entry compartment "${entryCompartment}".`,
    };
  }

  const targetEnc =
    targetEnclaveId !== undefined && targetEnclaveId !== null && targetEnclaveId !== ''
      ? String(targetEnclaveId)
      : null;
  const entryEnc =
    entryEnclaveId !== undefined && entryEnclaveId !== null && entryEnclaveId !== ''
      ? String(entryEnclaveId)
      : null;

  if (targetEnc && !SAFE_SLUG_RE.test(targetEnc)) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: invalid target enclaveId "${targetEnc}".`,
    };
  }
  if (entryEnc && !SAFE_SLUG_RE.test(entryEnc)) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: invalid entry enclaveId "${entryEnc}".`,
    };
  }

  const targetRegulated = REGULATED_COMPARTMENTS.has(targetComp) || Boolean(targetEnc);
  const entryRegulated = REGULATED_COMPARTMENTS.has(entryComp) || Boolean(entryEnc);

  if (entryRegulated && !targetRegulated) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: regulated memory (${entryComp}/${entryEnc || entryComp}) cannot bleed into commercial scope.`,
    };
  }

  if (!entryRegulated && targetRegulated) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: commercial memory cannot merge into regulated enclave (${targetComp}/${targetEnc || targetComp}).`,
    };
  }

  if (targetComp !== entryComp) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: cross-compartment access blocked (${entryComp} -> ${targetComp}).`,
    };
  }

  const effectiveTargetEnc = targetRegulated ? targetEnc || targetComp : null;
  const effectiveEntryEnc = entryRegulated ? entryEnc || entryComp : null;
  if (effectiveTargetEnc !== effectiveEntryEnc) {
    return {
      allowed: false,
      reason: `Compartment Wall violation: cross-enclave access blocked (${effectiveEntryEnc || 'none'} -> ${effectiveTargetEnc || 'none'}).`,
    };
  }

  return {
    allowed: true,
    compartment: targetComp,
    enclaveId: effectiveTargetEnc,
  };
}

function enforceCommercialMarkingGuard(paths, payload) {
  if (!paths.isRegulated) {
    const marking = findRegulatedMarking(payload);
    if (marking) {
      throw new Error(
        `Compartment Wall violation: regulated marking "${marking}" is forbidden inside commercial memory.`
      );
    }
  }
}

function generateRecordId(prefix) {
  const rand = createHash('sha256')
    .update(`${prefix}:${Date.now()}:${process.pid}:${randomBytes(8).toString('hex')}`)
    .digest('hex')
    .slice(0, 10);
  return `${prefix}-${rand}`;
}

function buildMemoryEnvelope(record = {}, defaults = {}) {
  const src = record && typeof record === 'object' ? record : {};
  const def = defaults && typeof defaults === 'object' ? defaults : {};

  const rawBucket = src.bucket || def.bucket || 'preferences';
  const bucket = normalizeBucket(rawBucket) || sanitizeText(String(rawBucket), 32);
  const classification =
    normalizeCompartment(src.classification || src.compartment || def.classification) ||
    'commercial';
  const isRegulated = REGULATED_COMPARTMENTS.has(classification) || Boolean(src.enclaveId || def.enclaveId);
  const scope =
    src.scope && ['agent', 'team', 'enclave'].includes(String(src.scope))
      ? String(src.scope)
      : def.scope || (isRegulated ? 'enclave' : 'agent');

  const rawTier = String(src.trustTier || def.trustTier || 'agent-distilled')
    .trim()
    .toLowerCase();
  const trustTier = TRUST_TIERS.includes(rawTier) ? rawTier : 'agent-distilled';

  const nowIso = new Date().toISOString();
  const createdAtIso = sanitizeIso(src.createdAtIso || def.createdAtIso || nowIso);
  const lastConfirmedIso = sanitizeIso(src.lastConfirmedIso || def.lastConfirmedIso || nowIso);

  const envelope = {
    id: sanitizeText(String(src.id || def.id || generateRecordId(bucket.slice(0, 4))), 64),
    personaId: PERSONA_ID,
    bucket,
    scope,
    trustTier,
    classification,
    confidence: round4(clamp01(src.confidence !== undefined ? src.confidence : def.confidence, 0.8)),
    grpoScore: round4(clamp01(src.grpoScore !== undefined ? src.grpoScore : def.grpoScore, 0.5)),
    supersedes:
      src.supersedes !== undefined && src.supersedes !== null && String(src.supersedes).trim()
        ? sanitizeText(String(src.supersedes), 64)
        : null,
    createdAtIso,
    lastConfirmedIso,
    summary: sanitizeText(String(src.summary || def.summary || ''), 320),
    tags: sanitizeStringList(src.tags || def.tags || [], 12, 48),
  };

  const enclaveId = src.enclaveId !== undefined ? src.enclaveId : def.enclaveId;
  if (enclaveId) {
    envelope.enclaveId = validateStrictSlug(String(enclaveId), 'enclaveId');
  }

  // Merge sanitized bucket-specific fields
  const extraKeys = [
    'key',
    'value',
    'pinned',
    'context',
    'hypothesis',
    'action',
    'verifiedOutcome',
    'domain',
    'boundary',
    'failureHash',
    'signature',
    'lesson',
    'occurrences',
    'slug',
    'fromPersona',
    'toPersona',
    'edgeType',
    'cause',
    'effect',
    'evidenceRef',
    'targetBucket',
    'targetId',
    'signal',
    'delta',
    'previousScore',
    'nextScore',
  ];

  for (const field of extraKeys) {
    if (src[field] === undefined) continue;
    if (field === 'pinned') {
      envelope.pinned = Boolean(src.pinned);
    } else if (field === 'occurrences') {
      const n = Math.max(1, Math.floor(Number(src.occurrences) || 1));
      envelope.occurrences = n;
    } else if (field === 'delta' || field === 'previousScore' || field === 'nextScore') {
      const n = Number(src[field]);
      if (Number.isFinite(n)) envelope[field] = round4(n);
    } else if (field === 'failureHash') {
      envelope.failureHash = String(src.failureHash).trim().toLowerCase().slice(0, 64);
    } else {
      const maxLen =
        field === 'value' ||
        field === 'lesson' ||
        field === 'context' ||
        field === 'hypothesis' ||
        field === 'action' ||
        field === 'verifiedOutcome' ||
        field === 'signature' ||
        field === 'cause' ||
        field === 'effect'
          ? 280
          : 120;
      envelope[field] = sanitizeText(String(src[field]), maxLen);
    }
  }

  return envelope;
}

function serializeBoundedJsonlLine(record) {
  const clone = buildMemoryEnvelope(record);
  const trimFields = [
    'summary',
    'value',
    'lesson',
    'verifiedOutcome',
    'action',
    'hypothesis',
    'context',
    'signature',
    'effect',
    'cause',
    'evidenceRef',
  ];

  const stringifyClean = (obj) =>
    JSON.stringify(obj)
      .replace(/\r/g, '')
      .replace(/\n/g, ' ');

  let line = stringifyClean(clone);
  // Strictly < MAX_RECORD_BYTES including trailing '\n'
  for (const field of trimFields) {
    while (
      Buffer.byteLength(line + '\n', 'utf8') >= MAX_RECORD_BYTES &&
      typeof clone[field] === 'string' &&
      clone[field].length > 16
    ) {
      clone[field] = clone[field].slice(0, Math.max(16, Math.floor(clone[field].length * 0.7)));
      line = stringifyClean(clone);
    }
  }

  if (Buffer.byteLength(line + '\n', 'utf8') >= MAX_RECORD_BYTES) {
    clone.tags = [];
    line = stringifyClean(clone);
  }

  if (Buffer.byteLength(line + '\n', 'utf8') >= MAX_RECORD_BYTES) {
    throw new Error(
      `Memory record "${clone.id}" exceeds strict < ${MAX_RECORD_BYTES} UTF-8 byte JSONL limit`
    );
  }

  if (line.includes('\r') || line.includes('\n')) {
    throw new Error(`Memory record "${clone.id}" contains forbidden CR/LF inside JSONL line`);
  }

  // Final SENSITIVE_TEXT pass on serialized output
  SENSITIVE_TEXT.lastIndex = 0;
  if (findSensitiveMatch(line)) {
    throw new Error(`Memory record "${clone.id}" still contains uncensored SENSITIVE_TEXT`);
  }

  return { line: line + '\n', record: clone };
}

function appendBoundedJsonl(filePath, record) {
  const { line, record: cleanRecord } = serializeBoundedJsonlLine(record);
  appendFileNoFollow(filePath, line, 'memory jsonl', 0o600);
  return cleanRecord;
}

function writeBoundedJsonl(filePath, records = []) {
  const cleanRecords = [];
  const lines = [];
  for (const rec of records) {
    const { line, record: clean } = serializeBoundedJsonlLine(rec);
    lines.push(line);
    cleanRecords.push(clean);
  }
  atomicWriteFile(filePath, lines.join(''), 0o600);
  return cleanRecords;
}

function readJsonlRecords(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const out = [];
  try {
    const raw = readRegularFileBounded(filePath, MAX_MEMORY_FILE_BYTES, 'memory jsonl');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || !t.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(t);
        if (isPlainObject(parsed)) {
          out.push(parsed);
        }
      } catch {
        /* skip malformed line */
      }
    }
  } catch {
    /* unreadable file */
  }
  return out;
}

function filterIsolatedRecords(records, paths) {
  return records.filter((rec) => {
    if (!rec || typeof rec !== 'object') return false;
    const entryComp = rec.classification || rec.compartment || paths.compartment;
    const entryEnc =
      rec.enclaveId !== undefined
        ? rec.enclaveId
        : REGULATED_COMPARTMENTS.has(entryComp)
          ? entryComp
          : null;
    const wall = assertCompartmentIsolation(
      paths.compartment,
      entryComp,
      paths.enclaveId,
      entryEnc
    );
    return wall.allowed;
  });
}

// Anti-rut staleness decay for preferences (pinned: true never decays)
function applyStalenessDecay(preferences = [], nowMs = Date.now(), halfLifeDays = 30) {
  const halfLife = Number(halfLifeDays) > 0 ? Number(halfLifeDays) : 30;
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  return (Array.isArray(preferences) ? preferences : []).map((pref) => {
    const baseConfidence = round4(clamp01(pref && pref.confidence, 0.8));
    if (pref && pref.pinned === true) {
      return {
        ...pref,
        confidence: baseConfidence,
        effectiveConfidence: baseConfidence,
        decayFactor: 1,
      };
    }
    const ts = Date.parse((pref && (pref.lastConfirmedIso || pref.createdAtIso)) || '');
    const ageMs = Number.isNaN(ts) ? 0 : Math.max(0, currentMs - ts);
    const ageDays = ageMs / 86400000;
    const factor = Math.pow(0.5, ageDays / halfLife);
    const decayed = round4(clamp01(baseConfidence * factor, 0));
    return {
      ...pref,
      confidence: decayed,
      effectiveConfidence: decayed,
      decayFactor: round4(factor),
    };
  });
}

function evictToCap(records, cap, priorityFn) {
  if (records.length <= cap) return records;
  const indexed = records.map((rec, idx) => ({ rec, idx, score: priorityFn(rec) }));
  indexed.sort((a, b) => {
    const aPinned = a.rec.pinned === true ? 1 : 0;
    const bPinned = b.rec.pinned === true ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    if (a.score !== b.score) return b.score - a.score;
    const aTime = Date.parse(a.rec.lastConfirmedIso || a.rec.createdAtIso || '') || 0;
    const bTime = Date.parse(b.rec.lastConfirmedIso || b.rec.createdAtIso || '') || 0;
    if (aTime !== bTime) return bTime - aTime;
    return b.idx - a.idx;
  });
  const keepSet = new Set(indexed.slice(0, cap).map((item) => item.idx));
  return records.filter((_, idx) => keepSet.has(idx));
}

function resolveTargetPathsAndWall(root, entry, meta, env) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: m.compartment,
    enclaveId: m.enclaveId,
    teamSlug: m.teamSlug,
  });

  const e = entry && typeof entry === 'object' ? entry : {};
  const entryComp = e.classification || e.compartment;
  const entryEnc = e.enclaveId;
  if (entryComp !== undefined || entryEnc !== undefined) {
    const wall = assertCompartmentIsolation(
      paths.compartment,
      entryComp || paths.compartment,
      paths.enclaveId,
      entryEnc !== undefined ? entryEnc : entryComp && REGULATED_COMPARTMENTS.has(entryComp) ? entryComp : null
    );
    if (!wall.allowed) {
      throw new Error(wall.reason);
    }
  }

  enforceCommercialMarkingGuard(paths, entry);
  return paths;
}

// Tier-1 Bucket 1: preferences.jsonl
function upsertPreference(root = process.cwd(), pref = {}, meta = {}, env = process.env) {
  const p = pref && typeof pref === 'object' ? pref : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  const auth = assertMemoryWriteAuthority('preferences', p, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, p, m, env);
  const existing = applyStalenessDecay(filterIsolatedRecords(readJsonlRecords(paths.preferencesFile), paths));

  const normKey = p.key ? sanitizeText(String(p.key), 80).toLowerCase() : '';
  const matchIdx = existing.findIndex(
    (item) =>
      (p.id && item.id === p.id) ||
      (normKey && item.key && String(item.key).toLowerCase() === normKey)
  );

  const nowIso = new Date().toISOString();
  const prev = matchIdx >= 0 ? existing[matchIdx] : null;
  const summaryText =
    p.summary ||
    (p.key && p.value ? `${p.key}: ${p.value}` : p.value || p.key || (prev && prev.summary) || '');
  if (!sanitizeText(String(summaryText), 320)) {
    throw new Error('Preference requires a non-empty summary, key, or value.');
  }

  const record = buildMemoryEnvelope(
    {
      ...prev,
      ...p,
      id: p.id || (prev && prev.id) || generateRecordId('pref'),
      bucket: 'preferences',
      scope: paths.isRegulated ? 'enclave' : 'agent',
      trustTier: p.trustTier || m.trustTier || (prev && prev.trustTier) || 'verified-human',
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      confidence: p.confidence !== undefined ? p.confidence : 0.9,
      grpoScore: p.grpoScore !== undefined ? p.grpoScore : (prev ? prev.grpoScore : 0.6),
      supersedes: p.supersedes !== undefined ? p.supersedes : (prev ? prev.supersedes : null),
      createdAtIso: (prev && prev.createdAtIso) || p.createdAtIso || nowIso,
      lastConfirmedIso: p.lastConfirmedIso || nowIso,
      summary: summaryText,
      key: p.key !== undefined ? p.key : (prev ? prev.key : undefined),
      value: p.value !== undefined ? p.value : (prev ? prev.value : undefined),
      pinned: p.pinned !== undefined ? Boolean(p.pinned) : Boolean(prev && prev.pinned),
      tags: p.tags !== undefined ? p.tags : (prev ? prev.tags : ['preference']),
    },
    { bucket: 'preferences', classification: paths.compartment, enclaveId: paths.enclaveId }
  );

  const next = [...existing];
  if (matchIdx >= 0) {
    next[matchIdx] = record;
  } else {
    next.push(record);
  }

  const bounded = evictToCap(
    next,
    MAX_PREFERENCES,
    (r) => (Number(r.grpoScore) || 0.5) * 0.5 + (Number(r.confidence) || 0.5) * 0.5
  );
  const written = writeBoundedJsonl(paths.preferencesFile, bounded);
  return written.find((r) => r.id === record.id) || record;
}

// Tier-1 Bucket 2: insights.jsonl (HYPERAGENT causal tuples)
function recordInsight(root = process.cwd(), insight = {}, meta = {}, env = process.env) {
  const ins = insight && typeof insight === 'object' ? insight : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  const auth = assertMemoryWriteAuthority('insights', ins, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, ins, m, env);
  const existing = filterIsolatedRecords(readJsonlRecords(paths.insightsFile), paths);

  const nowIso = new Date().toISOString();
  const autoSummary = [ins.context, ins.hypothesis, ins.action, ins.verifiedOutcome]
    .filter((s) => typeof s === 'string' && s.trim())
    .join(' -> ');
  const summaryText = ins.summary || autoSummary;
  if (!sanitizeText(String(summaryText), 320)) {
    throw new Error('Insight requires a non-empty summary or HYPERAGENT causal tuple fields.');
  }

  let supersedes = ins.supersedes || null;
  if (supersedes && !existing.some((r) => r.id === supersedes)) {
    supersedes = sanitizeText(String(supersedes), 64);
  }

  const record = buildMemoryEnvelope(
    {
      ...ins,
      id: ins.id || generateRecordId('ins'),
      bucket: 'insights',
      scope: paths.isRegulated ? 'enclave' : 'agent',
      trustTier: ins.trustTier || m.trustTier || 'agent-distilled',
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      confidence: ins.confidence !== undefined ? ins.confidence : 0.8,
      grpoScore: ins.grpoScore !== undefined ? ins.grpoScore : 0.55,
      supersedes,
      createdAtIso: ins.createdAtIso || nowIso,
      lastConfirmedIso: ins.lastConfirmedIso || nowIso,
      summary: summaryText,
      context: ins.context || '',
      hypothesis: ins.hypothesis || '',
      action: ins.action || '',
      verifiedOutcome: ins.verifiedOutcome || '',
      domain: ins.domain || '',
      boundary: ins.boundary || '',
      pinned: Boolean(ins.pinned),
      tags: ins.tags || ['insight'],
    },
    { bucket: 'insights', classification: paths.compartment, enclaveId: paths.enclaveId }
  );

  const idx = existing.findIndex((r) => r.id === record.id);
  const next = [...existing];
  if (idx >= 0) next[idx] = record;
  else next.push(record);

  const supersededIds = new Set(next.map((r) => r.supersedes).filter(Boolean));
  const bounded = evictToCap(next, MAX_INSIGHTS, (r) => {
    const supPenalty = supersededIds.has(r.id) ? -0.4 : 0;
    return (Number(r.grpoScore) || 0.5) * 0.6 + (Number(r.confidence) || 0.5) * 0.4 + supPenalty;
  });
  const written = writeBoundedJsonl(paths.insightsFile, bounded);
  return written.find((r) => r.id === record.id) || record;
}

// Markdown YAML frontmatter helpers for Tier-1 Bucket 3: learned-skills/<slug>.md
function formatYamlScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(String(value));
}

function serializeSkillMarkdown(meta, bodyText, steps = []) {
  const fmLines = [
    '---',
    `id: ${formatYamlScalar(meta.id)}`,
    `slug: ${formatYamlScalar(meta.slug)}`,
    `personaId: ${formatYamlScalar(PERSONA_ID)}`,
    `bucket: ${formatYamlScalar('learned-skills')}`,
    `scope: ${formatYamlScalar(meta.scope)}`,
    `trustTier: ${formatYamlScalar(meta.trustTier)}`,
    `classification: ${formatYamlScalar(meta.classification)}`,
    ...(meta.enclaveId ? [`enclaveId: ${formatYamlScalar(meta.enclaveId)}`] : []),
    `confidence: ${formatYamlScalar(meta.confidence)}`,
    `grpoScore: ${formatYamlScalar(meta.grpoScore)}`,
    `supersedes: ${formatYamlScalar(meta.supersedes || null)}`,
    `pinned: ${formatYamlScalar(Boolean(meta.pinned))}`,
    `tags: [${(meta.tags || []).map((t) => formatYamlScalar(t)).join(', ')}]`,
    ...(meta.domain ? [`domain: ${formatYamlScalar(meta.domain)}`] : []),
    ...(meta.boundary ? [`boundary: ${formatYamlScalar(meta.boundary)}`] : []),
    `summary: ${formatYamlScalar(meta.summary)}`,
    `createdAtIso: ${formatYamlScalar(meta.createdAtIso)}`,
    `lastConfirmedIso: ${formatYamlScalar(meta.lastConfirmedIso)}`,
    '---',
    '',
    `# ${sanitizeText(meta.title || meta.slug, 120)}`,
    '',
    sanitizeText(meta.summary, 320),
    '',
  ];

  const cleanSteps = Array.isArray(steps)
    ? steps.map((s) => sanitizeText(String(s || ''), 240)).filter(Boolean)
    : [];
  if (cleanSteps.length > 0) {
    fmLines.push('## Checklist', '');
    for (const step of cleanSteps) {
      fmLines.push(`- [ ] ${step}`);
    }
    fmLines.push('');
  }

  if (bodyText) {
    const cleanBody = String(bodyText)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => {
        SENSITIVE_TEXT.lastIndex = 0;
        return line.replace(SENSITIVE_TEXT, '[redacted]');
      })
      .join('\n')
      .trim();
    if (cleanBody) {
      fmLines.push(cleanBody, '');
    }
  }

  return fmLines.join('\n').replace(/\r/g, '');
}

function parseYamlValue(raw) {
  const s = String(raw || '').trim();
  if (s === 'null' || s === '~' || s === '') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('[') && s.endsWith(']')) {
    try {
      const arr = JSON.parse(s);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return s
        .slice(1, -1)
        .split(',')
        .map((x) => x.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

function parseSkillMarkdown(raw, slug, filePath) {
  const text = String(raw || '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  const meta = {};
  let body = text;
  if (m) {
    body = m[2].trim();
    for (const line of m[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      meta[key] = parseYamlValue(val);
    }
  }

  const checklist = [];
  for (const line of body.split('\n')) {
    const cm = /^-\s+\[[ xX]\]\s+(.+)$/.exec(line.trim());
    if (cm) checklist.push(cm[1].trim());
  }

  return {
    id: String(meta.id || `skill-${slug}`),
    slug: String(meta.slug || slug),
    personaId: String(meta.personaId || PERSONA_ID),
    bucket: 'learned-skills',
    scope: String(meta.scope || 'agent'),
    trustTier: String(meta.trustTier || 'verified-human'),
    classification: String(meta.classification || 'commercial'),
    ...(meta.enclaveId ? { enclaveId: String(meta.enclaveId) } : {}),
    confidence: round4(clamp01(meta.confidence, 0.85)),
    grpoScore: round4(clamp01(meta.grpoScore, 0.6)),
    supersedes: meta.supersedes || null,
    pinned: meta.pinned === true,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    domain: meta.domain ? String(meta.domain) : '',
    boundary: meta.boundary ? String(meta.boundary) : '',
    summary: String(meta.summary || ''),
    createdAtIso: sanitizeIso(meta.createdAtIso),
    lastConfirmedIso: sanitizeIso(meta.lastConfirmedIso),
    checklist,
    body,
    filePath,
  };
}

function readLearnedSkills(paths) {
  const listed = readDirBoundedNoFollow(paths.learnedSkillsDir, 200, 'learned-skills');
  if (!listed) return [];
  const entries = listed.entries.filter((f) => f.endsWith('.md'));
  const out = [];
  for (const file of entries) {
    const slug = file.slice(0, -3);
    if (!SAFE_SLUG_RE.test(slug)) continue;
    const fp = assertContainedPath(paths.learnedSkillsDir, path.join(paths.learnedSkillsDir, file), 'learnedSkillRead');
    try {
      const parsed = parseSkillMarkdown(
        readRegularFileBounded(fp, MAX_SKILL_FILE_BYTES, 'learned skill'),
        slug,
        fp
      );
      const wall = assertCompartmentIsolation(
        paths.compartment,
        parsed.classification,
        paths.enclaveId,
        parsed.enclaveId || (REGULATED_COMPARTMENTS.has(parsed.classification) ? parsed.classification : null)
      );
      if (wall.allowed) out.push(parsed);
    } catch {
      /* skip corrupt skill */
    }
  }
  return out;
}

// Tier-1 Bucket 3: learned-skills/<slug>.md
function saveLearnedSkill(root = process.cwd(), skill = {}, meta = {}, env = process.env) {
  const sk = skill && typeof skill === 'object' ? skill : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  const auth = assertMemoryWriteAuthority('learned-skills', sk, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, sk, m, env);

  let slug;
  if (sk.slug !== undefined && sk.slug !== null) {
    // Strict validation: reject traversal, slashes, dots, spaces, control chars without silent rewriting
    slug = validateStrictSlug(String(sk.slug), 'learned-skill slug');
  } else {
    const derived = sanitizeText(String(sk.title || sk.name || sk.summary || ''), 64)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .replace(/(?<!-)-+$/, '')
      .slice(0, 64);
    slug = validateStrictSlug(derived, 'learned-skill slug');
  }

  const targetFile = assertContainedPath(
    paths.learnedSkillsDir,
    path.join(paths.learnedSkillsDir, `${slug}.md`),
    'learnedSkillFile'
  );

  const existingSkills = readLearnedSkills(paths);
  const existing = existingSkills.find((s) => s.slug === slug) || null;

  // Enforce MAX_LEARNED_SKILLS cap before adding a brand-new skill file
  if (!existing && existingSkills.length >= MAX_LEARNED_SKILLS) {
    const sorted = [...existingSkills].sort((a, b) => {
      const aPin = a.pinned ? 1 : 0;
      const bPin = b.pinned ? 1 : 0;
      if (aPin !== bPin) return aPin - bPin; // unpinned evicted first
      if (a.grpoScore !== b.grpoScore) return a.grpoScore - b.grpoScore;
      return (Date.parse(a.lastConfirmedIso) || 0) - (Date.parse(b.lastConfirmedIso) || 0);
    });
    const toEvict = sorted.slice(0, existingSkills.length - MAX_LEARNED_SKILLS + 1);
    for (const victim of toEvict) {
      try {
        if (victim.filePath && fs.existsSync(victim.filePath)) {
          fs.unlinkSync(victim.filePath);
        }
      } catch {
        /* ignore */
      }
    }
  }

  const nowIso = new Date().toISOString();
  const record = buildMemoryEnvelope(
    {
      ...existing,
      ...sk,
      id: sk.id || (existing && existing.id) || `skill-${slug}`,
      slug,
      bucket: 'learned-skills',
      scope: paths.isRegulated ? 'enclave' : 'agent',
      trustTier: sk.trustTier || m.trustTier || (existing && existing.trustTier) || 'verified-human',
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      confidence: sk.confidence !== undefined ? sk.confidence : (existing ? existing.confidence : 0.85),
      grpoScore: sk.grpoScore !== undefined ? sk.grpoScore : (existing ? existing.grpoScore : 0.65),
      supersedes: sk.supersedes !== undefined ? sk.supersedes : (existing ? existing.supersedes : null),
      createdAtIso: (existing && existing.createdAtIso) || sk.createdAtIso || nowIso,
      lastConfirmedIso: sk.lastConfirmedIso || nowIso,
      summary: sk.summary || sk.title || (existing && existing.summary) || slug,
      domain: sk.domain !== undefined ? sk.domain : (existing ? existing.domain : ''),
      boundary: sk.boundary !== undefined ? sk.boundary : (existing ? existing.boundary : ''),
      pinned: sk.pinned !== undefined ? Boolean(sk.pinned) : Boolean(existing && existing.pinned),
      tags: sk.tags !== undefined ? sk.tags : (existing ? existing.tags : ['learned-skill']),
    },
    { bucket: 'learned-skills', classification: paths.compartment, enclaveId: paths.enclaveId }
  );

  record.title = sanitizeText(String(sk.title || sk.name || slug), 120);
  const steps = Array.isArray(sk.checklist)
    ? sk.checklist
    : Array.isArray(sk.steps)
      ? sk.steps
      : existing
        ? existing.checklist
        : [];
  const markdown = serializeSkillMarkdown(record, sk.body || '', steps);

  atomicWriteFile(targetFile, markdown, 0o600);

  return {
    ...record,
    checklist: steps.map((s) => sanitizeText(String(s || ''), 240)).filter(Boolean),
    filePath: targetFile,
  };
}

// Tier-1 Bucket 4: dead-ends.jsonl (INV-15 deterministic failureHash deduplication)
function computeFailureHash(signature) {
  const normalized = sanitizeText(String(signature || ''), 240)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return createHash('sha256').update(normalized).digest('hex');
}

function recordDeadEnd(root = process.cwd(), deadEnd = {}, envOrMeta = process.env, maybeEnv = undefined) {
  const de = deadEnd && typeof deadEnd === 'object' ? deadEnd : {};

  // Support both 3-arg (root, deadEnd, env) and 4-arg (root, deadEnd, meta, env)
  let meta = {};
  let env = process.env;
  if (maybeEnv !== undefined) {
    meta = envOrMeta && typeof envOrMeta === 'object' ? envOrMeta : {};
    env = maybeEnv || process.env;
  } else if (
    envOrMeta &&
    typeof envOrMeta === 'object' &&
    ('compartment' in envOrMeta || 'enclaveId' in envOrMeta || 'teamSlug' in envOrMeta || 'source' in envOrMeta) &&
    !('CREW_CONFIG_DIR' in envOrMeta) &&
    !('HOME' in envOrMeta) &&
    !('PATH' in envOrMeta)
  ) {
    meta = envOrMeta;
    env = process.env;
  } else {
    env = envOrMeta || process.env;
  }

  const auth = assertMemoryWriteAuthority('dead-ends', de, meta);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, de, meta, env);
  const rawSig = sanitizeText(String(de.signature || de.error || de.summary || ''), 240);
  if (!rawSig) {
    throw new Error('Dead-end record requires a non-empty signature.');
  }

  const failureHash = computeFailureHash(rawSig);
  const existing = filterIsolatedRecords(readJsonlRecords(paths.deadEndsFile), paths);
  const matchIdx = existing.findIndex((r) => r.failureHash === failureHash);

  const nowIso = new Date().toISOString();
  const prev = matchIdx >= 0 ? existing[matchIdx] : null;
  const occurrences = prev ? (Number(prev.occurrences) || 1) + 1 : Math.max(1, Math.floor(Number(de.occurrences) || 1));

  const lesson = sanitizeText(String(de.lesson || de.mitigation || (prev && prev.lesson) || ''), 280);
  const summary = sanitizeText(
    String(de.summary || (lesson ? `${rawSig} — ${lesson}` : rawSig)),
    320
  );

  const record = buildMemoryEnvelope(
    {
      ...prev,
      ...de,
      id: de.id || (prev && prev.id) || `de-${failureHash.slice(0, 10)}`,
      bucket: 'dead-ends',
      scope: paths.isRegulated ? 'enclave' : 'agent',
      trustTier: de.trustTier || meta.trustTier || (prev && prev.trustTier) || 'deterministic-oracle',
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      confidence: de.confidence !== undefined ? de.confidence : Math.min(1, 0.85 + Math.min(0.15, (occurrences - 1) * 0.03)),
      grpoScore: de.grpoScore !== undefined ? de.grpoScore : (prev ? prev.grpoScore : 0.7),
      supersedes: de.supersedes !== undefined ? de.supersedes : (prev ? prev.supersedes : null),
      createdAtIso: (prev && prev.createdAtIso) || de.createdAtIso || nowIso,
      lastConfirmedIso: de.lastConfirmedIso || nowIso,
      summary,
      failureHash,
      signature: rawSig,
      lesson,
      domain: de.domain !== undefined ? de.domain : (prev ? prev.domain : ''),
      boundary: de.boundary !== undefined ? de.boundary : (prev ? prev.boundary : ''),
      occurrences,
      pinned: de.pinned !== undefined ? Boolean(de.pinned) : Boolean(prev && prev.pinned),
      tags: de.tags !== undefined ? de.tags : (prev ? prev.tags : ['dead-end']),
    },
    { bucket: 'dead-ends', classification: paths.compartment, enclaveId: paths.enclaveId }
  );

  const next = [...existing];
  if (matchIdx >= 0) next[matchIdx] = record;
  else next.push(record);

  const bounded = evictToCap(
    next,
    MAX_DEAD_ENDS,
    (r) => Math.min(1, (Number(r.occurrences) || 1) * 0.15) + (Number(r.grpoScore) || 0.5) * 0.5
  );
  const written = writeBoundedJsonl(paths.deadEndsFile, bounded);
  return written.find((r) => r.failureHash === failureHash) || record;
}

// Tier-2 Team / Enclave Shared Memory: canon-truth.json & causal-graph.jsonl
function readTeamCanonTruth(root = process.cwd(), opts = {}, env = process.env) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: o.compartment,
    enclaveId: o.enclaveId,
    teamSlug: o.teamSlug,
  });

  if (!fs.existsSync(paths.canonTruthFile)) {
    return {
      schemaVersion: 1,
      compartment: paths.compartment,
      enclaveId: paths.enclaveId,
      teamSlug: paths.teamSlug,
      entries: {},
      updatedAtIso: null,
    };
  }

  try {
    const parsed = JSON.parse(
      readRegularFileBounded(paths.canonTruthFile, MAX_MEMORY_FILE_BYTES, 'canon-truth.json')
    );
    if (!isPlainObject(parsed)) {
      return {
        schemaVersion: 1,
        compartment: paths.compartment,
        enclaveId: paths.enclaveId,
        teamSlug: paths.teamSlug,
        entries: {},
        updatedAtIso: null,
      };
    }
    const wall = assertCompartmentIsolation(
      paths.compartment,
      parsed.compartment || paths.compartment,
      paths.enclaveId,
      parsed.enclaveId !== undefined ? parsed.enclaveId : paths.enclaveId
    );
    if (!wall.allowed) {
      throw new Error(wall.reason);
    }
    return parsed;
  } catch (err) {
    if (err && /Compartment Wall violation/i.test(err.message)) throw err;
    return {
      schemaVersion: 1,
      compartment: paths.compartment,
      enclaveId: paths.enclaveId,
      teamSlug: paths.teamSlug,
      entries: {},
      updatedAtIso: null,
    };
  }
}

function writeTeamCanonTruth(root = process.cwd(), patch = {}, meta = {}, env = process.env) {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  const auth = assertMemoryWriteAuthority('team-canon-truth', p, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, p, m, env);
  const existing = readTeamCanonTruth(
    root,
    { compartment: paths.compartment, enclaveId: paths.enclaveId, teamSlug: paths.teamSlug },
    env
  );

  const sanitizedPatch = sanitizeDeep(p, 320);
  const existingEntries =
    existing.entries && typeof existing.entries === 'object' && !Array.isArray(existing.entries)
      ? existing.entries
      : {};

  let nextEntries;
  if (sanitizedPatch.entries && typeof sanitizedPatch.entries === 'object' && !Array.isArray(sanitizedPatch.entries)) {
    nextEntries = { ...existingEntries, ...sanitizedPatch.entries };
  } else {
    const {
      compartment: _c,
      classification: _cl,
      enclaveId: _e,
      teamSlug: _t,
      schemaVersion: _sv,
      updatedAtIso: _u,
      ...rest
    } = sanitizedPatch;
    nextEntries = { ...existingEntries, ...rest };
  }

  const next = {
    schemaVersion: 1,
    compartment: paths.compartment,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    entries: nextEntries,
    updatedAtIso: new Date().toISOString(),
  };

  const serialized = JSON.stringify(next, null, 2) + '\n';
  if (findSensitiveMatch(serialized)) {
    throw new Error('Team canon-truth.json contains uncensored SENSITIVE_TEXT');
  }

  atomicWriteFile(paths.canonTruthFile, serialized, 0o600);
  return next;
}

function appendTeamCausalGraph(root = process.cwd(), edge = {}, meta = {}, env = process.env) {
  const ed = edge && typeof edge === 'object' ? edge : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  const auth = assertMemoryWriteAuthority('team-causal-graph', ed, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, ed, m, env);
  const fromPersona = sanitizeText(String(ed.fromPersona || ed.from || PERSONA_ID).toLowerCase(), 32);
  const toPersona = sanitizeText(String(ed.toPersona || ed.to || 'rainmaker').toLowerCase(), 32);
  const summaryText =
    ed.summary ||
    [fromPersona, toPersona, ed.cause, ed.effect].filter(Boolean).join(' -> ');

  const record = buildMemoryEnvelope(
    {
      ...ed,
      id: ed.id || generateRecordId('cg'),
      bucket: 'team-causal-graph',
      scope: paths.isRegulated ? 'enclave' : 'team',
      trustTier: ed.trustTier || m.trustTier || 'agent-distilled',
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      summary: summaryText,
      fromPersona,
      toPersona,
      edgeType: ed.edgeType || 'handoff',
      cause: ed.cause || '',
      effect: ed.effect || '',
      evidenceRef: ed.evidenceRef || '',
      tags: ed.tags || ['causal-graph', fromPersona, toPersona],
    },
    { bucket: 'team-causal-graph', classification: paths.compartment, enclaveId: paths.enclaveId }
  );

  return appendBoundedJsonl(paths.causalGraphFile, record);
}

function readTeamCausalGraph(root = process.cwd(), opts = {}, env = process.env) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: o.compartment,
    enclaveId: o.enclaveId,
    teamSlug: o.teamSlug,
  });
  return filterIsolatedRecords(readJsonlRecords(paths.causalGraphFile), paths);
}

// Tier-3 Platform Self-Improvement Engine: Training-Free GRPO Passive Scoring
function scoreMemoryGrpo(
  root = process.cwd(),
  { targetBucket, id, signal, evidenceRef, compartment, enclaveId, teamSlug, entryCompartment, entryEnclaveId } = {},
  env = process.env
) {
  const normSignal = String(signal || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(GRPO_SIGNAL_DELTAS, normSignal)) {
    throw new Error(
      `Invalid GRPO signal "${signal}". Expected one of: ${Object.keys(GRPO_SIGNAL_DELTAS).join(', ')}`
    );
  }

  const bucket = normalizeBucket(targetBucket);
  if (!bucket) {
    throw new Error(`Invalid targetBucket "${targetBucket}" for GRPO scoring.`);
  }

  const targetId = sanitizeText(String(id || ''), 64);
  if (!targetId) {
    throw new Error('GRPO scoring requires a non-empty target memory id.');
  }

  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment,
    enclaveId,
    teamSlug,
  });

  if (entryCompartment !== undefined || entryEnclaveId !== undefined) {
    const wall = assertCompartmentIsolation(
      paths.compartment,
      entryCompartment || paths.compartment,
      paths.enclaveId,
      entryEnclaveId !== undefined ? entryEnclaveId : paths.enclaveId
    );
    if (!wall.allowed) {
      throw new Error(wall.reason);
    }
  }

  enforceCommercialMarkingGuard(paths, { evidenceRef });

  const delta = GRPO_SIGNAL_DELTAS[normSignal];
  let previousScore = 0.5;
  let nextScore = 0.5;
  let updatedRecord = null;
  const nowIso = new Date().toISOString();

  if (bucket === 'learned-skills') {
    const skills = readLearnedSkills(paths);
    const match = skills.find((s) => s.id === targetId || s.slug === targetId);
    if (!match) {
      throw new Error(
        `Target memory "${targetId}" not found in "${bucket}" for compartment "${paths.enclaveId || paths.compartment}"; cross-enclave GRPO scoring is forbidden.`
      );
    }
    const wall = assertCompartmentIsolation(
      paths.compartment,
      match.classification,
      paths.enclaveId,
      match.enclaveId || (REGULATED_COMPARTMENTS.has(match.classification) ? match.classification : null)
    );
    if (!wall.allowed) throw new Error(wall.reason);

    previousScore = round4(clamp01(match.grpoScore, 0.5));
    nextScore = round4(clamp01(previousScore + delta, 0.5));
    const nextConf = round4(clamp01(match.confidence + delta * 0.5, 0.5));
    updatedRecord = saveLearnedSkill(
      root,
      {
        ...match,
        grpoScore: nextScore,
        confidence: nextConf,
        lastConfirmedIso: delta > 0 ? nowIso : match.lastConfirmedIso,
      },
      {
        compartment: paths.compartment,
        enclaveId: paths.enclaveId,
        teamSlug: paths.teamSlug,
        trustTier: match.trustTier,
      },
      env
    );
  } else {
    const file = paths.buckets[bucket];
    const records = filterIsolatedRecords(readJsonlRecords(file), paths);
    const idx = records.findIndex(
      (r) => r.id === targetId || (bucket === 'dead-ends' && r.failureHash === targetId)
    );
    if (idx < 0) {
      throw new Error(
        `Target memory "${targetId}" not found in "${bucket}" for compartment "${paths.enclaveId || paths.compartment}"; cross-enclave GRPO scoring is forbidden.`
      );
    }
    const match = records[idx];
    const wall = assertCompartmentIsolation(
      paths.compartment,
      match.classification,
      paths.enclaveId,
      match.enclaveId || (REGULATED_COMPARTMENTS.has(match.classification) ? match.classification : null)
    );
    if (!wall.allowed) throw new Error(wall.reason);

    previousScore = round4(clamp01(match.grpoScore, 0.5));
    nextScore = round4(clamp01(previousScore + delta, 0.5));
    const nextConf = round4(clamp01((Number(match.confidence) || 0.8) + delta * 0.5, 0.5));

    const updated = {
      ...match,
      grpoScore: nextScore,
      confidence: nextConf,
      lastConfirmedIso: delta > 0 ? nowIso : match.lastConfirmedIso,
    };
    records[idx] = updated;
    const written = writeBoundedJsonl(file, records);
    updatedRecord = written[idx];
  }

  // Strictly write GRPO signal ONLY to active compartment's grpo-signals.jsonl
  assertContainedPath(paths.scopeRoot, paths.grpoSignalsFile, 'grpoSignalsFile');
  const signalRecord = appendBoundedJsonl(
    paths.grpoSignalsFile,
    buildMemoryEnvelope(
      {
        id: generateRecordId('grpo'),
        bucket: 'grpo-signals',
        scope: paths.isRegulated ? 'enclave' : 'agent',
        trustTier: 'deterministic-oracle',
        classification: paths.compartment,
        enclaveId: paths.enclaveId || undefined,
        confidence: updatedRecord.confidence,
        grpoScore: nextScore,
        summary: `GRPO ${normSignal} (${delta >= 0 ? '+' : ''}${delta.toFixed(2)}) on ${bucket}/${targetId}`,
        tags: ['grpo', normSignal, bucket],
        targetBucket: bucket,
        targetId: updatedRecord.id,
        signal: normSignal,
        delta,
        previousScore,
        nextScore,
        evidenceRef: sanitizeText(String(evidenceRef || ''), 160),
      },
      { bucket: 'grpo-signals', classification: paths.compartment, enclaveId: paths.enclaveId }
    )
  );

  return {
    signal: signalRecord,
    updated: updatedRecord,
    grpoFile: paths.grpoSignalsFile,
    compartment: paths.compartment,
    enclaveId: paths.enclaveId,
  };
}

// Deviation-Driven Top-K Memory Selection strictly bounded to <= 2500 tokens (default 1800)
function tokenizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length >= 3);
}

function selectDeviationMemories(
  root = process.cwd(),
  { taskText = '', domain = '', boundary = '', failureSignature = '', compartment, enclaveId, teamSlug, maxTokens } = {},
  env = process.env
) {
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment,
    enclaveId,
    teamSlug,
  });

  const requestedBudget = Number(maxTokens);
  const budget = Math.min(
    MAX_INJECTION_TOKEN_BUDGET,
    Math.max(100, Number.isFinite(requestedBudget) && requestedBudget > 0 ? requestedBudget : DEFAULT_INJECTION_TOKEN_BUDGET)
  );

  const prefs = applyStalenessDecay(filterIsolatedRecords(readJsonlRecords(paths.preferencesFile), paths));
  const insights = filterIsolatedRecords(readJsonlRecords(paths.insightsFile), paths);
  const skills = readLearnedSkills(paths);
  const deadEnds = filterIsolatedRecords(readJsonlRecords(paths.deadEndsFile), paths);

  const supersededIds = new Set(insights.map((r) => r.supersedes).filter(Boolean));
  const taskTokens = new Set(tokenizeWords(taskText));
  const normDomain = String(domain || '').trim().toLowerCase();
  const normBoundary = String(boundary || '').trim().toLowerCase();
  const normFailure = sanitizeText(String(failureSignature || ''), 240).toLowerCase();
  const failureHash = normFailure ? computeFailureHash(normFailure) : null;
  const failureTokens = new Set(tokenizeWords(normFailure));

  const candidates = [...prefs, ...insights, ...skills, ...deadEnds];

  const scored = candidates.map((item) => {
    let score = 0;
    const reasons = [];

    if (item.pinned === true) {
      score += 100;
      reasons.push('pinned');
    }

    if (item.bucket === 'dead-ends') {
      if (failureHash && item.failureHash === failureHash) {
        score += 120;
        reasons.push('exact-failure-match');
      } else if (normFailure) {
        const sigText = `${item.signature || ''} ${item.lesson || ''} ${item.summary || ''}`.toLowerCase();
        if (sigText.includes(normFailure) || (item.signature && normFailure.includes(String(item.signature).toLowerCase()))) {
          score += 90;
          reasons.push('failure-substring');
        } else {
          let fHits = 0;
          for (const tok of failureTokens) {
            if (sigText.includes(tok)) fHits += 1;
          }
          if (fHits > 0) {
            score += Math.min(75, fHits * 25);
            reasons.push('failure-overlap');
          }
        }
      }
      if ((Number(item.occurrences) || 1) > 1) {
        score += Math.min(12, (Number(item.occurrences) || 1) * 2);
      }
    }

    if (normDomain && item.domain && String(item.domain).toLowerCase() === normDomain) {
      score += 35;
      reasons.push('domain');
    }
    if (normBoundary && item.boundary && String(item.boundary).toLowerCase() === normBoundary) {
      score += 35;
      reasons.push('boundary');
    }

    if (taskTokens.size > 0) {
      const hay = [
        item.summary,
        item.key,
        item.value,
        item.domain,
        item.boundary,
        item.signature,
        item.lesson,
        item.hypothesis,
        item.action,
        ...(Array.isArray(item.tags) ? item.tags : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      let hits = 0;
      for (const tok of taskTokens) {
        if (hay.includes(tok)) hits += 1;
      }
      if (hits > 0) {
        score += Math.min(35, hits * 7);
        reasons.push('task-match');
      }
    }

    score += (Number(item.grpoScore) || 0.5) * 25;
    score += (Number(item.confidence) || 0.5) * 10;

    if (supersededIds.has(item.id)) {
      score -= 40;
    }

    return { item, score: round4(score), reasons };
  });

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    const grpoDiff = (Number(b.item.grpoScore) || 0) - (Number(a.item.grpoScore) || 0);
    if (grpoDiff !== 0) return grpoDiff;
    const tDiff =
      (Date.parse(b.item.lastConfirmedIso || b.item.createdAtIso || '') || 0) -
      (Date.parse(a.item.lastConfirmedIso || a.item.createdAtIso || '') || 0);
    if (tDiff !== 0) return tDiff;
    return String(a.item.id).localeCompare(String(b.item.id));
  });

  const scopeLabel = paths.isRegulated
    ? `enclave/${paths.enclaveId} (${paths.compartment})`
    : `commercial/${paths.teamSlug}`;
  const header = `HeadHoncho Deviation-Driven Memory (${scopeLabel}):`;

  const selected = [];
  const lines = [header];

  for (const entry of scored) {
    const it = entry.item;
    const pinMark = it.pinned ? '[PIN] ' : '';
    const extra =
      it.bucket === 'dead-ends'
        ? ` (hits=${it.occurrences || 1}${it.lesson ? `; lesson: ${it.lesson.slice(0, 90)}` : ''})`
        : it.bucket === 'learned-skills' && Array.isArray(it.checklist) && it.checklist.length
          ? ` (checklist: ${it.checklist.slice(0, 2).join('; ').slice(0, 90)})`
          : '';
    const line = `- [${it.bucket}] ${pinMark}${it.id} (grpo=${Number(it.grpoScore || 0.5).toFixed(2)}, conf=${Number(it.confidence || 0.5).toFixed(2)}): ${String(it.summary || '').slice(0, 140)}${extra}`;
    const candidateText = [...lines, line].join('\n');
    if (estimateTokens(candidateText) > budget) {
      if (selected.length === 0) {
        const clipped = truncateToTokenBudget(candidateText, budget);
        return {
          compartment: paths.compartment,
          enclaveId: paths.enclaveId,
          teamSlug: paths.teamSlug,
          items: [it],
          text: clipped,
          tokens: estimateTokens(clipped),
          budget,
          totalCandidates: candidates.length,
        };
      }
      break;
    }
    lines.push(line);
    selected.push(it);
  }

  const text = selected.length > 0 ? truncateToTokenBudget(lines.join('\n'), budget) : '';
  return {
    compartment: paths.compartment,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    items: selected,
    text,
    tokens: estimateTokens(text),
    budget,
    totalCandidates: candidates.length,
  };
}

// Compact Memory Digest strictly <= 800 tokens (DIGEST_TOKEN_BUDGET)
function formatCompactMemoryDigest(root = process.cwd(), opts = {}, env = process.env) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: o.compartment,
    enclaveId: o.enclaveId,
    teamSlug: o.teamSlug,
  });

  const prefs = applyStalenessDecay(filterIsolatedRecords(readJsonlRecords(paths.preferencesFile), paths));
  const insights = filterIsolatedRecords(readJsonlRecords(paths.insightsFile), paths);
  const skills = readLearnedSkills(paths);
  const deadEnds = filterIsolatedRecords(readJsonlRecords(paths.deadEndsFile), paths);
  const canon = readTeamCanonTruth(
    root,
    { compartment: paths.compartment, enclaveId: paths.enclaveId, teamSlug: paths.teamSlug },
    env
  );
  const causal = filterIsolatedRecords(readJsonlRecords(paths.causalGraphFile), paths);
  const grpo = filterIsolatedRecords(readJsonlRecords(paths.grpoSignalsFile), paths);

  const scopeLabel = paths.isRegulated
    ? `enclave/${paths.enclaveId} (${paths.compartment}, Wall=LOCKED)`
    : `commercial/${paths.teamSlug}`;

  const pinnedPrefs = prefs.filter((p) => p.pinned === true);
  const netGrpoDelta = grpo.reduce((acc, row) => acc + (Number(row.delta) || 0), 0);
  const canonCount =
    canon && canon.entries && typeof canon.entries === 'object' ? Object.keys(canon.entries).length : 0;

  const totalRecords =
    prefs.length +
    insights.length +
    skills.length +
    deadEnds.length +
    canonCount +
    causal.length +
    grpo.length;
  const maxTokens = Math.min(
    DIGEST_TOKEN_BUDGET,
    Math.max(100, Number(o.maxTokens) || DIGEST_TOKEN_BUDGET)
  );
  if (totalRecords === 0) {
    return truncateToTokenBudget(
      `HeadHoncho Memory Digest ($CREW_CONFIG_DIR · ${scopeLabel}): empty (0 records; /headhoncho-memory inspect)`,
      maxTokens
    );
  }

  const lines = [
    `HeadHoncho Memory Digest ($CREW_CONFIG_DIR · ${scopeLabel}):`,
    `Tier-1 Buckets: preferences=${prefs.length}/${MAX_PREFERENCES} (${pinnedPrefs.length} pinned), insights=${insights.length}/${MAX_INSIGHTS}, learned-skills=${skills.length}/${MAX_LEARNED_SKILLS}, dead-ends=${deadEnds.length}/${MAX_DEAD_ENDS}`,
    `Tier-2 Team: canon-truth=${canonCount} key(s), causal-graph=${causal.length} edge(s) | Tier-3 GRPO: ${grpo.length} signal(s) (net ${netGrpoDelta >= 0 ? '+' : ''}${netGrpoDelta.toFixed(2)})`,
  ];

  if (pinnedPrefs.length > 0) {
    lines.push(
      `Pinned Preferences: ${pinnedPrefs
        .slice(0, 4)
        .map((p) => `${p.id}: ${String(p.summary || '').slice(0, 70)}`)
        .join(' | ')}`
    );
  }

  if (deadEnds.length > 0) {
    const topDeadEnds = [...deadEnds]
      .sort((a, b) => (Number(b.occurrences) || 1) - (Number(a.occurrences) || 1))
      .slice(0, 3);
    lines.push(
      `Dead-End Warnings: ${topDeadEnds
        .map((d) => `${String(d.signature || d.summary || '').slice(0, 55)} (x${d.occurrences || 1})`)
        .join(' | ')}`
    );
  }

  if (skills.length > 0) {
    lines.push(
      `Learned Skills: ${skills
        .slice(0, 4)
        .map((s) => `${s.slug}${s.pinned ? '*' : ''}`)
        .join(', ')}`
    );
  }

  return truncateToTokenBudget(lines.join('\n'), maxTokens);
}

// Transparent Human Control: Memory Inspector (inspect, pin, edit, forget, reset)
function inspectMemory(root = process.cwd(), opts = {}, env = process.env) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: o.compartment,
    enclaveId: o.enclaveId,
    teamSlug: o.teamSlug,
  });

  const filterBucket = o.bucket ? normalizeBucket(o.bucket) : null;
  if (o.bucket && !filterBucket) {
    throw new Error(`Invalid memory bucket "${o.bucket}". Expected one of: ${BUCKETS.join(', ')}`);
  }

  const prefs = applyStalenessDecay(filterIsolatedRecords(readJsonlRecords(paths.preferencesFile), paths));
  const insights = filterIsolatedRecords(readJsonlRecords(paths.insightsFile), paths);
  const skills = readLearnedSkills(paths);
  const deadEnds = filterIsolatedRecords(readJsonlRecords(paths.deadEndsFile), paths);
  const canonTruth = readTeamCanonTruth(
    root,
    { compartment: paths.compartment, enclaveId: paths.enclaveId, teamSlug: paths.teamSlug },
    env
  );
  const causalGraph = filterIsolatedRecords(readJsonlRecords(paths.causalGraphFile), paths);
  const grpoSignals = filterIsolatedRecords(readJsonlRecords(paths.grpoSignalsFile), paths);

  const allBuckets = {
    preferences: prefs,
    insights,
    'learned-skills': skills,
    'dead-ends': deadEnds,
  };

  const selectedBuckets = filterBucket ? { [filterBucket]: allBuckets[filterBucket] } : allBuckets;
  const netDelta = round4(grpoSignals.reduce((acc, s) => acc + (Number(s.delta) || 0), 0));

  return {
    personaId: PERSONA_ID,
    compartment: paths.compartment,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    isRegulated: paths.isRegulated,
    paths,
    counts: {
      preferences: prefs.length,
      insights: insights.length,
      'learned-skills': skills.length,
      'dead-ends': deadEnds.length,
      causalGraph: causalGraph.length,
      grpoSignals: grpoSignals.length,
    },
    caps: {
      preferences: MAX_PREFERENCES,
      insights: MAX_INSIGHTS,
      'learned-skills': MAX_LEARNED_SKILLS,
      'dead-ends': MAX_DEAD_ENDS,
    },
    buckets: selectedBuckets,
    team: {
      canonTruth,
      causalGraph,
    },
    grpo: {
      count: grpoSignals.length,
      netDelta,
      signals: grpoSignals.slice(-20),
    },
    digest: formatCompactMemoryDigest(root, o, env),
  };
}

function splitEnvAndOpts(argA, argB) {
  if (argB !== undefined) {
    return { opts: argA && typeof argA === 'object' ? argA : {}, env: argB || process.env };
  }
  if (
    argA &&
    typeof argA === 'object' &&
    ('compartment' in argA || 'enclaveId' in argA || 'teamSlug' in argA) &&
    !('CREW_CONFIG_DIR' in argA) &&
    !('HOME' in argA) &&
    !('PATH' in argA)
  ) {
    return { opts: argA, env: process.env };
  }
  return { opts: {}, env: argA || process.env };
}

function pinMemory(root = process.cwd(), bucket, id, pinned = true, envOrOpts = process.env, maybeEnv = undefined) {
  const normBucket = normalizeBucket(bucket);
  if (!normBucket) {
    throw new Error(`Invalid memory bucket "${bucket}". Expected one of: ${BUCKETS.join(', ')}`);
  }
  const { opts, env } = splitEnvAndOpts(envOrOpts, maybeEnv);
  const paths = resolveMemoryPaths({
    root,
    env,
    compartment: opts.compartment,
    enclaveId: opts.enclaveId,
    teamSlug: opts.teamSlug,
  });

  const targetId = String(id || '').trim();
  if (!targetId) return null;

  if (normBucket === 'learned-skills') {
    const skills = readLearnedSkills(paths);
    const match = skills.find((s) => s.id === targetId || s.slug === targetId);
    if (!match) return null;
    return saveLearnedSkill(
      root,
      {
        ...match,
        pinned: Boolean(pinned),
        lastConfirmedIso: pinned ? new Date().toISOString() : match.lastConfirmedIso,
      },
      {
        compartment: paths.compartment,
        enclaveId: paths.enclaveId,
        teamSlug: paths.teamSlug,
        trustTier: 'verified-human',
      },
      env
    );
  }

  const file = paths.buckets[normBucket];
  const records = filterIsolatedRecords(readJsonlRecords(file), paths);
  const idx = records.findIndex(
    (r) =>
      r.id === targetId ||
      (normBucket === 'preferences' && r.key && String(r.key) === targetId) ||
      (normBucket === 'dead-ends' && r.failureHash === targetId)
  );
  if (idx < 0) return null;

  records[idx] = {
    ...records[idx],
    pinned: Boolean(pinned),
    lastConfirmedIso: pinned ? new Date().toISOString() : records[idx].lastConfirmedIso,
  };
  const written = writeBoundedJsonl(file, records);
  return written[idx];
}

function editMemory(root = process.cwd(), bucket, id, patch = {}, meta = {}, env = process.env) {
  const normBucket = normalizeBucket(bucket);
  if (!normBucket) {
    throw new Error(`Invalid memory bucket "${bucket}". Expected one of: ${BUCKETS.join(', ')}`);
  }
  const patchObj = typeof patch === 'string' ? { summary: patch } : patch && typeof patch === 'object' ? patch : {};
  const m = meta && typeof meta === 'object' ? meta : {};

  // Always re-run Anti-Memory-Poisoning Gate & secret censorship
  const auth = assertMemoryWriteAuthority(normBucket, patchObj, m);
  if (!auth.allowed) {
    throw new Error(auth.reason);
  }

  const paths = resolveTargetPathsAndWall(root, patchObj, m, env);
  const targetId = String(id || '').trim();
  if (!targetId) return null;

  const nowIso = new Date().toISOString();

  if (normBucket === 'learned-skills') {
    const skills = readLearnedSkills(paths);
    const match = skills.find((s) => s.id === targetId || s.slug === targetId);
    if (!match) return null;
    return saveLearnedSkill(
      root,
      {
        ...match,
        ...patchObj,
        id: match.id,
        slug: match.slug,
        createdAtIso: match.createdAtIso,
        lastConfirmedIso: nowIso,
      },
      {
        ...m,
        compartment: paths.compartment,
        enclaveId: paths.enclaveId,
        teamSlug: paths.teamSlug,
        trustTier: m.trustTier || patchObj.trustTier || 'verified-human',
      },
      env
    );
  }

  const file = paths.buckets[normBucket];
  const records = filterIsolatedRecords(readJsonlRecords(file), paths);
  const idx = records.findIndex(
    (r) =>
      r.id === targetId ||
      (normBucket === 'preferences' && r.key && String(r.key) === targetId) ||
      (normBucket === 'dead-ends' && r.failureHash === targetId)
  );
  if (idx < 0) return null;

  const prev = records[idx];
  const updated = buildMemoryEnvelope(
    {
      ...prev,
      ...patchObj,
      id: prev.id,
      bucket: normBucket,
      classification: paths.compartment,
      enclaveId: paths.enclaveId || undefined,
      createdAtIso: prev.createdAtIso,
      lastConfirmedIso: nowIso,
    },
    { bucket: normBucket, classification: paths.compartment, enclaveId: paths.enclaveId }
  );
  records[idx] = updated;
  const written = writeBoundedJsonl(file, records);
  return written[idx];
}

function forgetMemory(root = process.cwd(), bucket, id, envOrOpts = process.env, maybeEnv = undefined) {
  const normBucket = normalizeBucket(bucket);
  if (!normBucket) {
    throw new Error(`Invalid memory bucket "${bucket}". Expected one of: ${BUCKETS.join(', ')}`);
  }
  const { opts, env } = splitEnvAndOpts(envOrOpts, maybeEnv);
  const paths = resolveMemoryPaths({
    root,
    env,
    compartment: opts.compartment,
    enclaveId: opts.enclaveId,
    teamSlug: opts.teamSlug,
  });

  const targetId = String(id || '').trim();
  if (!targetId) return { removed: false, bucket: normBucket, id: '' };

  if (normBucket === 'learned-skills') {
    const skills = readLearnedSkills(paths);
    const match = skills.find((s) => s.id === targetId || s.slug === targetId);
    if (!match) return { removed: false, bucket: normBucket, id: targetId };
    const safeFile = assertContainedPath(paths.learnedSkillsDir, match.filePath, 'forgetSkill');
    if (fs.existsSync(safeFile)) fs.unlinkSync(safeFile);
    return { removed: true, bucket: normBucket, id: match.id, slug: match.slug };
  }

  const file = paths.buckets[normBucket];
  const records = filterIsolatedRecords(readJsonlRecords(file), paths);
  const kept = records.filter(
    (r) =>
      r.id !== targetId &&
      !(normBucket === 'preferences' && r.key && String(r.key) === targetId) &&
      !(normBucket === 'dead-ends' && r.failureHash === targetId)
  );
  if (kept.length === records.length) {
    return { removed: false, bucket: normBucket, id: targetId };
  }
  writeBoundedJsonl(file, kept);
  return { removed: true, bucket: normBucket, id: targetId };
}

function resetMemory(root = process.cwd(), opts = {}, env = process.env) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const paths = resolveMemoryPaths({
    root,
    env: env || process.env,
    compartment: o.compartment,
    enclaveId: o.enclaveId,
    teamSlug: o.teamSlug,
  });

  const keepPinned = o.keepPinned === true;
  let targetBuckets;
  if (o.bucket) {
    const norm = normalizeBucket(o.bucket);
    if (!norm) {
      throw new Error(`Invalid memory bucket "${o.bucket}". Expected one of: ${BUCKETS.join(', ')}`);
    }
    targetBuckets = [norm];
  } else {
    targetBuckets = [...BUCKETS];
  }

  let removedCount = 0;
  let keptCount = 0;

  for (const b of targetBuckets) {
    if (b === 'learned-skills') {
      const skills = readLearnedSkills(paths);
      for (const sk of skills) {
        if (keepPinned && sk.pinned === true) {
          keptCount += 1;
        } else {
          const safeFile = assertContainedPath(paths.learnedSkillsDir, sk.filePath, 'resetSkill');
          if (fs.existsSync(safeFile)) fs.unlinkSync(safeFile);
          removedCount += 1;
        }
      }
    } else {
      const file = paths.buckets[b];
      const records = filterIsolatedRecords(readJsonlRecords(file), paths);
      const next = keepPinned ? records.filter((r) => r.pinned === true) : [];
      removedCount += records.length - next.length;
      keptCount += next.length;
      if (fs.existsSync(file) || next.length > 0) {
        writeBoundedJsonl(file, next);
      }
    }
  }

  return {
    compartment: paths.compartment,
    enclaveId: paths.enclaveId,
    teamSlug: paths.teamSlug,
    bucketsReset: targetBuckets,
    keepPinned,
    removedCount,
    keptCount,
  };
}

module.exports = {
  PERSONA_ID,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  BUCKETS,
  SAFE_SLUG_RE,
  UNTRUSTED_PAYLOAD_RE,
  UNTRUSTED_SOURCES,
  REGULATED_MARKING_RE,
  MAX_RECORD_BYTES,
  MAX_PREFERENCES,
  MAX_INSIGHTS,
  MAX_LEARNED_SKILLS,
  MAX_DEAD_ENDS,
  DEFAULT_INJECTION_TOKEN_BUDGET,
  MAX_INJECTION_TOKEN_BUDGET,
  DIGEST_TOKEN_BUDGET,
  TRUST_TIERS,
  GRPO_SIGNAL_DELTAS,
  normalizeBucket,
  normalizeInspectableText,
  validateStrictSlug,
  assertContainedPath,
  findUntrustedPayload,
  findRegulatedMarking,
  findRawSecret,
  resolveMemoryPaths,
  buildMemoryEnvelope,
  serializeBoundedJsonlLine,
  appendBoundedJsonl,
  writeBoundedJsonl,
  readJsonlRecords,
  assertMemoryWriteAuthority,
  assertCompartmentIsolation,
  applyStalenessDecay,
  computeFailureHash,
  upsertPreference,
  recordInsight,
  saveLearnedSkill,
  recordDeadEnd,
  readTeamCanonTruth,
  writeTeamCanonTruth,
  appendTeamCausalGraph,
  readTeamCausalGraph,
  scoreMemoryGrpo,
  selectDeviationMemories,
  formatCompactMemoryDigest,
  inspectMemory,
  pinMemory,
  editMemory,
  forgetMemory,
  resetMemory,
};
