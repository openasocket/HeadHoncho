#!/usr/bin/env node
'use strict';
/**
 * Zero-dependency, zero-token daily (24-hour) solo auto-update checker &
 * CLI-harness updater for HeadHoncho.
 *
 * Designed for standalone HeadHoncho installs (without CrewFlashMob):
 * - Defers cleanly to CrewFlashMob (`status: "deferred_to_flashmob"`) whenever
 *   `$CREW_CONFIG_DIR/registry/personas/flashmob.json` exists AND CrewFlashMob
 *   auto-update is enabled with persona updates on, avoiding races/duplication.
 * - Persists user-configurable settings & check state atomically (0o600,
 *   symlink fail-closed via `lstatSync`) in
 *   `$CREW_CONFIG_DIR/auto-update/headhoncho.json` with an exclusive `wx`
 *   lockfile (`headhoncho.lock`, 5-minute stale guard).
 * - Default cadence: every 24 hours (`DEFAULT_INTERVAL_HOURS = 24`,
 *   configurable `1..168`, disableable via `CREW_AUTO_UPDATE=0` or config).
 * - Applies updates automatically ONLY inside a supported CLI harness — never
 *   inside Crew Desktop (`CREW_APP=1`), test context (`NODE_TEST_CONTEXT`), or
 *   enclave/offline mode (`CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1`).
 * - Queries `https://api.github.com/repos/openasocket/HeadHoncho/releases/latest`
 *   (HTTPS-only, strict semver tag check, 5s timeout, <= 256 KiB response body).
 * - Never overwrites uncommitted local git worktree changes (reports
 *   `update_available`). For standalone installs, shallow-clones `v<latest>`
 *   into a private temp dir with hardened git flags, verifies manifest version
 *   matches the tag, and syncs installed harness copies via `scripts/install-all.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  writeAtomicNoFollow,
  isPlainObject,
  resolveCrewConfigDir,
} = require('./fs-safe');

const ROOT = path.resolve(__dirname, '..');
const SELF_CLI_PATH = path.join(__dirname, 'auto-update.js');

const PERSONA_ID = 'headhoncho';
const AUTO_UPDATE_SCHEMA_VERSION = 1;
const DEFAULT_INTERVAL_HOURS = 24;
const MIN_INTERVAL_HOURS = 1;
const MAX_INTERVAL_HOURS = 168;
const MAX_STATE_FILE_BYTES = 16 * 1024;
const MAX_GITHUB_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_HTTP_TIMEOUT_MS = 5000;
const DEFAULT_GIT_TIMEOUT_MS = 20000;
const DEFAULT_INSTALL_TIMEOUT_MS = 45000;
const LOCK_STALE_MS = 5 * 60 * 1000;
const MAX_AUTO_UPDATE_CLI_BYTES = 8192;

const REPO_SLUG = 'openasocket/HeadHoncho';
const REPO_GIT_URL = `https://github.com/${REPO_SLUG}.git`;
const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;

const CLI_HARNESS_IDS = Object.freeze(
  new Set([
    'claude',
    'codex',
    'antigravity',
    'grok',
    'gemini',
    'copilot',
    'pi',
    'opencode',
    'cursor',
  ])
);

const ENV_HARNESS_PROBES = Object.freeze([
  {
    host: 'antigravity',
    vars: [
      'ANTIGRAVITY_CLI',
      'AGY_SESSION_ID',
      'ANTIGRAVITY_SESSION_ID',
      'ANTIGRAVITY_CONVERSATION_ID',
      'ANTIGRAVITY_AGENT',
      'AGY_CONFIG_DIR',
    ],
  },
  { host: 'claude', vars: ['CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] },
  { host: 'codex', vars: ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_CI'] },
  { host: 'grok', vars: ['GROK_SESSION_ID', 'GROK_HOOK_EVENT', 'GROK_WORKSPACE_ROOT', 'GROK_LEADER_SOCKET'] },
  { host: 'cursor', vars: ['CURSOR_PLUGIN_ROOT', 'CURSOR_AGENT', 'CURSOR_TRACE_ID'] },
  { host: 'gemini', vars: ['GEMINI_CLI', 'GEMINI_EXTENSION_DIR', 'GEMINI_EXTENSION_ROOT'] },
  { host: 'copilot', vars: ['COPILOT_CLI', 'GITHUB_COPILOT_CLI'] },
  { host: 'opencode', vars: ['OPENCODE', 'OPENCODE_SESSION_ID', 'KILO_SESSION_ID'] },
  { host: 'pi', vars: ['PI_CODING_AGENT', 'PI_CODING_AGENT_DIR', 'OMP_SESSION_ID'] },
]);

const HARDENED_GIT_FLAGS = Object.freeze([
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.symlinks=false',
  '-c', 'protocol.file.allow=never',
]);

const VALID_SEMVER_RE = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9A-Za-z.-]{1,32}))?$/;

function normalizeSemver(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = VALID_SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const pre = match[4] ? `-${match[4]}` : '';
  return `${major}.${minor}.${patch}${pre}`;
}

function parseSemverParts(raw) {
  const norm = normalizeSemver(raw);
  if (!norm) return null;
  const match = VALID_SEMVER_RE.exec(norm);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

/**
 * Compare two semver strings (`a` vs `b`).
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if either is invalid.
 */
function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

function parseIntervalHours(raw, fallback = DEFAULT_INTERVAL_HOURS) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < MIN_INTERVAL_HOURS || n > MAX_INTERVAL_HOURS) {
    throw new Error(
      `Invalid auto-update interval "${raw}": expected integer hours between ${MIN_INTERVAL_HOURS} and ${MAX_INTERVAL_HOURS}`
    );
  }
  return n;
}

function parseEnvBool(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return null;
}

function hasNonEmptyEnv(env, key) {
  return Boolean(env && env[key] !== undefined && String(env[key]).trim() !== '');
}

function isEnclaveOrNoNetwork(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  return (
    parseEnvBool(safeEnv.CREW_ENCLAVE) === true ||
    parseEnvBool(safeEnv.CREW_NO_NETWORK) === true
  );
}

function isCrewDesktopEnv(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  if (hasNonEmptyEnv(safeEnv, 'CREW_APP') && parseEnvBool(safeEnv.CREW_APP) !== false) {
    return { isDesktop: true, source: 'env:CREW_APP' };
  }
  if (hasNonEmptyEnv(safeEnv, 'CREW_RUN_ID')) {
    return { isDesktop: true, source: 'env:CREW_RUN_ID' };
  }
  return { isDesktop: false, source: null };
}

function isRunningInCliHarness(env = process.env, explicitHarness = null) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;

  // Crew Desktop explicitly sets CREW_APP / CREW_RUN_ID — never auto-update as a CLI harness there
  const desktop = isCrewDesktopEnv(safeEnv);
  if (desktop.isDesktop) {
    return { isCliHarness: false, harness: 'crew', source: desktop.source };
  }

  if (typeof explicitHarness === 'string' && explicitHarness.trim()) {
    const host = explicitHarness.trim().toLowerCase();
    return {
      isCliHarness: CLI_HARNESS_IDS.has(host),
      harness: host,
      source: 'explicit',
    };
  }

  if (hasNonEmptyEnv(safeEnv, 'CREW_HARNESS')) {
    const host = String(safeEnv.CREW_HARNESS).trim().toLowerCase();
    if (host && host !== 'auto') {
      return {
        isCliHarness: CLI_HARNESS_IDS.has(host),
        harness: host,
        source: 'env:CREW_HARNESS',
      };
    }
  }

  for (const probe of ENV_HARNESS_PROBES) {
    for (const varName of probe.vars) {
      if (hasNonEmptyEnv(safeEnv, varName)) {
        return {
          isCliHarness: CLI_HARNESS_IDS.has(probe.host),
          harness: probe.host,
          source: `env:${varName}`,
        };
      }
    }
  }

  return { isCliHarness: false, harness: 'unknown', source: 'none' };
}

function sanitizeShortText(raw, maxLen = 160) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1)}…`;
}

function readInstalledVersion(rootDir = ROOT) {
  const resolvedRoot = path.resolve(rootDir);
  for (const filename of ['package.json', 'crew-persona.json']) {
    try {
      const filePath = path.join(resolvedRoot, filename);
      assertNoAncestorSymlinks(filePath, filename, resolvedRoot);
      const st = assertNotSymlinkIfExists(filePath, filename);
      if (!st || !st.isFile() || st.size <= 0 || st.size > 65536) continue;
      const raw = readRegularFileBounded(filePath, 65536, filename, resolvedRoot);
      const parsed = JSON.parse(raw);
      const ver = normalizeSemver(parsed && parsed.version);
      if (ver) return ver;
    } catch {
      // try next manifest
    }
  }
  return '0.0.0';
}

function readManifestVersionExact(rootDir, filename) {
  const resolvedRoot = path.resolve(rootDir);
  const filePath = path.join(resolvedRoot, filename);
  assertNoAncestorSymlinks(filePath, filename, resolvedRoot);
  const st = assertNotSymlinkIfExists(filePath, filename);
  if (!st || !st.isFile() || st.size <= 0 || st.size > 65536) return null;
  const raw = readRegularFileBounded(filePath, 65536, filename, resolvedRoot);
  const parsed = JSON.parse(raw);
  return normalizeSemver(parsed && parsed.version);
}

function resolveAutoUpdatePaths(env = process.env) {
  const cfgDir = resolveCrewConfigDir(env);
  const autoUpdateDir = path.join(cfgDir, 'auto-update');
  return {
    cfgDir,
    autoUpdateDir,
    statePath: path.join(autoUpdateDir, `${PERSONA_ID}.json`),
    lockPath: path.join(autoUpdateDir, `${PERSONA_ID}.lock`),
    flashmobRegistryPath: path.join(cfgDir, 'registry', 'personas', 'flashmob.json'),
    flashmobConfigPath: path.join(cfgDir, 'auto-update.json'),
  };
}

/**
 * Determine whether solo auto-update should defer to CrewFlashMob's 8-hour
 * fleet updater (zero race / duplication).
 *
 * Defers ONLY when:
 *   1. `$CREW_CONFIG_DIR/registry/personas/flashmob.json` exists as a regular
 *      non-symlink file (symlink fail-closed via `lstatSync`).
 *   2. `CREW_AUTO_UPDATE_PERSONAS` is not explicitly disabled via env.
 *   3. `$CREW_CONFIG_DIR/auto-update.json` does not disable `enabled` or
 *      `updatePersonas` (absent config defaults to enabled + updatePersonas=true
 *      in CrewFlashMob v0.8.9+).
 */
function checkFlashMobDeferral(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const { cfgDir, flashmobRegistryPath, flashmobConfigPath } = resolveAutoUpdatePaths(safeEnv);

  // 1. Check flashmob registry marker (fail closed on symlinks)
  let regStat;
  try {
    assertNoAncestorSymlinks(flashmobRegistryPath, 'flashmob registry', cfgDir);
    regStat = assertNotSymlinkIfExists(flashmobRegistryPath, 'flashmob registry');
  } catch {
    return { deferred: false, reason: 'flashmob_registry_unsafe' };
  }
  if (!regStat || !regStat.isFile()) {
    return { deferred: false, reason: 'flashmob_not_installed' };
  }

  // 2. Respect explicit env override disabling CrewFlashMob persona updates
  if (parseEnvBool(safeEnv.CREW_AUTO_UPDATE_PERSONAS) === false) {
    return { deferred: false, reason: 'flashmob_personas_disabled_env' };
  }

  // 3. Inspect `$CREW_CONFIG_DIR/auto-update.json` (CrewFlashMob's config)
  try {
    assertNoAncestorSymlinks(flashmobConfigPath, 'flashmob auto-update config', cfgDir);
    const cfgStat = assertNotSymlinkIfExists(flashmobConfigPath, 'flashmob auto-update config');
    if (cfgStat && cfgStat.isFile() && cfgStat.size > 0 && cfgStat.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(
        flashmobConfigPath,
        MAX_STATE_FILE_BYTES,
        'flashmob auto-update config',
        cfgDir
      );
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        if (parsed.enabled === false) {
          return { deferred: false, reason: 'flashmob_disabled' };
        }
        if (parsed.updatePersonas === false) {
          return { deferred: false, reason: 'flashmob_personas_disabled' };
        }
      }
    }
  } catch (err) {
    if (err && /symlink/i.test(String(err.message || ''))) {
      return { deferred: false, reason: 'flashmob_config_unsafe' };
    }
    // Corrupt/unreadable CrewFlashMob config falls back to CrewFlashMob defaults (enabled=true, updatePersonas=true)
  }

  return { deferred: true, reason: 'flashmob_active' };
}

function defaultAutoUpdateState(rootDir = ROOT) {
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: true,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    installedVersion: readInstalledVersion(rootDir),
    latestVersion: null,
    lastCheckedAt: null,
    lastCheckStatus: 'idle',
    lastUpdatedAt: null,
    lastUpdatedFrom: null,
    lastHarness: null,
    lastError: null,
    sourceRepo: REPO_SLUG,
  };
}

function readAutoUpdateState(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const defaults = defaultAutoUpdateState(rootDir);
  const { cfgDir, statePath } = resolveAutoUpdatePaths(env);

  let merged = { ...defaults };
  try {
    assertNoAncestorSymlinks(statePath, 'headhoncho auto-update state', cfgDir);
    const st = assertNotSymlinkIfExists(statePath, 'headhoncho auto-update state');
    if (st && st.isFile() && st.size > 0 && st.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(
        statePath,
        MAX_STATE_FILE_BYTES,
        'headhoncho auto-update state',
        cfgDir
      );
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        const intervalHours =
          Number.isInteger(parsed.intervalHours) &&
          parsed.intervalHours >= MIN_INTERVAL_HOURS &&
          parsed.intervalHours <= MAX_INTERVAL_HOURS
            ? parsed.intervalHours
            : DEFAULT_INTERVAL_HOURS;
        merged = {
          ...defaults,
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
          intervalHours,
          installedVersion: defaults.installedVersion,
          latestVersion: normalizeSemver(parsed.latestVersion),
          lastCheckedAt:
            typeof parsed.lastCheckedAt === 'string' && parsed.lastCheckedAt.trim()
              ? parsed.lastCheckedAt.trim()
              : null,
          lastCheckStatus:
            typeof parsed.lastCheckStatus === 'string' && parsed.lastCheckStatus.trim()
              ? sanitizeShortText(parsed.lastCheckStatus, 40)
              : 'idle',
          lastUpdatedAt:
            typeof parsed.lastUpdatedAt === 'string' && parsed.lastUpdatedAt.trim()
              ? parsed.lastUpdatedAt.trim()
              : null,
          lastUpdatedFrom: normalizeSemver(parsed.lastUpdatedFrom),
          lastHarness:
            typeof parsed.lastHarness === 'string' && parsed.lastHarness.trim()
              ? sanitizeShortText(parsed.lastHarness, 32)
              : null,
          lastError: sanitizeShortText(parsed.lastError, 160),
        };
      }
    }
  } catch {
    // Fail open to safe defaults if state is absent or unreadable
  }

  // Env kill-switch (`CREW_AUTO_UPDATE=0|false|off` or `HEADHONCHO_AUTO_UPDATE=0|false|off`)
  if (
    parseEnvBool(env.CREW_AUTO_UPDATE) === false ||
    parseEnvBool(env.HEADHONCHO_AUTO_UPDATE) === false
  ) {
    merged.enabled = false;
  }

  return merged;
}

function writeAutoUpdateState(nextState, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const { cfgDir, autoUpdateDir, statePath } = resolveAutoUpdatePaths(env);

  assertNoAncestorSymlinks(statePath, 'headhoncho auto-update state', cfgDir);
  fs.mkdirSync(autoUpdateDir, { recursive: true, mode: 0o700 });
  assertNoAncestorSymlinks(statePath, 'headhoncho auto-update state', cfgDir);
  assertNotSymlinkIfExists(statePath, 'headhoncho auto-update state');

  const defaults = defaultAutoUpdateState(rootDir);
  const payload = {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: typeof nextState.enabled === 'boolean' ? nextState.enabled : defaults.enabled,
    intervalHours: parseIntervalHours(nextState.intervalHours, defaults.intervalHours),
    installedVersion: normalizeSemver(nextState.installedVersion) || defaults.installedVersion,
    latestVersion: normalizeSemver(nextState.latestVersion),
    lastCheckedAt:
      typeof nextState.lastCheckedAt === 'string' && nextState.lastCheckedAt.trim()
        ? nextState.lastCheckedAt.trim()
        : null,
    lastCheckStatus: sanitizeShortText(nextState.lastCheckStatus, 40) || 'idle',
    lastUpdatedAt:
      typeof nextState.lastUpdatedAt === 'string' && nextState.lastUpdatedAt.trim()
        ? nextState.lastUpdatedAt.trim()
        : null,
    lastUpdatedFrom: normalizeSemver(nextState.lastUpdatedFrom),
    lastHarness: sanitizeShortText(nextState.lastHarness, 32),
    lastError: sanitizeShortText(nextState.lastError, 160),
    sourceRepo: REPO_SLUG,
  };

  writeAtomicNoFollow(
    statePath,
    `${JSON.stringify(payload, null, 2)}\n`,
    'headhoncho auto-update state',
    0o600,
    cfgDir,
    0o700
  );
  return payload;
}

function updateAutoUpdateConfig(patch = {}, options = {}) {
  const current = readAutoUpdateState(options);
  const next = { ...current };
  if (patch.toggle === true) {
    next.enabled = !current.enabled;
  } else if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }
  if (patch.intervalHours !== undefined) {
    next.intervalHours = parseIntervalHours(patch.intervalHours, current.intervalHours);
  }
  return writeAutoUpdateState(next, options);
}

function isUpdateCheckDue(state, nowMs = Date.now()) {
  const s = state && typeof state === 'object' ? state : defaultAutoUpdateState();
  const intervalHours =
    Number.isInteger(s.intervalHours) &&
    s.intervalHours >= MIN_INTERVAL_HOURS &&
    s.intervalHours <= MAX_INTERVAL_HOURS
      ? s.intervalHours
      : DEFAULT_INTERVAL_HOURS;
  const intervalMs = intervalHours * 60 * 60 * 1000;

  if (!s.enabled) {
    return { due: false, reason: 'disabled', intervalMs, nextCheckAt: null };
  }
  if (!s.lastCheckedAt) {
    return { due: true, reason: 'never_checked', intervalMs, nextCheckAt: new Date(nowMs).toISOString() };
  }
  const lastMs = Date.parse(s.lastCheckedAt);
  if (!Number.isFinite(lastMs)) {
    return { due: true, reason: 'invalid_timestamp', intervalMs, nextCheckAt: new Date(nowMs).toISOString() };
  }
  const nextMs = lastMs + intervalMs;
  if (nowMs >= nextMs) {
    return { due: true, reason: 'interval_elapsed', intervalMs, nextCheckAt: new Date(nextMs).toISOString() };
  }
  return { due: false, reason: 'not_due', intervalMs, nextCheckAt: new Date(nextMs).toISOString() };
}

function tryAcquireUpdateLock(lockPath, autoUpdateDir, cfgDir, nowMs = Date.now()) {
  try {
    assertNoAncestorSymlinks(lockPath, 'headhoncho auto-update lock', cfgDir);
    fs.mkdirSync(autoUpdateDir, { recursive: true, mode: 0o700 });
    assertNoAncestorSymlinks(lockPath, 'headhoncho auto-update lock', cfgDir);
    const existing = assertNotSymlinkIfExists(lockPath, 'headhoncho auto-update lock');
    if (existing && existing.isFile()) {
      const ageMs = nowMs - existing.mtimeMs;
      if (ageMs < LOCK_STALE_MS) {
        return null;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        return null;
      }
    }
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date(nowMs).toISOString() }));
    } finally {
      fs.closeSync(fd);
    }
    return () => {
      try {
        const st = fs.lstatSync(lockPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // ignore cleanup races
      }
    };
  } catch {
    return null;
  }
}

function fetchJsonHttps(
  urlString,
  { timeoutMs = DEFAULT_HTTP_TIMEOUT_MS, userAgent = 'headhoncho' } = {},
  redirectsLeft = 3
) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(urlString);
    } catch (err) {
      reject(new Error(`Invalid URL: ${err.message}`));
      return;
    }
    if (parsedUrl.protocol !== 'https:') {
      reject(new Error('Refusing non-HTTPS update check URL'));
      return;
    }

    const req = https.get(
      parsedUrl,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          (status === 301 || status === 302 || status === 307 || status === 308) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsedUrl).toString();
          fetchJsonHttps(nextUrl, { timeoutMs, userAgent }, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`HTTP ${status} from release check`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_GITHUB_RESPONSE_BYTES) {
            req.destroy(new Error('Release metadata exceeded 256 KiB cap'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const text = Buffer.concat(chunks, total).toString('utf8');
            resolve(JSON.parse(text));
          } catch (err) {
            reject(new Error(`Invalid release JSON: ${err.message}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Release check timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
  });
}

function runGitSync(args, { cwd, env, timeoutMs = DEFAULT_GIT_TIMEOUT_MS } = {}) {
  const res = spawnSync('git', [...HARDENED_GIT_FLAGS, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 512 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function fetchLatestVersionViaGitTags({ env = process.env, timeoutMs = DEFAULT_GIT_TIMEOUT_MS, runGit = runGitSync } = {}) {
  const res = runGit(['ls-remote', '--tags', '--refs', REPO_GIT_URL, 'v*'], {
    env,
    timeoutMs,
  });
  if (!res || !res.ok || typeof res.stdout !== 'string') {
    return null;
  }
  let best = null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const idx = line.indexOf('refs/tags/');
    if (idx < 0) continue;
    const tag = line.slice(idx + 'refs/tags/'.length).trim();
    const ver = normalizeSemver(tag);
    if (!ver || ver.includes('-')) continue;
    if (!best || compareSemver(ver, best) > 0) {
      best = ver;
    }
  }
  return best;
}

async function fetchLatestReleaseVersion(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const installedVersion = opts.installedVersion || readInstalledVersion(opts.rootDir || ROOT);
  const timeoutMs =
    Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_HTTP_TIMEOUT_MS;
  const fetchJson = typeof opts.fetchJson === 'function' ? opts.fetchJson : fetchJsonHttps;

  try {
    const body = await fetchJson(GITHUB_LATEST_RELEASE_URL, {
      timeoutMs,
      userAgent: `headhoncho/${installedVersion}`,
    });
    if (body && (body.draft === true || body.prerelease === true)) {
      return { ok: false, version: null, error: 'Latest release is draft or prerelease' };
    }
    const ver = normalizeSemver(body && (body.tag_name || body.name));
    if (ver && !ver.includes('-')) {
      return { ok: true, version: ver, source: 'github-releases' };
    }
    return { ok: false, version: null, error: 'Latest release did not contain a valid stable semver tag' };
  } catch (httpErr) {
    if (opts.noGitFallback) {
      return {
        ok: false,
        version: null,
        error: sanitizeShortText(httpErr && httpErr.message ? httpErr.message : String(httpErr), 140),
      };
    }
    const gitVer = fetchLatestVersionViaGitTags({
      env: opts.env || process.env,
      timeoutMs: Math.max(timeoutMs, 10000),
      runGit: typeof opts.runGit === 'function' ? opts.runGit : runGitSync,
    });
    if (gitVer) {
      return { ok: true, version: gitVer, source: 'git-tags' };
    }
    return {
      ok: false,
      version: null,
      error: sanitizeShortText(httpErr && httpErr.message ? httpErr.message : String(httpErr), 140),
    };
  }
}

function runInstallAllScript(installScriptPath, { cwd, env, timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS } = {}) {
  const resolvedCwd = path.resolve(cwd);
  assertNoAncestorSymlinks(installScriptPath, 'scripts/install-all.js', resolvedCwd);
  const st = assertNotSymlinkIfExists(installScriptPath, 'scripts/install-all.js');
  if (!st || !st.isFile()) {
    return { ok: false, status: 1, stdout: '', stderr: 'scripts/install-all.js not found' };
  }
  const res = spawnSync(process.execPath, [installScriptPath, '--no-pull'], {
    cwd: resolvedCwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function applyHeadHonchoUpdate({
  latestVersion,
  rootDir = ROOT,
  env = process.env,
  runGit = runGitSync,
  runInstall = runInstallAllScript,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const hasGitDir = fs.existsSync(path.join(resolvedRoot, '.git'));

  // Strategy 1: Local git checkout — NEVER overwrite dirty worktree; fast-forward clean `main`
  if (hasGitDir) {
    const statusRes = runGit(['status', '--porcelain'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    if (!statusRes.ok || statusRes.stdout.trim() !== '') {
      return {
        ok: false,
        skippedDirtyWorktree: true,
        error: 'Local git checkout has uncommitted changes; skipping automatic git pull',
      };
    }

    const branchRes = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    const remotesRes = runGit(['remote'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    const remotes = remotesRes.ok
      ? remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];

    if (branchRes.ok && branchRes.stdout.trim() === 'main' && remotes.includes('origin')) {
      const pullRes = runGit(['pull', '--ff-only', 'origin', 'main', '--tags'], {
        cwd: resolvedRoot,
        env,
        timeoutMs: DEFAULT_GIT_TIMEOUT_MS,
      });
      if (!pullRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(pullRes.stderr || 'git pull --ff-only failed', 140),
        };
      }
      const installScript = path.join(resolvedRoot, 'scripts', 'install-all.js');
      if (!fs.existsSync(installScript)) {
        return { ok: false, error: 'scripts/install-all.js missing after git pull' };
      }
      const syncRes = runInstall(installScript, { cwd: resolvedRoot, env });
      if (!syncRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
        };
      }
      return {
        ok: true,
        method: 'git-ff-install',
        installedVersion: readInstalledVersion(resolvedRoot),
      };
    }
  }

  // Strategy 2: Standalone/cached install — shallow-clone v<latest> into private temp dir,
  // verify manifest version matches tag, and sync installed harness copy.
  const safeVer = normalizeSemver(latestVersion);
  if (!safeVer || safeVer.includes('-')) {
    return { ok: false, error: 'Invalid target version for standalone update' };
  }
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `hh-auto-update-${crypto.randomBytes(4).toString('hex')}-`)
  );
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpDir, 0o700);
    } catch {
      // best-effort private temp dir permissions
    }
  }
  try {
    const cloneDir = path.join(tmpDir, 'repo');
    const cloneRes = runGit(
      ['clone', '--depth', '1', '--branch', `v${safeVer}`, REPO_GIT_URL, cloneDir],
      { cwd: tmpDir, env, timeoutMs: DEFAULT_GIT_TIMEOUT_MS }
    );
    if (!cloneRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(cloneRes.stderr || `git clone v${safeVer} failed`, 140),
      };
    }

    const pkgVersion = readManifestVersionExact(cloneDir, 'package.json');
    if (pkgVersion !== safeVer) {
      return {
        ok: false,
        error: `Cloned tag v${safeVer} package.json version mismatch (${pkgVersion || 'missing'})`,
      };
    }
    const personaManifestPath = path.join(cloneDir, 'crew-persona.json');
    if (fs.existsSync(personaManifestPath)) {
      const personaVersion = readManifestVersionExact(cloneDir, 'crew-persona.json');
      if (personaVersion !== safeVer) {
        return {
          ok: false,
          error: `Cloned tag v${safeVer} crew-persona.json version mismatch (${personaVersion || 'invalid'})`,
        };
      }
    }

    const installScript = path.join(cloneDir, 'scripts', 'install-all.js');
    const syncRes = runInstall(installScript, { cwd: cloneDir, env });
    if (!syncRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
      };
    }
    return {
      ok: true,
      method: 'release-clone-install',
      installedVersion: pkgVersion,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Check for HeadHoncho updates (default every 24 hours) and apply automatically
 * ONLY when running solo (not deferred to CrewFlashMob), inside a CLI harness,
 * outside Crew Desktop / enclave / offline mode, and without overwriting a dirty
 * git worktree.
 */
async function checkAndMaybeAutoUpdate(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const force = Boolean(opts.force);
  const checkOnly = Boolean(opts.checkOnly);
  const ignoreFlashMob = Boolean(opts.ignoreFlashMob);
  const fetchLatest =
    typeof opts.fetchLatest === 'function' ? opts.fetchLatest : fetchLatestReleaseVersion;
  const applyUpdate =
    typeof opts.applyUpdate === 'function' ? opts.applyUpdate : applyHeadHonchoUpdate;

  const state = readAutoUpdateState({ env, rootDir });
  const installedVersion = readInstalledVersion(rootDir);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);

  if (!force && !state.enabled) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_disabled',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  if (isEnclaveOrNoNetwork(env)) {
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        lastCheckStatus: 'skipped_enclave',
        lastHarness: harnessInfo.harness,
        lastError: null,
      },
      { env, rootDir }
    );
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_enclave',
      installedVersion,
      latestVersion: nextState.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state: nextState,
    };
  }

  if (!ignoreFlashMob) {
    const deferral = checkFlashMobDeferral(env);
    if (deferral.deferred) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          lastCheckStatus: 'deferred_to_flashmob',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: false,
        updated: false,
        status: 'deferred_to_flashmob',
        reason: deferral.reason,
        installedVersion,
        latestVersion: nextState.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }
  }

  const dueInfo = isUpdateCheckDue(state, nowMs);
  if (!force && !dueInfo.due) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: state.lastCheckStatus || 'not_due',
      reason: dueInfo.reason,
      nextCheckAt: dueInfo.nextCheckAt,
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  const { cfgDir, autoUpdateDir, lockPath } = resolveAutoUpdatePaths(env);
  const releaseLock = tryAcquireUpdateLock(lockPath, autoUpdateDir, cfgDir, nowMs);
  if (!releaseLock) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'locked',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  try {
    const latestRes = await fetchLatest({
      installedVersion,
      env,
      rootDir,
      timeoutMs: opts.timeoutMs,
    });
    if (!latestRes || !latestRes.ok || !normalizeSemver(latestRes.version)) {
      const errMsg = sanitizeShortText(
        (latestRes && latestRes.error) || 'Failed to resolve latest release version',
        160
      );
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'error',
          lastHarness: harnessInfo.harness,
          lastError: errMsg,
        },
        { env, rootDir }
      );
      return {
        ok: false,
        checked: true,
        updated: false,
        status: 'error',
        error: errMsg,
        installedVersion,
        latestVersion: nextState.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    const latestVersion = normalizeSemver(latestRes.version);
    const cmp = compareSemver(latestVersion, installedVersion);

    if (cmp === null || cmp <= 0) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'up_to_date',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        status: 'up_to_date',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    // Newer version available
    if (checkOnly) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'update_available',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'update_available',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    if (!harnessInfo.isCliHarness && !opts.allowNonCli) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'skipped_non_cli',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'skipped_non_cli',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: false,
        state: nextState,
      };
    }

    const applyRes = await applyUpdate({
      installedVersion,
      latestVersion,
      rootDir,
      env,
      harness: harnessInfo.harness,
    });

    if (applyRes && applyRes.ok) {
      const updatedVersion = normalizeSemver(applyRes.installedVersion) || latestVersion;
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion: updatedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'updated',
          lastUpdatedAt: nowIso,
          lastUpdatedFrom: installedVersion,
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: true,
        status: 'updated',
        method: applyRes.method || 'auto',
        previousVersion: installedVersion,
        installedVersion: updatedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: true,
        state: nextState,
      };
    }

    const applyErr = sanitizeShortText(
      (applyRes && applyRes.error) || 'Failed to apply HeadHoncho update',
      160
    );
    const nextStatus = applyRes && applyRes.skippedDirtyWorktree ? 'update_available' : 'error';
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        latestVersion,
        lastCheckedAt: nowIso,
        lastCheckStatus: nextStatus,
        lastHarness: harnessInfo.harness,
        lastError: applyErr,
      },
      { env, rootDir }
    );
    return {
      ok: nextStatus === 'update_available',
      checked: true,
      updated: false,
      updateAvailable: true,
      status: nextStatus,
      error: applyErr,
      installedVersion,
      latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: true,
      state: nextState,
    };
  } finally {
    releaseLock();
  }
}

/**
 * Fast (< 1 ms) non-blocking trigger called from HeadHoncho's SessionStart hook.
 * Spawns a detached, unref'd background `node lib/auto-update.js check --background`
 * ONLY when:
 *   1. Not inside test context (`NODE_TEST_CONTEXT`)
 *   2. Not in enclave / offline mode (`CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1`)
 *   3. Running inside a supported CLI harness (never Crew Desktop `CREW_APP=1`)
 *   4. Auto-update is enabled (not disabled by `CREW_AUTO_UPDATE=0` or config)
 *   5. Not deferred to CrewFlashMob (`flashmob.json` + enabled/updatePersonas)
 *   6. At least `intervalHours` (default 24h) have elapsed since `lastCheckedAt`
 *   7. No active fresh lockfile exists
 */
function maybeSpawnBackgroundUpdateCheck(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;

  if (
    env.NODE_TEST_CONTEXT &&
    !opts.allowInTest &&
    parseEnvBool(env.CREW_AUTO_UPDATE_ALLOW_IN_TEST) !== true
  ) {
    return { spawned: false, reason: 'test_context' };
  }
  if (isEnclaveOrNoNetwork(env)) {
    return { spawned: false, reason: 'enclave' };
  }

  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  if (!harnessInfo.isCliHarness) {
    return { spawned: false, reason: 'non_cli_harness', harness: harnessInfo.harness };
  }

  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  if (!state.enabled) {
    return { spawned: false, reason: 'disabled' };
  }

  if (!opts.ignoreFlashMob) {
    const deferral = checkFlashMobDeferral(env);
    if (deferral.deferred) {
      return { spawned: false, reason: 'deferred_to_flashmob', deferralReason: deferral.reason };
    }
  }

  const due = isUpdateCheckDue(state, nowMs);
  if (!due.due) {
    return { spawned: false, reason: due.reason, nextCheckAt: due.nextCheckAt };
  }

  const { cfgDir, lockPath } = resolveAutoUpdatePaths(env);
  try {
    assertNoAncestorSymlinks(lockPath, 'headhoncho auto-update lock', cfgDir);
    const lockSt = assertNotSymlinkIfExists(lockPath, 'headhoncho auto-update lock');
    if (lockSt && lockSt.isFile() && nowMs - lockSt.mtimeMs < LOCK_STALE_MS) {
      return { spawned: false, reason: 'locked' };
    }
  } catch {
    return { spawned: false, reason: 'lock_error' };
  }

  const cliPath = opts.cliPath || SELF_CLI_PATH;
  const child = spawnFn(
    process.execPath,
    [cliPath, 'check', '--background', '--harness', harnessInfo.harness],
    {
      detached: true,
      stdio: 'ignore',
      env,
      shell: false,
      windowsHide: true,
    }
  );
  if (child && typeof child.unref === 'function') {
    child.unref();
  }
  return { spawned: true, reason: due.reason, harness: harnessInfo.harness };
}

function getAutoUpdateStatusSummary(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  const due = isUpdateCheckDue(state, nowMs);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  const deferral = checkFlashMobDeferral(env);
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    persona: PERSONA_ID,
    enabled: state.enabled,
    intervalHours: state.intervalHours,
    installedVersion: state.installedVersion,
    latestVersion: state.latestVersion,
    lastCheckedAt: state.lastCheckedAt,
    nextCheckAt: due.nextCheckAt,
    checkDue: due.due && !deferral.deferred && !isEnclaveOrNoNetwork(env),
    status: deferral.deferred ? 'deferred_to_flashmob' : state.lastCheckStatus,
    lastUpdatedAt: state.lastUpdatedAt,
    lastUpdatedFrom: state.lastUpdatedFrom,
    lastError: state.lastError,
    harness: harnessInfo.harness,
    isCliHarness: harnessInfo.isCliHarness,
    enclaveBlocked: isEnclaveOrNoNetwork(env),
    deferredToFlashMob: deferral.deferred,
    deferralReason: deferral.deferred ? deferral.reason : null,
    sourceRepo: REPO_SLUG,
  };
}

function formatCliHelp() {
  return [
    'Usage: node lib/auto-update.js <status|config|check> [options]',
    '',
    'Commands:',
    '  status                            Show solo auto-update status & deferral state',
    '  config [options]                  Configure solo auto-update cadence or toggle on/off',
    '  check [options]                   Check GitHub Releases and apply update when eligible',
    '',
    'Options:',
    '  --json                            Print compact JSON output (<= 8 KiB)',
    '  --enable | --disable | --toggle   Enable, disable, or toggle solo auto-update (config)',
    '  --interval-hours <1..168>         Set check cadence in hours (default: 24)',
    '  --background                      Run quietly (0 stdout bytes) for detached hook workers',
    '  --check-only                      Check for updates without applying',
    '  --force                           Bypass 24h throttle interval (enclave/FlashMob still guarded)',
    '  --ignore-flashmob                 Ignore CrewFlashMob deferral on manual check',
    '  --harness <id>                    Explicit harness ID override',
    '  -h, --help                        Show this help message',
  ].join('\n');
}

function parseAutoUpdateCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv.map(String) : [];
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { command: 'help' };
  }
  const command = args[0].toLowerCase();
  if (!['status', 'config', 'check', 'help'].includes(command)) {
    throw new Error(`Unknown auto-update command "${args[0]}". Expected status, config, or check.`);
  }
  const out = {
    command,
    asJson: false,
    background: false,
    checkOnly: false,
    force: false,
    ignoreFlashMob: false,
    harness: null,
    enable: false,
    disable: false,
    toggle: false,
    intervalHours: undefined,
  };

  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--json') {
      out.asJson = true;
    } else if (a === '--background') {
      out.background = true;
    } else if (a === '--check-only') {
      out.checkOnly = true;
    } else if (a === '--force') {
      out.force = true;
    } else if (a === '--ignore-flashmob') {
      out.ignoreFlashMob = true;
    } else if (a === '--enable') {
      out.enable = true;
    } else if (a === '--disable') {
      out.disable = true;
    } else if (a === '--toggle') {
      out.toggle = true;
    } else if (a === '--harness') {
      const next = i + 1 < args.length ? args[i + 1] : '';
      if (!next || next.startsWith('-')) throw new Error('Missing value for --harness');
      out.harness = next;
      i += 1;
    } else if (a.startsWith('--harness=')) {
      out.harness = a.slice('--harness='.length);
    } else if (a === '--interval-hours') {
      const next = i + 1 < args.length ? args[i + 1] : '';
      if (!next || next.startsWith('-')) throw new Error('Missing value for --interval-hours');
      out.intervalHours = parseIntervalHours(next);
      i += 1;
    } else if (a.startsWith('--interval-hours=')) {
      out.intervalHours = parseIntervalHours(a.slice('--interval-hours='.length));
    } else {
      throw new Error(`Unknown flag "${a}"`);
    }
  }

  const modeFlags = [out.enable, out.disable, out.toggle].filter(Boolean).length;
  if (modeFlags > 1) {
    throw new Error('Specify at most one of --enable, --disable, or --toggle');
  }

  return out;
}

async function runCli(argv = [], options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const parsed = parseAutoUpdateCliArgs(argv);

  if (parsed.command === 'help') {
    return { ok: true, stdout: `${formatCliHelp()}\n`, exitCode: 0 };
  }

  if (parsed.command === 'status') {
    const summary = getAutoUpdateStatusSummary({ env, rootDir, harness: parsed.harness, nowMs: opts.nowMs });
    if (parsed.asJson) {
      return { ok: true, stdout: `${JSON.stringify(summary)}\n`, data: summary, exitCode: 0 };
    }
    const modeLine = summary.deferredToFlashMob
      ? `deferred to CrewFlashMob (${summary.deferralReason})`
      : summary.enabled
        ? `ENABLED (every ${summary.intervalHours}h)`
        : 'DISABLED';
    const text = [
      `HeadHoncho Solo Auto-Update: ${modeLine}`,
      `  version : v${summary.installedVersion}${summary.latestVersion ? ` (latest: v${summary.latestVersion})` : ''}`,
      `  status  : ${summary.status}`,
      `  harness : ${summary.harness} (${summary.isCliHarness ? 'CLI' : 'non-CLI'})`,
      summary.enclaveBlocked ? '  network : BLOCKED (enclave/no-network)' : null,
      summary.nextCheckAt ? `  next    : ${summary.nextCheckAt}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    return { ok: true, stdout: `${text}\n`, data: summary, exitCode: 0 };
  }

  if (parsed.command === 'config') {
    const patch = {};
    if (parsed.enable) patch.enabled = true;
    if (parsed.disable) patch.enabled = false;
    if (parsed.toggle) patch.toggle = true;
    if (parsed.intervalHours !== undefined) patch.intervalHours = parsed.intervalHours;
    const updated = updateAutoUpdateConfig(patch, { env, rootDir });
    if (parsed.asJson) {
      return { ok: true, stdout: `${JSON.stringify(updated)}\n`, data: updated, exitCode: 0 };
    }
    return {
      ok: true,
      stdout: `HeadHoncho solo auto-update: ${updated.enabled ? 'ENABLED' : 'DISABLED'} (interval: ${updated.intervalHours}h)\n`,
      data: updated,
      exitCode: 0,
    };
  }

  // command === 'check'
  const res = await checkAndMaybeAutoUpdate({
    env,
    rootDir,
    nowMs: opts.nowMs,
    force: parsed.force,
    checkOnly: parsed.checkOnly,
    ignoreFlashMob: parsed.ignoreFlashMob,
    harness: parsed.harness,
    ...(typeof opts.fetchLatest === 'function' ? { fetchLatest: opts.fetchLatest } : {}),
    ...(typeof opts.applyUpdate === 'function' ? { applyUpdate: opts.applyUpdate } : {}),
  });

  if (parsed.background) {
    return { ok: res.ok !== false, stdout: '', data: res, exitCode: res.ok !== false ? 0 : 1 };
  }

  if (parsed.asJson) {
    return {
      ok: res.ok !== false,
      stdout: `${JSON.stringify(res)}\n`,
      data: res,
      exitCode: res.ok !== false ? 0 : 1,
    };
  }

  const msg = `HeadHoncho auto-update check: ${res.status} (installed v${res.installedVersion}${
    res.latestVersion ? `, latest v${res.latestVersion}` : ''
  })\n`;
  return { ok: res.ok !== false, stdout: msg, data: res, exitCode: res.ok !== false ? 0 : 1 };
}

if (require.main === module) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (res && res.stdout) {
        process.stdout.write(res.stdout);
      }
      process.exitCode = res && typeof res.exitCode === 'number' ? res.exitCode : 0;
    })
    .catch((err) => {
      if (!process.argv.includes('--background')) {
        process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    });
}

module.exports = {
  PERSONA_ID,
  AUTO_UPDATE_SCHEMA_VERSION,
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
  MAX_STATE_FILE_BYTES,
  MAX_GITHUB_RESPONSE_BYTES,
  DEFAULT_HTTP_TIMEOUT_MS,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  CLI_HARNESS_IDS,
  HARDENED_GIT_FLAGS,
  REPO_SLUG,
  REPO_GIT_URL,
  GITHUB_LATEST_RELEASE_URL,
  readInstalledVersion,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  parseEnvBool,
  isEnclaveOrNoNetwork,
  isCrewDesktopEnv,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  checkFlashMobDeferral,
  defaultAutoUpdateState,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  tryAcquireUpdateLock,
  fetchJsonHttps,
  fetchLatestVersionViaGitTags,
  fetchLatestReleaseVersion,
  runGitSync,
  runInstallAllScript,
  applyHeadHonchoUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  parseAutoUpdateCliArgs,
  formatCliHelp,
  runCli,
};
