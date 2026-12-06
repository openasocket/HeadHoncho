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
  readRegularFileBounded,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const { sanitizeText } = require('../hooks/ledger');
const { assertContainedPath } = require('../hooks/memory');
const { findExecutableOnPath } = require('../hooks/tooling');

const SCHEMA_VERSION = '1.0.0';
const DATASET_NAME = 'compliance-rubrics';
const MAX_CONFIG_BYTES = 1024 * 1024; // 1 MiB for current.json
const MAX_RUBRIC_BUNDLE_BYTES = 8 * 1024 * 1024; // 8 MiB hard cap across bundle reads
const MAX_MANIFEST_FILES = 32;
const MAX_CONTROLS_PER_FRAMEWORK = 1000;
const CREW_CLI_TIMEOUT_MS = 5000;
const SYNC_HINT = 'Run crew datasets sync --dataset compliance-rubrics when online';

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
  const err = new Error(message);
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

function collectControlsFromFrameworkNode(node, fwId, bucket, seenIds, defaultDomain = '') {
  if (!node) return;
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
    if (Array.isArray(node[key])) {
      foundExplicitList = true;
      const dom = key === 'annexA' || key === 'annex_a' ? 'Annex-A' : defaultDomain;
      collectControlsFromFrameworkNode(node[key], fwId, bucket, seenIds, dom);
    }
  }

  // Support grouped domain/function sections (e.g. NIST govern/map/measure/manage, SOC 2 CC1..CC9, ISO clauses/sections)
  const groupContainers = ['functions', 'domains', 'categories', 'sections'];
  for (const gk of groupContainers) {
    if (Object.prototype.hasOwnProperty.call(node, gk) && isPlainObject(node[gk])) {
      foundExplicitList = true;
      for (const [subKey, subVal] of Object.entries(node[gk])) {
        if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') continue;
        collectControlsFromFrameworkNode(subVal, fwId, bucket, seenIds, subKey);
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
        collectControlsFromFrameworkNode(v, fwId, bucket, seenIds, k.toUpperCase());
      }
    }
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

function mergeParsedRubricPayload(parsed, targetFrameworks, seenByFw, { frameworkHint = null, defaultVersion = null } = {}) {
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
      if (isPlainObject(item) && (Array.isArray(item.controls) || Array.isArray(item.criteria) || Array.isArray(item.clauses))) {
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
      mergeParsedRubricPayload(container, targetFrameworks, seenByFw, { frameworkHint, defaultVersion });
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
  const digests = {};
  let totalBytes = 0;

  // Verify ALL declared files (path containment, bounded read <= 8 MiB, SHA-256)
  // BEFORE parsing any rubric JSON.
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

    let rawText;
    try {
      rawText = readRegularFileBounded(
        resolvedPath,
        remainingBytes,
        `compliance-rubrics bundle (${sanitizeText(relativeLabel, 64)})`
      );
    } catch (err) {
      rethrowAsIntegrityError(err, `Failed reading compliance-rubrics bundle: ${sanitizeText(relativeLabel, 64)}`);
    }

    const rawBuf = Buffer.from(rawText, 'utf8');
    if (rawBuf.length > remainingBytes) {
      throw makeIntegrityError(`compliance-rubrics bundle exceeds ${MAX_RUBRIC_BUNDLE_BYTES} byte limit`);
    }
    totalBytes += rawBuf.length;

    const verifiedSha = verifySha256Buffer(
      rawBuf,
      entry.sha256,
      `compliance-rubrics bundle (${sanitizeText(relativeLabel, 64)})`
    );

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

module.exports = {
  SCHEMA_VERSION,
  DATASET_NAME,
  MAX_CONFIG_BYTES,
  MAX_RUBRIC_BUNDLE_BYTES,
  SUPPORTED_FRAMEWORKS,
  FRAMEWORK_META,
  SYNC_HINT,
  ALLOWED_CREW_CLI_ENV_KEYS,
  SCRUBBED_ENV_KEYS,
  FALLBACK_MINIMAL_TUPLES,
  normalizeFrameworkId,
  isSafeVersionPointer,
  isSafeRelativeBundlePath,
  scrubCrewCliEnv,
  resolveComplianceDatasetDir,
  buildFallbackFrameworks,
  getFallbackRubricsByteSize,
  queryCrewDatasetsCli,
  loadComplianceRubricsDataset,
};
