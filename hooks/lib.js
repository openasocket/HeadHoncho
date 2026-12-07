'use strict';
// Shared by every HeadHoncho hook: levels, alter-ego persona (mike|michele),
// dual operating modes (acting-ceo <-> chief-of-staff), unified $CREW_CONFIG_DIR
// paths, hashed per-session state, token budgeting, guard telemetry, and hook I/O.
// Zero external dependencies, zero network calls.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const {
  readRegularFileBounded,
  writeAtomicNoFollow,
  isPlainObject,
} = require('../lib/fs-safe');
const {
  CREW_PIPELINE_ORDER,
  CORE_PERSONA_PRIORITIES,
  CORE_PERSONA_IDS,
  VALID_PERSONA_ID_RE,
  MAX_DESCRIPTOR_BYTES,
  MIN_NON_CORE_PRIORITY,
  CREW_STORE_FILES,
  getPersonaRegistryDir,
  validatePersonaDescriptor,
  loadRegisteredPersonas,
  getKnownPersonas,
  getSiblingStoreFiles,
  detectCrewEnsemble,
  formatEnsembleRules,
} = require('./ensemble');
const {
  VALID_TOOLING_MODES,
  DEFAULT_TOOLING_MODE,
  normalizeToolingMode,
  isStDisabledEnv,
  resolveToolingIntegrationOptions,
  persistAgentToolingConfig,
  probeToolingEnvironment,
  evaluateRuntimeTooling,
  formatRuntimeToolingDirective,
} = require('./tooling');

const LEVELS = ['lite', 'full', 'paranoid'];
const DEFAULT_LEVEL = 'full';

const PERSONAS = ['mike', 'michele'];
const DEFAULT_PERSONA = 'mike';

const MODES = ['acting-ceo', 'chief-of-staff'];
const DEFAULT_MODE = 'chief-of-staff';

const POSTURES = ['autopilot', 'hands-on'];
const DEFAULT_POSTURE = 'hands-on';

const MAX_INPUT = 4 * 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_STATE_BYTES = 65536;

function normalizeLevel(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'ultra') return 'paranoid';
  return v === 'off' || LEVELS.includes(v) ? v : null;
}

function normalizePersona(value) {
  const v = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  if (v === 'mike' || v === 'michael' || v === 'mandate-mike') return 'mike';
  if (
    v === 'michele' ||
    v === 'michelle' ||
    v === 'mandate-michele' ||
    v === 'mandate-michelle'
  ) {
    return 'michele';
  }
  return null;
}

function personaLabel(persona) {
  return normalizePersona(persona) === 'michele'
    ? 'Mandate Michele'
    : 'Mandate Mike (Michael)';
}

function normalizeMode(value) {
  const v = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_/]+/g, '-');
  if (
    v === 'autopilot' ||
    v === 'board' ||
    v === 'owner' ||
    v === 'board-owner' ||
    v === 'ceo' ||
    v === 'acting-ceo'
  ) {
    return 'acting-ceo';
  }
  if (
    v === 'hands-on' ||
    v === 'handson' ||
    v === 'critical-only' ||
    v === 'strategic' ||
    v === 'boardroom' ||
    v === 'cos' ||
    v === 'chief-of-staff'
  ) {
    return 'chief-of-staff';
  }
  return null;
}

function postureForMode(mode) {
  return normalizeMode(mode) === 'acting-ceo' ? 'autopilot' : 'hands-on';
}

function normalizePosture(value) {
  const m = normalizeMode(value);
  return m ? postureForMode(m) : null;
}

function modeLabel(mode) {
  return normalizeMode(mode) === 'acting-ceo' ? 'Acting CEO' : 'Chief of Staff';
}

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function configBase(env = process.env) {
  const safeEnv = env || process.env;
  return safeEnv.XDG_CONFIG_HOME || path.join(getHomeDir(safeEnv), '.config');
}

function crewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  return safeEnv.CREW_CONFIG_DIR || path.join(configBase(safeEnv), 'crew');
}

function agentConfigPath(env = process.env) {
  return path.join(crewConfigDir(env), 'agents', 'headhoncho', 'config.json');
}

function telemetryDir(env = process.env) {
  return path.join(crewConfigDir(env), 'telemetry', 'headhoncho');
}

function claudeDir(env = process.env) {
  const safeEnv = env || process.env;
  return safeEnv.CLAUDE_CONFIG_DIR || path.join(getHomeDir(safeEnv), '.claude');
}

function readAgentConfig(env = process.env) {
  try {
    const parsed = JSON.parse(
      readRegularFileBounded(agentConfigPath(env), MAX_CONFIG_BYTES, 'headhoncho agent config')
    );
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function defaultLevel(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = normalizeLevel(safeEnv.HEADHONCHO_LEVEL);
  if (fromEnv) return fromEnv;
  const cfg = readAgentConfig(safeEnv);
  return normalizeLevel(cfg.defaultLevel || cfg.level) || DEFAULT_LEVEL;
}

function defaultPersona(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = normalizePersona(safeEnv.HEADHONCHO_PERSONA);
  if (fromEnv) return fromEnv;
  const cfg = readAgentConfig(safeEnv);
  return normalizePersona(cfg.persona || cfg.defaultPersona) || DEFAULT_PERSONA;
}

function defaultMode(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = normalizeMode(safeEnv.HEADHONCHO_MODE);
  if (fromEnv) return fromEnv;
  const cfg = readAgentConfig(safeEnv);
  return normalizeMode(cfg.mode || cfg.defaultMode || cfg.posture) || DEFAULT_MODE;
}

function atomicWriteFile(filePath, content, mode = 0o600) {
  writeAtomicNoFollow(filePath, content, 'headhoncho state file', mode);
}

function atomicWriteJson(filePath, obj, mode = 0o600) {
  atomicWriteFile(filePath, JSON.stringify(obj, null, 2) + '\n', mode);
}

// One hashed file per session so parallel agents in the same repo never overwrite each other's level.
function stateDir(env = process.env) {
  const safeEnv = env || process.env;
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
  return safeEnv.HEADHONCHO_STATE_DIR || path.join(os.tmpdir(), `headhoncho-${uid}`);
}

function statePath(sessionId, env = process.env) {
  if (!sessionId) return null;
  const key = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 32);
  return path.join(stateDir(env), key);
}

function readLevel(sessionId, env = process.env) {
  const file = statePath(sessionId, env);
  if (file) {
    try {
      const v = normalizeLevel(readRegularFileBounded(file, MAX_STATE_BYTES, 'headhoncho session level'));
      if (v) return v;
    } catch {
      /* no per-session state yet */
    }
  }
  return defaultLevel(env);
}

function writeLevel(sessionId, level, env = process.env) {
  const normalized = normalizeLevel(level);
  if (!normalized) return null;
  const file = statePath(sessionId, env);
  if (file) {
    atomicWriteFile(file, normalized, 0o600);
  }
  try {
    const dir = stateDir(env);
    atomicWriteFile(path.join(dir, '.headhoncho-active'), normalized, 0o600);
  } catch {
    /* best-effort active marker */
  }
  return normalized;
}

// Local-only PreToolUse guard block telemetry counter inside HEADHONCHO_STATE_DIR.
function guardStatsPath(env = process.env) {
  return path.join(stateDir(env), 'guard-stats.json');
}

function recordGuardBlock(sessionId, kind, cwd = process.cwd(), env = process.env) {
  try {
    const file = guardStatsPath(env);
    let data = { total: 0, byKind: {}, sessions: {}, projects: {} };
    try {
      const parsed = JSON.parse(readRegularFileBounded(file, MAX_CONFIG_BYTES, 'guard-stats.json'));
      if (isPlainObject(parsed)) {
        data = {
          total: Number(parsed.total) || 0,
          byKind: isPlainObject(parsed.byKind) ? parsed.byKind : {},
          sessions: isPlainObject(parsed.sessions) ? parsed.sessions : {},
          projects: isPlainObject(parsed.projects) ? parsed.projects : {},
        };
      }
    } catch {
      /* fresh stats */
    }
    const safeKind = String(kind || 'unknown').trim() || 'unknown';
    const sid = String(sessionId || 'default');
    const proj = path.basename(path.resolve(cwd || process.cwd())) || 'default';
    data.total += 1;
    data.byKind[safeKind] = (Number(data.byKind[safeKind]) || 0) + 1;
    data.sessions[sid] = (Number(data.sessions[sid]) || 0) + 1;
    if (!isPlainObject(data.projects[proj])) {
      data.projects[proj] = { blocks: 0, byKind: {} };
    }
    if (!isPlainObject(data.projects[proj].byKind)) {
      data.projects[proj].byKind = {};
    }
    data.projects[proj].blocks = (Number(data.projects[proj].blocks) || 0) + 1;
    data.projects[proj].byKind[safeKind] = (Number(data.projects[proj].byKind[safeKind]) || 0) + 1;
    atomicWriteFile(file, JSON.stringify(data), 0o600);
    return data;
  } catch {
    return null;
  }
}

function readGuardStats(env = process.env) {
  try {
    const parsed = JSON.parse(
      readRegularFileBounded(guardStatsPath(env), MAX_CONFIG_BYTES, 'guard-stats.json')
    );
    if (isPlainObject(parsed)) {
      return {
        total: Number(parsed.total) || 0,
        byKind: isPlainObject(parsed.byKind) ? parsed.byKind : {},
        sessions: isPlainObject(parsed.sessions) ? parsed.sessions : {},
        projects: isPlainObject(parsed.projects) ? parsed.projects : {},
      };
    }
  } catch {
    /* fresh */
  }
  return { total: 0, byKind: {}, sessions: {}, projects: {} };
}

function estimateTokens(text) {
  return Math.ceil(Buffer.byteLength(String(text || ''), 'utf8') / 4);
}

function truncateToTokenBudget(text, maxTokens) {
  const s = String(text || '');
  const limit = Number(maxTokens);
  if (!s || !Number.isFinite(limit) || limit <= 0) return '';
  if (estimateTokens(s) <= limit) return s;

  const maxBytes = Math.floor(limit * 4);
  const ellipsis = maxBytes >= 16 ? '...' : '';
  const targetBytes = Math.max(0, maxBytes - Buffer.byteLength(ellipsis, 'utf8'));

  // Walk UTF-16 code units via codePointAt so multi-byte characters and surrogate pairs never split.
  let end = 0;
  let bytes = 0;
  while (end < s.length) {
    const cp = s.codePointAt(end);
    const ch = String.fromCodePoint(cp);
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (bytes + chBytes > targetBytes) break;
    bytes += chBytes;
    end += ch.length;
  }

  let out = s.slice(0, end).trimEnd();
  if (ellipsis) out += ellipsis;
  if (out.length > 0 && estimateTokens(out) > limit) {
    // O(log N) binary search fallback, clamping away from split UTF-16 surrogate pairs.
    let lo = 0;
    let hi = out.length;
    while (lo < hi) {
      let mid = Math.ceil((lo + hi) / 2);
      if (mid > lo && mid < out.length) {
        const prev = out.charCodeAt(mid - 1);
        if (prev >= 0xd800 && prev <= 0xdbff) {
          mid -= 1;
        }
      }
      if (mid === lo) break;
      if (estimateTokens(out.slice(0, mid)) <= limit) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    out = out.slice(0, lo);
  }
  return out;
}

function readInput(timeoutMs = 1000) {
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    let timer = null;

    const onData = (chunk) => {
      if (raw.length < MAX_INPUT) {
        raw += String(chunk).slice(0, MAX_INPUT - raw.length);
      }
      if (raw.length >= MAX_INPUT) finish();
    };
    const onEnd = () => finish();
    const onError = () => finish();

    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdin.removeListener('error', onError);
      try {
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, '') || '{}');
        resolve(isPlainObject(parsed) ? parsed : {});
      } catch {
        resolve({});
      }
    };

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
    timer = setTimeout(finish, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function emitContext(event, text) {
  if (!text) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: event,
        additionalContext: text,
      },
    })
  );
}

function emitDeny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
}

const SKILL = path.join(__dirname, '..', 'skills', 'headhoncho', 'SKILL.md');

function rules(level = DEFAULT_LEVEL, persona = DEFAULT_PERSONA, mode = DEFAULT_MODE) {
  const activeLevel = normalizeLevel(level) || DEFAULT_LEVEL;
  const activePersona = normalizePersona(persona) || DEFAULT_PERSONA;
  const activeMode = normalizeMode(mode) || DEFAULT_MODE;
  const activePosture = postureForMode(activeMode);

  let body;
  try {
    body = readRegularFileBounded(SKILL, MAX_CONFIG_BYTES, 'SKILL.md').replace(/^---[\s\S]*?---\s*/, '');
  } catch {
    body =
      "Dual-mode executive governance for the Crew Universe: Acting CEO on Autopilot or Chief of Staff hands-on, enforcing Founder Charter rails, Chairman's Veto, and 60-second Delta-Only Board Briefs.";
  }

  return (
    `HEADHONCHO MODE ACTIVE (${personaLabel(activePersona)} · ${modeLabel(activeMode)} [${activePosture}]), level: ${activeLevel}. ` +
    'Switch: /headhoncho|/mandate|/mike|/michele [lite|full|paranoid|off].\n\n' +
    body.trim()
  );
}

module.exports = {
  LEVELS,
  DEFAULT_LEVEL,
  PERSONAS,
  DEFAULT_PERSONA,
  MODES,
  DEFAULT_MODE,
  POSTURES,
  DEFAULT_POSTURE,
  MAX_INPUT,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  normalizeMode,
  normalizePosture,
  postureForMode,
  modeLabel,
  getHomeDir,
  configBase,
  crewConfigDir,
  agentConfigPath,
  telemetryDir,
  claudeDir,
  defaultLevel,
  defaultPersona,
  defaultMode,
  atomicWriteFile,
  atomicWriteJson,
  stateDir,
  statePath,
  readLevel,
  writeLevel,
  guardStatsPath,
  recordGuardBlock,
  readGuardStats,
  estimateTokens,
  truncateToTokenBudget,
  readInput,
  emitContext,
  emitDeny,
  rules,
  CREW_PIPELINE_ORDER,
  CORE_PERSONA_PRIORITIES,
  CORE_PERSONA_IDS,
  VALID_PERSONA_ID_RE,
  MAX_DESCRIPTOR_BYTES,
  MIN_NON_CORE_PRIORITY,
  CREW_STORE_FILES,
  getPersonaRegistryDir,
  validatePersonaDescriptor,
  loadRegisteredPersonas,
  getKnownPersonas,
  getSiblingStoreFiles,
  detectCrewEnsemble,
  formatEnsembleRules,
  VALID_TOOLING_MODES,
  DEFAULT_TOOLING_MODE,
  normalizeToolingMode,
  isStDisabledEnv,
  resolveToolingIntegrationOptions,
  persistAgentToolingConfig,
  probeToolingEnvironment,
  evaluateRuntimeTooling,
  formatRuntimeToolingDirective,
};
