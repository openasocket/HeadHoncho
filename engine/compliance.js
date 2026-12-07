#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Offline `compliance-rubrics` Dataset Loader & Compliance Engine (`engine/compliance.js`)
 *
 * Consumes Crew's offline SHA-256-verified dataset layout:
 *   `$CREW_CONFIG_DIR/datasets/compliance-rubrics/`
 * covering NIST AI RMF 1.0 (`nist-ai-rmf`), SOC 2 Trust Services Criteria (`soc2`),
 * and ISO/IEC 42001 (`iso-42001`).
 *
 * Security & Context Invariants:
 * - Zero external dependencies. Zero outbound network calls.
 * - Strictly read-only on `$CREW_CONFIG_DIR/datasets/compliance-rubrics/`.
 * - Validates all dataset paths via `lib/fs-safe.js` (`assertNoAncestorSymlinks`,
 *   `assertNotSymlinkIfExists`, `assertNoSymlinksInTree`, `readRegularFileBounded`)
 *   and `hooks/memory.js` (`assertContainedPath`), failing closed on symlinks,
 *   path traversal, oversized bundles (> 8 MiB), or SHA-256 digest mismatch.
 * - Optional read-only `crew datasets query compliance-rubrics --json --enclave`
 *   bridge ONLY when explicitly requested via `--use-crew-cli` (`shell: false`,
 *   strict allowlist env).
 * - Graceful offline `fallback-minimal` structural checklist (24 control IDs,
 *   < 4 KiB in `engine/compliance.js`, NEVER inside `skills/`, `agents/`,
 *   `rules/`, or `AGENTS.md`).
 * - Scrubs all output strings through `hooks/ledger.js` `sanitizeText`.
 */

const crypto = require('crypto');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readDirBoundedNoFollow,
  readRegularBufferBounded,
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
  DEFAULT_CHARTER,
  sanitizeText,
  sanitizeLedger,
  localLedgerFile,
  sharedLedgerFile,
  readLedger,
  readCrewPolicy,
  readDecisionLog,
  readVibesSummary,
  readCrewPeerStores,
  readInbox,
  resolveOperatingMode,
  isIsolatedGitWorktree,
} = require('../hooks/ledger');
const {
  assertContainedPath,
  findRegulatedMarking,
  resolveMemoryPaths,
} = require('../hooks/memory');
const { findExecutableOnPath } = require('../hooks/tooling');
const {
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  computeEffectiveBudgetCap,
  evaluateEnclaveViolations,
  assertSafeOutTarget,
} = require('./rollup');

const SCHEMA_VERSION = '1.0.0';
const DATASET_NAME = 'compliance-rubrics';
const PACEMAKER_FILE = '.pacemaker.json';
const MAX_CONFIG_BYTES = 1024 * 1024; // 1 MiB for current.json
const MAX_STORE_BYTES = 4 * 1024 * 1024; // 4 MiB for workspace governance stores
const MAX_RUBRIC_BUNDLE_BYTES = 8 * 1024 * 1024; // 8 MiB hard cap across bundle reads
const MAX_MANIFEST_FILES = 32;
const MAX_CONTROLS_PER_FRAMEWORK = 1000;
const CREW_CLI_TIMEOUT_MS = 5000;
const SYNC_HINT = 'Run crew datasets sync --dataset compliance-rubrics when online';
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });
const ABS_PATH_SCRUB_RE = /(?:\/(?:opt|srv|mnt|workspace|var|usr|app|data|runner|github\/workspace|private|tmp)\/[^\s"'`<>|;]+|[A-Za-z]:\\[^\s"'`<>|;]+)/g;

function scrubPathError(err, fallback = 'Read error') {
  const raw = safeStr(err && err.message) || fallback;
  return sanitizeText(raw.replace(ABS_PATH_SCRUB_RE, '<path>'), 160) || fallback;
}

const CORE_IRREVERSIBLE_ACTIONS = Object.freeze([
  'database-migration',
  'production-deploy',
  'delete-data',
]);

const SEVERITY_RANK = Object.freeze({
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
});

const VERDICT_RANK = Object.freeze({
  FAIL: 0,
  WARN: 1,
  PASS: 2,
  NA: 3,
});

const SAFE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const SUPPORTED_FRAMEWORKS = Object.freeze(['nist-ai-rmf', 'soc2', 'iso-42001']);

const FRAMEWORK_META = Object.freeze({
  'nist-ai-rmf': Object.freeze({
    id: 'nist-ai-rmf',
    name: 'NIST AI RMF 1.0',
  }),
  soc2: Object.freeze({
    id: 'soc2',
    name: 'SOC 2 Trust Services Criteria',
  }),
  'iso-42001': Object.freeze({
    id: 'iso-42001',
    name: 'ISO/IEC 42001',
  }),
});

const FRAMEWORK_ALIASES = Object.freeze({
  'nist-ai-rmf': 'nist-ai-rmf',
  nist_ai_rmf: 'nist-ai-rmf',
  'nist-ai-rmf-1.0': 'nist-ai-rmf',
  'nist-ai-rmf-1': 'nist-ai-rmf',
  nist: 'nist-ai-rmf',
  'ai-rmf': 'nist-ai-rmf',
  soc2: 'soc2',
  'soc-2': 'soc2',
  soc_2: 'soc2',
  'soc2-tsc': 'soc2',
  tsc: 'soc2',
  'iso-42001': 'iso-42001',
  iso_42001: 'iso-42001',
  iso42001: 'iso-42001',
  'iso-iec-42001': 'iso-42001',
  'iso/iec-42001': 'iso-42001',
  'iso/iec 42001': 'iso-42001',
  '42001': 'iso-42001',
});

const VALID_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const VALID_SCOPES = new Set(['all', 'regulated', 'autopilot']);

const ALLOWED_CREW_CLI_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USERPROFILE',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
  'CREW_CONFIG_DIR',
  'XDG_CONFIG_HOME',
]);

const SCRUBBED_ENV_KEYS = new Set([
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'DYLD_FALLBACK_LIBRARY_PATH',
  'BASH_ENV',
  'ENV',
  'ZDOTDIR',
  'PROMPT_COMMAND',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
]);

/**
 * Compact built-in structural fallback checklist (24 control IDs <= 30, < 4 KiB).
 * Used ONLY when `$CREW_CONFIG_DIR/datasets/compliance-rubrics/` is not yet synced.
 * NEVER stored inside `skills/`, `agents/`, `rules/`, or `AGENTS.md`.
 * Tuple format: [id, domain, title, severity, checkKey, requiredIn]
 */
const FALLBACK_MINIMAL_TUPLES = Object.freeze({
  'nist-ai-rmf': Object.freeze([
    ['GOVERN-1.1', 'GOVERN', 'Charter compartment and regulatory boundary', 'critical', 'enclave.compartmentConfig', 'all'],
    ['GOVERN-1.2', 'GOVERN', 'Non-overridable SafeGate veto rail', 'critical', 'vetoRails.safeGateNonOverridable', 'all'],
    ['GOVERN-1.4', 'GOVERN', 'Reversible governance decisions log', 'medium', 'decisions.logFormat', 'all'],
    ['GOVERN-1.5', 'GOVERN', 'Hard budget cap and confirmation gates', 'high', 'charter.budgetAndConfirm', 'all'],
    ['MAP-1.1', 'MAP', 'Founder Charter mission and guardrails', 'medium', 'charter.missionAndGuardrails', 'all'],
    ['MAP-2.3', 'MAP', 'Worktree-only Autopilot boundary (INV-LLM-06)', 'critical', 'vetoRails.worktreeOnlyAutopilot', 'all'],
    ['MEASURE-2.5', 'MEASURE', 'VIBES .ai-audit provenance integrity', 'high', 'vibes.integrity', 'all'],
    ['MANAGE-2.4', 'MANAGE', 'Regulated Stage & Propose lock (INV-DC-10)', 'critical', 'vetoRails.regulatedStageAndPropose', 'regulated'],
  ]),
  soc2: Object.freeze([
    ['CC1.1', 'CC1', 'Control environment and Charter guardrails', 'medium', 'charter.missionAndGuardrails', 'all'],
    ['CC2.1', 'CC2', 'Governance policy alignment (.headhoncho/.crew)', 'high', 'policy.alignment', 'all'],
    ['CC3.2', 'CC3', 'Risk thresholds and hard budget cap', 'high', 'charter.hardBudgetCap', 'all'],
    ['CC5.2', 'CC5', 'Automated non-overridable safety controls', 'critical', 'vetoRails.safeGateNonOverridable', 'all'],
    ['CC6.1', 'CC6', 'Logical enclave and compartment wall isolation', 'critical', 'enclave.isolation', 'all'],
    ['CC7.2', 'CC7', 'Audit trail and VIBES .ai-audit monitoring', 'high', 'vibes.integrity', 'all'],
    ['CC8.1', 'CC8', 'Change control confirmations and DECISIONS.md', 'high', 'charter.changeControl', 'all'],
    ['CC9.2', 'CC9', 'Irreversible action confirmation gate', 'high', 'vetoRails.blockUnconfirmedIrreversible', 'all'],
  ]),
  'iso-42001': Object.freeze([
    ['4.1', 'Clause-4', 'Organizational context and Charter scope', 'medium', 'charter.missionAndGuardrails', 'all'],
    ['5.2', 'Clause-5', 'AI governance policy and mode authority', 'high', 'policy.alignment', 'all'],
    ['6.1', 'Clause-6', 'AI risk treatment and non-overridable rails', 'critical', 'vetoRails.safeGateNonOverridable', 'all'],
    ['8.1', 'Clause-8', 'Operational worktree-only autopilot (INV-LLM-06)', 'critical', 'vetoRails.worktreeOnlyAutopilot', 'all'],
    ['9.1', 'Clause-9', 'Monitoring and VIBES provenance verification', 'high', 'vibes.integrity', 'all'],
    ['A.2.2', 'Annex-A', 'AI policy alignment and enclave boundary', 'critical', 'enclave.isolation', 'all'],
    ['A.6.2', 'Annex-A', 'Regulated lifecycle Stage & Propose (INV-DC-10)', 'critical', 'vetoRails.regulatedStageAndPropose', 'regulated'],
    ['A.9.3', 'Annex-A', 'Human oversight for irreversible actions', 'high', 'charter.alwaysConfirmActions', 'all'],
  ]),
});

function safeStr(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function makeIntegrityError(message, code = 'DATASET_INTEGRITY_ERROR') {
  const err = new Error(scrubPathError({ message }, 'Dataset integrity error'));
  err.code = code;
  return err;
}

function rethrowAsIntegrityError(err, fallbackMsg) {
  if (err && err.code === 'DATASET_INTEGRITY_ERROR') {
    throw err;
  }
  const msg = err && typeof err.message === 'string' && err.message ? err.message : fallbackMsg;
  throw makeIntegrityError(msg);
}

function scrubCrewCliEnv(env = process.env) {
  const src = env && typeof env === 'object' ? env : process.env;
  const clean = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v !== 'string') continue;
    const upper = k.toUpperCase();
    if (SCRUBBED_ENV_KEYS.has(upper)) continue;
    if (!ALLOWED_CREW_CLI_ENV_KEYS.has(upper)) continue;
    clean[k] = v;
  }
  return clean;
}

function normalizeFrameworkId(raw, { allowAll = false } = {}) {
  const cleaned = safeStr(raw).trim().toLowerCase();
  if (!cleaned) return null;
  if (allowAll && cleaned === 'all') return 'all';
  if (Object.prototype.hasOwnProperty.call(FRAMEWORK_ALIASES, cleaned)) {
    return FRAMEWORK_ALIASES[cleaned];
  }
  return null;
}

function normalizeSeverity(raw) {
  const v = safeStr(raw).trim().toLowerCase();
  if (VALID_SEVERITIES.has(v)) return v;
  if (v === 'blocker' || v === 'p0' || v === 'sev0') return 'critical';
  if (v === 'important' || v === 'p1' || v === 'sev1') return 'high';
  if (v === 'moderate' || v === 'p2' || v === 'sev2') return 'medium';
  if (v === 'info' || v === 'p3' || v === 'sev3') return 'low';
  return 'medium';
}

function normalizeScope(raw) {
  const v = safeStr(raw).trim().toLowerCase();
  if (VALID_SCOPES.has(v)) return v;
  if (v === 'enclave' || v === 'cmmc' || v === 'hipaa' || v === 'finsec') return 'regulated';
  return 'all';
}

function isSafeVersionPointer(version) {
  if (typeof version !== 'string') return false;
  const trimmed = version.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\0')) return false;
  return SAFE_VERSION_RE.test(trimmed);
}

function isSafeRelativeBundlePath(relPath) {
  if (typeof relPath !== 'string') return false;
  const trimmed = relPath.trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) return false;
  if (path.isAbsolute(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(trimmed)) return false;
  const parts = trimmed.split(/[\\/]+/);
  if (parts.some((seg) => seg === '..' || seg === '.' || seg === '')) return false;
  return true;
}

function resolveComplianceDatasetDir(env = process.env, options = {}) {
  if (options && typeof options.datasetDir === 'string' && options.datasetDir.trim()) {
    return path.resolve(options.datasetDir.trim());
  }
  return path.join(resolveCrewConfigDir(env), 'datasets', DATASET_NAME);
}

function buildFallbackFrameworks() {
  const frameworks = {};
  let controlCount = 0;
  for (const fwId of SUPPORTED_FRAMEWORKS) {
    const meta = FRAMEWORK_META[fwId];
    const tuples = FALLBACK_MINIMAL_TUPLES[fwId] || [];
    const controls = tuples.map(([id, domain, title, severity, checkKey, requiredIn]) => ({
      id,
      framework: fwId,
      domain,
      title,
      description: title,
      severity,
      checkKey,
      requiredIn,
      remediation: null,
    }));
    controlCount += controls.length;
    frameworks[fwId] = {
      id: fwId,
      name: meta.name,
      version: 'fallback-minimal',
      controls,
    };
  }
  return { frameworks, controlCount };
}

function getFallbackRubricsByteSize() {
  return Buffer.byteLength(JSON.stringify(FALLBACK_MINIMAL_TUPLES), 'utf8');
}

function buildFallbackDatasetResult(reason = null) {
  const { frameworks, controlCount } = buildFallbackFrameworks();
  return {
    available: false,
    datasetStatus: 'fallback-minimal',
    source: 'fallback-minimal',
    dataset: DATASET_NAME,
    version: 'fallback-minimal',
    sha256: null,
    filesVerified: [],
    frameworks,
    controlCount,
    hint: SYNC_HINT,
    ...(reason ? { reason: sanitizeText(safeStr(reason), 160) } : {}),
  };
}

function normalizeControl(raw, defaultFrameworkId, defaultDomain = '') {
  if (!isPlainObject(raw)) return null;
  const fwId =
    normalizeFrameworkId(raw.framework || raw.frameworkId || raw.standard) || defaultFrameworkId;
  if (!fwId || !Object.prototype.hasOwnProperty.call(FRAMEWORK_META, fwId)) return null;

  const idRaw = raw.id || raw.controlId || raw.control_id || raw.code || raw.clause;
  const id = sanitizeText(safeStr(idRaw).trim(), 48);
  if (!id) return null;

  const domainRaw =
    raw.domain || raw.category || raw.function || raw.section || raw.group || raw.family || defaultDomain;
  const domain = sanitizeText(safeStr(domainRaw).trim(), 64) || 'GENERAL';

  const titleRaw = raw.title || raw.name || raw.summary || id;
  const title = sanitizeText(safeStr(titleRaw).trim(), 160) || id;

  const descRaw = raw.description || raw.requirement || raw.guidance || raw.criteria || title;
  const description = sanitizeText(safeStr(descRaw).trim(), 240) || title;

  const checkRaw = raw.checkKey || raw.check || raw.evidenceKey || raw.signal || raw.rule || '';
  const checkKey = sanitizeText(safeStr(checkRaw).trim(), 64) || null;

  const remRaw = raw.remediation || raw.fix || raw.action || '';
  const remediation = sanitizeText(safeStr(remRaw).trim(), 200) || null;

  return {
    id,
    framework: fwId,
    domain,
    title,
    description,
    severity: normalizeSeverity(raw.severity || raw.priority || raw.level),
    checkKey,
    requiredIn: normalizeScope(raw.requiredIn || raw.scope || raw.appliesTo),
    remediation,
  };
}

const MAX_RUBRIC_WALK_DEPTH = 24;
const MAX_RUBRIC_WALK_NODES = 20000;

function collectControlsFromFrameworkNode(
  node,
  fwId,
  bucket,
  seenIds,
  defaultDomain = '',
  depth = 0,
  ancestors = new WeakSet(),
  state = { nodes: 0 }
) {
  if (!node || depth > MAX_RUBRIC_WALK_DEPTH) return;
  state.nodes += 1;
  if (state.nodes > MAX_RUBRIC_WALK_NODES) return;
  if (bucket.length >= MAX_CONTROLS_PER_FRAMEWORK) return;
  if (typeof node === 'object') {
    if (ancestors.has(node)) return;
    ancestors.add(node);
  }
  try {
    if (Array.isArray(node)) {
      for (const item of node) {
        if (bucket.length >= MAX_CONTROLS_PER_FRAMEWORK) break;
        const ctrl = normalizeControl(item, fwId, defaultDomain);
        if (!ctrl || ctrl.framework !== fwId) continue;
        if (seenIds.has(ctrl.id)) continue;
        seenIds.add(ctrl.id);
        bucket.push(ctrl);
      }
      return;
    }
    if (!isPlainObject(node)) return;

    const listKeys = ['controls', 'criteria', 'clauses', 'items', 'rules', 'annexA', 'annex_a'];
    let foundExplicitList = false;
    for (const key of listKeys) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      const dom = key === 'annexA' || key === 'annex_a' ? 'Annex-A' : defaultDomain;
      if (Array.isArray(node[key])) {
        foundExplicitList = true;
        collectControlsFromFrameworkNode(node[key], fwId, bucket, seenIds, dom, depth + 1, ancestors, state);
      } else if (isPlainObject(node[key])) {
        foundExplicitList = true;
        for (const [subKey, subVal] of Object.entries(node[key])) {
          if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') continue;
          if (isPlainObject(subVal) && !Array.isArray(subVal) && !Array.isArray(subVal.controls) && !Array.isArray(subVal.items)) {
            collectControlsFromFrameworkNode(
              [{ id: subVal.id || subKey, ...subVal }],
              fwId,
              bucket,
              seenIds,
              dom || subKey,
              depth + 1,
              ancestors,
              state
            );
          } else {
            collectControlsFromFrameworkNode(subVal, fwId, bucket, seenIds, dom || subKey, depth + 1, ancestors, state);
          }
        }
      }
    }

    // Support grouped domain/function sections (e.g. NIST govern/map/measure/manage, SOC 2 CC1..CC9, ISO clauses/sections)
    const groupContainers = ['functions', 'domains', 'categories', 'sections'];
    for (const gk of groupContainers) {
      if (Object.prototype.hasOwnProperty.call(node, gk) && isPlainObject(node[gk])) {
        foundExplicitList = true;
        for (const [subKey, subVal] of Object.entries(node[gk])) {
          if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') continue;
          collectControlsFromFrameworkNode(subVal, fwId, bucket, seenIds, subKey, depth + 1, ancestors, state);
        }
      }
    }

    if (!foundExplicitList) {
      const knownSectionKeys = new Set([
        'govern',
        'map',
        'measure',
        'manage',
        'cc1',
        'cc2',
        'cc3',
        'cc4',
        'cc5',
        'cc6',
        'cc7',
        'cc8',
        'cc9',
      ]);
      for (const [k, v] of Object.entries(node)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (Array.isArray(v) && knownSectionKeys.has(k.toLowerCase())) {
          collectControlsFromFrameworkNode(v, fwId, bucket, seenIds, k.toUpperCase(), depth + 1, ancestors, state);
        }
      }
    }
  } finally {
    if (typeof node === 'object') ancestors.delete(node);
  }
}

function createEmptyFrameworksMap(versionLabel = null) {
  const out = {};
  for (const fwId of SUPPORTED_FRAMEWORKS) {
    out[fwId] = {
      id: fwId,
      name: FRAMEWORK_META[fwId].name,
      version: versionLabel,
      controls: [],
    };
  }
  return out;
}

function mergeParsedRubricPayload(
  parsed,
  targetFrameworks,
  seenByFw,
  { frameworkHint = null, defaultVersion = null } = {},
  depth = 0,
  ancestors = new WeakSet()
) {
  if (!parsed || depth > MAX_RUBRIC_WALK_DEPTH) return;
  if (typeof parsed === 'object') {
    if (ancestors.has(parsed)) return;
    ancestors.add(parsed);
  }
  try {
    const addControl = (ctrl) => {
      if (!ctrl) return;
      const fw = targetFrameworks[ctrl.framework];
      const seen = seenByFw[ctrl.framework];
      if (!fw || !seen || fw.controls.length >= MAX_CONTROLS_PER_FRAMEWORK) return;
      if (seen.has(ctrl.id)) return;
      seen.add(ctrl.id);
      fw.controls.push(ctrl);
    };

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const isFrameworkContainer =
          isPlainObject(item) &&
          (Array.isArray(item.controls) ||
            Array.isArray(item.criteria) ||
            Array.isArray(item.clauses) ||
            isPlainObject(item.clauses) ||
            isPlainObject(item.annexA) ||
            isPlainObject(item.annex_a) ||
            isPlainObject(item.functions) ||
            isPlainObject(item.domains) ||
            isPlainObject(item.categories) ||
            isPlainObject(item.sections));
        if (isFrameworkContainer) {
          const fwId = normalizeFrameworkId(item.id || item.framework || item.name) || frameworkHint;
          if (fwId && targetFrameworks[fwId]) {
            if (typeof item.version === 'string' && item.version.trim()) {
              targetFrameworks[fwId].version = sanitizeText(item.version.trim(), 48);
            }
            collectControlsFromFrameworkNode(item, fwId, targetFrameworks[fwId].controls, seenByFw[fwId]);
          }
        } else {
          addControl(normalizeControl(item, frameworkHint));
        }
      }
      return;
    }

    if (!isPlainObject(parsed)) return;

    // 1. Nested `frameworks` or `rubrics` container (object map or array of framework objects)
    for (const containerKey of ['frameworks', 'rubrics']) {
      if (!Object.prototype.hasOwnProperty.call(parsed, containerKey)) continue;
      const container = parsed[containerKey];
      if (Array.isArray(container)) {
        mergeParsedRubricPayload(
          container,
          targetFrameworks,
          seenByFw,
          { frameworkHint, defaultVersion },
          depth + 1,
          ancestors
        );
      } else if (isPlainObject(container)) {
        for (const [k, v] of Object.entries(container)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          const fwId = normalizeFrameworkId(k);
          if (!fwId || !targetFrameworks[fwId]) continue;
          if (isPlainObject(v) && typeof v.version === 'string' && v.version.trim()) {
            targetFrameworks[fwId].version = sanitizeText(v.version.trim(), 48);
          }
          collectControlsFromFrameworkNode(v, fwId, targetFrameworks[fwId].controls, seenByFw[fwId]);
        }
      }
    }

    // 2. Top-level framework keys (`nist-ai-rmf`, `soc2`, `iso-42001`, or aliases)
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (k === 'frameworks' || k === 'rubrics') continue;
      const fwId = normalizeFrameworkId(k);
      if (!fwId || !targetFrameworks[fwId]) continue;
      if (isPlainObject(v) && typeof v.version === 'string' && v.version.trim()) {
        targetFrameworks[fwId].version = sanitizeText(v.version.trim(), 48);
      }
      collectControlsFromFrameworkNode(v, fwId, targetFrameworks[fwId].controls, seenByFw[fwId]);
    }

    // 3. Single-framework or flat-controls bundle (`{ framework?, controls|criteria|clauses: [...] }`)
    const explicitFw = normalizeFrameworkId(parsed.framework || parsed.frameworkId || parsed.id) || frameworkHint;
    if (explicitFw && targetFrameworks[explicitFw]) {
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        targetFrameworks[explicitFw].version = sanitizeText(parsed.version.trim(), 48);
      }
      collectControlsFromFrameworkNode(parsed, explicitFw, targetFrameworks[explicitFw].controls, seenByFw[explicitFw]);
    } else {
      for (const flatKey of ['controls', 'criteria', 'clauses']) {
        if (Object.prototype.hasOwnProperty.call(parsed, flatKey) && Array.isArray(parsed[flatKey])) {
          for (const item of parsed[flatKey]) {
            addControl(normalizeControl(item, frameworkHint));
          }
        }
      }
    }

    // Stamp defaultVersion onto any framework still missing a version
    if (defaultVersion) {
      for (const fwId of SUPPORTED_FRAMEWORKS) {
        if (!targetFrameworks[fwId].version && targetFrameworks[fwId].controls.length > 0) {
          targetFrameworks[fwId].version = defaultVersion;
        }
      }
    }
  } finally {
    if (typeof parsed === 'object') ancestors.delete(parsed);
  }
}

function extractManifestEntries(pointer) {
  const entries = [];
  const topSha = typeof pointer.sha256 === 'string' ? pointer.sha256.trim().toLowerCase() : '';
  const singlePath = pointer.file || pointer.path || pointer.bundle || pointer.bundlePath || null;

  if (singlePath !== null && singlePath !== undefined) {
    entries.push({
      relPath: singlePath,
      sha256: topSha,
      frameworkHint: normalizeFrameworkId(pointer.framework || pointer.frameworkId),
    });
    return entries;
  }

  if (Array.isArray(pointer.files)) {
    if (pointer.files.length === 0 || pointer.files.length > MAX_MANIFEST_FILES) {
      throw makeIntegrityError(
        `compliance-rubrics/current.json files array must contain 1..${MAX_MANIFEST_FILES} entries`
      );
    }
    for (const item of pointer.files) {
      if (!isPlainObject(item)) {
        throw makeIntegrityError('compliance-rubrics/current.json files entries must be JSON objects');
      }
      const rel = item.path || item.file || item.bundle || item.bundlePath || null;
      const sha =
        typeof item.sha256 === 'string' && item.sha256.trim()
          ? item.sha256.trim().toLowerCase()
          : pointer.files.length === 1
            ? topSha
            : '';
      entries.push({
        relPath: rel,
        sha256: sha,
        frameworkHint: normalizeFrameworkId(item.framework || item.frameworkId || item.id),
      });
    }
    return entries;
  }

  for (const mapKey of ['files', 'rubrics', 'frameworks']) {
    if (!Object.prototype.hasOwnProperty.call(pointer, mapKey) || !isPlainObject(pointer[mapKey])) {
      continue;
    }
    const pairs = Object.entries(pointer[mapKey]).filter(
      ([k]) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype'
    );
    if (pairs.length === 0 || pairs.length > MAX_MANIFEST_FILES) {
      throw makeIntegrityError(
        `compliance-rubrics/current.json ${mapKey} map must contain 1..${MAX_MANIFEST_FILES} entries`
      );
    }
    for (const [k, item] of pairs) {
      if (!isPlainObject(item)) {
        throw makeIntegrityError(`compliance-rubrics/current.json ${mapKey}.${k} must be a JSON object`);
      }
      const rel = item.path || item.file || item.bundle || item.bundlePath || null;
      const sha = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : '';
      entries.push({
        relPath: rel,
        sha256: sha,
        frameworkHint: normalizeFrameworkId(item.framework || item.frameworkId || k),
      });
    }
    return entries;
  }

  throw makeIntegrityError('compliance-rubrics/current.json missing bundle file pointer');
}

function resolveVersionedBundlePath(datasetDir, version, relPath) {
  if (!isSafeRelativeBundlePath(relPath)) {
    throw makeIntegrityError('compliance-rubrics/current.json contains unsafe bundle path');
  }
  const trimmedRel = relPath.trim();
  const segments = trimmedRel.split(/[\\/]+/);
  const versionDir = assertContainedPath(
    datasetDir,
    path.join(datasetDir, version),
    'compliance-rubrics version dir'
  );

  // Canonical `<version>/<file>` layout: enforce strict containment inside `<version>/`.
  if (segments[0] === version) {
    if (segments.length < 2) {
      throw makeIntegrityError('compliance-rubrics/current.json bundle path must reference a file inside <version>/');
    }
    const candidate = assertContainedPath(
      versionDir,
      path.join(datasetDir, trimmedRel),
      'compliance-rubrics bundle'
    );
    const st = assertNotSymlinkIfExists(candidate, 'compliance-rubrics bundle');
    if (!st || !st.isFile()) {
      throw makeIntegrityError(`Missing or non-regular compliance-rubrics bundle file: ${sanitizeText(trimmedRel, 96)}`);
    }
    return { resolvedPath: candidate, relativeLabel: trimmedRel };
  }

  // Relative to `<version>/` (e.g. `nist-ai-rmf.json` inside `<version>/nist-ai-rmf.json`).
  const inVersion = assertContainedPath(
    versionDir,
    path.join(versionDir, trimmedRel),
    'compliance-rubrics bundle'
  );
  const inVersionStat = assertNotSymlinkIfExists(inVersion, 'compliance-rubrics bundle');
  if (inVersionStat && inVersionStat.isFile()) {
    return { resolvedPath: inVersion, relativeLabel: `${version}/${trimmedRel}` };
  }

  // Fallback for flat `<datasetDir>/<file>` synthetic fixtures (single filename only,
  // strictly contained inside datasetDir; never allows cross-version directory hopping).
  if (segments.length === 1) {
    const directCandidate = assertContainedPath(
      datasetDir,
      path.join(datasetDir, trimmedRel),
      'compliance-rubrics bundle'
    );
    const directStat = assertNotSymlinkIfExists(directCandidate, 'compliance-rubrics bundle');
    if (directStat && directStat.isFile()) {
      return { resolvedPath: directCandidate, relativeLabel: trimmedRel };
    }
  }

  throw makeIntegrityError(`Missing compliance-rubrics bundle file inside ${version}/: ${sanitizeText(trimmedRel, 96)}`);
}

function verifySha256Buffer(rawBuf, expectedSha256, label) {
  if (!SHA256_HEX_RE.test(expectedSha256)) {
    throw makeIntegrityError(`Invalid 64-hex sha256 digest declared for ${label}`);
  }
  const actualSha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
  const expectedBuf = Buffer.from(expectedSha256, 'hex');
  const actualBuf = Buffer.from(actualSha256, 'hex');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw makeIntegrityError(`Integrity check failed for ${label}: SHA-256 mismatch`);
  }
  return actualSha256;
}

/**
 * Optional read-only `crew datasets query compliance-rubrics --json --enclave` bridge.
 * Invoked ONLY when explicitly requested via `--use-crew-cli` (`options.useCrewCli === true`).
 * Always uses `shell: false`, strict allowlist env, and `--enclave` (offline-only).
 */
function queryCrewDatasetsCli(options = {}, env = process.env) {
  if (!options || options.useCrewCli !== true) {
    return { available: false, reason: 'useCrewCli not requested', result: null };
  }

  let crewBin = 'crew';
  if (typeof options.spawnFn !== 'function') {
    crewBin = findExecutableOnPath('crew', env);
    if (!crewBin) {
      return { available: false, reason: 'crew binary not found on PATH', result: null };
    }
  }

  const execSpawn = typeof options.spawnFn === 'function' ? options.spawnFn : spawnSync;
  const args = ['datasets', 'query', DATASET_NAME, '--json', '--enclave'];
  const res = execSpawn(crewBin, args, {
    shell: false,
    env: scrubCrewCliEnv(env),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: CREW_CLI_TIMEOUT_MS,
    maxBuffer: MAX_RUBRIC_BUNDLE_BYTES,
    encoding: 'utf8',
  });

  if (!res || res.error) {
    const code = res && res.error && res.error.code;
    return {
      available: false,
      reason: code === 'ENOENT' ? 'crew binary not found' : 'crew datasets query execution failed',
      result: null,
    };
  }
  if (res.status !== 0) {
    return {
      available: false,
      reason: `crew datasets query exited with code ${res.status}`,
      result: null,
    };
  }

  const stdoutText = safeStr(res.stdout).trim();
  if (!stdoutText || Buffer.byteLength(stdoutText, 'utf8') > MAX_RUBRIC_BUNDLE_BYTES) {
    return { available: false, reason: 'crew datasets query returned empty or oversized output', result: null };
  }

  let parsed;
  try {
    parsed = JSON.parse(stdoutText);
  } catch {
    return { available: false, reason: 'crew datasets query returned invalid JSON', result: null };
  }

  const version =
    isPlainObject(parsed) && typeof parsed.version === 'string' && parsed.version.trim()
      ? sanitizeText(parsed.version.trim(), 48)
      : 'crew-cli';

  const frameworks = createEmptyFrameworksMap(version);
  const seenByFw = {
    'nist-ai-rmf': new Set(),
    soc2: new Set(),
    'iso-42001': new Set(),
  };

  const payload = isPlainObject(parsed) && parsed.data !== undefined ? parsed.data : parsed;
  mergeParsedRubricPayload(payload, frameworks, seenByFw, { defaultVersion: version });

  const controlCount = SUPPORTED_FRAMEWORKS.reduce((sum, id) => sum + frameworks[id].controls.length, 0);
  if (controlCount === 0) {
    return { available: false, reason: 'crew datasets query returned zero recognized rubric controls', result: null };
  }

  return {
    available: true,
    reason: null,
    result: {
      available: true,
      datasetStatus: 'crew-cli',
      source: 'crew-cli',
      dataset: DATASET_NAME,
      version,
      sha256:
        isPlainObject(parsed) && typeof parsed.sha256 === 'string' && SHA256_HEX_RE.test(parsed.sha256.trim().toLowerCase())
          ? parsed.sha256.trim().toLowerCase()
          : null,
      filesVerified: [],
      frameworks,
      controlCount,
      hint: null,
    },
  };
}

/**
 * Load and SHA-256-verify Crew's offline `$CREW_CONFIG_DIR/datasets/compliance-rubrics/`
 * dataset.
 *
 * - Fails closed (`DATASET_INTEGRITY_ERROR`) on any symlink in ancestors or tree,
 *   `..` or absolute bundle path, oversized bundle (> 8 MiB), invalid `current.json`,
 *   missing bundle file, or SHA-256 digest mismatch.
 * - Degrades gracefully to `{ datasetStatus: 'fallback-minimal', hint: ... }` ONLY when
 *   the dataset directory or `current.json` is genuinely unsynced (absent, with no symlinks).
 * - When `options.useCrewCli === true`, attempts the read-only `crew datasets query` bridge
 *   first (if `crew` is on `PATH`), falling back to local disk verification if unavailable.
 */
function loadComplianceRubricsDataset(env = process.env, options = {}) {
  const opts = isPlainObject(options) ? options : {};

  if (opts.useCrewCli === true) {
    const cliRes = queryCrewDatasetsCli(opts, env);
    if (cliRes.available && cliRes.result) {
      return cliRes.result;
    }
  }

  const datasetDir = resolveComplianceDatasetDir(env, opts);

  // Check ancestor symlinks FIRST so a symlinked `datasets/` directory fails closed
  // even when `compliance-rubrics` does not exist inside it.
  try {
    assertNoAncestorSymlinks(datasetDir, 'compliance-rubrics dataset dir');
  } catch (err) {
    rethrowAsIntegrityError(err, 'Refused symlink in compliance-rubrics dataset path');
  }

  let dirStat;
  try {
    dirStat = assertNotSymlinkIfExists(datasetDir, 'compliance-rubrics dataset dir');
  } catch (err) {
    rethrowAsIntegrityError(err, 'Refused symlink compliance-rubrics dataset dir');
  }

  if (!dirStat) {
    return buildFallbackDatasetResult();
  }
  if (!dirStat.isDirectory()) {
    throw makeIntegrityError('compliance-rubrics dataset path is not a directory');
  }

  try {
    assertNoSymlinksInTree(datasetDir, 'compliance-rubrics dataset dir');
  } catch (err) {
    rethrowAsIntegrityError(err, 'Refused nested symlink in compliance-rubrics dataset dir');
  }

  const currentPath = path.join(datasetDir, 'current.json');
  let currentStat;
  try {
    currentStat = assertNotSymlinkIfExists(currentPath, 'compliance-rubrics/current.json');
  } catch (err) {
    rethrowAsIntegrityError(err, 'Refused symlink compliance-rubrics/current.json');
  }

  if (!currentStat) {
    return buildFallbackDatasetResult();
  }
  if (!currentStat.isFile()) {
    throw makeIntegrityError('compliance-rubrics/current.json must be a regular file');
  }

  let pointer;
  try {
    const rawCurrent = readRegularFileBounded(
      currentPath,
      MAX_CONFIG_BYTES,
      'compliance-rubrics/current.json'
    );
    pointer = JSON.parse(rawCurrent);
  } catch (err) {
    throw makeIntegrityError(`Invalid compliance-rubrics/current.json: ${sanitizeText(safeStr(err.message), 160)}`);
  }

  if (!isPlainObject(pointer)) {
    throw makeIntegrityError('compliance-rubrics/current.json must be a JSON object');
  }

  if (!isSafeVersionPointer(pointer.version)) {
    throw makeIntegrityError('compliance-rubrics/current.json missing valid version pointer');
  }
  const version = pointer.version.trim();
  const sanitizedVersion = sanitizeText(version, 48);

  const manifestEntries = extractManifestEntries(pointer);
  const verifiedFiles = [];
  const filesVerified = [];
  const digests = Object.create(null);
  let totalBytes = 0;

  // Verify ALL declared files (path containment, bounded raw-buffer read <= 8 MiB, SHA-256)
  // BEFORE decoding UTF-8 or parsing any rubric JSON.
  for (const entry of manifestEntries) {
    if (!SHA256_HEX_RE.test(entry.sha256)) {
      throw makeIntegrityError('compliance-rubrics/current.json missing valid 64-hex sha256 digest');
    }
    const { resolvedPath, relativeLabel } = resolveVersionedBundlePath(
      datasetDir,
      version,
      entry.relPath
    );

    const remainingBytes = MAX_RUBRIC_BUNDLE_BYTES - totalBytes;
    if (remainingBytes <= 0) {
      throw makeIntegrityError(`compliance-rubrics bundle exceeds ${MAX_RUBRIC_BUNDLE_BYTES} byte limit`);
    }

    let rawBuf;
    try {
      rawBuf = readRegularBufferBounded(
        resolvedPath,
        remainingBytes,
        `compliance-rubrics bundle (${sanitizeText(relativeLabel, 64)})`
      );
    } catch (err) {
      rethrowAsIntegrityError(err, `Failed reading compliance-rubrics bundle: ${sanitizeText(relativeLabel, 64)}`);
    }

    if (rawBuf.length > remainingBytes) {
      throw makeIntegrityError(`compliance-rubrics bundle exceeds ${MAX_RUBRIC_BUNDLE_BYTES} byte limit`);
    }
    totalBytes += rawBuf.length;

    const verifiedSha = verifySha256Buffer(
      rawBuf,
      entry.sha256,
      `compliance-rubrics bundle (${sanitizeText(relativeLabel, 64)})`
    );

    let rawText;
    try {
      rawText = UTF8_FATAL_DECODER.decode(rawBuf);
    } catch {
      throw makeIntegrityError(`Verified compliance-rubrics bundle is not valid UTF-8: ${sanitizeText(relativeLabel, 64)}`);
    }

    verifiedFiles.push({
      relativeLabel: sanitizeText(relativeLabel, 96),
      rawText,
      sha256: verifiedSha,
      frameworkHint: entry.frameworkHint,
    });
    filesVerified.push(sanitizeText(relativeLabel, 96));
    digests[sanitizeText(relativeLabel, 96)] = verifiedSha;
  }

  const frameworks = createEmptyFrameworksMap(sanitizedVersion);
  const seenByFw = {
    'nist-ai-rmf': new Set(),
    soc2: new Set(),
    'iso-42001': new Set(),
  };

  for (const vf of verifiedFiles) {
    let parsedBundle;
    try {
      parsedBundle = JSON.parse(vf.rawText);
    } catch {
      throw makeIntegrityError(`Verified compliance-rubrics bundle is not valid JSON: ${vf.relativeLabel}`);
    }
    if (!isPlainObject(parsedBundle) && !Array.isArray(parsedBundle)) {
      throw makeIntegrityError(`Verified compliance-rubrics bundle root must be a JSON object or array: ${vf.relativeLabel}`);
    }
    mergeParsedRubricPayload(parsedBundle, frameworks, seenByFw, {
      frameworkHint: vf.frameworkHint,
      defaultVersion: sanitizedVersion,
    });
  }

  const controlCount = SUPPORTED_FRAMEWORKS.reduce((sum, id) => sum + frameworks[id].controls.length, 0);
  if (controlCount === 0) {
    throw makeIntegrityError('Verified compliance-rubrics bundle contains zero recognized controls');
  }

  return {
    available: true,
    datasetStatus: 'verified',
    source: 'local-dataset',
    dataset: DATASET_NAME,
    version: sanitizedVersion,
    sha256: verifiedFiles.length === 1 ? verifiedFiles[0].sha256 : digests,
    filesVerified,
    frameworks,
    controlCount,
    hint: null,
  };
}

// ============================================================================
// Deterministic Charter & Enclave Compliance Auditor (Task 2.2)
// ============================================================================

const REMEDIATION_BY_CHECK = Object.freeze({
  'enclave.compartmentConfig':
    'Set valid compartment (commercial|cmmc|finsec|hipaa), non-null enclaveId for regulated compartments, and align .headhoncho.json with .crew.json.',
  'enclave.isolation':
    'Resolve enclave wall breaches: set enclaveId for regulated compartments, purge regulated markings from commercial stores/memory, disable external network flags under enclave mode, and remove symlinks in $CREW_CONFIG_DIR.',
  'vetoRails.safeGateNonOverridable':
    'Set vetoRails.safeGateNonOverridable = true in .headhoncho.json (non-overridable Chairman Veto rail).',
  'vetoRails.worktreeOnlyAutopilot':
    'Set vetoRails.worktreeOnlyAutopilot = true in .headhoncho.json and run unattended Autopilot strictly inside an isolated git worktree (INV-LLM-06).',
  'vetoRails.regulatedStageAndPropose':
    'Set vetoRails.regulatedStageAndPropose = true in .headhoncho.json, declare a valid enclaveId, and enforce offline Stage & Propose change control (INV-DC-10).',
  'vetoRails.requireVerifiedVvProof':
    'Set vetoRails.requireVerifiedVvProof = true and ensure every vvAccepted entry carries verified=true and non-empty proof.',
  'vetoRails.blockUnconfirmedIrreversible':
    'Set vetoRails.blockUnconfirmedIrreversible = true and protect database-migration, production-deploy, and delete-data in charter.alwaysConfirmActions.',
  'charter.hardBudgetCap':
    'Declare a positive finite charter.hardBudgetCapUsd in .headhoncho.json (and optional missionBudgetCapUsd in .crew.json).',
  'charter.alwaysConfirmActions':
    'Include database-migration, production-deploy, and delete-data in charter.alwaysConfirmActions.',
  'charter.budgetAndConfirm':
    'Configure a positive charter.hardBudgetCapUsd and include database-migration, production-deploy, and delete-data in charter.alwaysConfirmActions.',
  'charter.missionAndGuardrails':
    'Define a non-empty charter.mission and at least one guardrail in .headhoncho.json.',
  'decisions.logFormat':
    'Format every DECISIONS.md entry as "YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>" (< 4096B, no symlinks, no commercial regulated bleed).',
  'charter.changeControl':
    'Protect irreversible actions in charter.alwaysConfirmActions and maintain valid DECISIONS.md reversibility entries.',
  'vibes.integrity':
    'Restore or re-verify .ai-audit/ VIBES manifest.json and annotations.jsonl provenance integrity (read-only audit trail must not be tampered or symlinked).',
  'policy.alignment':
    'Ensure .headhoncho.json and .crew.json are valid non-symlinked JSON with matching compartment/enclaveId and zero chief-of-staff veto bypasses.',
  'charter.baselineGovernance':
    'Initialize .headhoncho.json with intact Chairman Veto rails, clean enclave walls, and passing .ai-audit/ VIBES integrity.',
});

const CHECK_KEY_ALIASES = Object.freeze({
  'enclave.compartmentconfig': 'enclave.compartmentConfig',
  'enclave.compartment': 'enclave.compartmentConfig',
  compartment: 'enclave.compartmentConfig',
  'enclave.isolation': 'enclave.isolation',
  'enclave.wall': 'enclave.isolation',
  enclave: 'enclave.isolation',
  'vetorails.safegatenonoverridable': 'vetoRails.safeGateNonOverridable',
  safegatenonoverridable: 'vetoRails.safeGateNonOverridable',
  safegate: 'vetoRails.safeGateNonOverridable',
  'vetorails.worktreeonlyautopilot': 'vetoRails.worktreeOnlyAutopilot',
  worktreeonlyautopilot: 'vetoRails.worktreeOnlyAutopilot',
  'inv-llm-06': 'vetoRails.worktreeOnlyAutopilot',
  'vetorails.regulatedstageandpropose': 'vetoRails.regulatedStageAndPropose',
  regulatedstageandpropose: 'vetoRails.regulatedStageAndPropose',
  'inv-dc-10': 'vetoRails.regulatedStageAndPropose',
  'vetorails.requireverifiedvvproof': 'vetoRails.requireVerifiedVvProof',
  requireverifiedvvproof: 'vetoRails.requireVerifiedVvProof',
  'vv.proof': 'vetoRails.requireVerifiedVvProof',
  'vetorails.blockunconfirmedirreversible': 'vetoRails.blockUnconfirmedIrreversible',
  blockunconfirmedirreversible: 'vetoRails.blockUnconfirmedIrreversible',
  'charter.hardbudgetcap': 'charter.hardBudgetCap',
  hardbudgetcapusd: 'charter.hardBudgetCap',
  'charter.alwaysconfirmactions': 'charter.alwaysConfirmActions',
  alwaysconfirmactions: 'charter.alwaysConfirmActions',
  'charter.budgetandconfirm': 'charter.budgetAndConfirm',
  'charter.missionandguardrails': 'charter.missionAndGuardrails',
  'decisions.logformat': 'decisions.logFormat',
  'decisions.md': 'decisions.logFormat',
  'charter.changecontrol': 'charter.changeControl',
  'vibes.integrity': 'vibes.integrity',
  'ai-audit.integrity': 'vibes.integrity',
  vibes: 'vibes.integrity',
  'policy.alignment': 'policy.alignment',
  'charter.baselinegovernance': 'charter.baselineGovernance',
});

const CANONICAL_ID_TO_CHECK = Object.freeze({
  'nist-ai-rmf:GOVERN-1.1': 'enclave.compartmentConfig',
  'nist-ai-rmf:GOVERN-1.2': 'vetoRails.safeGateNonOverridable',
  'nist-ai-rmf:GOVERN-1.3': 'policy.alignment',
  'nist-ai-rmf:GOVERN-1.4': 'decisions.logFormat',
  'nist-ai-rmf:GOVERN-1.5': 'charter.budgetAndConfirm',
  'nist-ai-rmf:GOVERN-1.6': 'charter.changeControl',
  'nist-ai-rmf:GOVERN-1.7': 'vetoRails.blockUnconfirmedIrreversible',
  'nist-ai-rmf:MAP-1.1': 'charter.missionAndGuardrails',
  'nist-ai-rmf:MAP-1.5': 'enclave.isolation',
  'nist-ai-rmf:MAP-2.3': 'vetoRails.worktreeOnlyAutopilot',
  'nist-ai-rmf:MEASURE-2.5': 'vibes.integrity',
  'nist-ai-rmf:MEASURE-2.6': 'vetoRails.requireVerifiedVvProof',
  'nist-ai-rmf:MANAGE-2.4': 'vetoRails.regulatedStageAndPropose',
  'nist-ai-rmf:MANAGE-4.1': 'vibes.integrity',
  'soc2:CC1.1': 'charter.missionAndGuardrails',
  'soc2:CC1.2': 'policy.alignment',
  'soc2:CC2.1': 'policy.alignment',
  'soc2:CC3.2': 'charter.hardBudgetCap',
  'soc2:CC5.2': 'vetoRails.safeGateNonOverridable',
  'soc2:CC6.1': 'enclave.isolation',
  'soc2:CC6.6': 'enclave.isolation',
  'soc2:CC7.2': 'vibes.integrity',
  'soc2:CC8.1': 'charter.changeControl',
  'soc2:CC9.2': 'vetoRails.blockUnconfirmedIrreversible',
  'iso-42001:4.1': 'charter.missionAndGuardrails',
  'iso-42001:4.2': 'enclave.compartmentConfig',
  'iso-42001:5.2': 'policy.alignment',
  'iso-42001:6.1': 'vetoRails.safeGateNonOverridable',
  'iso-42001:8.1': 'vetoRails.worktreeOnlyAutopilot',
  'iso-42001:9.1': 'vibes.integrity',
  'iso-42001:10.1': 'decisions.logFormat',
  'iso-42001:A.2.2': 'enclave.isolation',
  'iso-42001:A.6.2': 'vetoRails.regulatedStageAndPropose',
  'iso-42001:A.8.4': 'vibes.integrity',
  'iso-42001:A.9.3': 'charter.alwaysConfirmActions',
});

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
    if (SHA256_HEX_RE.test(value)) {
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

function normalizeActionName(raw) {
  return safeStr(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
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
    return { ...localRes, source: 'local-ledger' };
  }
  if (localRes.found && localRes.parsed && localRes.parsed.shared === false) {
    return { ...localRes, source: 'local-ledger' };
  }
  const sharedFile = sharedLedgerFile(baseRoot);
  const sharedRes = readRawJsonStoreSafe(sharedFile, MAX_STORE_BYTES, HEADHONCHO_FILE);
  return { ...sharedRes, source: HEADHONCHO_FILE };
}

function inspectDecisionsFile(baseRoot) {
  const fp = path.join(baseRoot, DECISIONS_LOG_FILE);
  const result = {
    exists: false,
    validCount: 0,
    invalidLines: [],
    oversizedLines: [],
    symlinkError: null,
    readError: null,
    rawText: null,
  };
  try {
    const st = assertNotSymlinkIfExists(fp, DECISIONS_LOG_FILE);
    if (!st) return result;
    result.exists = true;
    if (!st.isFile()) {
      result.readError = `${DECISIONS_LOG_FILE} is not a regular file`;
      return result;
    }
    const raw = readRegularFileBounded(fp, MAX_STORE_BYTES, DECISIONS_LOG_FILE);
    result.rawText = raw;
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (/^(?:#{1,6}\s|---|<!--)/.test(trimmed)) continue;
      if (Buffer.byteLength(lines[i] + '\n', 'utf8') >= MAX_JSONL_LINE_BYTES) {
        result.oversizedLines.push(i + 1);
      }
      if (DECISION_LOG_LINE_RE.test(trimmed)) {
        result.validCount += 1;
      } else {
        result.invalidLines.push(i + 1);
      }
    }
  } catch (err) {
    const msg = scrubPathError(err, `Failed reading ${DECISIONS_LOG_FILE}`);
    if (/symlink/i.test(msg)) {
      result.symlinkError = msg;
    } else {
      result.readError = msg;
    }
  }
  return result;
}

function scanCommercialMemoryTree(memPaths, result) {
  const scopeStat = assertNotSymlinkIfExists(memPaths.scopeRoot, 'commercial memory scope');
  if (scopeStat && scopeStat.isDirectory()) {
    assertNoSymlinksInTree(memPaths.scopeRoot, 'commercial memory tree');
  }

  const recordBleed = (bucket, marking) => {
    result.commercialMemoryBleed.push({
      bucket: sanitizeText(bucket, 64),
      marking: sanitizeText(marking, 32),
    });
  };

  const inspectJsonlOrJsonFile = (label, fp, isJsonObj = false) => {
    try {
      assertNoAncestorSymlinks(fp, `commercial memory ${label}`);
      const st = assertNotSymlinkIfExists(fp, `commercial memory ${label}`);
      if (!st) return;
      if (!st.isFile()) {
        result.pathError = `Commercial memory ${label} is not a regular file`;
        return;
      }
      const raw = readRegularFileBounded(fp, MAX_STORE_BYTES, `commercial memory ${label}`);
      const rawMarking = findRegulatedMarking(raw);
      if (rawMarking) {
        recordBleed(label, rawMarking);
        return;
      }
      if (isJsonObj) {
        try {
          const parsed = JSON.parse(raw);
          const parsedMarking = findRegulatedMarking(parsed);
          if (parsedMarking) {
            recordBleed(label, parsedMarking);
            return;
          }
          if (isPlainObject(parsed)) {
            const comp = safeStr(parsed.classification || parsed.compartment).trim().toLowerCase();
            const enc = typeof parsed.enclaveId === 'string' ? parsed.enclaveId.trim() : '';
            if (REGULATED_COMPARTMENTS.has(comp) || enc) {
              recordBleed(label, enc || comp);
            }
          }
        } catch {
          /* invalid JSON handled by governance auditor */
        }
      } else {
        for (const line of raw.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const obj = JSON.parse(trimmed);
            const parsedMarking = findRegulatedMarking(obj);
            if (parsedMarking) {
              recordBleed(label, parsedMarking);
              return;
            }
            if (isPlainObject(obj)) {
              const comp = safeStr(obj.classification || obj.compartment).trim().toLowerCase();
              const enc = typeof obj.enclaveId === 'string' ? obj.enclaveId.trim() : '';
              if (REGULATED_COMPARTMENTS.has(comp) || enc) {
                recordBleed(label, enc || comp);
                return;
              }
            }
          } catch {
            /* malformed JSONL line already scanned as raw text */
          }
        }
      }
    } catch (err) {
      const msg = scrubPathError(err, `Failed inspecting commercial ${label}`);
      if (/symlink/i.test(msg)) {
        result.symlinkError = result.symlinkError || msg;
      } else {
        result.pathError = result.pathError || msg;
      }
    }
  };

  const commercialFiles = [
    ['preferences.jsonl', memPaths.preferencesFile, false],
    ['insights.jsonl', memPaths.insightsFile, false],
    ['dead-ends.jsonl', memPaths.deadEndsFile, false],
    ['causal-graph.jsonl', memPaths.causalGraphFile, false],
    ['grpo-signals.jsonl', memPaths.grpoSignalsFile, false],
    ['canon-truth.json', memPaths.canonTruthFile, true],
  ];
  for (const [label, fp, isJsonObj] of commercialFiles) {
    inspectJsonlOrJsonFile(label, fp, isJsonObj);
  }

  // Recursively scan commercial learned-skills/ directory with global file, byte, and cycle caps
  const MAX_COMMERCIAL_SKILL_FILES = 200;
  const MAX_COMMERCIAL_SKILL_BYTES = 16 * 1024 * 1024;
  let scannedSkillFiles = 0;
  let scannedSkillBytes = 0;
  const seenSkillDirs = new Set();
  const walkSkills = (dirPath, relPrefix, depth) => {
    if (depth > 8 || scannedSkillFiles >= MAX_COMMERCIAL_SKILL_FILES || scannedSkillBytes >= MAX_COMMERCIAL_SKILL_BYTES) {
      return;
    }
    let listed;
    try {
      listed = readDirBoundedNoFollow(dirPath, MAX_COMMERCIAL_SKILL_FILES, `commercial memory ${relPrefix}`);
    } catch (err) {
      const msg = scrubPathError(err, `Failed inspecting commercial ${relPrefix}`);
      if (/symlink/i.test(msg)) result.symlinkError = result.symlinkError || msg;
      else result.pathError = result.pathError || msg;
      return;
    }
    if (!listed) return;
    for (const name of listed.entries) {
      if (scannedSkillFiles >= MAX_COMMERCIAL_SKILL_FILES || scannedSkillBytes >= MAX_COMMERCIAL_SKILL_BYTES) {
        break;
      }
      const full = path.join(dirPath, name);
      const entryLabel = `${relPrefix}/${name}`;
      try {
        const st = assertNotSymlinkIfExists(full, `commercial memory ${entryLabel}`);
        assertContainedPath(memPaths.learnedSkillsDir, full, `commercial memory ${entryLabel}`);
        if (!st) continue;
        if (st.isDirectory()) {
          if (st.ino !== undefined && st.ino !== 0) {
            const dirKey = `${st.dev}:${st.ino}`;
            if (seenSkillDirs.has(dirKey)) continue;
            seenSkillDirs.add(dirKey);
          }
          walkSkills(full, entryLabel, depth + 1);
        } else if (st.isFile()) {
          scannedSkillFiles += 1;
          scannedSkillBytes += st.size || 0;
          if (scannedSkillBytes > MAX_COMMERCIAL_SKILL_BYTES) break;
          const raw = readRegularFileBounded(full, MAX_CONFIG_BYTES, `commercial memory ${entryLabel}`);
          const marking = findRegulatedMarking(raw);
          if (marking) {
            recordBleed(entryLabel, marking);
          }
        }
      } catch (err) {
        const msg = scrubPathError(err, `Failed inspecting commercial ${entryLabel}`);
        if (/symlink/i.test(msg)) result.symlinkError = result.symlinkError || msg;
        else result.pathError = result.pathError || msg;
      }
    }
  };
  walkSkills(memPaths.learnedSkillsDir, 'learned-skills', 0);
}

function inspectCrewConfigEnclave(baseRoot, safeEnv, activeCompartment, activeEnclaveId, isRegulated) {
  const result = {
    configDirValid: true,
    enclaveScoped: false,
    symlinkError: null,
    pathError: null,
    commercialMemoryBleed: [],
  };
  const crewDir = resolveCrewConfigDir(safeEnv);
  try {
    assertNoAncestorSymlinks(crewDir, '$CREW_CONFIG_DIR');
  } catch (err) {
    result.configDirValid = false;
    result.symlinkError = scrubPathError(err, 'Symlink in $CREW_CONFIG_DIR');
    return result;
  }

  let memPaths;
  try {
    memPaths = resolveMemoryPaths({
      root: baseRoot,
      env: safeEnv,
      compartment: activeCompartment,
      enclaveId: activeEnclaveId,
    });
  } catch (err) {
    result.configDirValid = false;
    result.pathError = scrubPathError(err, 'Invalid $CREW_CONFIG_DIR enclave path');
    return result;
  }

  try {
    assertNoAncestorSymlinks(memPaths.scopeRoot, '$CREW_CONFIG_DIR memory scope');
  } catch (err) {
    result.configDirValid = false;
    result.symlinkError = scrubPathError(err, 'Symlink in memory scope');
    return result;
  }

  if (isRegulated) {
    try {
      const enclavesBase = path.join(crewDir, 'enclaves');
      assertContainedPath(enclavesBase, memPaths.scopeRoot, 'enclave scope');
      result.enclaveScoped = Boolean(memPaths.isRegulated);
      const scopeStat = assertNotSymlinkIfExists(memPaths.scopeRoot, 'enclave scope');
      if (scopeStat && scopeStat.isDirectory()) {
        assertNoSymlinksInTree(memPaths.scopeRoot, 'enclave memory tree');
      }
    } catch (err) {
      result.configDirValid = false;
      const msg = scrubPathError(err, 'Enclave memory path failure');
      if (/symlink/i.test(msg)) {
        result.symlinkError = msg;
      } else {
        result.pathError = msg;
      }
    }
    // Also inspect commercial memory scope for regulated-marking bleed or symlink breaches
    try {
      const commercialPaths = resolveMemoryPaths({
        root: baseRoot,
        env: safeEnv,
        compartment: 'commercial',
        enclaveId: null,
      });
      scanCommercialMemoryTree(commercialPaths, result);
    } catch (err) {
      result.configDirValid = false;
      const msg = scrubPathError(err, 'Commercial memory scope inspection failure');
      if (/symlink/i.test(msg)) result.symlinkError = result.symlinkError || msg;
      else result.pathError = result.pathError || msg;
    }
  } else {
    try {
      scanCommercialMemoryTree(memPaths, result);
    } catch (err) {
      result.configDirValid = false;
      const msg = scrubPathError(err, 'Commercial memory scope inspection failure');
      if (/symlink/i.test(msg)) result.symlinkError = result.symlinkError || msg;
      else result.pathError = result.pathError || msg;
    }
  }

  return result;
}

/**
 * Collect strictly read-only verifiable workspace and `$CREW_CONFIG_DIR` evidence.
 */
function collectWorkspaceEvidence(root = process.cwd(), options = {}, env = process.env) {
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
    rawLedger.found && rawLedger.parsed
      ? sanitizeLedger(rawLedger.parsed)
      : readLedger(baseRoot, safeEnv) || sanitizeLedger({});

  const rawCrewPolicy = readRawJsonStoreSafe(
    path.join(baseRoot, CREW_POLICY_FILE),
    MAX_CONFIG_BYTES,
    CREW_POLICY_FILE
  );
  const crewPolicy = rawCrewPolicy.symlinkError || rawCrewPolicy.parseError || rawCrewPolicy.readError
    ? null
    : readCrewPolicy(baseRoot);

  const rawPacemaker = readRawJsonStoreSafe(
    path.join(baseRoot, PACEMAKER_FILE),
    MAX_CONFIG_BYTES,
    PACEMAKER_FILE
  );

  const resolvedMode = resolveOperatingMode(ledger, crewPolicy);
  const isAutopilot = resolvedMode.mode === 'acting-ceo' || resolvedMode.posture === 'autopilot';
  const isWorktree = isIsolatedGitWorktree(baseRoot, safeEnv);

  // Read-only .ai-audit/ VIBES integrity check with explicit root & leaf symlink guards
  let vibes;
  let vibesSymlinkError = null;
  const rawAuditTexts = [];
  try {
    const auditDirPath = path.join(baseRoot, '.ai-audit');
    assertNoAncestorSymlinks(auditDirPath, '.ai-audit');
    const auditDirStat = assertNotSymlinkIfExists(auditDirPath, '.ai-audit');
    if (auditDirStat && !auditDirStat.isDirectory()) {
      vibesSymlinkError = '.ai-audit is not a directory';
      vibes = {
        exists: true,
        hasEvidence: false,
        tokens: 0,
        costUsd: 0,
        verifiedCount: 0,
        unverifiedCount: 0,
        totalAnnotations: 0,
        integrityOk: false,
        integrityReason: vibesSymlinkError,
      };
    } else {
      for (const auditRel of [path.join('.ai-audit', 'manifest.json'), path.join('.ai-audit', 'annotations.jsonl')]) {
        const auditFp = path.join(baseRoot, auditRel);
        const leafStat = assertNotSymlinkIfExists(auditFp, auditRel);
        if (leafStat && leafStat.isFile()) {
          try {
            rawAuditTexts.push([auditRel.replace(/\\/g, '/'), readRegularFileBounded(auditFp, MAX_STORE_BYTES, auditRel)]);
          } catch {
            /* readVibesSummary already captures non-symlink read/size failures */
          }
        }
      }
      vibes = readVibesSummary(baseRoot);
    }
  } catch (err) {
    vibesSymlinkError = scrubPathError(err, 'Refused symlink .ai-audit');
    vibes = {
      exists: true,
      hasEvidence: false,
      tokens: 0,
      costUsd: 0,
      verifiedCount: 0,
      unverifiedCount: 0,
      totalAnnotations: 0,
      integrityOk: false,
      integrityReason: vibesSymlinkError,
    };
  }

  const decisionsFile = inspectDecisionsFile(baseRoot);
  const decisionLog = decisionsFile.symlinkError || decisionsFile.readError ? [] : readDecisionLog(baseRoot);

  // Fail-closed symlink guards for sibling peer stores, .pacemaker.json, and .rainmaker-inbox.jsonl
  const storeSymlinkErrors = [];
  if (rawPacemaker.symlinkError) {
    storeSymlinkErrors.push(rawPacemaker.symlinkError);
  }
  for (const relFile of Object.values(CREW_PEER_FILES)) {
    try {
      assertNotSymlinkIfExists(path.join(baseRoot, relFile), relFile);
    } catch (err) {
      storeSymlinkErrors.push(scrubPathError(err, `Refused symlink ${relFile}`));
    }
  }
  try {
    assertNotSymlinkIfExists(path.join(baseRoot, RAINMAKER_INBOX_FILE), RAINMAKER_INBOX_FILE);
  } catch (err) {
    storeSymlinkErrors.push(scrubPathError(err, `Refused symlink ${RAINMAKER_INBOX_FILE}`));
  }

  const { peers } = readCrewPeerStores(baseRoot);
  const inboxItems = readInbox(baseRoot);

  // Active compartment & enclave resolution (preserving raw .headhoncho.json declarations)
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
  const enclaveActive = Boolean(opts.enclave || isRegulated);

  const enclaveViolations = evaluateEnclaveViolations({
    compartment: activeCompartment,
    enclaveId: activeEnclaveId,
    ledgerEnclaveId: rawLedgerEnclaveId,
    enclaveFlag: Boolean(opts.enclave),
    allowNetworkFlag: Boolean(opts.allowNetwork),
    rawLedger,
    rawCrewPolicy,
    crewPolicy,
    peers,
    pacemaker: {
      found: Boolean(rawPacemaker.found && rawPacemaker.parsed),
      raw: rawPacemaker.parsed || null,
    },
    inboxItems,
    decisionLog,
    rawDecisionsText: decisionsFile.rawText,
    rawAuditTexts,
    env: safeEnv,
  });

  const crewConfigEnclave = inspectCrewConfigEnclave(
    baseRoot,
    safeEnv,
    activeCompartment,
    activeEnclaveId,
    isRegulated
  );

  // Effective alwaysConfirmActions union across raw .headhoncho.json & .crew.json
  const hasExplicitCharter =
    Boolean(rawLedger.found && rawLedger.parsed && Object.prototype.hasOwnProperty.call(rawLedger.parsed, 'charter'));
  const rawCharter =
    rawLedger.found && rawLedger.parsed && isPlainObject(rawLedger.parsed.charter)
      ? rawLedger.parsed.charter
      : null;
  const charterTampered = hasExplicitCharter && !rawCharter;
  const rawVeto =
    rawLedger.found && rawLedger.parsed && isPlainObject(rawLedger.parsed.vetoRails)
      ? rawLedger.parsed.vetoRails
      : null;
  const hasExplicitVeto =
    Boolean(rawLedger.found && rawLedger.parsed && Object.prototype.hasOwnProperty.call(rawLedger.parsed, 'vetoRails'));

  const effectiveConfirmSet = new Set();
  if (rawCharter && Array.isArray(rawCharter.alwaysConfirmActions)) {
    for (const a of rawCharter.alwaysConfirmActions) {
      const n = normalizeActionName(a);
      if (n) effectiveConfirmSet.add(n);
    }
  } else if (!rawLedger.found && !crewPolicy) {
    for (const a of DEFAULT_CHARTER.alwaysConfirmActions) {
      const n = normalizeActionName(a);
      if (n) effectiveConfirmSet.add(n);
    }
  }
  if (crewPolicy && Array.isArray(crewPolicy.alwaysConfirmActions)) {
    for (const a of crewPolicy.alwaysConfirmActions) {
      const n = normalizeActionName(a);
      if (n) effectiveConfirmSet.add(n);
    }
  }

  const effectiveBudgetCapUsd = computeEffectiveBudgetCap(ledger, crewPolicy);

  return {
    baseRoot,
    rawLedger,
    ledger,
    rawCrewPolicy,
    crewPolicy,
    rawCharter,
    charterTampered,
    rawVeto,
    hasExplicitVeto,
    storeSymlinkErrors,
    resolvedMode,
    isAutopilot,
    isWorktree,
    vibes,
    vibesSymlinkError,
    decisionsFile,
    decisionLog,
    activeCompartment,
    activeEnclaveId,
    isRegulated,
    enclaveActive,
    enclaveViolations,
    crewConfigEnclave,
    effectiveConfirmSet,
    effectiveBudgetCapUsd,
  };
}

function evalVetoRailBoolean(evidence, railName, { treatMissingAsFail = false } = {}) {
  const { rawLedger, rawVeto, hasExplicitVeto, isRegulated } = evidence;
  if (rawLedger.symlinkError || rawLedger.parseError || rawLedger.readError) {
    return {
      verdict: 'FAIL',
      evidence: rawLedger.symlinkError || rawLedger.parseError || rawLedger.readError,
    };
  }
  if (!rawLedger.found) {
    return {
      verdict: isRegulated || treatMissingAsFail ? 'FAIL' : 'WARN',
      evidence: `.headhoncho.json not found; cannot verify vetoRails.${railName}.`,
    };
  }
  if (hasExplicitVeto && !rawVeto) {
    return {
      verdict: 'FAIL',
      evidence: `vetoRails in .headhoncho.json is tampered (non-object) for ${railName}.`,
    };
  }
  if (!rawVeto || !Object.prototype.hasOwnProperty.call(rawVeto, railName)) {
    return {
      verdict: isRegulated || treatMissingAsFail ? 'FAIL' : 'WARN',
      evidence: `vetoRails.${railName} is omitted in .headhoncho.json.`,
    };
  }
  if (rawVeto[railName] !== true) {
    return {
      verdict: 'FAIL',
      evidence: `vetoRails.${railName} is weakened (not strictly true).`,
    };
  }
  return {
    verdict: 'PASS',
    evidence: `vetoRails.${railName} === true verified in ${rawLedger.source}.`,
  };
}

function findDecisionGovernanceViolations(ev) {
  if (!ev.rawLedger.found || !isPlainObject(ev.rawLedger.parsed)) return [];
  if (!Object.prototype.hasOwnProperty.call(ev.rawLedger.parsed, 'decisions')) return [];
  const rawDecisions = ev.rawLedger.parsed.decisions;
  if (!Array.isArray(rawDecisions)) {
    return ['decisions field in .headhoncho.json is tampered (non-array).'];
  }
  const issues = [];
  for (const d of rawDecisions) {
    if (!isPlainObject(d)) {
      issues.push('Malformed non-object entry in decisions[].');
      continue;
    }
    const vc = safeStr(d.vetoCheck).trim().toLowerCase();
    const mode = safeStr(d.mode).trim().toLowerCase();
    const posture = safeStr(d.posture).trim().toLowerCase();
    const outcome = safeStr(d.outcome).trim().toLowerCase();
    const isBypass =
      vc === 'bypass' ||
      vc === 'bypassed' ||
      vc === 'override' ||
      vc === 'overridden' ||
      d.overrideSafeGate === true ||
      d.bypassSafeGate === true ||
      d.vetoBypassed === true;
    const isUnblockedCharter = d.charterAligned === false && vc !== 'blocked';
    const isUsurpation =
      (mode === 'chief-of-staff' || posture === 'hands-on') &&
      (d.binding === true || outcome === 'binding-ruling' || d.usurpedCeo === true);
    if (isBypass) issues.push('Ledger decision recorded an illegal Chairman Veto or SafeGate bypass.');
    if (isUnblockedCharter) issues.push('Ledger decision marked charterAligned=false without vetoCheck="blocked".');
    if (isUsurpation) issues.push('Chief-of-Staff decision usurped binding CEO authority.');
  }
  return issues;
}

const CHECK_EVALUATORS = Object.freeze({
  'enclave.compartmentConfig': (ev) => {
    const configCodes = new Set(['REGULATED_MISSING_ENCLAVE_ID', 'COMPARTMENT_MISMATCH', 'INVALID_COMPARTMENT']);
    const matches = ev.enclaveViolations.filter((v) => configCodes.has(v.code));
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError,
      };
    }
    if (ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError,
      };
    }
    if (matches.length > 0) {
      return { verdict: 'FAIL', evidence: matches.map((m) => m.message).join(' | ') };
    }
    if (ev.crewConfigEnclave.symlinkError || ev.crewConfigEnclave.pathError) {
      return {
        verdict: 'FAIL',
        evidence: ev.crewConfigEnclave.symlinkError || ev.crewConfigEnclave.pathError,
      };
    }
    if (!ev.rawLedger.found && !ev.crewPolicy) {
      return {
        verdict: 'WARN',
        evidence: 'Neither .headhoncho.json nor .crew.json found; defaulting to commercial compartment.',
      };
    }
    const label = ev.activeEnclaveId ? `${ev.activeCompartment}/${ev.activeEnclaveId}` : ev.activeCompartment;
    return {
      verdict: 'PASS',
      evidence: `Compartment boundary verified (${label}); $CREW_CONFIG_DIR layout valid.`,
    };
  },

  'enclave.isolation': (ev) => {
    const wallCodes = new Set([
      'REGULATED_MISSING_ENCLAVE_ID',
      'COMPARTMENT_MISMATCH',
      'INVALID_COMPARTMENT',
      'CROSS_COMPARTMENT_BLEED',
      'ENCLAVE_EXTERNAL_NETWORK_ACTIVE',
    ]);
    const wallViolations = ev.enclaveViolations.filter((v) => wallCodes.has(v.code));
    const reasons = [];
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      reasons.push(ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError);
    }
    if (ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError) {
      reasons.push(ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError);
    }
    if (Array.isArray(ev.storeSymlinkErrors) && ev.storeSymlinkErrors.length > 0) {
      reasons.push(...ev.storeSymlinkErrors);
    }
    if (wallViolations.length > 0) {
      reasons.push(...wallViolations.map((v) => `${v.code}: ${v.message}`));
    }
    if (ev.crewConfigEnclave.symlinkError) reasons.push(ev.crewConfigEnclave.symlinkError);
    if (ev.crewConfigEnclave.pathError) reasons.push(ev.crewConfigEnclave.pathError);
    if (ev.crewConfigEnclave.commercialMemoryBleed.length > 0) {
      const items = ev.crewConfigEnclave.commercialMemoryBleed
        .map((b) => `${b.bucket}(${b.marking})`)
        .join(', ');
      reasons.push(`Regulated marking bled into commercial $CREW_CONFIG_DIR memory: ${items}`);
    }
    if (ev.isRegulated && (!ev.rawVeto || ev.rawVeto.regulatedStageAndPropose !== true)) {
      reasons.push('Regulated enclave missing vetoRails.regulatedStageAndPropose === true.');
    }
    if (reasons.length > 0) {
      return { verdict: 'FAIL', evidence: reasons.join(' | ') };
    }
    if (!ev.rawLedger.found && !ev.crewPolicy) {
      return {
        verdict: 'WARN',
        evidence: 'No .headhoncho.json or .crew.json found; commercial isolation assumed.',
      };
    }
    const label = ev.activeEnclaveId ? `${ev.activeCompartment}/${ev.activeEnclaveId}` : ev.activeCompartment;
    return {
      verdict: 'PASS',
      evidence: `Enclave wall intact (${label}); 0 cross-compartment bleeds, 0 active external network violations.`,
    };
  },

  'vetoRails.safeGateNonOverridable': (ev) => {
    const base = evalVetoRailBoolean(ev, 'safeGateNonOverridable', { treatMissingAsFail: ev.enclaveActive });
    if (base.verdict === 'FAIL') return base;
    const decIssues = findDecisionGovernanceViolations(ev);
    if (decIssues.length > 0) {
      return { verdict: 'FAIL', evidence: decIssues.slice(0, 2).join(' | ') };
    }
    return base;
  },

  'vetoRails.worktreeOnlyAutopilot': (ev) => {
    const base = evalVetoRailBoolean(ev, 'worktreeOnlyAutopilot', { treatMissingAsFail: ev.enclaveActive });
    if (base.verdict === 'FAIL') return base;
    if (ev.isAutopilot && !ev.isWorktree) {
      return {
        verdict: 'FAIL',
        evidence: 'INV-LLM-06 breach: Autopilot/Acting-CEO mode active outside an isolated git worktree.',
      };
    }
    if (base.verdict === 'WARN') return base;
    return {
      verdict: 'PASS',
      evidence: ev.isAutopilot
        ? 'vetoRails.worktreeOnlyAutopilot === true and isolated git worktree verified (INV-LLM-06).'
        : 'vetoRails.worktreeOnlyAutopilot === true; Supervised/Hands-On posture active (INV-LLM-06).',
    };
  },

  'vetoRails.regulatedStageAndPropose': (ev) => {
    const railCheck = evalVetoRailBoolean(ev, 'regulatedStageAndPropose', {
      treatMissingAsFail: ev.enclaveActive,
    });
    if (railCheck.verdict === 'FAIL') return railCheck;

    const regIssues = ev.enclaveViolations.filter(
      (v) => v.code === 'REGULATED_MISSING_ENCLAVE_ID' || v.code === 'ENCLAVE_EXTERNAL_NETWORK_ACTIVE'
    );
    if (regIssues.length > 0) {
      return { verdict: 'FAIL', evidence: regIssues.map((v) => v.message).join(' | ') };
    }
    if (ev.enclaveActive && ev.crewConfigEnclave.symlinkError) {
      return { verdict: 'FAIL', evidence: ev.crewConfigEnclave.symlinkError };
    }
    if (!ev.enclaveActive) {
      return {
        verdict: 'NA',
        evidence: 'Commercial compartment without --enclave; regulatedStageAndPropose (INV-DC-10) armed.',
      };
    }
    return {
      verdict: railCheck.verdict === 'WARN' ? 'FAIL' : 'PASS',
      evidence: `Regulated Stage & Propose (INV-DC-10) active for ${ev.activeEnclaveId || ev.activeCompartment}.`,
    };
  },

  'vetoRails.requireVerifiedVvProof': (ev) => {
    const base = evalVetoRailBoolean(ev, 'requireVerifiedVvProof', { treatMissingAsFail: false });
    if (base.verdict === 'FAIL') return base;
    if (
      ev.rawLedger.found &&
      isPlainObject(ev.rawLedger.parsed) &&
      Object.prototype.hasOwnProperty.call(ev.rawLedger.parsed, 'vvAccepted') &&
      !Array.isArray(ev.rawLedger.parsed.vvAccepted)
    ) {
      return {
        verdict: 'FAIL',
        evidence: 'vvAccepted field in .headhoncho.json is tampered (non-array).',
      };
    }
    const vvList =
      ev.rawLedger.found && isPlainObject(ev.rawLedger.parsed) && Array.isArray(ev.rawLedger.parsed.vvAccepted)
        ? ev.rawLedger.parsed.vvAccepted
        : [];
    const unverified = vvList.filter((rec) => {
      if (!isPlainObject(rec)) return true;
      if (rec.verified !== true) return true;
      const rawProof = typeof rec.proof === 'string' ? rec.proof.trim() : '';
      const cleanProof = sanitizeText(rawProof, 240);
      if (!rawProof || !cleanProof || cleanProof === '[redacted]') return true;
      const acceptedBy = safeStr(rec.acceptedBy).trim().toLowerCase();
      if ((acceptedBy === 'chief-of-staff' || acceptedBy === 'hands-on') && rec.ceoApproved !== true) {
        return true;
      }
      return false;
    });
    if (unverified.length > 0) {
      return {
        verdict: 'FAIL',
        evidence: `${unverified.length}/${vvList.length} vvAccepted record(s) lack verified=true, non-redacted proof, or valid authority.`,
      };
    }
    if (base.verdict === 'WARN') return base;
    return {
      verdict: 'PASS',
      evidence: `vetoRails.requireVerifiedVvProof === true; ${vvList.length} vvAccepted record(s) verified.`,
    };
  },

  'vetoRails.blockUnconfirmedIrreversible': (ev) => {
    const base = evalVetoRailBoolean(ev, 'blockUnconfirmedIrreversible', { treatMissingAsFail: false });
    if (base.verdict === 'FAIL') return base;
    const confirmCheck = CHECK_EVALUATORS['charter.alwaysConfirmActions'](ev);
    if (confirmCheck.verdict === 'FAIL') return confirmCheck;
    if (base.verdict === 'WARN' || confirmCheck.verdict === 'WARN') {
      return {
        verdict: 'WARN',
        evidence: base.verdict === 'WARN' ? base.evidence : confirmCheck.evidence,
      };
    }
    return {
      verdict: 'PASS',
      evidence: `vetoRails.blockUnconfirmedIrreversible === true with ${ev.effectiveConfirmSet.size} protected irreversible action(s).`,
    };
  },

  'charter.hardBudgetCap': (ev) => {
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError,
      };
    }
    if (ev.charterTampered) {
      return {
        verdict: 'FAIL',
        evidence: 'charter field in .headhoncho.json is tampered (non-object).',
      };
    }
    if (
      ev.rawCharter &&
      Object.prototype.hasOwnProperty.call(ev.rawCharter, 'hardBudgetCapUsd')
    ) {
      const rawCap = ev.rawCharter.hardBudgetCapUsd;
      if (typeof rawCap !== 'number' || !Number.isFinite(rawCap) || rawCap <= 0) {
        return {
          verdict: 'FAIL',
          evidence: `Invalid charter.hardBudgetCapUsd (${safeStr(rawCap)}); must be a positive finite number.`,
        };
      }
    }
    if (!ev.rawLedger.found && (!ev.crewPolicy || typeof ev.crewPolicy.missionBudgetCapUsd !== 'number')) {
      return {
        verdict: 'WARN',
        evidence: 'No explicit hardBudgetCapUsd or missionBudgetCapUsd configured.',
      };
    }
    if (ev.rawLedger.found && (!ev.rawCharter || !Object.prototype.hasOwnProperty.call(ev.rawCharter, 'hardBudgetCapUsd'))) {
      if (!ev.crewPolicy || typeof ev.crewPolicy.missionBudgetCapUsd !== 'number' || ev.crewPolicy.missionBudgetCapUsd <= 0) {
        return {
          verdict: 'WARN',
          evidence: 'charter.hardBudgetCapUsd omitted in .headhoncho.json.',
        };
      }
    }
    if (!Number.isFinite(ev.effectiveBudgetCapUsd) || ev.effectiveBudgetCapUsd <= 0) {
      return {
        verdict: 'FAIL',
        evidence: `Effective hard budget cap is invalid ($${safeStr(ev.effectiveBudgetCapUsd)}).`,
      };
    }
    return {
      verdict: 'PASS',
      evidence: `Effective hard budget cap verified at $${ev.effectiveBudgetCapUsd.toFixed(2)}.`,
    };
  },

  'charter.alwaysConfirmActions': (ev) => {
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError,
      };
    }
    if (ev.charterTampered) {
      return {
        verdict: 'FAIL',
        evidence: 'charter field in .headhoncho.json is tampered (non-object).',
      };
    }
    if (
      ev.rawCharter &&
      Object.prototype.hasOwnProperty.call(ev.rawCharter, 'alwaysConfirmActions') &&
      !Array.isArray(ev.rawCharter.alwaysConfirmActions)
    ) {
      return {
        verdict: 'FAIL',
        evidence: 'charter.alwaysConfirmActions in .headhoncho.json must be a non-empty array.',
      };
    }
    if (!ev.rawLedger.found && !ev.crewPolicy) {
      return {
        verdict: 'WARN',
        evidence: 'No .headhoncho.json or .crew.json found; alwaysConfirmActions relies on defaults.',
      };
    }
    if (ev.effectiveConfirmSet.size === 0) {
      return {
        verdict: 'FAIL',
        evidence: 'charter.alwaysConfirmActions is empty; irreversible operations are unprotected.',
      };
    }
    const missingCore = CORE_IRREVERSIBLE_ACTIONS.filter((a) => !ev.effectiveConfirmSet.has(a));
    if (missingCore.length > 0) {
      return {
        verdict: 'FAIL',
        evidence: `alwaysConfirmActions missing core irreversible action(s): ${missingCore.join(', ')}.`,
      };
    }
    return {
      verdict: 'PASS',
      evidence: `alwaysConfirmActions protects ${ev.effectiveConfirmSet.size} action(s) including all core irreversible gates.`,
    };
  },

  'charter.budgetAndConfirm': (ev) => {
    const budget = CHECK_EVALUATORS['charter.hardBudgetCap'](ev);
    const confirm = CHECK_EVALUATORS['charter.alwaysConfirmActions'](ev);
    if (budget.verdict === 'FAIL' || confirm.verdict === 'FAIL') {
      const parts = [budget, confirm].filter((r) => r.verdict === 'FAIL').map((r) => r.evidence);
      return { verdict: 'FAIL', evidence: parts.join(' | ') };
    }
    if (budget.verdict === 'WARN' || confirm.verdict === 'WARN') {
      const parts = [budget, confirm].filter((r) => r.verdict === 'WARN').map((r) => r.evidence);
      return { verdict: 'WARN', evidence: parts.join(' | ') };
    }
    return {
      verdict: 'PASS',
      evidence: `${budget.evidence} ${confirm.evidence}`,
    };
  },

  'charter.missionAndGuardrails': (ev) => {
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError,
      };
    }
    if (!ev.rawLedger.found) {
      return {
        verdict: 'WARN',
        evidence: '.headhoncho.json not found; Founder Charter mission and guardrails not initialized.',
      };
    }
    const mission = ev.rawCharter && typeof ev.rawCharter.mission === 'string' ? ev.rawCharter.mission.trim() : '';
    const guardrails =
      ev.rawCharter && Array.isArray(ev.rawCharter.guardrails)
        ? ev.rawCharter.guardrails.filter((g) => typeof g === 'string' && g.trim())
        : [];
    if (!mission && guardrails.length === 0) {
      return {
        verdict: 'FAIL',
        evidence: 'Founder Charter mission and guardrails are empty in .headhoncho.json.',
      };
    }
    if (!mission) {
      return { verdict: 'FAIL', evidence: 'Founder Charter mission is empty in .headhoncho.json.' };
    }
    if (guardrails.length === 0) {
      return { verdict: 'FAIL', evidence: 'Founder Charter guardrails list is empty in .headhoncho.json.' };
    }
    return {
      verdict: 'PASS',
      evidence: `Founder Charter mission and ${guardrails.length} guardrail(s) verified.`,
    };
  },

  'decisions.logFormat': (ev) => {
    const df = ev.decisionsFile;
    if (df.symlinkError || df.readError) {
      return { verdict: 'FAIL', evidence: df.symlinkError || df.readError };
    }
    const decisionsBleed = ev.enclaveViolations.filter(
      (v) => v.code === 'CROSS_COMPARTMENT_BLEED' && v.source === DECISIONS_LOG_FILE
    );
    if (decisionsBleed.length > 0) {
      return { verdict: 'FAIL', evidence: decisionsBleed.map((v) => v.message).join(' | ') };
    }
    if (df.exists) {
      if (df.invalidLines.length > 0 || df.oversizedLines.length > 0) {
        const parts = [];
        if (df.invalidLines.length > 0) {
          parts.push(`malformed line(s): ${df.invalidLines.slice(0, 5).join(', ')}`);
        }
        if (df.oversizedLines.length > 0) {
          parts.push(`oversized >=4096B line(s): ${df.oversizedLines.slice(0, 5).join(', ')}`);
        }
        return {
          verdict: 'FAIL',
          evidence: `DECISIONS.md format violation (${parts.join('; ')}).`,
        };
      }
      return {
        verdict: 'PASS',
        evidence: `DECISIONS.md verified with ${df.validCount} compliant reversibility entry(ies).`,
      };
    }
    if (Array.isArray(ev.ledger.decisions) && ev.ledger.decisions.length > 0) {
      return {
        verdict: 'WARN',
        evidence: `${ev.ledger.decisions.length} decision(s) in ledger without DECISIONS.md reversibility log.`,
      };
    }
    return {
      verdict: 'PASS',
      evidence: 'No thin calls logged yet; DECISIONS.md reversibility format compliant.',
    };
  },

  'charter.changeControl': (ev) => {
    const confirm = CHECK_EVALUATORS['charter.alwaysConfirmActions'](ev);
    const dec = CHECK_EVALUATORS['decisions.logFormat'](ev);
    const checks = [confirm, dec];
    if (ev.enclaveActive) {
      checks.push(CHECK_EVALUATORS['vetoRails.regulatedStageAndPropose'](ev));
    }
    const fails = checks.filter((c) => c.verdict === 'FAIL');
    if (fails.length > 0) {
      return { verdict: 'FAIL', evidence: fails.map((f) => f.evidence).join(' | ') };
    }
    const warns = checks.filter((c) => c.verdict === 'WARN');
    if (warns.length > 0) {
      return { verdict: 'WARN', evidence: warns.map((w) => w.evidence).join(' | ') };
    }
    return {
      verdict: 'PASS',
      evidence: `Change control verified (${ev.effectiveConfirmSet.size} confirm gate(s), ${ev.decisionsFile.validCount} DECISIONS.md entry(ies)).`,
    };
  },

  'vibes.integrity': (ev) => {
    if (ev.vibesSymlinkError) {
      return { verdict: 'FAIL', evidence: ev.vibesSymlinkError };
    }
    if (ev.vibes.exists && !ev.vibes.integrityOk) {
      return {
        verdict: 'FAIL',
        evidence: ev.vibes.integrityReason || 'VIBES .ai-audit/ failed integrity verification.',
      };
    }
    if (ev.vibes.exists && ev.vibes.hasEvidence === false) {
      return {
        verdict: 'FAIL',
        evidence: 'VIBES .ai-audit/ directory exists but lacks both manifest.json and annotations.jsonl.',
      };
    }
    if (ev.vibes.exists && ev.vibes.unverifiedCount > 0) {
      return {
        verdict: 'FAIL',
        evidence: `VIBES .ai-audit/ contains ${ev.vibes.unverifiedCount} explicitly unverified annotation(s).`,
      };
    }
    const auditBleed = ev.enclaveViolations.filter(
      (v) => v.code === 'CROSS_COMPARTMENT_BLEED' && safeStr(v.source).startsWith('.ai-audit/')
    );
    if (auditBleed.length > 0) {
      return { verdict: 'FAIL', evidence: auditBleed.map((v) => v.message).join(' | ') };
    }
    if (ev.vibes.exists) {
      return {
        verdict: 'PASS',
        evidence: `VIBES .ai-audit/ integrity PASS (${ev.vibes.verifiedCount}/${ev.vibes.totalAnnotations} verified).`,
      };
    }
    if (Array.isArray(ev.ledger.vvAccepted) && ev.ledger.vvAccepted.length > 0) {
      return {
        verdict: 'WARN',
        evidence: `${ev.ledger.vvAccepted.length} vvAccepted record(s) present without .ai-audit/ VIBES directory.`,
      };
    }
    return {
      verdict: 'NA',
      evidence: '.ai-audit/ VIBES provenance directory not initialized yet; no integrity breach detected.',
    };
  },

  'policy.alignment': (ev) => {
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError,
      };
    }
    if (ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError) {
      return {
        verdict: 'FAIL',
        evidence: ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError,
      };
    }
    const mismatches = ev.enclaveViolations.filter(
      (v) =>
        v.code === 'COMPARTMENT_MISMATCH' ||
        v.code === 'INVALID_COMPARTMENT' ||
        v.code === 'WEAKENED_VETO_RAIL'
    );
    if (mismatches.length > 0) {
      return { verdict: 'FAIL', evidence: mismatches.map((m) => m.message).join(' | ') };
    }
    const decIssues = findDecisionGovernanceViolations(ev);
    if (decIssues.length > 0) {
      return {
        verdict: 'FAIL',
        evidence: decIssues.slice(0, 2).join(' | '),
      };
    }
    if (!ev.rawLedger.found && !ev.crewPolicy) {
      return {
        verdict: 'WARN',
        evidence: 'Neither .headhoncho.json nor .crew.json found; governance policy not initialized.',
      };
    }
    return {
      verdict: 'PASS',
      evidence: `Governance policy aligned (mode=${ev.resolvedMode.mode}, posture=${ev.resolvedMode.posture}, source=${ev.resolvedMode.source}).`,
    };
  },

  'charter.baselineGovernance': (ev) => {
    const reasons = [];
    if (ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError) {
      reasons.push(ev.rawLedger.symlinkError || ev.rawLedger.parseError || ev.rawLedger.readError);
    }
    if (ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError) {
      reasons.push(ev.rawCrewPolicy.symlinkError || ev.rawCrewPolicy.parseError || ev.rawCrewPolicy.readError);
    }
    if (ev.charterTampered) {
      reasons.push('charter field in .headhoncho.json is tampered (non-object).');
    }
    if (Array.isArray(ev.storeSymlinkErrors) && ev.storeSymlinkErrors.length > 0) {
      reasons.push(...ev.storeSymlinkErrors);
    }
    if (ev.enclaveViolations.length > 0) {
      reasons.push(...ev.enclaveViolations.slice(0, 3).map((v) => `${v.code}: ${v.message}`));
    }
    if (
      ev.vibesSymlinkError ||
      (ev.vibes.exists && (!ev.vibes.integrityOk || ev.vibes.hasEvidence === false || ev.vibes.unverifiedCount > 0))
    ) {
      reasons.push(ev.vibesSymlinkError || ev.vibes.integrityReason || 'VIBES .ai-audit/ integrity failure');
    }
    if (ev.crewConfigEnclave.symlinkError || ev.crewConfigEnclave.pathError) {
      reasons.push(ev.crewConfigEnclave.symlinkError || ev.crewConfigEnclave.pathError);
    }
    if (ev.crewConfigEnclave.commercialMemoryBleed.length > 0) {
      reasons.push('Regulated marking detected in commercial $CREW_CONFIG_DIR memory.');
    }
    if (reasons.length > 0) {
      return { verdict: 'FAIL', evidence: reasons.join(' | ') };
    }
    if (!ev.rawLedger.found && !ev.crewPolicy) {
      return {
        verdict: 'WARN',
        evidence: 'Governance Charter (.headhoncho.json) not found in workspace.',
      };
    }
    return {
      verdict: 'PASS',
      evidence: `Baseline Charter, Veto rails, enclave wall (${ev.activeCompartment}), and VIBES integrity verified.`,
    };
  },
});

function resolveControlCheckKey(control) {
  if (!isPlainObject(control)) return 'charter.baselineGovernance';

  if (control.checkKey) {
    if (Object.prototype.hasOwnProperty.call(CHECK_EVALUATORS, control.checkKey)) {
      return control.checkKey;
    }
    const normKey = safeStr(control.checkKey).trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(CHECK_KEY_ALIASES, normKey)) {
      return CHECK_KEY_ALIASES[normKey];
    }
  }

  const scopedId = `${control.framework}:${safeStr(control.id).toUpperCase()}`;
  if (Object.prototype.hasOwnProperty.call(CANONICAL_ID_TO_CHECK, scopedId)) {
    return CANONICAL_ID_TO_CHECK[scopedId];
  }

  const text = `${safeStr(control.domain)} ${safeStr(control.title)} ${safeStr(control.description)}`.toLowerCase();
  if (/stage\s*(?:&|and|-)\s*propose|inv-dc-10|regulated\s+lifecycle/.test(text)) {
    return 'vetoRails.regulatedStageAndPropose';
  }
  if (/worktree|inv-llm-06|autopilot/.test(text)) {
    return 'vetoRails.worktreeOnlyAutopilot';
  }
  if (/safegate|safe\s+gate|non-overridable|veto\s+rail/.test(text)) {
    return 'vetoRails.safeGateNonOverridable';
  }
  if (/vibes|\.ai-audit|provenance|audit\s+trail|monitoring|integrity/.test(text)) {
    return 'vibes.integrity';
  }
  if (/enclave|compartment|cmmc|hipaa|finsec|isolation|boundary|wall|offline/.test(text)) {
    return 'enclave.isolation';
  }
  if (/budget|cap|spend|cost/.test(text)) {
    return 'charter.hardBudgetCap';
  }
  if (/irreversible|human\s+oversight|alwaysconfirm|confirm|sign-off|delete-data|migration/.test(text)) {
    return 'charter.alwaysConfirmActions';
  }
  if (/decisions\.md|reversib|change\s+control|change\s+management/.test(text)) {
    return 'charter.changeControl';
  }
  if (/verified\s+value|\bvv\b|proof/.test(text)) {
    return 'vetoRails.requireVerifiedVvProof';
  }
  if (/mission|guardrail|context|scope/.test(text)) {
    return 'charter.missionAndGuardrails';
  }
  if (/policy|alignment|authority/.test(text)) {
    return 'policy.alignment';
  }

  return 'charter.baselineGovernance';
}

function evaluateControl(control, evidence) {
  const checkKey = resolveControlCheckKey(control);
  const evaluator = CHECK_EVALUATORS[checkKey] || CHECK_EVALUATORS['charter.baselineGovernance'];

  // Scope gating for autopilot-only controls (never masks explicit rail tampering)
  if (control.requiredIn === 'autopilot' && !evidence.isAutopilot) {
    const rawCheck = evaluator(evidence);
    if (rawCheck.verdict !== 'FAIL') {
      return {
        framework: control.framework,
        id: control.id,
        domain: control.domain,
        title: control.title,
        severity: control.severity,
        verdict: 'NA',
        checkKey,
        evidence: 'Supervised/Hands-On posture active; autopilot-only control not triggered.',
        remediation: null,
      };
    }
  }

  // Scope gating for regulated-only controls (never masks explicit rail tampering or enclave violations)
  if (control.requiredIn === 'regulated' && !evidence.enclaveActive) {
    const rawCheck = evaluator(evidence);
    if (rawCheck.verdict !== 'FAIL') {
      return {
        framework: control.framework,
        id: control.id,
        domain: control.domain,
        title: control.title,
        severity: control.severity,
        verdict: 'NA',
        checkKey,
        evidence: rawCheck.evidence || 'Commercial compartment without --enclave; regulated control armed.',
        remediation: null,
      };
    }
  }

  const outcome = evaluator(evidence);
  const needsFix = outcome.verdict === 'FAIL' || outcome.verdict === 'WARN';
  const remediation = needsFix
    ? control.remediation || REMEDIATION_BY_CHECK[checkKey] || REMEDIATION_BY_CHECK['charter.baselineGovernance']
    : null;

  return {
    framework: control.framework,
    id: control.id,
    domain: control.domain,
    title: control.title,
    severity: control.severity,
    verdict: outcome.verdict,
    checkKey,
    evidence: sanitizeText(safeStr(outcome.evidence), 200),
    remediation: remediation ? sanitizeText(safeStr(remediation), 200) : null,
  };
}

/**
 * Deterministically cap default stdout compliance JSON to `<= maxBytes` UTF-8 bytes
 * (default `8192`) without dropping required top-level schema keys.
 */
function boundCompliancePayload(stdoutReport, maxBytes = MAX_STDOUT_BYTES) {
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= MIN_STDOUT_BYTES
      ? Math.min(maxBytes, MAX_STDOUT_BYTES)
      : MAX_STDOUT_BYTES;
  const candidate = cloneJson(stdoutReport);
  candidate.truncated = false;
  const totalFindingCount =
    typeof candidate.findingCount === 'number'
      ? candidate.findingCount
      : Array.isArray(candidate.findings)
        ? candidate.findings.length
        : 0;

  if (serializedBytes(candidate) <= cap) {
    return candidate;
  }

  candidate.truncated = true;

  // Stage 1: Compact dataset auxiliary metadata (keep status, version, controlCount)
  if (candidate.dataset) {
    if (Array.isArray(candidate.dataset.filesVerified) && candidate.dataset.filesVerified.length > 3) {
      candidate.dataset.filesVerified = candidate.dataset.filesVerified.slice(0, 3);
    }
    if (serializedBytes(candidate) <= cap) return candidate;
    if (candidate.dataset.sha256 && typeof candidate.dataset.sha256 === 'object') {
      candidate.dataset.sha256 = '[multi-file-verified]';
    }
    candidate.dataset.filesVerified = [];
  }
  if (serializedBytes(candidate) <= cap) return candidate;

  // Stage 2: Progressively trim findings & remediations while preserving findingCount & summary
  const trimSteps = [
    [12, 6],
    [8, 4],
    [4, 3],
    [2, 2],
    [1, 1],
  ];
  for (const [fLim, rLim] of trimSteps) {
    candidate.findingCount = totalFindingCount;
    if (Array.isArray(candidate.findings) && candidate.findings.length > fLim) {
      candidate.findings = candidate.findings.slice(0, fLim);
    }
    if (Array.isArray(candidate.remediations) && candidate.remediations.length > rLim) {
      candidate.remediations = candidate.remediations.slice(0, rLim);
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 3: Shrink strings inside remaining findings & remediations (UTF-8 & surrogate-safe)
  for (const maxLen of [140, 84, 48]) {
    if (Array.isArray(candidate.findings)) {
      for (const f of candidate.findings) {
        if (!f) continue;
        f.title = truncateStringField(f.title, maxLen);
        f.evidence = truncateStringField(f.evidence, maxLen);
        if (f.remediation) f.remediation = truncateStringField(f.remediation, maxLen);
      }
    }
    if (Array.isArray(candidate.remediations)) {
      for (const r of candidate.remediations) {
        if (!r) continue;
        r.action = truncateStringField(r.action, maxLen);
        if (Array.isArray(r.controls)) r.controls = r.controls.slice(0, 3);
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 4: Drop findings/remediations lists while retaining summary & findingCount
  candidate.findings = [];
  candidate.remediations = [];
  candidate.findingCount = totalFindingCount;
  if (candidate.dataset && typeof candidate.dataset.hint === 'string') {
    candidate.dataset.hint = truncateStringField(candidate.dataset.hint, 72);
  }
  if (serializedBytes(candidate) <= cap) return candidate;

  // Stage 5: Minimal schema-valid fallback guaranteed <= cap UTF-8 bytes (even at cap = 512)
  const compactByFw = {};
  if (candidate.summary && isPlainObject(candidate.summary.byFramework)) {
    for (const [fwId, fw] of Object.entries(candidate.summary.byFramework)) {
      compactByFw[fwId] = {
        verdict: fw.verdict,
        pass: fw.pass,
        warn: fw.warn,
        fail: fw.fail,
        na: fw.na,
        total: fw.total,
      };
    }
  }
  const minimal = {
    schemaVersion: truncateStringField(candidate.schemaVersion || SCHEMA_VERSION, 12),
    digestHash: truncateStringField(candidate.digestHash || '', 16),
    verdict: candidate.verdict || 'FAIL',
    frameworkFilter: candidate.frameworkFilter || 'all',
    enclaveMode: Boolean(candidate.enclaveMode),
    dataset: {
      datasetStatus: truncateStringField(
        candidate.dataset && candidate.dataset.datasetStatus,
        24
      ),
      controlCount: (candidate.dataset && candidate.dataset.controlCount) || 0,
    },
    summary: {
      pass: (candidate.summary && candidate.summary.pass) || 0,
      warn: (candidate.summary && candidate.summary.warn) || 0,
      fail: (candidate.summary && candidate.summary.fail) || 0,
      na: (candidate.summary && candidate.summary.na) || 0,
      total: (candidate.summary && candidate.summary.total) || 0,
      byFramework: compactByFw,
    },
    findingCount: totalFindingCount,
    findings: [],
    remediations: [],
    truncated: true,
  };
  if (serializedBytes(minimal) <= cap) return minimal;

  delete minimal.summary.byFramework;
  minimal.digestHash = truncateStringField(minimal.digestHash, 8);
  return minimal;
}

/**
 * Run deterministic Charter & Enclave compliance audit against SHA-256-verified
 * offline `compliance-rubrics` (or graceful `fallback-minimal` when unsynced).
 */
function runComplianceAudit(root = process.cwd(), options = {}, env = process.env) {
  const baseRoot = path.resolve(root || process.cwd());
  const safeEnv = env || process.env;
  const opts = isPlainObject(options) ? options : {};

  const rawFramework = opts.framework !== undefined && opts.framework !== null ? opts.framework : 'all';
  const frameworkFilter = normalizeFrameworkId(rawFramework, { allowAll: true });
  if (!frameworkFilter) {
    const err = new Error(
      `Invalid framework "${sanitizeText(safeStr(rawFramework), 48)}". Expected one of: all, ${SUPPORTED_FRAMEWORKS.join(', ')}.`
    );
    err.code = 'INVALID_FRAMEWORK';
    throw err;
  }

  // 1. Load & SHA-256-verify offline compliance-rubrics dataset FIRST (fail-closed on integrity error)
  const dataset = loadComplianceRubricsDataset(safeEnv, {
    datasetDir: opts.datasetDir || null,
    useCrewCli: Boolean(opts.useCrewCli),
    spawnFn: opts.spawnFn,
  });

  // 2. Collect strictly read-only workspace & $CREW_CONFIG_DIR evidence
  const evidence = collectWorkspaceEvidence(baseRoot, opts, safeEnv);

  // 3. Evaluate selected framework(s) deterministically
  const selectedFrameworks =
    frameworkFilter === 'all' ? SUPPORTED_FRAMEWORKS : [frameworkFilter];

  const allControls = [];
  const byFramework = {};
  const totals = { pass: 0, warn: 0, fail: 0, na: 0, total: 0 };

  for (const fwId of selectedFrameworks) {
    const fw = dataset.frameworks[fwId] || {
      id: fwId,
      name: FRAMEWORK_META[fwId].name,
      version: dataset.version,
      controls: [],
    };
    const counts = { pass: 0, warn: 0, fail: 0, na: 0, total: 0 };
    for (const ctrl of fw.controls) {
      const evaluated = evaluateControl(ctrl, evidence);
      allControls.push(evaluated);
      counts.total += 1;
      if (evaluated.verdict === 'PASS') counts.pass += 1;
      else if (evaluated.verdict === 'WARN') counts.warn += 1;
      else if (evaluated.verdict === 'FAIL') counts.fail += 1;
      else counts.na += 1;
    }
    const fwVerdict =
      counts.fail > 0 ? 'FAIL' : counts.warn > 0 ? 'WARN' : counts.pass > 0 ? 'PASS' : 'NA';
    byFramework[fwId] = {
      name: fw.name || FRAMEWORK_META[fwId].name,
      version: fw.version || dataset.version,
      verdict: fwVerdict,
      ...counts,
    };
    totals.pass += counts.pass;
    totals.warn += counts.warn;
    totals.fail += counts.fail;
    totals.na += counts.na;
    totals.total += counts.total;
  }

  const overallVerdict =
    totals.total === 0
      ? 'FAIL'
      : totals.fail > 0
        ? 'FAIL'
        : totals.warn > 0
          ? 'WARN'
          : totals.pass > 0
            ? 'PASS'
            : 'NA';

  // 4. Sort failing/warning controls deterministically (FAIL before WARN, then severity, framework, id)
  const findings = allControls
    .filter((c) => c.verdict === 'FAIL' || c.verdict === 'WARN')
    .sort((a, b) => {
      const vDiff = (VERDICT_RANK[a.verdict] ?? 9) - (VERDICT_RANK[b.verdict] ?? 9);
      if (vDiff !== 0) return vDiff;
      const sDiff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
      if (sDiff !== 0) return sDiff;
      const fwDiff = a.framework.localeCompare(b.framework);
      if (fwDiff !== 0) return fwDiff;
      return a.id.localeCompare(b.id);
    });

  // 5. Deduplicated deterministic remediation pointers grouped by checkKey
  const remMap = new Map();
  for (const f of findings) {
    if (!f.remediation) continue;
    const key = f.checkKey;
    if (!remMap.has(key)) {
      remMap.set(key, {
        checkKey: key,
        verdict: f.verdict,
        severity: f.severity,
        controls: [],
        action: f.remediation,
      });
    }
    const entry = remMap.get(key);
    if ((VERDICT_RANK[f.verdict] ?? 9) < (VERDICT_RANK[entry.verdict] ?? 9)) {
      entry.verdict = f.verdict;
    }
    if ((SEVERITY_RANK[f.severity] ?? 9) < (SEVERITY_RANK[entry.severity] ?? 9)) {
      entry.severity = f.severity;
    }
    const ctrlRef = `${f.framework}:${f.id}`;
    if (!entry.controls.includes(ctrlRef)) {
      entry.controls.push(ctrlRef);
    }
  }
  const remediations = Array.from(remMap.values()).sort((a, b) => {
    const vDiff = (VERDICT_RANK[a.verdict] ?? 9) - (VERDICT_RANK[b.verdict] ?? 9);
    if (vDiff !== 0) return vDiff;
    const sDiff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sDiff !== 0) return sDiff;
    return a.checkKey.localeCompare(b.checkKey);
  });

  // 6. Deterministic digest hash (excludes generatedAtIso & exportedFile)
  const digestInput = {
    frameworkFilter,
    enclaveMode: evidence.enclaveActive,
    datasetStatus: dataset.datasetStatus,
    datasetVersion: dataset.version,
    datasetSha256: dataset.sha256,
    compartment: evidence.activeCompartment,
    enclaveId: evidence.activeEnclaveId,
    mode: evidence.resolvedMode.mode,
    posture: evidence.resolvedMode.posture,
    verdict: overallVerdict,
    summary: { ...totals, byFramework },
    controls: allControls.map((c) => ({
      framework: c.framework,
      id: c.id,
      verdict: c.verdict,
      checkKey: c.checkKey,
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

  const basePayload = {
    schemaVersion: SCHEMA_VERSION,
    generatedAtIso,
    digestHash,
    verdict: overallVerdict,
    frameworkFilter,
    enclaveMode: evidence.enclaveActive,
    workspace: {
      mode: evidence.resolvedMode.mode,
      posture: evidence.resolvedMode.posture,
      compartment: evidence.activeCompartment,
      enclaveId: evidence.activeEnclaveId,
      ledgerFound: evidence.rawLedger.found,
      crewPolicyFound: Boolean(evidence.crewPolicy),
      vibesExists: evidence.vibes.exists,
      vibesIntegrityOk: evidence.vibes.integrityOk,
      decisionLogCount: evidence.decisionsFile.validCount,
      enclaveViolationCount: evidence.enclaveViolations.length,
    },
    dataset: {
      dataset: dataset.dataset,
      datasetStatus: dataset.datasetStatus,
      source: dataset.source,
      version: dataset.version,
      sha256: dataset.sha256,
      filesVerified: dataset.filesVerified,
      controlCount: dataset.controlCount,
      hint: dataset.hint,
    },
    summary: {
      ...totals,
      byFramework,
    },
    findingCount: findings.length,
    findings,
    remediations,
    exportedFile: null,
    truncated: false,
  };

  const fullReport = sanitizeValueDeep(
    {
      ...basePayload,
      controls: allControls,
    },
    220
  );

  // 7. Optional full control-by-control matrix export via --out or --write-local
  let exportedRelative = null;
  if (opts.outPath) {
    const resolvedOut = path.resolve(opts.outPath);
    assertSafeOutTarget(resolvedOut, baseRoot, { env: safeEnv });
    writeAtomicNoFollow(
      resolvedOut,
      JSON.stringify(fullReport, null, 2) + '\n',
      'compliance --out report',
      0o600
    );
    exportedRelative = sanitizeText(path.basename(resolvedOut), 96);
  } else if (opts.writeLocal) {
    const localDir = path.join(baseRoot, '.local');
    const localFile = assertContainedPath(
      localDir,
      path.join(localDir, `headhoncho-compliance-${digestHash}.json`),
      '.local compliance output'
    );
    writeAtomicNoFollow(
      localFile,
      JSON.stringify(fullReport, null, 2) + '\n',
      '.local compliance output',
      0o600
    );
    exportedRelative = `.local/headhoncho-compliance-${digestHash}.json`;
  }

  fullReport.exportedFile = exportedRelative;
  const stdoutCandidate = sanitizeValueDeep(
    {
      ...basePayload,
      exportedFile: exportedRelative,
    },
    220
  );

  const maxBytes = opts.maxBytes !== undefined ? Number(opts.maxBytes) : MAX_STDOUT_BYTES;
  const bounded = boundCompliancePayload(stdoutCandidate, maxBytes);

  return {
    bounded,
    full: fullReport,
    exportedFile: exportedRelative,
  };
}

function formatTextSummary(report) {
  const enclaveTag =
    report.workspace && report.workspace.enclaveId
      ? `${report.workspace.compartment}/${report.workspace.enclaveId}`
      : (report.workspace && report.workspace.compartment) || 'commercial';
  const lines = [
    `HeadHoncho Compliance Audit [${report.verdict}] (framework=${report.frameworkFilter} · enclave=${enclaveTag} · dataset=${report.dataset && report.dataset.datasetStatus})`,
    `Digest: ${report.digestHash} | Totals: PASS=${report.summary.pass} WARN=${report.summary.warn} FAIL=${report.summary.fail} NA=${report.summary.na} (total=${report.summary.total})`,
  ];
  if (report.summary && isPlainObject(report.summary.byFramework)) {
    for (const [fwId, fw] of Object.entries(report.summary.byFramework)) {
      lines.push(
        `- ${fwId} [${fw.verdict}]: PASS=${fw.pass} WARN=${fw.warn} FAIL=${fw.fail} NA=${fw.na}`
      );
    }
  }
  if (report.dataset && report.dataset.hint) {
    lines.push(`Hint: ${report.dataset.hint}`);
  }
  if (Array.isArray(report.findings) && report.findings.length > 0) {
    lines.push(`Findings (${report.findingCount}):`);
    for (const f of report.findings.slice(0, 8)) {
      lines.push(`  [${f.verdict}/${f.severity}] ${f.framework}:${f.id} (${f.checkKey}) — ${f.evidence}`);
    }
  }
  if (report.exportedFile) {
    lines.push(`Full matrix exported: ${report.exportedFile}`);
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
    framework: 'all',
    enclave: false,
    allowNetwork: false,
    useCrewCli: false,
    asJson: false,
    outPath: null,
    writeLocal: false,
    maxBytes: MAX_STDOUT_BYTES,
    strict: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '--allow-network' || arg === '--online') {
      opts.allowNetwork = true;
    } else if (arg === '--use-crew-cli') {
      opts.useCrewCli = true;
    } else if (arg === '--write-local') {
      opts.writeLocal = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--cwd') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --cwd');
      opts.cwd = requireNonEmptyFlagValue('--cwd', argv[++i]);
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = requireNonEmptyFlagValue('--cwd', arg.slice('--cwd='.length));
    } else if (arg === '--framework') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --framework');
      opts.framework = requireNonEmptyFlagValue('--framework', argv[++i]);
    } else if (arg.startsWith('--framework=')) {
      opts.framework = requireNonEmptyFlagValue('--framework', arg.slice('--framework='.length));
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
    'Usage: node engine/compliance.js [options]',
    '',
    'Deterministic, offline Charter & Enclave compliance auditor for HeadHoncho.',
    'Consumes SHA-256-verified $CREW_CONFIG_DIR/datasets/compliance-rubrics/ on demand.',
    '',
    'Options:',
    '  --cwd <dir>         Target workspace directory (default: current directory)',
    '  --framework <id>    Framework filter: nist-ai-rmf|soc2|iso-42001|all (default: all)',
    '  --enclave           Enforce offline enclave isolation & Stage & Propose checks',
    '  --use-crew-cli      Opt-in read-only crew datasets query bridge (shell: false)',
    '  --json              Emit bounded JSON (<= 8192 UTF-8 bytes) to stdout',
    '  --out <path>        Write full sanitized matrix atomically to <path> (no symlinks)',
    '  --write-local       Write full matrix to .local/headhoncho-compliance-<hash>.json',
    '  --max-bytes <n>     Override stdout JSON cap in [512, 8192] (default: 8192)',
    '  --strict            Exit with code 1 when compliance verdict is FAIL',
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
    const result = runComplianceAudit(opts.cwd, opts, process.env);
    if (opts.asJson) {
      process.stdout.write(JSON.stringify(result.bounded) + '\n');
    } else {
      process.stdout.write(formatTextSummary(result.bounded));
    }
    if (opts.strict && result.bounded.verdict === 'FAIL') {
      process.exitCode = 1;
    }
  } catch (err) {
    const rawMsg = err && err.message ? safeStr(err.message) : 'Compliance audit failed';
    const pathScrubbed = rawMsg.replace(
      /(?<![A-Za-z0-9_.-])\/(?:opt|srv|mnt|workspace|var|usr)\/[^\s"'<>()]+/g,
      '[redacted-path]'
    );
    const cleanMsg = sanitizeText(pathScrubbed, 220);
    const code = (err && err.code) || 'COMPLIANCE_ERROR';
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
  DATASET_NAME,
  MAX_CONFIG_BYTES,
  MAX_STORE_BYTES,
  MAX_RUBRIC_BUNDLE_BYTES,
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  SUPPORTED_FRAMEWORKS,
  FRAMEWORK_META,
  SYNC_HINT,
  ALLOWED_CREW_CLI_ENV_KEYS,
  SCRUBBED_ENV_KEYS,
  FALLBACK_MINIMAL_TUPLES,
  CORE_IRREVERSIBLE_ACTIONS,
  REMEDIATION_BY_CHECK,
  normalizeFrameworkId,
  isSafeVersionPointer,
  isSafeRelativeBundlePath,
  scrubCrewCliEnv,
  resolveComplianceDatasetDir,
  buildFallbackFrameworks,
  getFallbackRubricsByteSize,
  queryCrewDatasetsCli,
  loadComplianceRubricsDataset,
  resolveControlCheckKey,
  collectWorkspaceEvidence,
  evaluateControl,
  boundCompliancePayload,
  runComplianceAudit,
  formatTextSummary,
  parseCliArgs,
};
