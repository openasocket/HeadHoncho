#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Deterministic Executive Rollup Engine (`engine/rollup.js`)
 *
 * Composes `lib/fs-safe.js`, `hooks/ledger.js`, `hooks/memory.js`, and
 * `hooks/tooling.js` to aggregate multi-store Crew workspace state, optional
 * read-only Crew SQLite ledger telemetry, and optional SHA-256-verified offline
 * `litellm-model-pricing` attribution into a strictly bounded (`<= 8192` UTF-8
 * bytes) 60-second Delta-Only Board Brief JSON with budget-burn, `VV / 1M tok`
 * ROI, and enclave-violation alerts.
 *
 * Zero external dependencies. Zero outbound network calls. Strictly read-only
 * on `.crew.json`, `.ai-audit/`, all sibling peer stores, and Crew's SQLite DB.
 */

const crypto = require('crypto');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularBufferBounded,
  readRegularFileBounded,
  readRegularHeadBounded,
  writeAtomicNoFollow,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  RAINMAKER_INBOX_FILE,
  DECISIONS_LOG_FILE,
  CREW_PEER_FILES,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  PEER_DOMAINS,
  DEFAULT_CHARTER,
  sanitizeText,
  findSensitiveMatch,
  sanitizeLedger,
  sanitizeBriefSnapshot,
  localLedgerFile,
  sharedLedgerFile,
  readLedger,
  writeLedger,
  readCrewPolicy,
  readSparkConfig,
  readInbox,
  readDecisionLog,
  readCrewPeerStores,
  readVibesSummary,
  resolveOperatingMode,
  formatMobileApprovalPing,
} = require('../hooks/ledger');
const { readGuardStats, personaLabel } = require('../hooks/lib');
const { findRegulatedMarking, assertContainedPath } = require('../hooks/memory');
const { findExecutableOnPath } = require('../hooks/tooling');

const SCHEMA_VERSION = '1.0.0';
const MAX_STDOUT_BYTES = 8192;
const MIN_STDOUT_BYTES = 512;
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_PRICING_BUNDLE_BYTES = 8 * 1024 * 1024;
const MAX_SAFE_MAGNITUDE = 1e12;
const MAX_SAFE_TOKENS = 1e15;
const PACEMAKER_FILE = '.pacemaker.json';

const BUDGET_WARN_PCT = 80;
const BUDGET_CRITICAL_PCT = 100;

const SQLITE_TIMEOUT_MS = 5000;
const SQLITE_MAX_BUFFER_BYTES = 512 * 1024;

const ALLOWED_SQLITE_ENV_KEYS = new Set([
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
  'SQLITE_HISTORY',
  'SQLITE_TMPDIR',
]);

const CREW_SQLITE_CANDIDATES = Object.freeze([
  'ledger.db',
  'crew.db',
  'telemetry.db',
  'state.db',
  path.join('ledger', 'crew.db'),
  path.join('db', 'ledger.db'),
]);

const SQLITE_ROW_LIMIT = 500;

// Strictly static read-only SELECT statements — ZERO SQL interpolation.
const SQL_LIST_TABLES =
  "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 64;";

const STATIC_TABLE_QUERIES = Object.freeze({
  runs: 'SELECT * FROM runs ORDER BY rowid DESC LIMIT 500;',
  sessions: 'SELECT * FROM sessions ORDER BY rowid DESC LIMIT 500;',
  ledger: 'SELECT * FROM ledger ORDER BY rowid DESC LIMIT 500;',
  ledger_entries: 'SELECT * FROM ledger_entries ORDER BY rowid DESC LIMIT 500;',
  events: 'SELECT * FROM events ORDER BY rowid DESC LIMIT 500;',
  telemetry: 'SELECT * FROM telemetry ORDER BY rowid DESC LIMIT 500;',
  usage: 'SELECT * FROM usage ORDER BY rowid DESC LIMIT 500;',
  model_usage: 'SELECT * FROM model_usage ORDER BY rowid DESC LIMIT 500;',
  spend: 'SELECT * FROM spend ORDER BY rowid DESC LIMIT 500;',
  tasks: 'SELECT * FROM tasks ORDER BY rowid DESC LIMIT 500;',
  decisions: 'SELECT * FROM decisions ORDER BY rowid DESC LIMIT 500;',
  vv_ledger: 'SELECT * FROM vv_ledger ORDER BY rowid DESC LIMIT 500;',
  audit_events: 'SELECT * FROM audit_events ORDER BY rowid DESC LIMIT 500;',
});

const SQLITE_ORDER_COLUMNS = Object.freeze([
  'timestamp',
  'created_at',
  'recorded_at',
  'updated_at',
  'timestamp_iso',
  'ts',
  'id',
]);

// Pre-frozen static query matrix for allowlisted tables x timestamp/id columns (zero runtime interpolation).
const STATIC_ORDERED_TABLE_QUERIES = Object.freeze(
  Object.fromEntries(
    Object.keys(STATIC_TABLE_QUERIES).map((tableName) => [
      tableName,
      Object.freeze(
        Object.fromEntries(
          SQLITE_ORDER_COLUMNS.map((col) => [
            col,
            Object.freeze({
              withRowid: `SELECT * FROM ${tableName} ORDER BY ${col} DESC, rowid DESC LIMIT ${SQLITE_ROW_LIMIT};`,
              withoutRowid: `SELECT * FROM ${tableName} ORDER BY ${col} DESC LIMIT ${SQLITE_ROW_LIMIT};`,
            }),
          ])
        )
      ),
    ])
  )
);

const STATIC_WITHOUT_ROWID_FALLBACK_QUERIES = Object.freeze(
  Object.fromEntries(
    Object.keys(STATIC_TABLE_QUERIES).map((tableName) => [
      tableName,
      `SELECT * FROM ${tableName} LIMIT ${SQLITE_ROW_LIMIT};`,
    ])
  )
);

const EXTERNAL_NETWORK_ENV_FLAGS = Object.freeze([
  'CREW_ALLOW_NETWORK',
  'CREW_EXTERNAL_NETWORK',
  'CREW_MCP_EXTERNAL',
  'HEADHONCHO_ALLOW_NETWORK',
  'MCP_EXTERNAL_ENABLED',
]);

const NON_OVERRIDABLE_VETO_RAILS = Object.freeze([
  'regulatedStageAndPropose',
  'safeGateNonOverridable',
  'worktreeOnlyAutopilot',
]);

function safeStr(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function clampFinite(num, maxMagnitude = MAX_SAFE_MAGNITUDE) {
  if (!Number.isFinite(num)) return 0;
  if (num > maxMagnitude) return maxMagnitude;
  if (num < -maxMagnitude) return -maxMagnitude;
  return num;
}

function addClamped(a, b, maxMagnitude = MAX_SAFE_MAGNITUDE) {
  const x = typeof a === 'number' && Number.isFinite(a) && a >= 0 ? a : 0;
  const y = typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : 0;
  const sum = x + y;
  if (!Number.isFinite(sum) || sum > maxMagnitude) return maxMagnitude;
  return sum;
}

function round2(n) {
  if (typeof n !== 'number' && !(typeof n === 'string' && n.trim() !== '')) return 0;
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  const clamped = clampFinite(num, MAX_SAFE_MAGNITUDE);
  return Math.round(clamped * 100) / 100;
}

function round4(n) {
  if (typeof n !== 'number' && !(typeof n === 'string' && n.trim() !== '')) return 0;
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  const clamped = clampFinite(num, MAX_SAFE_MAGNITUDE);
  return Math.round(clamped * 10000) / 10000;
}

function nonNegativeFinite(value, maxMagnitude = MAX_SAFE_MAGNITUDE) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > maxMagnitude) return null;
  return num;
}

function firstNonNegativeNumber(obj, keys, maxMagnitude = MAX_SAFE_MAGNITUDE) {
  if (!isPlainObject(obj)) return null;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const val = nonNegativeFinite(obj[key], maxMagnitude);
    if (val !== null) return val;
  }
  return null;
}

function isTruthyEnvFlag(raw) {
  if (raw === true) return true;
  if (raw === false || raw === undefined || raw === null) return false;
  const v = safeStr(raw).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on' || v === 'enabled';
}

const STABLE_STRINGIFY_MAX_NODES = 50000;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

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

function scrubChildEnv(env = process.env) {
  const src = env && typeof env === 'object' ? env : process.env;
  const clean = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v !== 'string') continue;
    const upper = k.toUpperCase();
    if (SCRUBBED_ENV_KEYS.has(upper)) continue;
    if (!ALLOWED_SQLITE_ENV_KEYS.has(upper)) continue;
    clean[k] = v;
  }
  return clean;
}

function computeEffectiveBudgetCap(ledger = null, crewPolicy = null) {
  const caps = [];
  if (ledger && ledger.charter && typeof ledger.charter.hardBudgetCapUsd === 'number') {
    if (Number.isFinite(ledger.charter.hardBudgetCapUsd) && ledger.charter.hardBudgetCapUsd >= 0) {
      caps.push(ledger.charter.hardBudgetCapUsd);
    }
  }
  if (crewPolicy && typeof crewPolicy.missionBudgetCapUsd === 'number') {
    if (Number.isFinite(crewPolicy.missionBudgetCapUsd) && crewPolicy.missionBudgetCapUsd >= 0) {
      caps.push(crewPolicy.missionBudgetCapUsd);
    }
  }
  if (caps.length === 0) return DEFAULT_CHARTER.hardBudgetCapUsd;
  return Math.min(...caps);
}

function peerHasActiveGateFail(peerId, peers = {}) {
  const st = peers && peers[peerId];
  if (!isPlainObject(st)) return false;
  if (peerId === 'edgelord') {
    const open = nonNegativeFinite(st.openBreaches) || 0;
    const unresolved = Array.isArray(st.breaches)
      ? st.breaches.filter((b) => b && b.resolved !== true && safeStr(b.status).toLowerCase() !== 'resolved').length
      : 0;
    return open > 0 || unresolved > 0 || safeStr(st.status).toUpperCase() === 'BREACHED';
  }
  if (peerId === 'neckbeard') return safeStr(st.safeGate).toUpperCase() === 'FAIL';
  if (peerId === 'hipster') return safeStr(st.glassStatus).toUpperCase() === 'FAIL';
  if (peerId === 'redline') return safeStr(st.policyStatus).toUpperCase() === 'FAIL';
  if (peerId === 'infrasmith') return st.rollbackReady === false;
  if (peerId === 'measureup') return safeStr(st.marginStatus).toUpperCase() === 'FAIL';
  return false;
}

function readRawJsonStore(filePath, maxBytes, label) {
  const st = assertNotSymlinkIfExists(filePath, label);
  if (!st) {
    return { found: false, parsed: null, rawText: null };
  }
  const rawText = readRegularFileBounded(filePath, maxBytes, label);
  let parsed = null;
  try {
    const obj = JSON.parse(rawText);
    if (isPlainObject(obj)) parsed = obj;
  } catch {
    parsed = null;
  }
  return { found: true, parsed, rawText };
}

function readRawHeadhonchoStore(root, env) {
  const localFile = localLedgerFile(root, env);
  const localStat = assertNotSymlinkIfExists(localFile, 'local headhoncho ledger');
  if (localStat) {
    const localRes = readRawJsonStore(localFile, MAX_STORE_BYTES, 'local headhoncho ledger');
    if (localRes.found && localRes.parsed && localRes.parsed.shared === false) {
      return { ...localRes, source: 'local-ledger' };
    }
  }
  const sharedFile = sharedLedgerFile(root);
  const sharedRes = readRawJsonStore(sharedFile, MAX_STORE_BYTES, HEADHONCHO_FILE);
  return { ...sharedRes, source: HEADHONCHO_FILE };
}

function readPacemakerStore(root) {
  const fp = path.join(root, PACEMAKER_FILE);
  const res = readRawJsonStore(fp, MAX_STORE_BYTES, PACEMAKER_FILE);
  if (!res.found || !res.parsed) {
    return {
      found: res.found,
      cadence: null,
      activeSprint: null,
      stalledCount: 0,
      stalledTasks: [],
      heartbeat: null,
      burnVelocity: null,
      spendUsd: 0,
      tokens: 0,
      raw: res.parsed,
    };
  }

  const p = res.parsed;
  const cadenceRaw =
    p.cadence !== undefined
      ? p.cadence
      : p.heartbeatInterval !== undefined
        ? p.heartbeatInterval
        : p.interval !== undefined
          ? p.interval
          : p.schedule;
  const cadence =
    cadenceRaw !== undefined && cadenceRaw !== null ? sanitizeText(safeStr(cadenceRaw), 48) || null : null;

  const sprintRaw =
    p.activeSprint || p.activeCycle || p.currentSprint || p.currentCycle || p.sprint || p.cycle;
  const activeSprint =
    sprintRaw !== undefined && sprintRaw !== null
      ? sanitizeText(
          isPlainObject(sprintRaw) ? safeStr(sprintRaw.name || sprintRaw.id) : safeStr(sprintRaw),
          80
        ) || null
      : null;

  const rawStalled = Array.isArray(p.stalledTasks)
    ? p.stalledTasks
    : Array.isArray(p.stalled)
      ? p.stalled
      : Array.isArray(p.blockedTasks)
        ? p.blockedTasks
        : [];
  const stalledTasks = [];
  for (const item of rawStalled.slice(0, 32)) {
    const label =
      typeof item === 'string'
        ? sanitizeText(item, 120)
        : isPlainObject(item)
          ? sanitizeText(safeStr(item.title || item.name || item.id || item.summary), 120)
          : '';
    if (label) stalledTasks.push(label);
  }
  const explicitStalledCount = nonNegativeFinite(p.stalledCount);
  const stalledCount =
    explicitStalledCount !== null ? Math.max(stalledTasks.length, Math.floor(explicitStalledCount)) : stalledTasks.length;

  const heartbeatRaw = p.heartbeat || p.lastHeartbeatIso || p.lastHeartbeat || p.status;
  const heartbeat =
    heartbeatRaw !== undefined && heartbeatRaw !== null
      ? sanitizeText(
          isPlainObject(heartbeatRaw)
            ? safeStr(heartbeatRaw.status || heartbeatRaw.lastIso || heartbeatRaw.timestampIso)
            : safeStr(heartbeatRaw),
          64
        ) || null
      : null;

  const velocityNum = firstNonNegativeNumber(p, [
    'burnVelocity',
    'burnRateUsdPerHour',
    'burnRate',
    'velocity',
    'tokensPerHour',
  ]);
  const burnVelocity =
    velocityNum !== null
      ? round4(velocityNum)
      : typeof p.burnVelocity === 'string'
        ? sanitizeText(p.burnVelocity, 48) || null
        : null;

  const spendUsd =
    firstNonNegativeNumber(p, ['spendUsd', 'spentUsd', 'cumulativeSpendUsd', 'totalSpendUsd', 'costUsd']) || 0;
  const tokens =
    firstNonNegativeNumber(p, ['totalTokens', 'tokens', 'tokensUsed', 'tokensTotal'], MAX_SAFE_TOKENS) || 0;

  return {
    found: true,
    cadence,
    activeSprint,
    stalledCount,
    stalledTasks,
    heartbeat,
    burnVelocity,
    spendUsd: round4(spendUsd),
    tokens: Math.floor(tokens),
    raw: p,
  };
}

function summarizeRainmakerStore(rm) {
  if (!isPlainObject(rm)) {
    return {
      found: false,
      activeOutcome: null,
      valueScoreCutline: null,
      backlogCount: 0,
      budgetCapUsd: null,
      spendUsd: 0,
      tokens: 0,
    };
  }
  const outcomeRaw = rm.activeOutcome || rm.outcome || rm.activeGoal || rm.goal || rm.mission;
  const activeOutcome =
    outcomeRaw !== undefined && outcomeRaw !== null
      ? sanitizeText(
          isPlainObject(outcomeRaw) ? safeStr(outcomeRaw.title || outcomeRaw.name || outcomeRaw.id) : safeStr(outcomeRaw),
          120
        ) || null
      : null;

  const valueScoreCutline = firstNonNegativeNumber(rm, [
    'valueScoreCutline',
    'cutline',
    'minValueScore',
    'valueCutline',
  ]);
  const backlogCount = Array.isArray(rm.approvedBacklog)
    ? rm.approvedBacklog.length
    : Array.isArray(rm.backlog)
      ? rm.backlog.length
      : Math.floor(nonNegativeFinite(rm.backlogCount) || 0);
  const budgetCapUsd = firstNonNegativeNumber(rm, ['budgetCapUsd', 'hardBudgetCapUsd', 'capUsd']);
  const spendUsd =
    firstNonNegativeNumber(rm, ['spendUsd', 'spentUsd', 'cumulativeSpendUsd', 'totalSpendUsd', 'costUsd']) || 0;
  const tokens =
    firstNonNegativeNumber(rm, ['totalTokens', 'tokens', 'tokensUsed', 'tokensTotal'], MAX_SAFE_TOKENS) || 0;

  return {
    found: true,
    activeOutcome,
    valueScoreCutline,
    backlogCount,
    budgetCapUsd,
    spendUsd: round4(spendUsd),
    tokens: Math.floor(tokens),
  };
}

function extractPeerTelemetry(peers, pacemaker) {
  let peerSpendUsd = pacemaker.spendUsd || 0;
  let peerTokens = pacemaker.tokens || 0;
  const peerSpendByStore = {};
  if (pacemaker.spendUsd > 0) peerSpendByStore.pacemaker = pacemaker.spendUsd;

  for (const [peerId, data] of Object.entries(peers || {})) {
    if (!isPlainObject(data)) continue;
    const spend =
      firstNonNegativeNumber(data, ['spendUsd', 'spentUsd', 'cumulativeSpendUsd', 'totalSpendUsd', 'costUsd']) || 0;
    const tokens =
      firstNonNegativeNumber(data, ['totalTokens', 'tokens', 'tokensUsed', 'tokensTotal'], MAX_SAFE_TOKENS) || 0;
    if (spend > 0) {
      peerSpendUsd = addClamped(peerSpendUsd, spend, MAX_SAFE_MAGNITUDE);
      peerSpendByStore[peerId] = round4(spend);
    }
    if (tokens > 0) {
      peerTokens = addClamped(peerTokens, Math.floor(tokens), MAX_SAFE_TOKENS);
    }
  }

  return {
    spendUsd: round4(peerSpendUsd),
    tokens: Math.floor(peerTokens),
    byStore: peerSpendByStore,
  };
}

function extractUsageFromRecord(row, sourceName) {
  if (!isPlainObject(row)) return null;
  const modelRaw = row.model || row.model_name || row.modelName || row.model_id || row.modelId;
  const model = typeof modelRaw === 'string' ? sanitizeText(modelRaw, 96) : '';
  const inputTokens =
    firstNonNegativeNumber(row, ['input_tokens', 'prompt_tokens', 'inputTokens', 'promptTokens'], MAX_SAFE_TOKENS) || 0;
  const outputTokens =
    firstNonNegativeNumber(row, ['output_tokens', 'completion_tokens', 'outputTokens', 'completionTokens'], MAX_SAFE_TOKENS) || 0;
  const explicitTotal = firstNonNegativeNumber(row, ['tokens_total', 'total_tokens', 'tokens', 'totalTokens'], MAX_SAFE_TOKENS);
  const totalTokens = explicitTotal !== null ? explicitTotal : addClamped(inputTokens, outputTokens, MAX_SAFE_TOKENS);
  const explicitCost = firstNonNegativeNumber(row, ['cost_usd', 'costUsd', 'spend_usd', 'spendUsd'], MAX_SAFE_MAGNITUDE);

  return {
    model: model || null,
    inputTokens: Math.floor(inputTokens),
    outputTokens: Math.floor(outputTokens),
    totalTokens: Math.floor(totalTokens),
    explicitTotal: explicitTotal !== null ? Math.floor(explicitTotal) : null,
    explicitCostUsd: explicitCost,
    needsPricing: Boolean(model && totalTokens > 0 && (explicitCost === null || explicitCost === 0)),
    source: sourceName,
  };
}

function readVibesModelUsage(root) {
  const annPath = path.join(root, '.ai-audit', 'annotations.jsonl');
  const st = assertNotSymlinkIfExists(annPath, '.ai-audit/annotations.jsonl');
  if (!st) {
    return { unpricedUsage: [], extraTokens: 0 };
  }
  const unpricedUsage = [];
  let extraTokens = 0;
  try {
    const raw = readRegularFileBounded(annPath, MAX_STORE_BYTES, '.ai-audit/annotations.jsonl');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) continue;
      let row;
      try {
        row = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const usage = extractUsageFromRecord(row, 'ai-audit');
      if (!usage) continue;
      // readVibesSummary already sums row.tokens_total || row.tokens; capture input+output tokens when those are omitted.
      const vibesCounted = firstNonNegativeNumber(row, ['tokens_total', 'tokens'], MAX_SAFE_TOKENS) || 0;
      if (vibesCounted === 0 && usage.totalTokens > 0) {
        extraTokens = addClamped(extraTokens, usage.totalTokens, MAX_SAFE_TOKENS);
      }
      if (usage.needsPricing) {
        unpricedUsage.push(usage);
      }
    }
  } catch {
    /* readVibesSummary already reports integrity failure */
  }
  return { unpricedUsage, extraTokens };
}

function makeSqliteError(code, message, detail = {}) {
  const err = new Error(message);
  err.code = code || 'SQLITE_QUERY_ERROR';
  err.sqliteError = {
    code: err.code,
    message: sanitizeText(safeStr(message), 200),
    dbLabel: detail.dbLabel ? sanitizeText(safeStr(detail.dbLabel), 64) : null,
    table: detail.table ? sanitizeText(safeStr(detail.table), 48) : null,
    retryable: Boolean(detail.retryable),
  };
  return err;
}

/**
 * Inspect a `sqlite_master.sql` CREATE TABLE statement to identify the highest-priority
 * allowlisted timestamp/id column and whether the table is `WITHOUT ROWID`.
 * Used strictly to select from pre-frozen static query tables (zero runtime SQL interpolation).
 */
function stripSqlCommentsLinear(sql) {
  const s = String(sql || '');
  let out = '';
  let i = 0;
  let quote = null;
  while (i < s.length) {
    const ch = s[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (s[i + 1] === quote) {
          out += quote;
          i += 2;
          continue;
        }
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      out += ' ';
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (ch === '-' && s[i + 1] === '-') {
      const nl = s.indexOf('\n', i + 2);
      out += ' ';
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function detectTableOrderSpec(createSql) {
  if (typeof createSql !== 'string' || !createSql.trim()) {
    return { orderColumn: null, withoutRowid: false };
  }
  const boundedSql = createSql.length > 65536 ? createSql.slice(0, 65536) : createSql;
  const openIdx = boundedSql.indexOf('(');
  const closeIdx = boundedSql.lastIndexOf(')');
  if (openIdx === -1 || closeIdx <= openIdx) {
    return { orderColumn: null, withoutRowid: /\bWITHOUT\s+ROWID\b/i.test(boundedSql) };
  }
  const body = stripSqlCommentsLinear(boundedSql.slice(openIdx + 1, closeIdx));
  const suffix = boundedSql.slice(closeIdx + 1);
  const withoutRowid = /\bWITHOUT\s+ROWID\b/i.test(suffix);

  // Split top-level comma-separated column/constraint clauses respecting parens & quotes
  const clauses = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')' && depth > 0) {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      clauses.push(body.slice(start, i));
      start = i + 1;
    }
  }
  clauses.push(body.slice(start));

  const tableConstraints = new Set(['primary', 'unique', 'check', 'foreign', 'constraint']);
  const columns = new Set();
  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;
    const match = clause.match(/^(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_]*))/);
    if (!match) continue;
    const colName = (match[1] || match[2] || match[3] || match[4] || '').trim().toLowerCase();
    if (!colName || tableConstraints.has(colName)) continue;
    columns.add(colName);
  }

  for (const candidate of SQLITE_ORDER_COLUMNS) {
    if (columns.has(candidate)) {
      return { orderColumn: candidate, withoutRowid };
    }
  }
  return { orderColumn: null, withoutRowid };
}

function selectStaticTableQuery(tableName, createSql) {
  if (!Object.prototype.hasOwnProperty.call(STATIC_TABLE_QUERIES, tableName)) {
    return null;
  }
  const spec = detectTableOrderSpec(createSql);
  if (spec.orderColumn && STATIC_ORDERED_TABLE_QUERIES[tableName] && STATIC_ORDERED_TABLE_QUERIES[tableName][spec.orderColumn]) {
    const variants = STATIC_ORDERED_TABLE_QUERIES[tableName][spec.orderColumn];
    return {
      sql: spec.withoutRowid ? variants.withoutRowid : variants.withRowid,
      fallbackSql: spec.withoutRowid ? STATIC_WITHOUT_ROWID_FALLBACK_QUERIES[tableName] : STATIC_TABLE_QUERIES[tableName],
      orderColumn: spec.orderColumn,
      withoutRowid: spec.withoutRowid,
    };
  }
  if (spec.withoutRowid) {
    return {
      sql: STATIC_WITHOUT_ROWID_FALLBACK_QUERIES[tableName],
      fallbackSql: null,
      orderColumn: null,
      withoutRowid: true,
    };
  }
  return {
    sql: STATIC_TABLE_QUERIES[tableName],
    fallbackSql: null,
    orderColumn: 'rowid',
    withoutRowid: false,
  };
}

/**
 * Verify a 32-byte SQLite WAL header (SQLite File Format §4.1):
 * magic (`0x377f0682` LE or `0x377f0683` BE), format version `3007000`,
 * power-of-2 page size in `[512, 65536]`, and cumulative 32-bit header checksum.
 */
function verifySqliteWalHeader(headerBuf, fileSize) {
  if (!Buffer.isBuffer(headerBuf) || headerBuf.length < 32) {
    return { ok: false, reason: 'SQLite WAL header is truncated (< 32 bytes)' };
  }
  const magic = headerBuf.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) {
    return { ok: false, reason: `SQLite WAL header has invalid magic (0x${magic.toString(16)})` };
  }
  const bigEndian = magic === 0x377f0683;
  const formatVersion = headerBuf.readUInt32BE(4);
  if (formatVersion !== 3007000) {
    return { ok: false, reason: `SQLite WAL header has unsupported format version (${formatVersion})` };
  }
  const pageSize = headerBuf.readUInt32BE(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
    return { ok: false, reason: `SQLite WAL header has invalid page size (${pageSize})` };
  }
  let s0 = 0;
  let s1 = 0;
  for (let i = 0; i < 24; i += 8) {
    const x0 = bigEndian ? headerBuf.readUInt32BE(i) : headerBuf.readUInt32LE(i);
    const x1 = bigEndian ? headerBuf.readUInt32BE(i + 4) : headerBuf.readUInt32LE(i + 4);
    s0 = (s0 + x0 + s1) >>> 0;
    s1 = (s1 + x1 + s0) >>> 0;
  }
  const storedS0 = headerBuf.readUInt32BE(24);
  const storedS1 = headerBuf.readUInt32BE(28);
  if (s0 !== storedS0 || s1 !== storedS1) {
    return { ok: false, reason: 'SQLite WAL header checksum mismatch (corrupt WAL sidecar)' };
  }
  if (typeof fileSize === 'number' && Number.isFinite(fileSize) && fileSize > 32) {
    const frameBytes = 24 + pageSize;
    if ((fileSize - 32) % frameBytes !== 0) {
      return { ok: false, reason: 'SQLite WAL sidecar has truncated or unaligned frame boundary' };
    }
  }
  return { ok: true, pageSize };
}

/**
 * Fail-closed validation of optional SQLite `-wal` and `-shm` sidecar files.
 * Rejects symlinked sidecars and corrupt/truncated non-empty `-wal` files so
 * `-readonly` sqlite3 cannot silently ignore a corrupted WAL and serve stale rows.
 */
function validateSqliteWalSidecar(dbPath, dbLabel = null) {
  const resolved = path.resolve(dbPath);
  const label = dbLabel || sanitizeText(path.basename(resolved), 64);

  for (const suffix of ['-wal', '-shm']) {
    const sidecarPath = `${resolved}${suffix}`;
    const st = assertNotSymlinkIfExists(sidecarPath, `SQLite ${suffix} sidecar`);
    if (st && !st.isFile()) {
      throw makeSqliteError(
        'SQLITE_WAL_CORRUPT',
        `Invalid SQLite ${suffix} sidecar: must be a regular file`,
        { dbLabel: label }
      );
    }
  }

  const walPath = `${resolved}-wal`;
  const walStat = assertNotSymlinkIfExists(walPath, 'SQLite -wal sidecar');
  if (!walStat || walStat.size === 0) {
    return { present: Boolean(walStat), valid: true };
  }
  if (walStat.size < 32) {
    throw makeSqliteError(
      'SQLITE_WAL_CORRUPT',
      'SQLite WAL sidecar header is truncated (< 32 bytes)',
      { dbLabel: label }
    );
  }
  const { buffer, fileSize } = readRegularHeadBounded(walPath, 32, 'SQLite -wal sidecar', null, false);
  const verified = verifySqliteWalHeader(buffer, fileSize);
  if (!verified.ok) {
    throw makeSqliteError('SQLITE_WAL_CORRUPT', verified.reason, { dbLabel: label });
  }
  return { present: true, valid: true, pageSize: verified.pageSize };
}

/**
 * Validate a candidate SQLite DB path fail-closed (no ancestor or leaf symlinks,
 * must be a regular file when present, and any `-wal`/`-shm` sidecars must not be symlinks).
 * Throws on symlink or non-regular file.
 */
function validateSqliteDbPath(dbPath) {
  const resolved = path.resolve(dbPath);
  assertNoAncestorSymlinks(resolved, 'SQLite ledger DB');
  const st = assertNotSymlinkIfExists(resolved, 'SQLite ledger DB');
  if (!st) return null;
  if (!st.isFile()) {
    throw new Error(`Invalid SQLite ledger DB: must be a regular file (${path.basename(resolved)})`);
  }
  for (const suffix of ['-wal', '-shm']) {
    const sidecarStat = assertNotSymlinkIfExists(`${resolved}${suffix}`, `SQLite ${suffix} sidecar`);
    if (sidecarStat && !sidecarStat.isFile()) {
      throw makeSqliteError(
        'SQLITE_WAL_CORRUPT',
        `Invalid SQLite ${suffix} sidecar: must be a regular file`,
        { dbLabel: sanitizeText(path.basename(resolved), 64) }
      );
    }
  }
  return resolved;
}

function locateCrewSqliteDb(options = {}, env = process.env) {
  if (options.dbPath) {
    const validated = validateSqliteDbPath(options.dbPath);
    if (!validated) {
      return { found: false, reason: 'Specified SQLite ledger DB does not exist' };
    }
    return { found: true, dbPath: validated, label: sanitizeText(path.basename(validated), 64) };
  }

  const crewDir = resolveCrewConfigDir(env);
  const dirStat = assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  if (!dirStat || !dirStat.isDirectory()) {
    return { found: false, reason: 'Crew SQLite ledger DB not found' };
  }

  for (const rel of CREW_SQLITE_CANDIDATES) {
    const candidate = path.join(crewDir, rel);
    const validated = validateSqliteDbPath(candidate);
    if (validated) {
      return { found: true, dbPath: validated, label: sanitizeText(path.basename(validated), 64) };
    }
  }

  return { found: false, reason: 'Crew SQLite ledger DB not found' };
}

function classifySqliteFailure(res) {
  const stderr = safeStr(res && res.stderr).trim();
  const status = res && typeof res.status === 'number' ? res.status : null;
  if (res && res.error) {
    if (res.error.code === 'ENOENT') {
      return { errorCode: 'SQLITE_NOT_FOUND', reason: 'sqlite3 binary not found', retryable: false };
    }
    if (res.error.code === 'ETIMEDOUT') {
      return { errorCode: 'SQLITE_LOCKED', reason: 'sqlite3 query timed out waiting for database lock', retryable: true };
    }
    return {
      errorCode: 'SQLITE_IO_ERROR',
      reason: `sqlite3 execution failed (${safeStr(res.error.code || 'unknown')})`,
      retryable: false,
    };
  }
  if (/no such column/i.test(stderr)) {
    return { errorCode: 'SQLITE_NO_SUCH_COLUMN', reason: 'sqlite3 column unavailable for static order query', retryable: false };
  }
  if (
    status === 5 ||
    status === 6 ||
    /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED|\(5\)|\(6\)/i.test(stderr)
  ) {
    return {
      errorCode: 'SQLITE_LOCKED',
      reason: 'SQLite ledger database is locked (busy/exclusive lock held)',
      retryable: true,
    };
  }
  if (
    status === 11 ||
    status === 26 ||
    /file is not a database|database disk image is malformed|malformed|corrupt|not a database|SQLITE_CORRUPT|SQLITE_NOTADB|\(11\)|\(26\)/i.test(stderr)
  ) {
    return {
      errorCode: 'SQLITE_CORRUPT',
      reason: 'SQLite ledger database image is corrupt or not a valid SQLite database',
      retryable: false,
    };
  }
  if (
    status === 10 ||
    status === 14 ||
    /disk i\/o error|unable to open|cannot open|SQLITE_IOERR|SQLITE_CANTOPEN|\(10\)|\(14\)/i.test(stderr)
  ) {
    return {
      errorCode: 'SQLITE_IO_ERROR',
      reason: 'SQLite ledger database I/O or open error',
      retryable: false,
    };
  }
  return {
    errorCode: 'SQLITE_QUERY_ERROR',
    reason: `sqlite3 exited with code ${status}`,
    retryable: false,
  };
}

function runStaticSqliteJsonQuery(dbPath, sql, env, spawnFn, sqliteBin = 'sqlite3') {
  const execSpawn = typeof spawnFn === 'function' ? spawnFn : spawnSync;
  const cmd = typeof spawnFn === 'function' ? 'sqlite3' : sqliteBin || 'sqlite3';
  const res = execSpawn(cmd, ['-readonly', '-json', dbPath, sql], {
    shell: false,
    env: scrubChildEnv(env),
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: SQLITE_TIMEOUT_MS,
    maxBuffer: SQLITE_MAX_BUFFER_BYTES,
    encoding: 'utf8',
  });
  if (res.error || res.status !== 0) {
    const classified = classifySqliteFailure(res);
    return {
      ok: false,
      errorCode: classified.errorCode,
      reason: classified.reason,
      retryable: classified.retryable,
      rows: [],
    };
  }
  const text = safeStr(res.stdout).trim();
  if (!text) return { ok: true, errorCode: null, reason: null, retryable: false, rows: [] };
  try {
    const parsed = JSON.parse(text);
    return { ok: true, errorCode: null, reason: null, retryable: false, rows: Array.isArray(parsed) ? parsed : [] };
  } catch {
    return {
      ok: false,
      errorCode: 'SQLITE_CORRUPT',
      reason: 'sqlite3 returned invalid JSON',
      retryable: false,
      rows: [],
    };
  }
}

function readCrewSqliteLedger(options = {}, env = process.env) {
  const empty = {
    available: false,
    reason: null,
    label: null,
    tables: [],
    rowCount: 0,
    rowLimit: SQLITE_ROW_LIMIT,
    truncated: false,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    vvPoints: 0,
    failedRuns: 0,
    unpricedUsage: [],
  };

  // Validate DB path first so symlinked DBs/sidecars ALWAYS fail closed even if sqlite3 is absent.
  const located = locateCrewSqliteDb(options, env);
  if (!located.found) {
    return { ...empty, reason: located.reason };
  }

  // Fail closed on corrupt/truncated WAL sidecar before opening DB in -readonly mode.
  validateSqliteWalSidecar(located.dbPath, located.label);

  let sqliteBin = 'sqlite3';
  if (typeof options.spawnFn !== 'function') {
    sqliteBin = findExecutableOnPath('sqlite3', env);
    if (!sqliteBin) {
      return { ...empty, label: located.label, reason: 'sqlite3 binary not found on PATH' };
    }
  }

  const listRes = runStaticSqliteJsonQuery(located.dbPath, SQL_LIST_TABLES, env, options.spawnFn, sqliteBin);
  if (!listRes.ok) {
    if (listRes.errorCode === 'SQLITE_NOT_FOUND') {
      return { ...empty, label: located.label, reason: listRes.reason };
    }
    throw makeSqliteError(listRes.errorCode, listRes.reason, {
      dbLabel: located.label,
      retryable: listRes.retryable,
    });
  }

  const discoveredEntries = [];
  for (const r of listRes.rows) {
    if (!isPlainObject(r) || typeof r.name !== 'string') continue;
    const name = r.name.trim();
    if (!name || !Object.prototype.hasOwnProperty.call(STATIC_TABLE_QUERIES, name)) continue;
    discoveredEntries.push({
      name,
      createSql: typeof r.sql === 'string' ? r.sql : null,
    });
  }

  let rowCount = 0;
  let truncated = false;
  let costUsd = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let vvPoints = 0;
  let failedRuns = 0;
  const unpricedUsage = [];
  const queriedTables = [];

  for (const entry of discoveredEntries) {
    const tableName = entry.name;
    const plan = selectStaticTableQuery(tableName, entry.createSql);
    if (!plan) continue;
    let queryRes = runStaticSqliteJsonQuery(located.dbPath, plan.sql, env, options.spawnFn, sqliteBin);
    if (!queryRes.ok && queryRes.errorCode === 'SQLITE_NO_SUCH_COLUMN' && plan.fallbackSql && plan.fallbackSql !== plan.sql) {
      queryRes = runStaticSqliteJsonQuery(located.dbPath, plan.fallbackSql, env, options.spawnFn, sqliteBin);
    }
    if (!queryRes.ok) {
      throw makeSqliteError(queryRes.errorCode, queryRes.reason, {
        dbLabel: located.label,
        table: tableName,
        retryable: queryRes.retryable,
      });
    }
    queriedTables.push(sanitizeText(tableName, 48));
    if (queryRes.rows.length >= SQLITE_ROW_LIMIT) {
      truncated = true;
    }
    for (const row of queryRes.rows) {
      if (!isPlainObject(row)) continue;
      rowCount += 1;
      const usage = extractUsageFromRecord(row, `sqlite:${tableName}`);
      if (usage) {
        if (usage.explicitCostUsd !== null) costUsd = addClamped(costUsd, usage.explicitCostUsd, MAX_SAFE_MAGNITUDE);
        inputTokens = addClamped(inputTokens, usage.inputTokens, MAX_SAFE_TOKENS);
        outputTokens = addClamped(outputTokens, usage.outputTokens, MAX_SAFE_TOKENS);
        totalTokens = addClamped(totalTokens, usage.totalTokens, MAX_SAFE_TOKENS);
        if (usage.needsPricing) unpricedUsage.push(usage);
      }
      const vv = firstNonNegativeNumber(row, ['vv_points', 'vvPoints', 'vv_accepted', 'vv'], MAX_SAFE_MAGNITUDE);
      if (vv !== null) vvPoints = addClamped(vvPoints, vv, MAX_SAFE_MAGNITUDE);
      const status = safeStr(row.status !== undefined ? row.status : row.outcome).trim().toLowerCase();
      if (status === 'failed' || status === 'error' || status === 'breached' || status === 'fail') {
        failedRuns += 1;
      }
    }
  }

  return {
    available: true,
    reason: null,
    label: located.label,
    dbPath: located.dbPath,
    tables: queriedTables,
    rowCount,
    rowLimit: SQLITE_ROW_LIMIT,
    truncated,
    costUsd: round4(costUsd),
    inputTokens: Math.floor(inputTokens),
    outputTokens: Math.floor(outputTokens),
    totalTokens: Math.floor(totalTokens),
    vvPoints: round2(vvPoints),
    failedRuns,
    unpricedUsage,
  };
}

function makeIntegrityError(message) {
  const err = new Error(message);
  err.code = 'DATASET_INTEGRITY_ERROR';
  return err;
}

function isSafeRelativeBundlePath(relPath) {
  if (typeof relPath !== 'string') return false;
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.includes('\0')) return false;
  if (path.isAbsolute(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(trimmed)) return false;
  const parts = trimmed.split(/[\\/]+/);
  if (parts.some((seg) => seg === '..' || seg === '')) return false;
  return true;
}

/**
 * Load and SHA-256-verify Crew's offline `$CREW_CONFIG_DIR/datasets/litellm-model-pricing/`
 * bundle. Degrades gracefully when unsynced (zero inline pricing tables), and FAILS CLOSED
 * (throws `DATASET_INTEGRITY_ERROR`) on symlink tampering, path traversal, or SHA-256 mismatch.
 */
function loadLitellmPricingDataset(env = process.env, options = {}) {
  const datasetDir = options.pricingDatasetDir
    ? path.resolve(options.pricingDatasetDir)
    : path.join(resolveCrewConfigDir(env), 'datasets', 'litellm-model-pricing');

  // Check ancestor symlinks FIRST so a symlinked datasets/ parent fails closed even if datasetDir is absent.
  try {
    assertNoAncestorSymlinks(datasetDir, 'litellm-model-pricing dataset dir');
  } catch (err) {
    throw makeIntegrityError(err.message);
  }

  let dirStat;
  try {
    dirStat = assertNotSymlinkIfExists(datasetDir, 'litellm-model-pricing dataset dir');
  } catch (err) {
    throw makeIntegrityError(err.message);
  }
  if (!dirStat) {
    return {
      available: false,
      status: 'unsynced',
      version: null,
      pricingSource: 'none (unsynced)',
      models: null,
      hint: 'Run crew datasets sync --dataset litellm-model-pricing when online',
    };
  }
  if (!dirStat.isDirectory()) {
    throw makeIntegrityError('litellm-model-pricing dataset path is not a directory');
  }

  try {
    assertNoSymlinksInTree(datasetDir, 'litellm-model-pricing dataset dir');
  } catch (err) {
    throw makeIntegrityError(err.message);
  }

  const currentPath = path.join(datasetDir, 'current.json');
  const currentStat = assertNotSymlinkIfExists(currentPath, 'litellm-model-pricing/current.json');
  if (!currentStat) {
    return {
      available: false,
      status: 'unsynced',
      version: null,
      pricingSource: 'none (unsynced)',
      models: null,
      hint: 'Run crew datasets sync --dataset litellm-model-pricing when online',
    };
  }

  let pointer;
  try {
    pointer = JSON.parse(
      readRegularFileBounded(currentPath, MAX_CONFIG_BYTES, 'litellm-model-pricing/current.json')
    );
  } catch (err) {
    throw makeIntegrityError(`Invalid litellm-model-pricing/current.json: ${err.message}`);
  }
  if (!isPlainObject(pointer)) {
    throw makeIntegrityError('litellm-model-pricing/current.json must be a JSON object');
  }

  let expectedSha256 = typeof pointer.sha256 === 'string' ? pointer.sha256.trim().toLowerCase() : '';
  let relBundlePath =
    pointer.file || pointer.path || pointer.bundle || pointer.bundlePath || null;

  if (!relBundlePath && Array.isArray(pointer.files) && pointer.files.length > 0 && isPlainObject(pointer.files[0])) {
    relBundlePath = pointer.files[0].path || pointer.files[0].file || null;
    if (!expectedSha256 && typeof pointer.files[0].sha256 === 'string') {
      expectedSha256 = pointer.files[0].sha256.trim().toLowerCase();
    }
  }

  if (!/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw makeIntegrityError('litellm-model-pricing/current.json missing valid 64-hex sha256 digest');
  }
  if (!isSafeRelativeBundlePath(relBundlePath)) {
    throw makeIntegrityError('litellm-model-pricing/current.json contains unsafe bundle path');
  }

  const trimmedRelPath = relBundlePath.trim();
  const resolvedBundlePath = assertContainedPath(
    datasetDir,
    path.join(datasetDir, trimmedRelPath),
    'litellm-model-pricing bundle'
  );
  const rawBundleBuf = readRegularBufferBounded(
    resolvedBundlePath,
    MAX_PRICING_BUNDLE_BYTES,
    'litellm-model-pricing bundle'
  );

  const actualSha256 = crypto.createHash('sha256').update(rawBundleBuf).digest('hex');
  const expectedBuf = Buffer.from(expectedSha256, 'hex');
  const actualBuf = Buffer.from(actualSha256, 'hex');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw makeIntegrityError(
      'Integrity check failed for litellm-model-pricing bundle: SHA-256 mismatch'
    );
  }

  let rawBundle;
  try {
    rawBundle = UTF8_FATAL_DECODER.decode(rawBundleBuf);
  } catch {
    throw makeIntegrityError('Verified litellm-model-pricing bundle is not valid UTF-8');
  }

  let bundleObj;
  try {
    bundleObj = JSON.parse(rawBundle);
  } catch {
    throw makeIntegrityError('Verified litellm-model-pricing bundle is not valid JSON');
  }
  if (!isPlainObject(bundleObj)) {
    throw makeIntegrityError('Verified litellm-model-pricing bundle root must be a JSON object');
  }

  const models = isPlainObject(bundleObj.models)
    ? bundleObj.models
    : isPlainObject(bundleObj.prices)
      ? bundleObj.prices
      : bundleObj;
  const version =
    typeof pointer.version === 'string' && pointer.version.trim()
      ? sanitizeText(pointer.version.trim(), 48)
      : null;

  return {
    available: true,
    status: 'verified',
    version,
    pricingSource: version ? `litellm-model-pricing:${version}` : 'litellm-model-pricing',
    models,
    hint: null,
  };
}

function lookupModelPricing(models, modelName) {
  if (!isPlainObject(models) || typeof modelName !== 'string' || !modelName) return null;
  if (Object.prototype.hasOwnProperty.call(models, modelName) && isPlainObject(models[modelName])) {
    return models[modelName];
  }
  const lower = modelName.toLowerCase();
  const stripped = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower;
  for (const [key, entry] of Object.entries(models)) {
    if (!isPlainObject(entry)) continue;
    const keyLower = key.toLowerCase();
    if (keyLower === lower || keyLower === stripped || keyLower.endsWith(`/${stripped}`)) {
      return entry;
    }
  }
  return null;
}

function extractTokenRates(entry) {
  if (!isPlainObject(entry)) return null;
  let inRate = firstNonNegativeNumber(entry, ['input_cost_per_token', 'inputCostPerToken']);
  let outRate = firstNonNegativeNumber(entry, ['output_cost_per_token', 'outputCostPerToken']);
  if (inRate === null) {
    const inPerM = firstNonNegativeNumber(entry, [
      'input_cost_per_million',
      'inputCostPerMillion',
      'input_per_1m_usd',
    ]);
    if (inPerM !== null) inRate = inPerM / 1_000_000;
  }
  if (outRate === null) {
    const outPerM = firstNonNegativeNumber(entry, [
      'output_cost_per_million',
      'outputCostPerMillion',
      'output_per_1m_usd',
    ]);
    if (outPerM !== null) outRate = outPerM / 1_000_000;
  }
  if (inRate === null && outRate === null) return null;
  return {
    inputCostPerToken: inRate !== null ? inRate : outRate,
    outputCostPerToken: outRate !== null ? outRate : inRate,
  };
}

function estimateUnpricedModelBurnUsd(usageRecords, pricingModels) {
  if (!Array.isArray(usageRecords) || usageRecords.length === 0 || !isPlainObject(pricingModels)) {
    return { estimatedUsd: 0, pricedCount: 0, unpricedCount: Array.isArray(usageRecords) ? usageRecords.length : 0 };
  }
  let estimatedUsd = 0;
  let pricedCount = 0;
  let unpricedCount = 0;

  for (const rec of usageRecords) {
    const entry = lookupModelPricing(pricingModels, rec.model);
    const rates = extractTokenRates(entry);
    if (!rates) {
      unpricedCount += 1;
      continue;
    }
    let cost = 0;
    if (rec.inputTokens > 0 || rec.outputTokens > 0) {
      cost =
        rec.inputTokens * rates.inputCostPerToken +
        rec.outputTokens * rates.outputCostPerToken;
    } else if (rec.totalTokens > 0) {
      cost = rec.totalTokens * rates.inputCostPerToken;
    }
    if (Number.isFinite(cost) && cost >= 0) {
      estimatedUsd = addClamped(estimatedUsd, cost, MAX_SAFE_MAGNITUDE);
      pricedCount += 1;
    } else {
      unpricedCount += 1;
    }
  }

  return {
    estimatedUsd: round4(estimatedUsd),
    pricedCount,
    unpricedCount,
  };
}

function evaluateBudgetBurnAlert({ capUsd, burnUsd }) {
  const safeCap = nonNegativeFinite(capUsd) !== null ? round2(capUsd) : DEFAULT_CHARTER.hardBudgetCapUsd;
  const safeBurn = nonNegativeFinite(burnUsd) !== null ? round4(burnUsd) : 0;
  const runwayUsd = round4(Math.max(0, safeCap - safeBurn));
  const burnPct =
    safeCap > 0 ? round2((safeBurn / safeCap) * 100) : safeBurn > 0 ? 100 : 0;

  let status = 'ok';
  let severity = 'none';
  let triggered = false;
  let message = `Spend $${safeBurn.toFixed(2)} / $${safeCap.toFixed(2)} cap (${burnPct.toFixed(1)}%), runway $${runwayUsd.toFixed(2)}.`;

  if (burnPct >= BUDGET_CRITICAL_PCT || (safeCap === 0 && safeBurn > 0)) {
    status = 'critical';
    severity = 'critical';
    triggered = true;
    message = `CRITICAL budget breach: $${safeBurn.toFixed(2)} spent vs $${safeCap.toFixed(2)} cap (${burnPct.toFixed(1)}%).`;
  } else if (burnPct >= BUDGET_WARN_PCT) {
    status = 'warn';
    severity = 'warn';
    triggered = true;
    message = `WARNING budget burn: $${safeBurn.toFixed(2)} spent vs $${safeCap.toFixed(2)} cap (${burnPct.toFixed(1)}%), runway $${runwayUsd.toFixed(2)}.`;
  }

  return {
    status,
    severity,
    triggered,
    capUsd: safeCap,
    burnUsd: safeBurn,
    runwayUsd,
    burnPct,
    thresholds: {
      warnPct: BUDGET_WARN_PCT,
      criticalPct: BUDGET_CRITICAL_PCT,
    },
    message: sanitizeText(message, 200),
  };
}

function evaluateEnclaveViolations({
  compartment,
  enclaveId,
  ledgerEnclaveId,
  enclaveFlag,
  allowNetworkFlag,
  rawLedger,
  rawCrewPolicy,
  crewPolicy,
  peers,
  pacemaker,
  inboxItems,
  decisionLog,
  rawDecisionsText,
  rawAuditTexts,
  env,
}) {
  const violations = [];
  const add = (code, severity, source, message, extra = {}) => {
    violations.push({
      code,
      severity,
      source: sanitizeText(safeStr(source || 'workspace'), 64),
      message: sanitizeText(safeStr(message || ''), 200),
      ...extra,
    });
  };

  const crewRegulatedComp = Boolean(crewPolicy && REGULATED_COMPARTMENTS.has(crewPolicy.compartment));
  const isRegulatedComp = REGULATED_COMPARTMENTS.has(compartment) || crewRegulatedComp;
  const effectiveRegComp = REGULATED_COMPARTMENTS.has(compartment)
    ? compartment
    : crewRegulatedComp
      ? crewPolicy.compartment
      : null;
  const isRegulated = isRegulatedComp || Boolean(enclaveId) || Boolean(crewPolicy && crewPolicy.enclaveId);
  const enclaveActive = Boolean(enclaveFlag || isRegulated);

  // 1a. Reject unrecognized compartment strings in raw .headhoncho.json or .crew.json (never silently coerce)
  if (rawLedger && rawLedger.found && isPlainObject(rawLedger.parsed)) {
    const rawCompVal = rawLedger.parsed.compartment;
    if (rawCompVal !== undefined && rawCompVal !== null && rawCompVal !== '') {
      const normComp = typeof rawCompVal === 'string' ? rawCompVal.trim().toLowerCase() : '';
      if (!COMPARTMENTS.includes(normComp)) {
        add(
          'INVALID_COMPARTMENT',
          'critical',
          rawLedger.source || HEADHONCHO_FILE,
          `Unrecognized compartment "${sanitizeText(safeStr(rawCompVal), 32)}" in ${rawLedger.source || HEADHONCHO_FILE}; expected one of ${COMPARTMENTS.join(', ')}.`
        );
      }
      if (normComp === 'commercial' && typeof rawLedger.parsed.enclaveId === 'string' && rawLedger.parsed.enclaveId.trim()) {
        add(
          'COMPARTMENT_MISMATCH',
          'critical',
          rawLedger.source || HEADHONCHO_FILE,
          `Ledger declares commercial compartment with non-null enclaveId "${sanitizeText(rawLedger.parsed.enclaveId.trim(), 32)}".`
        );
      }
    }
  }
  if (rawCrewPolicy && rawCrewPolicy.found && isPlainObject(rawCrewPolicy.parsed)) {
    const rawCrewCompVal = rawCrewPolicy.parsed.compartment;
    if (rawCrewCompVal !== undefined && rawCrewCompVal !== null && rawCrewCompVal !== '') {
      const normCrewComp = typeof rawCrewCompVal === 'string' ? rawCrewCompVal.trim().toLowerCase() : '';
      if (!COMPARTMENTS.includes(normCrewComp)) {
        add(
          'INVALID_COMPARTMENT',
          'critical',
          CREW_POLICY_FILE,
          `Unrecognized compartment "${sanitizeText(safeStr(rawCrewCompVal), 32)}" in ${CREW_POLICY_FILE}; expected one of ${COMPARTMENTS.join(', ')}.`
        );
      }
      if (normCrewComp === 'commercial' && typeof rawCrewPolicy.parsed.enclaveId === 'string' && rawCrewPolicy.parsed.enclaveId.trim()) {
        add(
          'COMPARTMENT_MISMATCH',
          'critical',
          CREW_POLICY_FILE,
          `Policy .crew.json declares commercial compartment with non-null enclaveId "${sanitizeText(rawCrewPolicy.parsed.enclaveId.trim(), 32)}".`
        );
      }
    }
  }

  // 1. Regulated compartment without enclaveId (also catch missing enclaveId in .headhoncho.json even when .crew.json sets one)
  if (isRegulatedComp && (!enclaveId || (rawLedger && rawLedger.found && !ledgerEnclaveId))) {
    add(
      'REGULATED_MISSING_ENCLAVE_ID',
      'critical',
      HEADHONCHO_FILE,
      `Regulated compartment "${effectiveRegComp || compartment}" requires a non-null enclaveId.`
    );
  }

  // 2. Weakened Chairman Veto rails in raw .headhoncho.json (checked BEFORE sanitizeLedger coercion)
  if (rawLedger && rawLedger.found && isPlainObject(rawLedger.parsed)) {
    const hasExplicitVeto = Object.prototype.hasOwnProperty.call(rawLedger.parsed, 'vetoRails');
    const rawVeto = isPlainObject(rawLedger.parsed.vetoRails) ? rawLedger.parsed.vetoRails : null;
    for (const rail of NON_OVERRIDABLE_VETO_RAILS) {
      if (hasExplicitVeto && !rawVeto) {
        add(
          'WEAKENED_VETO_RAIL',
          'critical',
          rawLedger.source || HEADHONCHO_FILE,
          `Non-overridable Chairman Veto rails object is tampered (non-object) for vetoRails.${rail}.`,
          { rail }
        );
      } else if (rawVeto && Object.prototype.hasOwnProperty.call(rawVeto, rail) && rawVeto[rail] !== true) {
        add(
          'WEAKENED_VETO_RAIL',
          'critical',
          rawLedger.source || HEADHONCHO_FILE,
          `Non-overridable Chairman Veto rail vetoRails.${rail} is not strictly true.`,
          { rail }
        );
      } else if (isRegulated && (!rawVeto || rawVeto[rail] !== true)) {
        add(
          'WEAKENED_VETO_RAIL',
          'critical',
          rawLedger.source || HEADHONCHO_FILE,
          `Regulated enclave (${enclaveId || effectiveRegComp || compartment}) requires vetoRails.${rail} === true.`,
          { rail }
        );
      }
    }
  }

  // 3. Compartment / enclave mismatch between .headhoncho.json and .crew.json (symmetric)
  if (crewPolicy && crewPolicy.compartment) {
    const rawLedgerComp =
      rawLedger && rawLedger.found && isPlainObject(rawLedger.parsed) && typeof rawLedger.parsed.compartment === 'string'
        ? rawLedger.parsed.compartment.trim().toLowerCase()
        : null;
    const validLedgerComp = rawLedgerComp && COMPARTMENTS.includes(rawLedgerComp) ? rawLedgerComp : null;
    if (crewRegulatedComp && compartment !== crewPolicy.compartment) {
      add(
        'COMPARTMENT_MISMATCH',
        'critical',
        CREW_POLICY_FILE,
        `Policy .crew.json requires compartment "${crewPolicy.compartment}" but HeadHoncho ledger is "${compartment}".`
      );
    } else if (validLedgerComp && validLedgerComp !== crewPolicy.compartment) {
      add(
        'COMPARTMENT_MISMATCH',
        'critical',
        CREW_POLICY_FILE,
        `HeadHoncho ledger compartment "${validLedgerComp}" conflicts with .crew.json compartment "${crewPolicy.compartment}".`
      );
    }
  }
  const effectiveLedgerEnclave = rawLedger && rawLedger.found ? ledgerEnclaveId : enclaveId;
  if (crewPolicy && crewPolicy.enclaveId && effectiveLedgerEnclave && crewPolicy.enclaveId !== effectiveLedgerEnclave) {
    add(
      'COMPARTMENT_MISMATCH',
      'critical',
      CREW_POLICY_FILE,
      `Policy .crew.json enclaveId "${crewPolicy.enclaveId}" conflicts with ledger enclaveId "${effectiveLedgerEnclave}".`
    );
  }

  // 4. Cross-compartment bleed checks (commercial stores AND cross-enclave regulated declarations)
  const bleedTargets = [];
  if (rawLedger && rawLedger.found && rawLedger.parsed) {
    bleedTargets.push([rawLedger.source || HEADHONCHO_FILE, rawLedger.parsed]);
  }
  if (rawCrewPolicy && rawCrewPolicy.found && rawCrewPolicy.parsed) {
    bleedTargets.push([CREW_POLICY_FILE, rawCrewPolicy.parsed]);
  }
  if (pacemaker && pacemaker.found && pacemaker.raw) {
    bleedTargets.push([PACEMAKER_FILE, pacemaker.raw]);
  }
  for (const [peerId, peerData] of Object.entries(peers || {})) {
    bleedTargets.push([`.${peerId}.json`, peerData]);
  }
  if (Array.isArray(inboxItems) && inboxItems.length > 0) {
    bleedTargets.push([RAINMAKER_INBOX_FILE, inboxItems]);
  }
  if (typeof rawDecisionsText === 'string' && rawDecisionsText.length > 0) {
    bleedTargets.push([DECISIONS_LOG_FILE, rawDecisionsText]);
  } else if (Array.isArray(decisionLog) && decisionLog.length > 0) {
    bleedTargets.push([DECISIONS_LOG_FILE, decisionLog]);
  }
  if (Array.isArray(rawAuditTexts)) {
    for (const [auditLabel, auditText] of rawAuditTexts) {
      if (typeof auditText === 'string' && auditText.length > 0) {
        bleedTargets.push([auditLabel, auditText]);
      }
    }
  }

  const checkDeclaredComp = (storeName, obj) => {
    if (!isPlainObject(obj)) return;
    const peerComp = typeof obj.compartment === 'string' ? obj.compartment.trim().toLowerCase() : '';
    const peerEnclave = typeof obj.enclaveId === 'string' ? obj.enclaveId.trim() : '';
    if (!isRegulated) {
      if (REGULATED_COMPARTMENTS.has(peerComp)) {
        add(
          'CROSS_COMPARTMENT_BLEED',
          'critical',
          storeName,
          `Store ${storeName} declares regulated compartment "${peerComp}" inside commercial workspace.`
        );
      } else if (peerEnclave) {
        add(
          'CROSS_COMPARTMENT_BLEED',
          'critical',
          storeName,
          `Store ${storeName} declares enclaveId "${sanitizeText(peerEnclave, 32)}" inside commercial workspace.`
        );
      }
    } else {
      if (effectiveRegComp && REGULATED_COMPARTMENTS.has(peerComp) && peerComp !== effectiveRegComp) {
        add(
          'CROSS_COMPARTMENT_BLEED',
          'critical',
          storeName,
          `Store ${storeName} declares conflicting regulated compartment "${peerComp}" inside "${effectiveRegComp}" enclave.`
        );
      }
      if (
        peerEnclave &&
        enclaveId &&
        peerEnclave.toLowerCase() !== String(enclaveId).trim().toLowerCase()
      ) {
        add(
          'CROSS_COMPARTMENT_BLEED',
          'critical',
          storeName,
          `Store ${storeName} declares conflicting enclaveId "${sanitizeText(peerEnclave, 32)}" inside enclave "${sanitizeText(String(enclaveId), 32)}".`
        );
      }
    }
  };

  for (const [storeName, payload] of bleedTargets) {
    if (!isRegulated) {
      const marking = findRegulatedMarking(payload);
      if (marking) {
        add(
          'CROSS_COMPARTMENT_BLEED',
          'critical',
          storeName,
          `Regulated marking "${sanitizeText(marking, 32)}" detected in commercial store ${storeName}.`,
          { marking: sanitizeText(marking, 32) }
        );
      }
    }
    if (isPlainObject(payload)) {
      checkDeclaredComp(storeName, payload);
    } else if (Array.isArray(payload)) {
      for (const item of payload) {
        checkDeclaredComp(storeName, item);
      }
    }
  }

  // 5. Active external network flags under --enclave or regulated compartment
  if (enclaveActive) {
    if (allowNetworkFlag) {
      add(
        'ENCLAVE_EXTERNAL_NETWORK_ACTIVE',
        'critical',
        'cli',
        'External network flag cannot be enabled under --enclave or regulated compartment.'
      );
    }
    const safeEnv = env || process.env;
    for (const envKey of EXTERNAL_NETWORK_ENV_FLAGS) {
      if (isTruthyEnvFlag(safeEnv[envKey])) {
        add(
          'ENCLAVE_EXTERNAL_NETWORK_ACTIVE',
          'critical',
          `env:${envKey}`,
          `External network env flag ${envKey} is active under enclave mode.`
        );
      }
    }
    if (safeEnv.SLOP_SERVER_URL && safeStr(safeEnv.SLOP_SERVER_URL).trim()) {
      add(
        'ENCLAVE_EXTERNAL_NETWORK_ACTIVE',
        'critical',
        'env:SLOP_SERVER_URL',
        'External SLOP_SERVER_URL endpoint is set under enclave mode.'
      );
    }
    const checkNetworkFields = (srcName, obj) => {
      if (!isPlainObject(obj)) return;
      const netMode = typeof obj.networkMode === 'string' ? obj.networkMode.trim().toLowerCase() : '';
      if (
        isTruthyEnvFlag(obj.allowExternalNetwork) ||
        isTruthyEnvFlag(obj.externalNetwork) ||
        isTruthyEnvFlag(obj.mcpExternalEnabled) ||
        netMode === 'online' ||
        netMode === 'external'
      ) {
        add(
          'ENCLAVE_EXTERNAL_NETWORK_ACTIVE',
          'critical',
          srcName,
          `External network configuration enabled in ${srcName} under enclave mode.`
        );
      }
    };
    if (rawLedger && rawLedger.parsed) checkNetworkFields(rawLedger.source || HEADHONCHO_FILE, rawLedger.parsed);
    if (rawCrewPolicy && rawCrewPolicy.parsed) checkNetworkFields(CREW_POLICY_FILE, rawCrewPolicy.parsed);
  }

  return violations;
}

const SANITIZE_DEEP_MAX_NODES = 50000;

function sanitizeValueDeep(value, maxStrLen = 200, depth = 0, ancestors = new WeakSet(), state = { nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > SANITIZE_DEEP_MAX_NODES) return '[truncated]';
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    // Preserve valid ISO-8601 UTC timestamps verbatim while sanitizing all other strings.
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
  // Iterate by Unicode code points so surrogate pairs are never split.
  for (const ch of s) {
    const chBytes = Buffer.byteLength(JSON.stringify(ch), 'utf8') - 2;
    if (used + chBytes > target) break;
    out += ch;
    used += chBytes;
  }
  return out.trimEnd() + ellipsis;
}

/**
 * Deterministically cap the JSON payload to `<= maxBytes` UTF-8 bytes without
 * dropping required top-level schema keys (`brief`, `roi`, `alerts`, `sources`, `truncated`).
 */
function boundPayloadToMaxBytes(fullReport, maxBytes = MAX_STDOUT_BYTES) {
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= MIN_STDOUT_BYTES
      ? Math.min(maxBytes, MAX_STDOUT_BYTES)
      : MAX_STDOUT_BYTES;
  const candidate = cloneJson(fullReport);
  candidate.truncated = false;

  const originalViolationCount =
    candidate.alerts && typeof candidate.alerts.enclaveViolationCount === 'number'
      ? candidate.alerts.enclaveViolationCount
      : candidate.alerts && Array.isArray(candidate.alerts.enclaveViolations)
        ? candidate.alerts.enclaveViolations.length
        : 0;

  if (serializedBytes(candidate) <= cap) {
    return candidate;
  }

  candidate.truncated = true;

  // Stage 1: Progressively trim source detail arrays while preserving counts
  const detailLimits = [5, 2, 0];
  for (const limit of detailLimits) {
    if (candidate.sources) {
      if (candidate.sources.pacemaker && Array.isArray(candidate.sources.pacemaker.stalledTasks)) {
        candidate.sources.pacemaker.stalledTasks = candidate.sources.pacemaker.stalledTasks.slice(0, limit);
      }
      if (candidate.sources.peers && Array.isArray(candidate.sources.peers.failingGates)) {
        candidate.sources.peers.failingGates = candidate.sources.peers.failingGates.slice(0, limit);
      }
      if (candidate.sources.peers && Array.isArray(candidate.sources.peers.active)) {
        candidate.sources.peers.active = candidate.sources.peers.active.slice(0, Math.max(limit, 0));
      }
      if (candidate.sources.sqlite && Array.isArray(candidate.sources.sqlite.tables)) {
        candidate.sources.sqlite.tables = candidate.sources.sqlite.tables.slice(0, limit);
      }
      if (candidate.sources.inbox && Array.isArray(candidate.sources.inbox.urgent)) {
        candidate.sources.inbox.urgent = candidate.sources.inbox.urgent.slice(0, limit);
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 2: Trim enclaveViolations list progressively while preserving enclaveViolationCount
  const alertLimits = [8, 4, 2, 1];
  for (const limit of alertLimits) {
    if (candidate.alerts && Array.isArray(candidate.alerts.enclaveViolations)) {
      candidate.alerts.enclaveViolationCount = originalViolationCount;
      if (candidate.alerts.enclaveViolations.length > limit) {
        candidate.alerts.enclaveViolations = candidate.alerts.enclaveViolations.slice(0, limit);
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 3: Shrink brief strings & alert messages progressively (UTF-8 & surrogate-safe)
  const strLimits = [320, 180, 110, 64, 36];
  for (const maxLen of strLimits) {
    if (candidate.brief) {
      for (const k of ['done', 'waitingOnYou', 'failed', 'cost']) {
        if (typeof candidate.brief[k] === 'string') {
          candidate.brief[k] = truncateStringField(candidate.brief[k], maxLen);
        }
      }
    }
    if (candidate.alerts && candidate.alerts.budgetBurn && typeof candidate.alerts.budgetBurn.message === 'string') {
      candidate.alerts.budgetBurn.message = truncateStringField(candidate.alerts.budgetBurn.message, maxLen);
    }
    if (candidate.alerts && Array.isArray(candidate.alerts.enclaveViolations)) {
      for (const v of candidate.alerts.enclaveViolations) {
        if (v && typeof v.message === 'string') {
          v.message = truncateStringField(v.message, Math.min(maxLen, 96));
        }
      }
    }
    if (candidate.sources && candidate.sources.rainmaker && typeof candidate.sources.rainmaker.activeOutcome === 'string') {
      candidate.sources.rainmaker.activeOutcome = truncateStringField(
        candidate.sources.rainmaker.activeOutcome,
        Math.min(maxLen, 64)
      );
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 4: Compact sources to scalar presence/count summary if still above cap
  if (candidate.sources) {
    candidate.sources = {
      ledgerFound: Boolean(candidate.sources.ledger && candidate.sources.ledger.found),
      crewPolicyFound: Boolean(candidate.sources.crewPolicy && candidate.sources.crewPolicy.found),
      peerCount: (candidate.sources.peers && candidate.sources.peers.count) || 0,
      inboxPending: (candidate.sources.inbox && candidate.sources.inbox.pending) || 0,
      decisionLogCount: (candidate.sources.decisionLog && candidate.sources.decisionLog.count) || 0,
      vibesExists: Boolean(candidate.sources.vibes && candidate.sources.vibes.exists),
      sqliteAvailable: Boolean(candidate.sources.sqlite && candidate.sources.sqlite.available),
    };
  }
  if (serializedBytes(candidate) <= cap) return candidate;

  // Stage 5: Drop remaining alert detail entries & bound auxiliary string fields while retaining count
  if (candidate.alerts && Array.isArray(candidate.alerts.enclaveViolations)) {
    candidate.alerts.enclaveViolations = [];
    candidate.alerts.enclaveViolationCount = originalViolationCount;
  }
  if (typeof candidate.persona === 'string') candidate.persona = truncateStringField(candidate.persona, 24);
  if (typeof candidate.enclaveId === 'string') candidate.enclaveId = truncateStringField(candidate.enclaveId, 24);
  if (typeof candidate.previousHash === 'string') candidate.previousHash = truncateStringField(candidate.previousHash, 16);
  if (candidate.roi && typeof candidate.roi.pricingSource === 'string') {
    candidate.roi.pricingSource = truncateStringField(candidate.roi.pricingSource, 32);
  }
  if (serializedBytes(candidate) <= cap) return candidate;

  // Stage 6: Minimal schema-valid fallback guaranteed <= cap UTF-8 bytes (even at cap = 512)
  const minimal = {
    schemaVersion: truncateStringField(candidate.schemaVersion || SCHEMA_VERSION, 12),
    generatedAtIso: truncateStringField(candidate.generatedAtIso || '', 32),
    changed: Boolean(candidate.changed),
    digestHash: truncateStringField(candidate.digestHash || '', 16),
    mode: truncateStringField(candidate.mode || '', 16),
    posture: truncateStringField(candidate.posture || '', 12),
    compartment: truncateStringField(candidate.compartment || 'commercial', 12),
    enclaveId: candidate.enclaveId ? truncateStringField(candidate.enclaveId, 16) : null,
    brief: {
      done: truncateStringField(candidate.brief && candidate.brief.done, 24),
      waitingOnYou: truncateStringField(candidate.brief && candidate.brief.waitingOnYou, 24),
      failed: truncateStringField(candidate.brief && candidate.brief.failed, 24),
      cost: truncateStringField(candidate.brief && candidate.brief.cost, 24),
    },
    roi: {
      totalVv: round2(candidate.roi && candidate.roi.totalVv),
      totalTokens: Math.floor(nonNegativeFinite(candidate.roi && candidate.roi.totalTokens, MAX_SAFE_TOKENS) || 0),
      vvPerMillionTokens:
        candidate.roi && typeof candidate.roi.vvPerMillionTokens === 'number'
          ? round4(candidate.roi.vvPerMillionTokens)
          : null,
      estimatedBurnUsd: round4(candidate.roi && candidate.roi.estimatedBurnUsd),
      capRunwayUsd: round4(candidate.roi && candidate.roi.capRunwayUsd),
      pricingSource: truncateStringField(candidate.roi && candidate.roi.pricingSource, 16),
    },
    alerts: {
      budgetBurn: {
        status: truncateStringField(
          candidate.alerts && candidate.alerts.budgetBurn && candidate.alerts.budgetBurn.status,
          10
        ),
        triggered: Boolean(candidate.alerts && candidate.alerts.budgetBurn && candidate.alerts.budgetBurn.triggered),
        burnPct: round2(candidate.alerts && candidate.alerts.budgetBurn && candidate.alerts.budgetBurn.burnPct),
      },
      enclaveViolations: [],
      enclaveViolationCount: originalViolationCount,
    },
    sources: {},
    truncated: true,
  };
  if (serializedBytes(minimal) <= cap) return minimal;

  // Final micro-shrink loop on minimal fields if cap is extremely tight (e.g. cap = 512)
  for (const bLimit of [12, 4, 0]) {
    for (const k of ['done', 'waitingOnYou', 'failed', 'cost']) {
      minimal.brief[k] = truncateStringField(minimal.brief[k], bLimit);
    }
    minimal.roi.pricingSource = truncateStringField(minimal.roi.pricingSource, bLimit);
    if (serializedBytes(minimal) <= cap) return minimal;
  }

  // Compact nested roi/alerts objects while retaining all required top-level schema keys & violation count
  minimal.roi = {
    totalVv: minimal.roi.totalVv,
    estimatedBurnUsd: minimal.roi.estimatedBurnUsd,
  };
  minimal.alerts = {
    budgetBurn: {
      status: minimal.alerts.budgetBurn.status,
      triggered: minimal.alerts.budgetBurn.triggered,
    },
    enclaveViolations: [],
    enclaveViolationCount: originalViolationCount,
  };
  if (serializedBytes(minimal) <= cap) return minimal;

  minimal.generatedAtIso = truncateStringField(minimal.generatedAtIso, 20);
  minimal.digestHash = truncateStringField(minimal.digestHash, 8);
  minimal.enclaveId = null;
  return minimal;
}

/**
 * Core deterministic executive rollup aggregator.
 */
function buildExecutiveRollup(root = process.cwd(), options = {}, env = process.env) {
  const baseRoot = path.resolve(root || process.cwd());
  const safeEnv = env || process.env;
  const opts = isPlainObject(options) ? options : {};

  // 1. Read workspace governance & peer stores (strictly read-only)
  const rawLedger = readRawHeadhonchoStore(baseRoot, safeEnv);
  const ledger = readLedger(baseRoot, safeEnv) || sanitizeLedger({});
  const rawCrewPolicy = readRawJsonStore(
    path.join(baseRoot, CREW_POLICY_FILE),
    MAX_CONFIG_BYTES,
    CREW_POLICY_FILE
  );
  const crewPolicy = readCrewPolicy(baseRoot);
  const resolvedMode = resolveOperatingMode(ledger, crewPolicy);
  const { peers, inboxPending, inboxTotal } = readCrewPeerStores(baseRoot);
  const inboxItems = readInbox(baseRoot);
  const decisionLog = readDecisionLog(baseRoot);
  const vibes = readVibesSummary(baseRoot);
  const vibesModelUsage = vibes.exists ? readVibesModelUsage(baseRoot) : { unpricedUsage: [], extraTokens: 0 };
  const pacemaker = readPacemakerStore(baseRoot);
  const rainmaker = summarizeRainmakerStore(peers.rainmaker);
  const spark = readSparkConfig(baseRoot);
  const guardStats = readGuardStats(safeEnv);

  // 2. Optional read-only Crew SQLite ledger
  const sqlite = readCrewSqliteLedger(
    { dbPath: opts.dbPath || null, spawnFn: opts.spawnFn },
    safeEnv
  );

  // 3. Optional SHA-256-verified offline litellm-model-pricing dataset
  // Always validate if present so tampered SHA-256 fails closed immediately.
  const pricing = loadLitellmPricingDataset(safeEnv, {
    pricingDatasetDir: opts.pricingDatasetDir || null,
  });

  // 4. Budget-burn, ROI (`VV / 1M tok`), and cap runway
  const capUsd = computeEffectiveBudgetCap(ledger, crewPolicy);
  const peerTelemetry = extractPeerTelemetry(peers, pacemaker);

  const allUnpricedUsage = [...vibesModelUsage.unpricedUsage, ...sqlite.unpricedUsage];
  const pricingEstimate = pricing.available
    ? estimateUnpricedModelBurnUsd(allUnpricedUsage, pricing.models)
    : { estimatedUsd: 0, pricedCount: 0, unpricedCount: allUnpricedUsage.length };

  const safeVibesCost = nonNegativeFinite(vibes.costUsd, MAX_SAFE_MAGNITUDE) || 0;
  const safeVibesTokens = nonNegativeFinite(vibes.tokens, MAX_SAFE_TOKENS) || 0;
  const estimatedBurnUsd = round4(
    addClamped(
      addClamped(safeVibesCost, sqlite.costUsd || 0, MAX_SAFE_MAGNITUDE),
      addClamped(peerTelemetry.spendUsd || 0, pricingEstimate.estimatedUsd || 0, MAX_SAFE_MAGNITUDE),
      MAX_SAFE_MAGNITUDE
    )
  );
  const capRunwayUsd = round4(Math.max(0, capUsd - estimatedBurnUsd));

  const ledgerVv = round2(
    (ledger.vvAccepted || []).reduce(
      (sum, rec) => addClamped(sum, nonNegativeFinite(rec && rec.vvPoints, MAX_SAFE_MAGNITUDE) || 0, MAX_SAFE_MAGNITUDE),
      0
    )
  );
  const totalVv = round2(addClamped(ledgerVv, sqlite.vvPoints || 0, MAX_SAFE_MAGNITUDE));
  const totalTokens = Math.floor(
    addClamped(
      addClamped(safeVibesTokens, vibesModelUsage.extraTokens || 0, MAX_SAFE_TOKENS),
      addClamped(sqlite.totalTokens || 0, peerTelemetry.tokens || 0, MAX_SAFE_TOKENS),
      MAX_SAFE_TOKENS
    )
  );
  const vvPerMillionTokens =
    totalTokens > 0 ? round4((totalVv / totalTokens) * 1_000_000) : null;

  const budgetBurnAlert = evaluateBudgetBurnAlert({
    capUsd,
    burnUsd: estimatedBurnUsd,
  });

  // 5. Enclave & compartment-wall violations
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

  // Read-only bounded text snapshots of DECISIONS.md & .ai-audit/ for cross-compartment bleed scanning
  let rawDecisionsText = null;
  try {
    const decPath = path.join(baseRoot, DECISIONS_LOG_FILE);
    if (assertNotSymlinkIfExists(decPath, DECISIONS_LOG_FILE)) {
      rawDecisionsText = readRegularFileBounded(decPath, MAX_STORE_BYTES, DECISIONS_LOG_FILE);
    }
  } catch {
    /* readDecisionLog handles malformed/unreadable DECISIONS.md */
  }
  const rawAuditTexts = [];
  for (const auditRel of [path.join('.ai-audit', 'manifest.json'), path.join('.ai-audit', 'annotations.jsonl')]) {
    try {
      const auditFp = path.join(baseRoot, auditRel);
      if (assertNotSymlinkIfExists(auditFp, auditRel)) {
        rawAuditTexts.push([auditRel.replace(/\\/g, '/'), readRegularFileBounded(auditFp, MAX_STORE_BYTES, auditRel)]);
      }
    } catch {
      /* readVibesSummary already reports integrity failure */
    }
  }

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
    pacemaker,
    inboxItems,
    decisionLog,
    rawDecisionsText,
    rawAuditTexts,
    env: safeEnv,
  });

  // 6. Active peer gate status & mobile approval pings
  const activePeerIds = Object.keys(peers).sort();
  if (pacemaker.found && !activePeerIds.includes('pacemaker')) {
    activePeerIds.push('pacemaker');
    activePeerIds.sort();
  }
  const failingGates = [];
  for (const peerId of Object.keys(peers).sort()) {
    if (peerHasActiveGateFail(peerId, peers)) {
      failingGates.push((PEER_DOMAINS[peerId] || { label: peerId }).label);
    }
  }

  const enclaveTag = activeEnclaveId ? `${activeCompartment}/${activeEnclaveId}` : activeCompartment;
  const mobilePings = [];
  const waitingDecisions = (ledger.decisions || [])
    .filter(
      (d) => d.vetoCheck === 'blocked' || d.nextOwner === 'chairman' || d.nextOwner === 'ceo'
    )
    .slice(-5);
  for (const d of waitingDecisions) {
    mobilePings.push(
      formatMobileApprovalPing({
        what: d.topic || d.decision || `Approve ${d.id}`,
        where: `${enclaveTag}/${d.id}`,
        diffLink: `diff:.headhoncho.json#${d.id}`,
      })
    );
  }
  const urgentInbox = inboxItems
    .filter(
      (it) =>
        isPlainObject(it) &&
        (!it.status || it.status === 'pending' || it.status === 'proposed') &&
        (it.isSafeGateFailure === true || /breach|p0|pushback|veto/i.test(safeStr(it.kind)))
    )
    .slice(-5);
  for (const it of urgentInbox) {
    mobilePings.push(
      formatMobileApprovalPing({
        what: safeStr(it.summary) || `Triage ${safeStr(it.id) || 'inbox item'}`,
        where: safeStr(it.boundary || it.from) || 'inbox',
        diffLink: `diff:.rainmaker-inbox.jsonl#${safeStr(it.id) || 'pending'}`,
      })
    );
  }

  // 7. Deterministic delta digest (excludes generatedAtIso, briefSnapshots, and synthetic timestamps for idempotency)
  const digestPayload = {
    ledger: {
      shared: ledger.shared,
      persona: ledger.persona,
      mode: resolvedMode.mode,
      posture: resolvedMode.posture,
      teamSlug: ledger.teamSlug,
      enclaveId: activeEnclaveId,
      compartment: activeCompartment,
      charter: ledger.charter,
      vetoRails: ledger.vetoRails,
      decisions: (ledger.decisions || []).map((d) => ({
        id: d.id,
        mode: d.mode,
        posture: d.posture,
        topic: d.topic,
        decision: d.decision,
        dissentNoted: d.dissentNoted,
        budgetDeltaUsd: d.budgetDeltaUsd,
        vvAccepted: d.vvAccepted,
        nextOwner: d.nextOwner,
        charterAligned: d.charterAligned,
        vetoCheck: d.vetoCheck,
        proof: d.proof,
      })),
      vvAccepted: (ledger.vvAccepted || []).map((v) => ({
        taskId: v.taskId,
        vvPoints: v.vvPoints,
        acceptedBy: v.acceptedBy,
        proof: v.proof,
        verified: v.verified,
      })),
    },
    crewPolicy,
    peers,
    pacemaker: {
      found: pacemaker.found,
      cadence: pacemaker.cadence,
      activeSprint: pacemaker.activeSprint,
      stalledCount: pacemaker.stalledCount,
      stalledTasks: pacemaker.stalledTasks,
      heartbeat: pacemaker.heartbeat,
      burnVelocity: pacemaker.burnVelocity,
      spendUsd: pacemaker.spendUsd,
      tokens: pacemaker.tokens,
    },
    inboxPending,
    inboxTotal,
    decisionLogCount: decisionLog.length,
    latestDecisionLog: decisionLog.length ? decisionLog[decisionLog.length - 1].line : null,
    vibes,
    sqlite: {
      available: sqlite.available,
      tables: sqlite.tables,
      rowCount: sqlite.rowCount,
      costUsd: sqlite.costUsd,
      totalTokens: sqlite.totalTokens,
      vvPoints: sqlite.vvPoints,
      failedRuns: sqlite.failedRuns,
    },
    pricing: {
      available: pricing.available,
      pricingSource: pricing.pricingSource,
      estimatedUsd: pricingEstimate.estimatedUsd,
    },
    enclaveViolations,
    guardTotal: guardStats.total,
    spark,
  };

  const digestHash = crypto
    .createHash('sha256')
    .update(stableStringify(digestPayload))
    .digest('hex')
    .slice(0, 16);

  const snapshots = Array.isArray(ledger.briefSnapshots) ? ledger.briefSnapshots : [];
  const lastSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const changed = !(lastSnapshot && lastSnapshot.digestHash === digestHash);

  // 8. Compose 4-part Board Brief (`done`, `waitingOnYou`, `failed`, `cost`)
  const latestDec = ledger.decisions.length > 0 ? ledger.decisions[ledger.decisions.length - 1] : null;
  const latestLog = decisionLog.length > 0 ? decisionLog[decisionLog.length - 1] : null;
  const doneParts = [
    `${totalVv} VV (${ledger.vvAccepted.length} accepted)`,
    `${ledger.decisions.length} decision(s)${latestDec ? ` [${latestDec.id}: ${truncateStringField(latestDec.decision, 60)}]` : ''}`,
    `${decisionLog.length} DECISIONS.md${latestLog ? ` [${truncateStringField(latestLog.call, 48)}]` : ''}`,
    `Peers(${activePeerIds.length}): ${activePeerIds.length ? activePeerIds.join(', ') : 'none'}`,
  ];
  if (rainmaker.found) {
    doneParts.push(
      `RainMaker(backlog=${rainmaker.backlogCount}${rainmaker.valueScoreCutline !== null ? `, cutline=${rainmaker.valueScoreCutline}` : ''}${rainmaker.activeOutcome ? `, outcome=${truncateStringField(rainmaker.activeOutcome, 48)}` : ''})`
    );
  }
  if (pacemaker.found) {
    doneParts.push(
      `PaceMaker(${pacemaker.activeSprint || 'active'}${pacemaker.cadence ? `, cadence=${pacemaker.cadence}` : ''}${pacemaker.stalledCount > 0 ? `, stalled=${pacemaker.stalledCount}` : ''})`
    );
  }
  if (sqlite.available) {
    doneParts.push(`SQLite(${sqlite.rowCount} rows across ${sqlite.tables.length} table(s))`);
  }

  const waitingParts = [];
  if (mobilePings.length > 0) waitingParts.push(...mobilePings);
  if (pacemaker.stalledCount > 0) {
    waitingParts.push(
      `PaceMaker stalled(${pacemaker.stalledCount}): ${pacemaker.stalledTasks.slice(0, 3).join(', ') || 'check .pacemaker.json'}`
    );
  }
  if (waitingParts.length === 0) {
    waitingParts.push(
      inboxPending > 0
        ? `None (${inboxPending}/${inboxTotal} non-blocking inbox item(s))`
        : 'None'
    );
  }

  const failedParts = [
    failingGates.length > 0 ? `Gates(${failingGates.join(', ')})` : '0 failing gates',
    `VIBES: ${vibes.verifiedCount}/${vibes.totalAnnotations} (${vibes.integrityOk ? 'PASS' : 'FAIL'})`,
    `Guard Blocks: ${guardStats.total}`,
  ];
  if (sqlite.failedRuns > 0) failedParts.push(`SQLite failed: ${sqlite.failedRuns}`);
  if (enclaveViolations.length > 0) failedParts.push(`Enclave violations: ${enclaveViolations.length}`);
  if (budgetBurnAlert.triggered) {
    failedParts.push(`Budget ${budgetBurnAlert.status.toUpperCase()}: ${budgetBurnAlert.burnPct}%`);
  }

  const vvPerMStr = vvPerMillionTokens !== null ? `${vvPerMillionTokens} VV/1M tok` : 'n/a VV/1M tok';
  const costSummary = `$${estimatedBurnUsd.toFixed(2)} / $${capUsd.toFixed(2)} cap (${budgetBurnAlert.burnPct}%, runway $${capRunwayUsd.toFixed(2)}) | ${totalTokens} tok | ${vvPerMStr} | pricing: ${pricing.pricingSource}`;

  const generatedAtIso =
    typeof opts.nowIso === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(opts.nowIso)
      ? opts.nowIso
      : new Date().toISOString();

  // Optional snapshot persistence (only when explicitly requested via --save / persistSnapshot: true)
  if (opts.persistSnapshot === true && changed) {
    const summary = sanitizeText(
      `${ledger.decisions.length} decision(s), ${decisionLog.length} DECISIONS.md, ${totalVv} VV, ${mobilePings.length} waiting, ${failingGates.length} failing gate(s), $${estimatedBurnUsd.toFixed(2)}/$${capUsd.toFixed(2)} spend`,
      220
    );
    const snap = sanitizeBriefSnapshot(
      {
        id: `BRIEF-${String(snapshots.length + 1).padStart(2, '0')}`,
        timestampIso: generatedAtIso,
        digestHash,
        summary,
      },
      snapshots.length
    );
    writeLedger(baseRoot, { briefSnapshots: [...snapshots, snap].slice(-30) }, safeEnv);
  }

  const fullReport = sanitizeValueDeep(
    {
      schemaVersion: SCHEMA_VERSION,
      generatedAtIso,
      changed,
      digestHash,
      previousHash: lastSnapshot ? lastSnapshot.digestHash : null,
      persona: personaLabel(ledger.persona),
      mode: resolvedMode.mode,
      posture: resolvedMode.posture,
      compartment: activeCompartment,
      enclaveId: activeEnclaveId,
      brief: {
        done: doneParts.join(' | '),
        waitingOnYou: waitingParts.join(' ; '),
        failed: failedParts.join(' | '),
        cost: costSummary,
      },
      roi: {
        totalVv,
        totalTokens,
        vvPerMillionTokens,
        estimatedBurnUsd,
        capRunwayUsd,
        pricingSource: pricing.pricingSource,
      },
      alerts: {
        budgetBurn: budgetBurnAlert,
        enclaveViolations,
        enclaveViolationCount: enclaveViolations.length,
      },
      sources: {
        ledger: {
          found: rawLedger.found,
          decisionsCount: ledger.decisions.length,
          vvAcceptedCount: ledger.vvAccepted.length,
        },
        crewPolicy: {
          found: Boolean(crewPolicy),
          escalationThreshold: crewPolicy ? crewPolicy.escalationThreshold : null,
          missionBudgetCapUsd: crewPolicy ? crewPolicy.missionBudgetCapUsd : null,
        },
        rainmaker,
        pacemaker: {
          found: pacemaker.found,
          cadence: pacemaker.cadence,
          activeSprint: pacemaker.activeSprint,
          stalledCount: pacemaker.stalledCount,
          stalledTasks: pacemaker.stalledTasks,
          heartbeat: pacemaker.heartbeat,
          burnVelocity: pacemaker.burnVelocity,
        },
        peers: {
          count: activePeerIds.length,
          active: activePeerIds,
          failingGates,
        },
        inbox: {
          pending: inboxPending,
          total: inboxTotal,
          urgent: urgentInbox.map((it) => ({
            id: sanitizeText(safeStr(it.id), 32),
            from: sanitizeText(safeStr(it.from), 32),
            kind: sanitizeText(safeStr(it.kind), 40),
            summary: sanitizeText(safeStr(it.summary), 120),
          })),
        },
        decisionLog: {
          count: decisionLog.length,
        },
        vibes: {
          exists: vibes.exists,
          tokens: addClamped(safeVibesTokens, vibesModelUsage.extraTokens || 0, MAX_SAFE_TOKENS),
          costUsd: round4(safeVibesCost),
          verifiedCount: vibes.verifiedCount,
          totalAnnotations: vibes.totalAnnotations,
          integrityOk: vibes.integrityOk,
          integrityReason: vibes.integrityReason,
        },
        sqlite: {
          available: sqlite.available,
          reason: sqlite.reason,
          label: sqlite.label,
          tables: sqlite.tables,
          rowCount: sqlite.rowCount,
          rowLimit: sqlite.rowLimit,
          truncated: Boolean(sqlite.truncated),
          costUsd: sqlite.costUsd,
          totalTokens: sqlite.totalTokens,
          vvPoints: sqlite.vvPoints,
          failedRuns: sqlite.failedRuns,
        },
        pricing: {
          available: pricing.available,
          status: pricing.status,
          pricingSource: pricing.pricingSource,
          estimatedUsd: pricingEstimate.estimatedUsd,
          pricedRecords: pricingEstimate.pricedCount,
          unpricedRecords: pricingEstimate.unpricedCount,
          hint: pricing.hint,
        },
        spark: {
          found: spark.found,
          source: spark.source,
          sparkCount: spark.sparkCount,
        },
      },
      truncated: false,
    },
    320
  );

  // Write full untruncated sanitized diagnostics when --out or --write-local is requested.
  let exportedRelative = null;
  if (opts.outPath) {
    const resolvedOut = path.resolve(opts.outPath);
    assertSafeOutTarget(resolvedOut, baseRoot, {
      sqliteDbPath: sqlite.dbPath || (opts.dbPath ? path.resolve(opts.dbPath) : null),
      env: safeEnv,
    });
    writeAtomicNoFollow(
      resolvedOut,
      JSON.stringify(fullReport, null, 2) + '\n',
      'rollup --out report',
      0o600
    );
    exportedRelative = sanitizeText(path.basename(resolvedOut), 96);
  } else if (opts.writeLocal) {
    const localDir = path.join(baseRoot, '.local');
    const localFile = assertContainedPath(
      localDir,
      path.join(localDir, `headhoncho-rollup-${digestHash}.json`),
      '.local rollup output'
    );
    writeAtomicNoFollow(
      localFile,
      JSON.stringify(fullReport, null, 2) + '\n',
      '.local rollup output',
      0o600
    );
    exportedRelative = `.local/headhoncho-rollup-${digestHash}.json`;
  }

  const maxBytes = opts.maxBytes !== undefined ? Number(opts.maxBytes) : MAX_STDOUT_BYTES;
  const bounded = boundPayloadToMaxBytes(fullReport, maxBytes);

  return {
    bounded,
    full: fullReport,
    exportedFile: exportedRelative,
  };
}

function normalizePathForGuard(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'darwin' || process.platform === 'win32'
    ? resolved.toLowerCase()
    : resolved;
}

function assertSafeOutTarget(resolvedOut, baseRoot, { sqliteDbPath = null, env = process.env } = {}) {
  const normOut = path.resolve(resolvedOut);
  const outKey = normalizePathForGuard(normOut);
  const protectedFiles = new Set([
    normalizePathForGuard(path.resolve(baseRoot, HEADHONCHO_FILE)),
    normalizePathForGuard(path.resolve(baseRoot, CREW_POLICY_FILE)),
    normalizePathForGuard(path.resolve(baseRoot, PACEMAKER_FILE)),
    normalizePathForGuard(path.resolve(baseRoot, RAINMAKER_INBOX_FILE)),
    normalizePathForGuard(path.resolve(baseRoot, DECISIONS_LOG_FILE)),
    ...Object.values(CREW_PEER_FILES).map((rel) => normalizePathForGuard(path.resolve(baseRoot, rel))),
  ]);
  if (sqliteDbPath) {
    protectedFiles.add(normalizePathForGuard(path.resolve(sqliteDbPath)));
  }
  if (env) {
    protectedFiles.add(normalizePathForGuard(path.resolve(localLedgerFile(baseRoot, env))));
  }
  if (protectedFiles.has(outKey)) {
    const err = new Error(`Refusing to overwrite protected store via --out: ${path.basename(normOut)}`);
    err.code = 'PROTECTED_STORE_WRITE_REFUSED';
    throw err;
  }
  const auditDirKey = normalizePathForGuard(path.resolve(baseRoot, '.ai-audit'));
  if (outKey === auditDirKey || outKey.startsWith(auditDirKey + path.sep)) {
    const err = new Error('Refusing to write --out inside read-only .ai-audit directory');
    err.code = 'PROTECTED_STORE_WRITE_REFUSED';
    throw err;
  }
  if (env) {
    const crewDirKey = normalizePathForGuard(path.resolve(resolveCrewConfigDir(env)));
    if (outKey === crewDirKey || outKey.startsWith(crewDirKey + path.sep)) {
      const err = new Error('Refusing to write --out inside read-only $CREW_CONFIG_DIR');
      err.code = 'PROTECTED_STORE_WRITE_REFUSED';
      throw err;
    }
  }
}

function formatTextSummary(report) {
  const enclaveTag = report.enclaveId
    ? `${report.compartment}/${report.enclaveId}`
    : report.compartment;
  const violationCount =
    typeof report.alerts.enclaveViolationCount === 'number'
      ? report.alerts.enclaveViolationCount
      : report.alerts.enclaveViolations.length;
  const lines = [
    `60s Delta-Only Board Brief (${report.persona || 'HeadHoncho'} · ${report.mode} [${report.posture}] · ${enclaveTag})`,
    `Digest: ${report.digestHash} (changed=${report.changed})`,
    `- Done: ${report.brief.done}`,
    `- Waiting on You: ${report.brief.waitingOnYou}`,
    `- Failed: ${report.brief.failed}`,
    `- Cost: ${report.brief.cost}`,
    `Alerts: budgetBurn=${report.alerts.budgetBurn.status} (${report.alerts.budgetBurn.burnPct}%), enclaveViolations=${violationCount}`,
  ];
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
    dbPath: null,
    enclave: false,
    allowNetwork: false,
    asJson: false,
    persistSnapshot: false,
    outPath: null,
    writeLocal: false,
    maxBytes: MAX_STDOUT_BYTES,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '--no-save') {
      opts.persistSnapshot = false;
    } else if (arg === '--save') {
      opts.persistSnapshot = true;
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '--allow-network' || arg === '--online') {
      opts.allowNetwork = true;
    } else if (arg === '--write-local') {
      opts.writeLocal = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--cwd') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --cwd');
      opts.cwd = requireNonEmptyFlagValue('--cwd', argv[++i]);
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = requireNonEmptyFlagValue('--cwd', arg.slice('--cwd='.length));
    } else if (arg === '--db') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --db');
      opts.dbPath = requireNonEmptyFlagValue('--db', argv[++i]);
    } else if (arg.startsWith('--db=')) {
      opts.dbPath = requireNonEmptyFlagValue('--db', arg.slice('--db='.length));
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
    'Usage: node engine/rollup.js [options]',
    '',
    'Deterministic, read-only HeadHoncho 60-second Delta-Only Board Brief rollup.',
    '',
    'Options:',
    '  --cwd <dir>         Target workspace directory (default: current directory)',
    '  --db <path>         Optional Crew SQLite ledger DB path (read-only, no symlinks)',
    '  --enclave           Enforce enclave isolation checks (flags active external network)',
    '  --json              Emit bounded JSON (<= 8192 UTF-8 bytes) to stdout',
    '  --no-save           Do not persist brief snapshot to .headhoncho.json (default)',
    '  --save              Persist delta brief snapshot to .headhoncho.json when changed',
    '  --out <path>        Write full sanitized report atomically to <path> (no symlinks)',
    '  --write-local       Write full sanitized report to .local/headhoncho-rollup-<hash>.json',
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
    const result = buildExecutiveRollup(opts.cwd, opts, process.env);
    if (opts.asJson) {
      const out = JSON.stringify(result.bounded) + '\n';
      process.stdout.write(out);
    } else {
      process.stdout.write(formatTextSummary(result.bounded));
    }
  } catch (err) {
    const rawMsg = err && err.message ? safeStr(err.message) : 'Rollup failed';
    const pathScrubbed = rawMsg.replace(/(?<![A-Za-z0-9_.-])\/(?:opt|srv|mnt|workspace|var|usr)\/[^\s"'<>()]+/g, '[redacted-path]');
    const cleanMsg = sanitizeText(pathScrubbed, 220);
    const code = (err && err.code) || 'ROLLUP_ERROR';
    if (opts.asJson) {
      const errPayload = { error: cleanMsg, code };
      if (err && err.sqliteError) {
        errPayload.retryable = Boolean(err.sqliteError.retryable);
        if (err.sqliteError.dbLabel) errPayload.dbLabel = err.sqliteError.dbLabel;
        if (err.sqliteError.table) errPayload.table = err.sqliteError.table;
      }
      process.stdout.write(JSON.stringify(errPayload) + '\n');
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
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  BUDGET_WARN_PCT,
  BUDGET_CRITICAL_PCT,
  ALLOWED_SQLITE_ENV_KEYS,
  SCRUBBED_ENV_KEYS,
  CREW_SQLITE_CANDIDATES,
  SQLITE_ROW_LIMIT,
  SQL_LIST_TABLES,
  STATIC_TABLE_QUERIES,
  SQLITE_ORDER_COLUMNS,
  STATIC_ORDERED_TABLE_QUERIES,
  NON_OVERRIDABLE_VETO_RAILS,
  scrubChildEnv,
  computeEffectiveBudgetCap,
  readPacemakerStore,
  summarizeRainmakerStore,
  makeSqliteError,
  detectTableOrderSpec,
  selectStaticTableQuery,
  verifySqliteWalHeader,
  validateSqliteWalSidecar,
  validateSqliteDbPath,
  classifySqliteFailure,
  readCrewSqliteLedger,
  loadLitellmPricingDataset,
  estimateUnpricedModelBurnUsd,
  evaluateBudgetBurnAlert,
  evaluateEnclaveViolations,
  boundPayloadToMaxBytes,
  buildExecutiveRollup,
  assertSafeOutTarget,
  parseCliArgs,
  formatTextSummary,
  findSensitiveMatch,
};
