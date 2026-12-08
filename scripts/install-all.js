#!/usr/bin/env node
'use strict';

const { migrateCodexConfig } = require('./codex-config');
// Cross-platform (macOS, Linux, Windows) hardened, hermetic auto-discovery installer & updater
// for HeadHoncho (Mandate Mike / Michele — Michael <-> Michele).
//
// Discovers and updates all 8 compatible AI coding agent harnesses with multi-plugin Crew
// coexistence safety, zero shell interpolation (`shell: false` unconditionally, RT-GATE-10
// `.cmd` shim resolution), hardened `^[a-z0-9-]+$` Grok TOML merging, and superseded
// cache-version pruning:
//   1. Claude Code (`claude`)
//   2. OpenAI Codex (`codex`)
//   3. Grok CLI (`grok`)
//   4. Antigravity CLI (`agy`)
//   5. Gemini CLI (`gemini`)
//   6. GitHub Copilot CLI (`copilot`)
//   7. Pi / Oh My Pi (`pi` / `omp`)
//   8. OpenCode / Kilo Code (`opencode` / `kilo`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { syncCursorHarness, mergeCursorHooksJson } = require('./cursor-sync');
const {
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
} = require('./antigravity-mode');
const {
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  copyTreeSafe,
  copyFileSafe,
  isPlainObject,
  getHomeDir,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const {
  VALID_TOOLING_MODES,
  normalizeToolingMode,
  parseInstallerCliArgs: parseToolingCliArgs,
  resolveToolingIntegrationOptions,
  persistAgentToolingConfig,
} = require('../hooks/tooling');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_ID = 'headhoncho';
const REPO_SLUG = 'openasocket/HeadHoncho';
const REPO_URL = 'https://github.com/openasocket/HeadHoncho';
const REPO_GIT_URL = 'https://github.com/openasocket/HeadHoncho.git';

const SYNC_ITEMS = [
  'AGENTS.md',
  'README.md',
  'SPEC.md',
  'CREW_PROTOCOL.md',
  'LICENSE',
  'package.json',
  'crew-persona.json',
  'plugin.json',
  'gemini-extension.json',
  '.claude-plugin',
  '.cursor-plugin',
  'rules',
  '.codex-plugin',
  '.crew',
  '.github',
  '.grok-plugin',
  '.opencode',
  'pi-extension',
  'agents',
  'skills',
  'hooks',
  'lib',
  'engine',
  'assets',
  'favicon.ico',
];

const SAFE_PLUGIN_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const VALID_PERSONA_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;
const CANONICAL_HARNESS_IDS = Object.freeze([
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
]);
const ALLOWED_HARNESS_IDS = Object.freeze([...CANONICAL_HARNESS_IDS, 'cursor']);
const ALLOWED_HARNESS_SET = new Set(ALLOWED_HARNESS_IDS);
const HARNESS_LABELS = Object.freeze({
  claude: 'Claude Code',
  codex: 'OpenAI Codex',
  copilot: 'GitHub Copilot CLI',
  grok: 'Grok CLI',
  antigravity: 'Antigravity CLI',
  gemini: 'Gemini CLI',
  pi: 'Pi / Oh My Pi',
  opencode: 'OpenCode / Kilo',
  cursor: 'Cursor',
});
const MAX_DESCRIPTOR_BYTES = 32768;
const MAX_PRESENCE_EVENT_BYTES = 4096;
const MAX_CONFIG_TOML_BYTES = 1024 * 1024;
const MAX_JSON_MANIFEST_BYTES = 256 * 1024;
const MAX_SETTINGS_JSON_BYTES = 1024 * 1024;
const MAX_CMD_SHIM_BYTES = 16384;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const SHELL_METACHAR_RE = /[&|;<>^%!`$\r\n\0"'()\t]/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(?:cmd|bat)[\s.]*$/i;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);
const MANIFEST_SENSITIVE_RE =
  /(?:https?:\/\/\S+|(?<![A-Za-z0-9_.-])(?:\/(?:Users|home|private|var\/folders|tmp|Volumes|etc|root)\/\S+|~\/[^\s"'<>]+)|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>]+|-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|(?:rk|pk)_live_[0-9A-Za-z]{20,})\b)/i;

const DANGEROUS_CHILD_ENV_VARS = [
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_PATH',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'ELECTRON_RUN_AS_NODE',
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXEC_PATH',
  'GIT_EXTERNAL_DIFF',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'BASH_ENV',
  'ENV',
  'ZDOTDIR',
];

function assertSafePluginId(value, label = 'pluginId') {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 64 ||
    !SAFE_PLUGIN_ID_RE.test(value)
  ) {
    throw new Error(
      `Invalid ${label}: must match ^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$ (1-64 chars), got ${JSON.stringify(String(value).slice(0, 64))}`
    );
  }
  return value;
}

function parseHarnessCsvValue(raw, flagName = '--harness') {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(
      `Invalid ${flagName}: value cannot be empty. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
    );
  }
  const parts = raw.split(',');
  const out = [];
  for (const part of parts) {
    const id = part.trim().toLowerCase();
    if (!id) {
      throw new Error(
        `Invalid ${flagName}: empty harness ID in ${JSON.stringify(raw.slice(0, 80))}. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
      );
    }
    if (!ALLOWED_HARNESS_SET.has(id)) {
      throw new Error(
        `Invalid ${flagName}: unknown harness ${JSON.stringify(part.trim().slice(0, 40))}. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
      );
    }
    if (!out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

function normalizeHarnessSelection(raw, flagName = '--harness') {
  if (raw === undefined || raw === null) {
    return null;
  }
  const out = [];
  const pushUnique = (id) => {
    if (!out.includes(id)) out.push(id);
  };
  if (typeof raw === 'string') {
    for (const id of parseHarnessCsvValue(raw, flagName)) {
      pushUnique(id);
    }
  } else if (Array.isArray(raw) || raw instanceof Set) {
    const items = Array.from(raw);
    if (items.length === 0) {
      throw new Error(
        `Invalid ${flagName}: expected at least one harness ID. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
      );
    }
    for (const item of items) {
      if (typeof item !== 'string') {
        throw new Error(
          `Invalid ${flagName}: harness ID must be a string. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
        );
      }
      for (const id of parseHarnessCsvValue(item, flagName)) {
        pushUnique(id);
      }
    }
  } else {
    throw new Error(
      `Invalid ${flagName}: expected harness ID string or array. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
    );
  }
  if (out.length === 0) {
    throw new Error(
      `Invalid ${flagName}: expected at least one harness ID. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
    );
  }
  return out;
}

function assertSafeVersion(value, fallback = '0.2.2') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || !SAFE_VERSION_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return fallback;
  }
  return raw;
}

function readCurrentVersion() {
  try {
    const pkg = JSON.parse(
      readRegularFileBounded(path.join(ROOT, 'package.json'), MAX_JSON_MANIFEST_BYTES, 'package.json')
    );
    return isPlainObject(pkg) ? assertSafeVersion(pkg.version, '0.2.2') : '0.2.2';
  } catch {
    return '0.2.2';
  }
}

function readJsonObjectOrDefault(filePath, defaultObj, label, maxBytes = MAX_SETTINGS_JSON_BYTES) {
  assertNoAncestorSymlinks(filePath, label);
  const st = assertNotSymlinkIfExists(filePath, label);
  if (!st) return defaultObj;
  const raw = readRegularFileBounded(filePath, maxBytes, label);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label} (${filePath}): ${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label}: root must be a JSON object (${filePath})`);
  }
  return parsed;
}

function loadAndValidatePersonaManifest(manifestPath = path.join(ROOT, 'crew-persona.json')) {
  assertNoAncestorSymlinks(manifestPath, 'crew-persona.json');
  const rawText = readRegularFileBounded(manifestPath, MAX_DESCRIPTOR_BYTES, 'crew-persona.json');
  const byteLen = Buffer.byteLength(rawText, 'utf8');
  if (byteLen <= 0 || byteLen > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Invalid crew-persona.json: size ${byteLen} bytes exceeds limit ${MAX_DESCRIPTOR_BYTES}`);
  }
  if (MANIFEST_SENSITIVE_RE.test(rawText)) {
    throw new Error('Invalid crew-persona.json: contains forbidden URL, local path, or secret');
  }

  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid crew-persona.json: root must be a JSON object');
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(`Invalid crew-persona.json: schemaVersion must be 1, got ${JSON.stringify(parsed.schemaVersion)}`);
  }
  if (typeof parsed.id !== 'string' || !VALID_PERSONA_ID_RE.test(parsed.id) || parsed.id === 'crew' || parsed.id === 'ai-audit') {
    throw new Error(`Invalid crew-persona.json: invalid id ${JSON.stringify(parsed.id)}`);
  }
  if (typeof parsed.handle !== 'string' || !parsed.handle.trim()) {
    throw new Error('Invalid crew-persona.json: handle must be a non-empty string');
  }
  if (typeof parsed.version !== 'string' || !SAFE_VERSION_RE.test(parsed.version.trim())) {
    throw new Error(`Invalid crew-persona.json: invalid version ${JSON.stringify(parsed.version)}`);
  }
  if (typeof parsed.kind !== 'string' || !['universal', 'domaincraft', 'community'].includes(parsed.kind)) {
    throw new Error(`Invalid crew-persona.json: invalid kind ${JSON.stringify(parsed.kind)}`);
  }
  if (typeof parsed.squad !== 'string' || !parsed.squad.trim()) {
    throw new Error('Invalid crew-persona.json: squad must be a non-empty string');
  }
  if (!Number.isInteger(parsed.pipelinePriority) || parsed.pipelinePriority < 10) {
    throw new Error(`Invalid crew-persona.json: pipelinePriority must be an integer >= 10, got ${JSON.stringify(parsed.pipelinePriority)}`);
  }
  const expectedStoreFile = `.${parsed.id}.json`;
  if (parsed.storeFile !== expectedStoreFile) {
    throw new Error(`Invalid crew-persona.json: storeFile must strictly equal ${expectedStoreFile}, got ${JSON.stringify(parsed.storeFile)}`);
  }
  if (typeof parsed.wireEnvelope !== 'string' || !parsed.wireEnvelope.trim()) {
    throw new Error('Invalid crew-persona.json: wireEnvelope must be a non-empty string');
  }
  if (
    !Array.isArray(parsed.alterEgos) ||
    parsed.alterEgos.length === 0 ||
    parsed.alterEgos.some((a) => !a || typeof a.id !== 'string' || !a.id.trim() || typeof a.name !== 'string' || !a.name.trim())
  ) {
    throw new Error('Invalid crew-persona.json: alterEgos must be a non-empty array of {id, name}');
  }
  if (typeof parsed.themePosture !== 'string' || !parsed.themePosture.trim()) {
    throw new Error('Invalid crew-persona.json: themePosture must be a non-empty string');
  }
  if (!Array.isArray(parsed.gates) || parsed.gates.length === 0 || parsed.gates.some((g) => typeof g !== 'string' || !g.trim())) {
    throw new Error('Invalid crew-persona.json: gates must be a non-empty string array');
  }
  if (typeof parsed.pushbackDomain !== 'string' || !parsed.pushbackDomain.trim()) {
    throw new Error('Invalid crew-persona.json: pushbackDomain must be a non-empty string');
  }
  if (!Array.isArray(parsed.skills) || parsed.skills.length === 0 || parsed.skills.some((s) => typeof s !== 'string' || !s.trim())) {
    throw new Error('Invalid crew-persona.json: skills must be a non-empty string array');
  }
  if (parsed.memoryNamespace !== `memory/agents/${parsed.id}`) {
    throw new Error(`Invalid crew-persona.json: memoryNamespace must equal memory/agents/${parsed.id}`);
  }
  if (typeof parsed.enclaveAware !== 'boolean') {
    throw new Error('Invalid crew-persona.json: enclaveAware must be boolean');
  }
  if (typeof parsed.installerScript !== 'string' || !parsed.installerScript.trim()) {
    throw new Error('Invalid crew-persona.json: installerScript must be a non-empty string');
  }
  if (Object.prototype.hasOwnProperty.call(parsed, 'installerTargets')) {
    const it = parsed.installerTargets;
    if (
      !it ||
      typeof it !== 'object' ||
      Array.isArray(it) ||
      it.schemaVersion !== 1 ||
      typeof it.flag !== 'string' ||
      !['--harness', '--harnesses', '--target', '--targets'].includes(it.flag) ||
      typeof it.format !== 'string' ||
      !['csv', 'repeat'].includes(it.format) ||
      !Array.isArray(it.harnesses) ||
      it.harnesses.length === 0 ||
      it.harnesses.some((h) => typeof h !== 'string' || !ALLOWED_HARNESS_SET.has(h))
    ) {
      throw new Error('Invalid crew-persona.json: invalid installerTargets');
    }
  }

  return parsed;
}

/**
 * §4.5 Atomic Drop-In Presence Registration:
 * Reads & validates `crew-persona.json`, atomically writes ONLY this persona's descriptor
 * to `$CREW_CONFIG_DIR/registry/personas/<id>.json` (tmp + rename), and appends one
 * `<4096B` LF-only JSONL presence event to `$CREW_CONFIG_DIR/registry/presence.jsonl`.
 * On `dryRun: true`, logs the target paths cleanly without creating or writing any files.
 */
function registerCrewPresence(opts = {}) {
  const env = opts.env || process.env;
  const dryRun = Boolean(opts.dryRun);
  const manifestPath = opts.manifestPath || path.join(ROOT, 'crew-persona.json');
  const manifest = loadAndValidatePersonaManifest(manifestPath);

  const crewDir = resolveCrewConfigDir(env);
  const registryDir = path.join(crewDir, 'registry');
  const personasDir = path.join(registryDir, 'personas');
  const descriptorPath = path.join(personasDir, `${manifest.id}.json`);
  const presenceLogPath = path.join(registryDir, 'presence.jsonl');

  if (dryRun) {
    return {
      registered: false,
      dryRun: true,
      id: manifest.id,
      version: manifest.version,
      descriptorPath,
      presenceLogPath,
      action: `would register presence -> ${descriptorPath} (+ ${presenceLogPath})`,
    };
  }

  assertNoAncestorSymlinks(descriptorPath, 'persona descriptor');
  assertNoAncestorSymlinks(presenceLogPath, 'presence log');
  assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  assertNotSymlinkIfExists(registryDir, 'registry directory');
  assertNotSymlinkIfExists(personasDir, 'personas directory');
  assertNotSymlinkIfExists(descriptorPath, 'persona descriptor');
  assertNotSymlinkIfExists(presenceLogPath, 'presence log');

  fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });

  // Strip installerTargets before writing the drop-in descriptor so Rust
  // #[serde(deny_unknown_fields)] in registry_discovery.rs accepts it cleanly.
  const descriptor = { ...manifest };
  delete descriptor.installerTargets;
  const descriptorJson = JSON.stringify(descriptor, null, 2) + '\n';
  if (Buffer.byteLength(descriptorJson, 'utf8') > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Persona descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes`);
  }

  writeAtomicNoFollow(descriptorPath, descriptorJson, 'persona descriptor', 0o600);

  const eventRecord = {
    tsIso: new Date().toISOString(),
    event: 'installed',
    id: manifest.id,
    handle: manifest.handle,
    version: manifest.version,
    pipelinePriority: manifest.pipelinePriority,
    storeFile: manifest.storeFile,
  };
  const eventLine = JSON.stringify(eventRecord).replace(/[\r\n]/g, ' ') + '\n';
  if (Buffer.byteLength(eventLine, 'utf8') >= MAX_PRESENCE_EVENT_BYTES) {
    throw new Error(`Presence JSONL event exceeds <${MAX_PRESENCE_EVENT_BYTES}B limit`);
  }
  appendFileNoFollow(presenceLogPath, eventLine, 'presence log', 0o600);

  return {
    registered: true,
    dryRun: false,
    id: manifest.id,
    version: manifest.version,
    descriptorPath,
    presenceLogPath,
    event: eventRecord,
    action: `registered presence -> ${descriptorPath}`,
  };
}

function scrubChildEnv(env = process.env) {
  const clean = { ...(env || {}) };
  for (const key of DANGEROUS_CHILD_ENV_VARS) {
    delete clean[key];
  }
  clean.GIT_CONFIG_NOSYSTEM = '1';
  return clean;
}

function hardenedGitArgs(subArgs) {
  const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return [
    '-c',
    `core.hooksPath=${nullDev}`,
    '-c',
    'core.symlinks=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'protocol.file.allow=never',
    '-c',
    'submodule.recurse=false',
    ...subArgs,
  ];
}

function containsShellMetacharacters(value) {
  return typeof value !== 'string' || SHELL_METACHAR_RE.test(value);
}

/**
 * Resolves a Windows npm `.cmd` shim (`"%dp0%\...\cli.js"` or `"%~dp0\...\cli.js"`)
 * into a verified, directory-contained Node.js entrypoint so it executes directly via
 * `process.execPath` with `shell: false` (RT-GATE-10, eliminating BatBadBut injection).
 */
function resolveCmdShim(cmdPath) {
  if (typeof cmdPath !== 'string' || !CMD_BATCH_EXT_RE.test(cmdPath)) {
    return null;
  }
  if (/[\s.]$/.test(cmdPath)) {
    return null;
  }
  try {
    const content = readRegularFileBounded(cmdPath, MAX_CMD_SHIM_BYTES, 'cmd shim');
    const match = content.match(/"(?:%dp0%|%~dp0)[\\/]([^"\r\n]+\.(?:c?js|mjs))"/i);
    if (!match) return null;

    const relScript = match[1].replace(/\\/g, '/');
    if (
      relScript.startsWith('/') ||
      relScript.includes('\0') ||
      relScript.includes(':') ||
      relScript.includes('%') ||
      relScript.split('/').includes('..')
    ) {
      return null;
    }

    const baseDir = fs.realpathSync(path.dirname(cmdPath));
    const candidate = path.resolve(baseDir, relScript);
    const resolvedScript = fs.realpathSync(candidate);

    const relCheck = path.relative(baseDir, resolvedScript);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      return null;
    }
    if (!/\.(?:c?js|mjs)$/i.test(resolvedScript)) {
      return null;
    }
    if (!fs.statSync(resolvedScript).isFile()) {
      return null;
    }

    return {
      command: process.execPath,
      scriptPath: resolvedScript,
    };
  } catch {
    return null;
  }
}

/**
 * Builds a shell-free spawn specification (`shell: false` unconditionally, RT-GATE-10).
 * Rejects NUL/CR/LF in paths/args, rejects trailing dot/space and shell metacharacters
 * on `.cmd`/`.bat` shims, and refuses unresolvable `.cmd`/`.bat` shims fail-closed.
 */
function buildSafeSpawnSpec(binPath, args) {
  if (typeof binPath !== 'string' || !binPath || !Array.isArray(args)) {
    return { ok: false, error: 'invalid command arguments' };
  }
  if (CONTROL_CHAR_RE.test(binPath)) {
    return { ok: false, error: 'control characters rejected in executable path' };
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || CONTROL_CHAR_RE.test(arg)) {
      return { ok: false, error: 'control characters rejected in command argument' };
    }
  }

  if (CMD_BATCH_EXT_RE.test(binPath)) {
    if (/[\s.]$/.test(binPath)) {
      return { ok: false, error: 'trailing dot/space rejected on .cmd/.bat path (RT-GATE-10)' };
    }
    if (containsShellMetacharacters(binPath)) {
      return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat path (RT-GATE-10)' };
    }
    for (const arg of args) {
      if (containsShellMetacharacters(arg)) {
        return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat arguments (RT-GATE-10)' };
      }
    }
    const resolved = resolveCmdShim(binPath);
    if (!resolved) {
      return {
        ok: false,
        error: 'refused to execute unresolvable .cmd/.bat shim without verified Node entrypoint (RT-GATE-10)',
      };
    }
    return {
      ok: true,
      command: resolved.command,
      args: [resolved.scriptPath, ...args],
      shell: false,
      resolvedFromShim: true,
    };
  }

  return {
    ok: true,
    command: binPath,
    args: [...args],
    shell: false,
    resolvedFromShim: false,
  };
}

function findBinaryOnPath(binaryName, env = process.env) {
  if (typeof binaryName !== 'string' || !/^[A-Za-z0-9._-]+$/.test(binaryName)) {
    return null;
  }
  const safeEnv = env || process.env;
  const isWin = process.platform === 'win32';
  const home = getHomeDir(safeEnv);
  const pathSep = isWin ? ';' : ':';
  const hasExplicitEmptyPath =
    Object.prototype.hasOwnProperty.call(safeEnv, 'PATH') && safeEnv.PATH === '';
  const rawDirs = (safeEnv.PATH || '').split(pathSep).filter(Boolean);

  const extraDirs = hasExplicitEmptyPath
    ? [path.join(home, '.grok', 'bin'), path.join(home, '.local', 'bin')]
    : isWin
      ? [
          path.join(home, '.grok', 'bin'),
          path.join(home, 'AppData', 'Roaming', 'npm'),
          path.join(home, 'AppData', 'Local', 'Programs'),
        ]
      : [
          path.join(home, '.grok', 'bin'),
          path.join(home, '.local', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
        ];
  const searchDirs = [...new Set([...rawDirs, ...extraDirs])];

  let exts = [''];
  if (isWin) {
    const rawExts = safeEnv.PATHEXT
      ? safeEnv.PATHEXT.split(';').filter(Boolean)
      : ['.exe', '.cmd', '.bat'];
    exts = rawExts.map((e) => e.toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function runCliSafe(binPath, args, env = process.env, timeoutMs = 25000, cwd = ROOT) {
  const spec = buildSafeSpawnSpec(binPath, args);
  if (!spec.ok) {
    return { ok: false, status: -1, stdout: '', stderr: spec.error };
  }
  const res = spawnSync(spec.command, spec.args, {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0,
    status: res.status ?? -1,
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim(),
  };
}

function copyTreeFiltered(srcDir, destDir) {
  assertNoAncestorSymlinks(destDir, 'destination directory');
  assertNoSymlinksInTree(destDir, 'destination directory');
  fs.mkdirSync(destDir, { recursive: true });
  for (const item of SYNC_ITEMS) {
    const srcPath = path.join(srcDir, item);
    if (!fs.existsSync(srcPath)) continue;
    const destPath = path.join(destDir, item);
    copyTreeSafe(srcPath, destPath, `sync item ${item}`);
  }
}

function getLatestCommitSha(env = process.env) {
  const gitBin = findBinaryOnPath('git', env);
  if (!gitBin) return '';
  const res = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', 'HEAD']), env, 5000);
  return res.ok && /^[0-9a-fA-F]{7,40}$/.test(res.stdout) ? res.stdout.slice(0, 40) : '';
}

// ---------------------------------------------------------------------------
// Hardened Grok TOML Merger (^[a-z0-9-]+$ validation + comment/multi-line safe)
// ---------------------------------------------------------------------------

function stripTomlCommentOutsideQuotes(line) {
  let inQuote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Stateful TOML line scanner tracking multiline basic (`"""`) and literal (`'''`) strings
 * across line boundaries so `[plugins]` inside a multiline string is never misread as a table header.
 */
function scanTomlLineState(line, initialMlQuote) {
  let mlQuote = initialMlQuote;
  const startedInMl = mlQuote !== null;
  let inSingle = null;
  let commentIndex = -1;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (mlQuote === '"""') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (line.startsWith('"""', i)) {
        let qEnd = i + 3;
        while (qEnd < line.length && line[qEnd] === '"' && qEnd - i < 5) {
          qEnd += 1;
        }
        mlQuote = null;
        i = qEnd - 1;
      }
      continue;
    }
    if (mlQuote === "'''") {
      if (line.startsWith("'''", i)) {
        let qEnd = i + 3;
        while (qEnd < line.length && line[qEnd] === "'" && qEnd - i < 5) {
          qEnd += 1;
        }
        mlQuote = null;
        i = qEnd - 1;
      }
      continue;
    }
    if (inSingle === '"') {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"') inSingle = null;
      continue;
    }
    if (inSingle === "'") {
      if (ch === "'") inSingle = null;
      continue;
    }
    if (ch === '#') {
      commentIndex = i;
      break;
    }
    if (line.startsWith('"""', i)) {
      mlQuote = '"""';
      i += 2;
      continue;
    }
    if (line.startsWith("'''", i)) {
      mlQuote = "'''";
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inSingle = ch;
    }
  }

  const codeBeforeComment = startedInMl
    ? ''
    : commentIndex === -1
      ? line
      : line.slice(0, commentIndex);
  return { codeBeforeComment, nextMlQuote: mlQuote, startedInMl };
}

/**
 * Returns true strictly when `trimmed` is a syntactically valid TOML table header
 * (`[key(.key)*]` or `[[key(.key)*]]`), so array continuation lines such as
 * `["x", "y"]` or `[1, 2]` are never misclassified as table headers.
 */
function isTomlTableHeader(trimmed) {
  if (!trimmed || trimmed[0] !== '[' || trimmed[trimmed.length - 1] !== ']') {
    return false;
  }
  let inner;
  if (trimmed.startsWith('[[')) {
    if (!trimmed.endsWith(']]') || trimmed.length < 5) return false;
    inner = trimmed.slice(2, -2);
  } else {
    if (trimmed.endsWith(']]') || trimmed.length < 3) return false;
    inner = trimmed.slice(1, -1);
  }

  let pos = 0;
  const len = inner.length;
  let segments = 0;

  while (pos < len) {
    while (pos < len && (inner[pos] === ' ' || inner[pos] === '\t')) pos += 1;
    if (pos >= len) return false;

    const ch = inner[pos];
    if (ch === '"') {
      pos += 1;
      let closed = false;
      while (pos < len) {
        if (inner[pos] === '\\') {
          pos += 2;
          continue;
        }
        if (inner[pos] === '"') {
          pos += 1;
          closed = true;
          break;
        }
        pos += 1;
      }
      if (!closed) return false;
    } else if (ch === "'") {
      pos += 1;
      let closed = false;
      while (pos < len) {
        if (inner[pos] === "'") {
          pos += 1;
          closed = true;
          break;
        }
        pos += 1;
      }
      if (!closed) return false;
    } else {
      const start = pos;
      while (pos < len && /[A-Za-z0-9_-]/.test(inner[pos])) pos += 1;
      if (pos === start) return false;
    }

    segments += 1;
    while (pos < len && (inner[pos] === ' ' || inner[pos] === '\t')) pos += 1;
    if (pos === len) break;
    if (inner[pos] !== '.') return false;
    pos += 1;
    while (pos < len && (inner[pos] === ' ' || inner[pos] === '\t')) pos += 1;
    if (pos >= len) return false;
  }

  return segments > 0;
}

function parseStrictTomlStringArray(text, startPos) {
  let pos = startPos;
  while (pos < text.length) {
    const c = text[pos];
    if (c === ' ' || c === '\t' || c === '\n') {
      pos += 1;
    } else if (c === '#') {
      while (pos < text.length && text[pos] !== '\n') pos += 1;
    } else {
      break;
    }
  }
  if (pos >= text.length || text[pos] !== '[') {
    throw new Error('Invalid Grok config.toml: [plugins].enabled must be a string array');
  }
  pos += 1;

  const items = [];
  let expect = 'ITEM_OR_END';
  let closed = false;

  while (pos < text.length) {
    while (pos < text.length) {
      const c = text[pos];
      if (c === ' ' || c === '\t' || c === '\n') {
        pos += 1;
      } else if (c === '#') {
        while (pos < text.length && text[pos] !== '\n') pos += 1;
      } else {
        break;
      }
    }
    if (pos >= text.length) break;

    const ch = text[pos];
    if (ch === ']') {
      pos += 1;
      closed = true;
      break;
    }

    if (expect === 'COMMA_OR_END') {
      if (ch !== ',') {
        throw new Error('Invalid Grok config.toml: missing comma in [plugins].enabled array');
      }
      pos += 1;
      expect = 'ITEM_OR_END';
      continue;
    }

    if (ch !== '"' && ch !== "'") {
      throw new Error('Invalid Grok config.toml: [plugins].enabled array must contain only string elements');
    }
    if (text.startsWith('"""', pos) || text.startsWith("'''", pos)) {
      throw new Error('Invalid Grok config.toml: multiline string literals are not allowed in [plugins].enabled');
    }

    const quote = ch;
    pos += 1;
    let val = '';
    let strClosed = false;
    while (pos < text.length) {
      const c = text[pos];
      if (c === '\n') {
        throw new Error('Invalid Grok config.toml: unclosed string literal in [plugins].enabled array');
      }
      if (quote === '"' && c === '\\') {
        if (pos + 1 >= text.length) {
          throw new Error('Invalid Grok config.toml: incomplete escape sequence in [plugins].enabled array');
        }
        const esc = text[pos + 1];
        if (esc === '"') { val += '"'; pos += 2; continue; }
        if (esc === '\\') { val += '\\'; pos += 2; continue; }
        if (esc === 'n') { val += '\n'; pos += 2; continue; }
        if (esc === 'r') { val += '\r'; pos += 2; continue; }
        if (esc === 't') { val += '\t'; pos += 2; continue; }
        if (esc === 'b') { val += '\b'; pos += 2; continue; }
        if (esc === 'f') { val += '\f'; pos += 2; continue; }
        if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(pos + 2, pos + 6))) {
          const cp = parseInt(text.slice(pos + 2, pos + 6), 16);
          if (cp >= 0xd800 && cp <= 0xdfff) {
            throw new Error('Invalid Grok config.toml: invalid Unicode escape in [plugins].enabled array');
          }
          val += String.fromCharCode(cp);
          pos += 6;
          continue;
        }
        if (esc === 'U' && /^[0-9a-fA-F]{8}$/.test(text.slice(pos + 2, pos + 10))) {
          const cp = parseInt(text.slice(pos + 2, pos + 10), 16);
          if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
            throw new Error('Invalid Grok config.toml: invalid Unicode escape in [plugins].enabled array');
          }
          val += String.fromCodePoint(cp);
          pos += 10;
          continue;
        }
        throw new Error(`Invalid Grok config.toml: invalid escape \\${esc} in [plugins].enabled array`);
      }
      if (c === quote) {
        strClosed = true;
        pos += 1;
        break;
      }
      val += c;
      pos += 1;
    }
    if (!strClosed) {
      throw new Error('Invalid Grok config.toml: unclosed string literal in [plugins].enabled array');
    }
    items.push(val);
    expect = 'COMMA_OR_END';
  }

  if (!closed) {
    throw new Error('Invalid Grok config.toml: unclosed [plugins].enabled array');
  }

  while (pos < text.length && (text[pos] === ' ' || text[pos] === '\t')) {
    pos += 1;
  }
  if (pos < text.length && text[pos] !== '\n' && text[pos] !== '#') {
    throw new Error('Invalid Grok config.toml: unexpected trailing tokens after [plugins].enabled array');
  }
  while (pos < text.length && text[pos] !== '\n') {
    pos += 1;
  }

  return { items, endPos: pos };
}

function lineIndexForOffset(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(0, hi);
}

/**
 * Safely merges a validated plugin ID (`SAFE_PLUGIN_ID_RE`) into Grok's `[plugins]` section's
 * `enabled = [...]` array. Tracks multiline TOML strings, handles single-line & multiline
 * arrays (including `enabled =\n[...]`), comments, escaped quotes, and `#` inside strings,
 * collapses duplicate `enabled` keys, and fails closed (throws) on malformed `enabled` syntax.
 */
function mergeGrokEnabledPluginsToml(tomlContent, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePluginId(pluginId, 'pluginId');
  const text = String(tomlContent || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  const lineStarts = [];
  let runningOffset = 0;
  for (const line of lines) {
    lineStarts.push(runningOffset);
    runningOffset += line.length + 1;
  }

  let mlQuote = null;
  let inPlugins = false;
  let hasRealPluginsHeader = false;
  let firstPluginsSectionEndLine = -1;
  const enabledBlocks = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const { codeBeforeComment, nextMlQuote, startedInMl } = scanTomlLineState(line, mlQuote);

    if (startedInMl) {
      mlQuote = nextMlQuote;
      continue;
    }

    const trimmed = codeBeforeComment.trim();
    if (isTomlTableHeader(trimmed)) {
      if (inPlugins && firstPluginsSectionEndLine === -1) {
        firstPluginsSectionEndLine = i;
      }
      inPlugins = trimmed === '[plugins]';
      if (inPlugins) hasRealPluginsHeader = true;
      mlQuote = nextMlQuote;
      continue;
    }

    if (inPlugins) {
      const eqMatch = /^\s*enabled\s*=/.exec(codeBeforeComment);
      if (eqMatch) {
        const afterEqPos = lineStarts[i] + eqMatch[0].length;
        const { items, endPos } = parseStrictTomlStringArray(text, afterEqPos);
        const endLine = lineIndexForOffset(lineStarts, endPos);
        enabledBlocks.push({ startLine: i, endLine, items });
        i = endLine;
        mlQuote = null;
        continue;
      }
    }

    mlQuote = nextMlQuote;
  }

  if (mlQuote !== null) {
    throw new Error('Invalid Grok config.toml: unclosed multiline string literal');
  }

  if (!hasRealPluginsHeader) {
    const prefix = text.trimEnd();
    return (prefix ? `${prefix}\n\n` : '') + `[plugins]\nenabled = ["${safePluginId}"]\n`;
  }

  const collected = new Set();
  for (const block of enabledBlocks) {
    for (const rawItem of block.items) {
      const clean = rawItem.trim();
      if (clean && SAFE_PLUGIN_ID_RE.test(clean) && clean.length <= 64) {
        collected.add(clean);
      }
    }
  }
  collected.add(safePluginId);
  const formattedArray = `enabled = [${[...collected].map((p) => `"${p}"`).join(', ')}]`;

  const out = [];
  if (enabledBlocks.length > 0) {
    const blockByStart = new Map(enabledBlocks.map((b, idx) => [b.startLine, { ...b, idx }]));
    for (let i = 0; i < lines.length; i += 1) {
      const blk = blockByStart.get(i);
      if (blk) {
        if (blk.idx === 0) {
          out.push(formattedArray);
        }
        i = blk.endLine;
        continue;
      }
      out.push(lines[i]);
    }
  } else {
    const insertAt = firstPluginsSectionEndLine === -1 ? lines.length : firstPluginsSectionEndLine;
    for (let i = 0; i < lines.length; i += 1) {
      if (i === insertAt) {
        out.push(formattedArray);
      }
      out.push(lines[i]);
    }
    if (insertAt >= lines.length) {
      out.push(formattedArray);
    }
  }

  return out.join('\n').replace(/(?<!\n)\n+$/, '\n');
}

/**
 * Stateful Codex `config.toml` updater: ignores commented headers and multiline strings,
 * appends `[marketplaces.<id>]` / `[plugins."<id>@<id>"]` when absent, and flips
 * `enabled = false` -> `enabled = true` anywhere inside `[plugins."<id>@<id>"]`.
 */
function mergeCodexConfigToml(tomlContent, pluginId = PLUGIN_ID, repoGitUrl = REPO_GIT_URL) {
  const safePluginId = assertSafePluginId(pluginId, 'pluginId');
  const normalized = String(tomlContent || '').replace(/\r\n/g, '\n');
  const lines = normalized === '' ? [] : normalized.split('\n');

  const marketplaceHeader = `[marketplaces.${safePluginId}]`;
  const pluginHeader = `[plugins."${safePluginId}@${safePluginId}"]`;

  let mlQuote = null;
  let hasMarketplace = false;
  let hasPluginSection = false;
  let inPluginSection = false;
  let pluginHeaderLine = -1;
  let foundEnabledInPlugin = false;
  let changed = false;

  const out = [...lines];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const { codeBeforeComment, nextMlQuote, startedInMl } = scanTomlLineState(line, mlQuote);
    mlQuote = nextMlQuote;
    if (startedInMl) continue;

    const trimmed = codeBeforeComment.trim();
    if (isTomlTableHeader(trimmed)) {
      if (trimmed === marketplaceHeader) {
        hasMarketplace = true;
      }
      if (trimmed === pluginHeader) {
        hasPluginSection = true;
        inPluginSection = true;
        if (pluginHeaderLine === -1) pluginHeaderLine = i;
      } else {
        inPluginSection = false;
      }
      continue;
    }

    if (inPluginSection) {
      const m = /^(\s*enabled\s*=\s*)false(\s*(?:#.*)?)$/.exec(line);
      if (m) {
        out[i] = `${m[1]}true${m[2]}`;
        foundEnabledInPlugin = true;
        changed = true;
      } else if (/^\s*enabled\s*=/.test(codeBeforeComment)) {
        foundEnabledInPlugin = true;
      }
    }
  }

  if (mlQuote !== null) {
    throw new Error('Invalid Codex config.toml: unclosed multiline string literal');
  }

  if (hasPluginSection && !foundEnabledInPlugin && pluginHeaderLine !== -1) {
    out.splice(pluginHeaderLine + 1, 0, 'enabled = true');
    changed = true;
  }

  let toml = out.join('\n');
  if (!hasMarketplace) {
    toml =
      (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') +
      `${marketplaceHeader}\nsource_type = "git"\nsource = "${repoGitUrl}"\n`;
    changed = true;
  }
  if (!hasPluginSection) {
    toml =
      (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') +
      `${pluginHeader}\nenabled = true\n`;
    changed = true;
  }

  return { toml, changed };
}

// ---------------------------------------------------------------------------
// Superseded Cache-Version Pruning (Claude Code, OpenAI Codex, Grok CLI)
// ---------------------------------------------------------------------------

function pruneSupersededCaches(arg1 = {}, arg2, arg3) {
  let opts;
  if (typeof arg1 === 'string') {
    opts = { home: arg1, version: arg2, env: arg3 };
  } else {
    opts = arg1 && typeof arg1 === 'object' ? arg1 : {};
  }

  const env = opts.env || process.env;
  const home = opts.home || getHomeDir(env);
  const version = assertSafeVersion(opts.version || readCurrentVersion(), '0.2.2');
  const id = assertSafePluginId(opts.pluginId || PLUGIN_ID, 'pluginId');
  const preferredGrokFolder = opts.grokCanonicalFolder || null;
  const scopedHarnesses = normalizeHarnessSelection(
    opts.harnesses !== undefined ? opts.harnesses : opts.harness,
    'harnesses'
  );
  const shouldPrune = (harnessId) => !scopedHarnesses || scopedHarnesses.includes(harnessId);

  const pruned = { claude: [], codex: [], grok: [], totalPruned: 0 };

  // 1. Claude Code superseded version pruning
  const claudeRoot = (env && env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const claudeCacheParent = path.join(claudeRoot, 'plugins', 'cache', id, id);
  const claudeActiveDir = path.join(claudeCacheParent, version);
  if (shouldPrune('claude') && fs.existsSync(claudeActiveDir) && fs.existsSync(claudeCacheParent)) {
    assertNoAncestorSymlinks(claudeCacheParent, 'Claude cache directory');
    try {
      for (const entry of fs.readdirSync(claudeCacheParent)) {
        if (entry === version) continue;
        fs.rmSync(path.join(claudeCacheParent, entry), { recursive: true, force: true });
        pruned.claude.push(entry);
      }
    } catch {
      /* best-effort cache pruning */
    }
  }

  // 2. OpenAI Codex superseded version & leftover `plugin-install-*` temp folder pruning
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const codexCacheRoot = path.join(codexRoot, 'plugins', 'cache');
  const codexPersonaRoot = path.join(codexCacheRoot, id);
  const codexCacheParent = path.join(codexPersonaRoot, id);
  const codexActiveDir = path.join(codexCacheParent, version);
  if (shouldPrune('codex') && fs.existsSync(codexActiveDir) && fs.existsSync(codexCacheParent)) {
    assertNoAncestorSymlinks(codexCacheParent, 'Codex cache directory');
    try {
      for (const entry of fs.readdirSync(codexCacheParent)) {
        if (entry === version) continue;
        fs.rmSync(path.join(codexCacheParent, entry), { recursive: true, force: true });
        pruned.codex.push(entry);
      }
    } catch {
      /* best-effort Codex version pruning */
    }
  }
  if (shouldPrune('codex')) {
    for (const tempParent of [codexPersonaRoot, codexCacheRoot]) {
      if (!fs.existsSync(tempParent)) continue;
      assertNoAncestorSymlinks(tempParent, 'Codex cache directory');
      try {
        for (const sibling of fs.readdirSync(tempParent)) {
          if (sibling.startsWith('plugin-install-')) {
            fs.rmSync(path.join(tempParent, sibling), { recursive: true, force: true });
            pruned.codex.push(sibling);
          }
        }
      } catch {
        /* best-effort Codex temp folder pruning */
      }
    }
  }

  // 3. Grok CLI stale duplicate `headhoncho-*` folders & registry.json entry pruning
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (shouldPrune('grok') && fs.existsSync(grokInstalledDir)) {
    assertNoAncestorSymlinks(grokInstalledDir, 'Grok installed-plugins directory');
    try {
      const regFile = path.join(grokInstalledDir, 'registry.json');
      let reg = null;
      if (fs.existsSync(regFile)) {
        try {
          const parsedReg = JSON.parse(
            readRegularFileBounded(regFile, MAX_JSON_MANIFEST_BYTES, 'Grok registry.json')
          );
          if (isPlainObject(parsedReg)) reg = parsedReg;
        } catch {
          reg = null;
        }
      }

      const matchingDirs = fs
        .readdirSync(grokInstalledDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`)))
        .map((d) => {
          const full = path.join(grokInstalledDir, d.name);
          let mtimeMs = 0;
          let hasActiveVersion = false;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {
            /* ignore */
          }
          try {
            const pkg = JSON.parse(
              readRegularFileBounded(path.join(full, 'package.json'), MAX_JSON_MANIFEST_BYTES, 'Grok plugin package.json')
            );
            hasActiveVersion = Boolean(isPlainObject(pkg) && pkg.version === version);
          } catch {
            /* ignore */
          }
          const isStaleNamed = /(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(d.name);
          const isPreferred = Boolean(preferredGrokFolder && d.name === preferredGrokFolder);
          const isRegistered = Boolean(
            reg && reg.repos && Object.prototype.hasOwnProperty.call(reg.repos, d.name)
          );
          const isLocalFallback = d.name === `${id}-local`;
          return {
            name: d.name,
            full,
            mtimeMs,
            hasActiveVersion,
            isStaleNamed,
            isPreferred,
            isRegistered,
            isLocalFallback,
          };
        })
        .sort((a, b) => {
          if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
          if (a.isStaleNamed !== b.isStaleNamed) return a.isStaleNamed ? 1 : -1;
          if (a.hasActiveVersion !== b.hasActiveVersion) return a.hasActiveVersion ? -1 : 1;
          if (a.isRegistered !== b.isRegistered) return a.isRegistered ? -1 : 1;
          if (a.isLocalFallback !== b.isLocalFallback) return a.isLocalFallback ? 1 : -1;
          return b.mtimeMs - a.mtimeMs;
        });

      const canonical = matchingDirs[0] || null;
      const canonicalName = canonical ? canonical.name : null;

      for (const stale of matchingDirs.slice(1)) {
        try {
          fs.rmSync(stale.full, { recursive: true, force: true });
          pruned.grok.push(stale.name);
        } catch {
          /* ignore */
        }
      }

      if (reg && isPlainObject(reg.repos)) {
        let regDirty = false;
        for (const regKey of Object.keys(reg.repos)) {
          const matchesId = regKey === id || regKey.startsWith(`${id}-`);
          if (!matchesId) continue;
          const existsOnDisk = fs.existsSync(path.join(grokInstalledDir, regKey));
          if ((canonicalName && regKey !== canonicalName) || !existsOnDisk) {
            delete reg.repos[regKey];
            regDirty = true;
            if (!pruned.grok.includes(regKey)) {
              pruned.grok.push(`registry:${regKey}`);
            }
          }
        }
        if (regDirty) {
          writeAtomicNoFollow(regFile, JSON.stringify(reg, null, 2) + '\n', 'Grok registry.json', 0o600);
        }
      }
    } catch {
      /* best-effort Grok pruning */
    }
  }

  pruned.totalPruned = pruned.claude.length + pruned.codex.length + pruned.grok.length;
  return pruned;
}

// ---------------------------------------------------------------------------
// Per-Harness Sync Drivers (All 8 Compatible AI Coding Harnesses)
// ---------------------------------------------------------------------------

function syncClaudeCode(binPath, home, version, commitSha, opts) {
  const claudeRoot = (opts.env && opts.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const pluginsRoot = path.join(claudeRoot, 'plugins');
  const hasDir = fs.existsSync(claudeRoot);
  if (!binPath && !hasDir) {
    return { id: 'claude', harness: HARNESS_LABELS.claude, detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      id: 'claude',
      harness: HARNESS_LABELS.claude,
      detected: true,
      binary: binPath || claudeRoot,
      action: `would update to v${version}`,
    };
  }

  assertNoAncestorSymlinks(claudeRoot, 'Claude config directory');
  assertNotSymlinkIfExists(claudeRoot, 'Claude config directory');

  const actions = [];
  if (binPath && !opts.skipCli) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'marketplace', 'update', PLUGIN_ID], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    const inst = up.ok
      ? up
      : runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (inst.ok) {
      actions.push('CLI updated');
    }
  }

  fs.mkdirSync(pluginsRoot, { recursive: true });
  const nowIso = new Date().toISOString();
  const mpDir = path.join(pluginsRoot, 'marketplaces', PLUGIN_ID);
  copyTreeFiltered(ROOT, mpDir);

  const cacheParent = path.join(pluginsRoot, 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeFiltered(ROOT, targetCacheDir);
  pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, harnesses: ['claude'] });

  const knownMpFile = path.join(pluginsRoot, 'known_marketplaces.json');
  const known = readJsonObjectOrDefault(
    knownMpFile,
    {},
    'Claude known_marketplaces.json',
    MAX_JSON_MANIFEST_BYTES
  );
  known[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
    installLocation: mpDir,
    lastUpdated: nowIso,
  };
  writeAtomicNoFollow(
    knownMpFile,
    JSON.stringify(known, null, 2) + '\n',
    'Claude known_marketplaces.json',
    0o600
  );

  const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
  const data = readJsonObjectOrDefault(
    installedFile,
    { version: 2, plugins: {} },
    'Claude installed_plugins.json',
    MAX_JSON_MANIFEST_BYTES
  );
  if (data.plugins !== undefined && !isPlainObject(data.plugins)) {
    throw new Error(`Invalid Claude installed_plugins.json: plugins must be an object (${installedFile})`);
  }
  data.plugins = isPlainObject(data.plugins) ? data.plugins : {};
  const key = `${PLUGIN_ID}@${PLUGIN_ID}`;
  const prevEntry = Array.isArray(data.plugins[key]) && data.plugins[key][0];
  data.plugins[key] = [
    {
      scope: (prevEntry && prevEntry.scope) || 'user',
      installPath: targetCacheDir,
      version,
      installedAt: (prevEntry && prevEntry.installedAt) || nowIso,
      lastUpdated: nowIso,
      ...(commitSha ? { gitCommitSha: commitSha } : {}),
    },
  ];
  writeAtomicNoFollow(
    installedFile,
    JSON.stringify(data, null, 2) + '\n',
    'Claude installed_plugins.json',
    0o600
  );

  const settingsFile = path.join(claudeRoot, 'settings.json');
  const s = readJsonObjectOrDefault(
    settingsFile,
    {},
    'Claude settings.json',
    MAX_SETTINGS_JSON_BYTES
  );
  if (s.enabledPlugins !== undefined && !isPlainObject(s.enabledPlugins)) {
    throw new Error(`Invalid Claude settings.json: enabledPlugins must be an object (${settingsFile})`);
  }
  if (s.extraKnownMarketplaces !== undefined && !isPlainObject(s.extraKnownMarketplaces)) {
    throw new Error(
      `Invalid Claude settings.json: extraKnownMarketplaces must be an object (${settingsFile})`
    );
  }
  s.enabledPlugins = isPlainObject(s.enabledPlugins) ? s.enabledPlugins : {};
  s.enabledPlugins[`${PLUGIN_ID}@${PLUGIN_ID}`] = true;
  s.extraKnownMarketplaces = isPlainObject(s.extraKnownMarketplaces)
    ? s.extraKnownMarketplaces
    : {};
  s.extraKnownMarketplaces[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
  };
  writeAtomicNoFollow(
    settingsFile,
    JSON.stringify(s, null, 2) + '\n',
    'Claude settings.json',
    0o600
  );

  actions.push(`cache & marketplace synced -> v${version}`);

  return {
    id: 'claude',
    harness: HARNESS_LABELS.claude,
    detected: true,
    binary: binPath || claudeRoot,
    action: actions.join(' · '),
  };
}

function syncCodex(binPath, home, version, opts) {
  migrateCodexConfig({ home, env: opts.env, binary: binPath, dryRun: opts.dryRun });
  const codexRoot = (opts.env && opts.env.CODEX_HOME) || path.join(home, '.codex');
  const hasDir = fs.existsSync(codexRoot);
  if (!binPath && !hasDir) {
    return { id: 'codex', harness: HARNESS_LABELS.codex, detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      id: 'codex',
      harness: HARNESS_LABELS.codex,
      detected: true,
      binary: binPath || codexRoot,
      action: `would update to v${version}`,
    };
  }

  assertNoAncestorSymlinks(codexRoot, 'Codex config directory');
  assertNotSymlinkIfExists(codexRoot, 'Codex config directory');

  const actions = [];
  if (binPath && !opts.skipCli) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const addRes = runCliSafe(binPath, ['plugin', 'add', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (addRes.ok) {
      actions.push('CLI updated');
    }
  }

  fs.mkdirSync(codexRoot, { recursive: true });
  const cacheParent = path.join(codexRoot, 'plugins', 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeFiltered(ROOT, targetCacheDir);
  pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, harnesses: ['codex'] });

  const configToml = path.join(codexRoot, 'config.toml');
  assertNoAncestorSymlinks(configToml, 'Codex config.toml');
  const existingTomlStat = assertNotSymlinkIfExists(configToml, 'Codex config.toml');
  const existingToml = existingTomlStat
    ? readRegularFileBounded(configToml, MAX_CONFIG_TOML_BYTES, 'Codex config.toml')
    : '';
  const merged = mergeCodexConfigToml(existingToml, PLUGIN_ID, REPO_GIT_URL);
  if (merged.changed || !existingTomlStat) {
    writeAtomicNoFollow(configToml, merged.toml, 'Codex config.toml', 0o600);
  }

  actions.push(`cache & config synced -> v${version}`);

  return {
    id: 'codex',
    harness: HARNESS_LABELS.codex,
    detected: true,
    binary: binPath || codexRoot,
    action: actions.join(' · '),
  };
}

function syncGrok(binPath, home, version, commitSha, opts) {
  const grokRoot = path.join(home, '.grok');
  const hasDir = fs.existsSync(grokRoot);
  if (!binPath && !hasDir) {
    return { id: 'grok', harness: HARNESS_LABELS.grok, detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return {
      id: 'grok',
      harness: HARNESS_LABELS.grok,
      detected: true,
      binary: binPath || grokRoot,
      action: `would update to v${version}`,
    };
  }

  assertNoAncestorSymlinks(grokRoot, 'Grok config directory');
  assertNotSymlinkIfExists(grokRoot, 'Grok config directory');

  const actions = [];
  if (binPath && !opts.skipCli) {
    const cliRes = runCliSafe(binPath, ['plugin', 'install', REPO_SLUG, '--trust'], opts.env);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }

  const nowIso = new Date().toISOString();
  const installedDir = path.join(grokRoot, 'installed-plugins');
  assertNoAncestorSymlinks(installedDir, 'Grok installed-plugins directory');
  fs.mkdirSync(installedDir, { recursive: true });
  const entries = fs
    .readdirSync(installedDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && (d.name === PLUGIN_ID || d.name.startsWith(`${PLUGIN_ID}-`)))
    .map((d) => d.name)
    .filter((name) => !/(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(name));
  const targetFolder =
    entries.find((n) => n !== `${PLUGIN_ID}-local`) || entries[0] || `${PLUGIN_ID}-local`;
  const targetPath = path.join(installedDir, targetFolder);
  copyTreeFiltered(ROOT, targetPath);

  const regFile = path.join(installedDir, 'registry.json');
  const reg = readJsonObjectOrDefault(
    regFile,
    { version: 1, repos: {} },
    'Grok registry.json',
    MAX_JSON_MANIFEST_BYTES
  );
  if (reg.repos !== undefined && !isPlainObject(reg.repos)) {
    throw new Error(`Invalid Grok registry.json: repos must be an object (${regFile})`);
  }
  reg.version = reg.version || 1;
  reg.repos = isPlainObject(reg.repos) ? reg.repos : {};
  const existing = reg.repos[targetFolder];
  reg.repos[targetFolder] = {
    kind: {
      type: 'Git',
      url: REPO_URL,
      commit: commitSha || (existing && existing.kind && existing.kind.commit) || 'HEAD',
    },
    installed_at: (existing && existing.installed_at) || nowIso,
    updated_at: nowIso,
    path: targetPath,
    plugins: { [PLUGIN_ID]: {} },
  };
  writeAtomicNoFollow(
    regFile,
    JSON.stringify(reg, null, 2) + '\n',
    'Grok registry.json',
    0o600
  );

  pruneSupersededCaches({
    home,
    version,
    env: opts.env,
    pluginId: PLUGIN_ID,
    grokCanonicalFolder: targetFolder,
    harnesses: ['grok'],
  });
  actions.push(`synced ${targetFolder} -> v${version}`);

  const cfgFile = path.join(grokRoot, 'config.toml');
  assertNoAncestorSymlinks(cfgFile, 'Grok config.toml');
  const cfgStat = assertNotSymlinkIfExists(cfgFile, 'Grok config.toml');
  const raw = cfgStat
    ? readRegularFileBounded(cfgFile, MAX_CONFIG_TOML_BYTES, 'Grok config.toml')
    : '';
  const merged = mergeGrokEnabledPluginsToml(raw, PLUGIN_ID);
  if (merged !== raw || !cfgStat) {
    writeAtomicNoFollow(cfgFile, merged, 'Grok config.toml', 0o600);
    actions.push('enabled in config.toml');
  }

  return {
    id: 'grok',
    harness: HARNESS_LABELS.grok,
    detected: true,
    binary: binPath || grokRoot,
    action: actions.join(' · '),
  };
}

function syncAntigravity(binPath, home, version, opts = {}) {
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const agyPluginDir = path.join(agyPluginsRoot, PLUGIN_ID);
  const hasDir = fs.existsSync(agyPluginsRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'antigravity',
      harness: HARNESS_LABELS.antigravity,
      detected: false,
      action: 'skipped (not installed)',
    };
  }
  const antigravityMode = resolveAntigravityMode(opts, opts.env);
  if (opts.dryRun) {
    return {
      id: 'antigravity',
      harness: HARNESS_LABELS.antigravity,
      detected: true,
      binary: binPath || agyPluginDir,
      antigravityMode,
      action: `would update to v${version} (mode=${antigravityMode})`,
    };
  }

  assertNoAncestorSymlinks(agyPluginDir, 'Antigravity plugin directory');
  assertNotSymlinkIfExists(agyPluginDir, 'Antigravity plugin directory');
  assertNotSymlinkIfExists(path.join(agyPluginDir, 'agents'), 'Antigravity agents directory');
  assertNotSymlinkIfExists(
    path.join(agyPluginDir, 'agents.disabled'),
    'Antigravity agents.disabled directory'
  );

  if (binPath && !opts.skipCli) {
    runCliSafe(binPath, ['plugin', 'install', REPO_URL], opts.env);
  }

  fs.mkdirSync(agyPluginsRoot, { recursive: true });
  copyTreeFiltered(ROOT, agyPluginDir);
  applyAntigravityPluginMode(agyPluginDir, antigravityMode);
  syncAntigravityGlobalRule(home, antigravityMode);

  return {
    id: 'antigravity',
    harness: HARNESS_LABELS.antigravity,
    detected: true,
    binary: binPath || agyPluginDir,
    antigravityMode,
    action: `synced ~/.gemini/config/plugins/${PLUGIN_ID} -> v${version} (mode=${antigravityMode})`,
  };
}

function syncGeminiCli(binPath, home, version, opts) {
  const geminiExtRoot = path.join(home, '.gemini', 'extensions');
  const hasDir = fs.existsSync(geminiExtRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'gemini',
      harness: HARNESS_LABELS.gemini,
      detected: false,
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'gemini',
      harness: HARNESS_LABELS.gemini,
      detected: true,
      binary: binPath || geminiExtRoot,
      action: `would update to v${version}`,
    };
  }

  const extDir = path.join(geminiExtRoot, PLUGIN_ID);
  assertNoAncestorSymlinks(extDir, 'Gemini extension directory');
  fs.mkdirSync(geminiExtRoot, { recursive: true });
  copyTreeFiltered(ROOT, extDir);
  return {
    id: 'gemini',
    harness: HARNESS_LABELS.gemini,
    detected: true,
    binary: binPath || extDir,
    action: `synced ~/.gemini/extensions/${PLUGIN_ID} -> v${version}`,
  };
}

function syncCopilotCli(binPath, home, version, opts) {
  const copilotRoot = (opts.env && opts.env.COPILOT_HOME) || path.join(home, '.copilot');
  const copilotPluginsRoot = path.join(copilotRoot, 'plugins');
  const hasDir = fs.existsSync(copilotPluginsRoot) || fs.existsSync(copilotRoot);
  if (!binPath && !hasDir) {
    return {
      id: 'copilot',
      harness: HARNESS_LABELS.copilot,
      detected: false,
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'copilot',
      harness: HARNESS_LABELS.copilot,
      detected: true,
      binary: binPath || copilotPluginsRoot,
      action: `would update to v${version}`,
    };
  }

  assertNoAncestorSymlinks(copilotPluginsRoot, 'Copilot plugins directory');

  const actions = [];
  if (binPath && !opts.skipCli) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    const inst = up.ok
      ? up
      : runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (inst.ok) {
      actions.push('CLI updated');
    }
  }
  fs.mkdirSync(copilotPluginsRoot, { recursive: true });
  copyTreeFiltered(ROOT, path.join(copilotPluginsRoot, PLUGIN_ID));
  actions.push(`synced ~/.copilot/plugins/${PLUGIN_ID}`);
  return {
    id: 'copilot',
    harness: HARNESS_LABELS.copilot,
    detected: true,
    binary: binPath || copilotPluginsRoot,
    action: `${actions.join(' · ')} -> v${version}`,
  };
}

function syncPi(bins, home, version, opts) {
  const piBin = bins.pi || bins.omp;
  const piDir = path.join(home, '.pi', 'agent', 'extensions');
  const ompDir = path.join(home, '.omp', 'agent', 'extensions');
  const hasPiDir = fs.existsSync(piDir);
  const hasOmpDir = fs.existsSync(ompDir);
  if (!piBin && !hasPiDir && !hasOmpDir) {
    return {
      id: 'pi',
      harness: HARNESS_LABELS.pi,
      detected: false,
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'pi',
      harness: HARNESS_LABELS.pi,
      detected: true,
      binary: piBin || (hasPiDir ? piDir : ompDir),
      action: `would sync pi-extension -> v${version}`,
    };
  }
  const actions = [];
  if (piBin && !opts.skipCli) {
    const cliRes = runCliSafe(piBin, ['install', ROOT], opts.env);
    if (cliRes.ok) {
      actions.push('CLI updated');
    }
  }
  let syncedAny = false;
  if (hasPiDir || (!hasOmpDir && bins.pi)) {
    const target = path.join(piDir, PLUGIN_ID);
    assertNoAncestorSymlinks(target, 'Pi extension directory');
    fs.mkdirSync(piDir, { recursive: true });
    copyTreeFiltered(ROOT, target);
    syncedAny = true;
  }
  if (hasOmpDir || (!hasPiDir && !bins.pi && bins.omp)) {
    const target = path.join(ompDir, PLUGIN_ID);
    assertNoAncestorSymlinks(target, 'Oh My Pi extension directory');
    fs.mkdirSync(ompDir, { recursive: true });
    copyTreeFiltered(ROOT, target);
    syncedAny = true;
  }
  if (syncedAny) {
    actions.push(`synced pi-extension -> v${version}`);
  }
  return {
    id: 'pi',
    harness: HARNESS_LABELS.pi,
    detected: true,
    binary: piBin || (fs.existsSync(piDir) ? piDir : ompDir),
    action: actions.join(' · ') || `synced pi-extension -> v${version}`,
  };
}

function syncOpenCode(bins, home, version, opts) {
  const ocBin = bins.opencode || bins.kilo;
  const ocRoot =
    opts.env && opts.env.XDG_CONFIG_HOME
      ? path.join(opts.env.XDG_CONFIG_HOME, 'opencode')
      : path.join(home, '.config', 'opencode');
  const ocDir = path.join(ocRoot, 'plugins');
  if (!ocBin && !fs.existsSync(ocRoot)) {
    return {
      id: 'opencode',
      harness: HARNESS_LABELS.opencode,
      detected: false,
      action: 'skipped (not installed)',
    };
  }
  if (opts.dryRun) {
    return {
      id: 'opencode',
      harness: HARNESS_LABELS.opencode,
      detected: true,
      binary: ocBin || ocDir,
      action: `would sync ${PLUGIN_ID}.mjs -> v${version}`,
    };
  }
  assertNoAncestorSymlinks(ocDir, 'opencode plugins directory');
  assertNotSymlinkIfExists(ocDir, 'opencode plugins directory');
  fs.mkdirSync(ocDir, { recursive: true });
  copyFileSafe(
    path.join(ROOT, '.opencode', 'plugins', `${PLUGIN_ID}.mjs`),
    path.join(ocDir, `${PLUGIN_ID}.mjs`),
    'opencode plugin file'
  );
  return {
    id: 'opencode',
    harness: HARNESS_LABELS.opencode,
    detected: true,
    binary: ocBin || ocDir,
    action: `synced ${PLUGIN_ID}.mjs -> v${version}`,
  };
}

function syncPiAndOpenCode(bins, home, version, opts) {
  return [syncPi(bins, home, version, opts), syncOpenCode(bins, home, version, opts)];
}

function runHarnessIsolated(id, fn) {
  try {
    return fn();
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    // Preserve immediate fail-closed abort on active symlink tampering
    if (/Refused\s+(?:nested\s+)?symlink/i.test(msg)) {
      throw err;
    }
    return {
      id,
      harness: HARNESS_LABELS[id] || id,
      detected: true,
      status: 'error',
      error: msg,
      action: `failed: ${msg}`,
    };
  }
}

function syncAllHarnesses(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const autoPull = options.autoPull === true && !dryRun;
  const skipCli = Boolean(options.skipCli);
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : ROOT;
  const home = getHomeDir(env);

  const selectedHarnesses = normalizeHarnessSelection(
    options.harnesses !== undefined ? options.harnesses : options.harness,
    '--harness'
  );
  const selectedSet = selectedHarnesses ? new Set(selectedHarnesses) : null;
  const isSelected = (id) => !selectedSet || selectedSet.has(id);
  const skippedResult = (id) => ({
    id,
    harness: HARNESS_LABELS[id] || id,
    detected: false,
    skipped: true,
    action: 'skipped (not selected)',
  });

  const gitBin = findBinaryOnPath('git', env);
  const gitPull = {
    attempted: false,
    ok: false,
    skippedReason: autoPull ? null : 'disabled',
    error: null,
  };
  if (autoPull) {
    if (!gitBin) {
      gitPull.skippedReason = 'git binary not found';
    } else if (!fs.existsSync(path.join(repoRoot, '.git'))) {
      gitPull.skippedReason = 'not a git repository';
    } else {
      const branchRes = runCliSafe(
        gitBin,
        hardenedGitArgs(['rev-parse', '--abbrev-ref', 'HEAD']),
        env,
        5000,
        repoRoot
      );
      if (!branchRes.ok || branchRes.stdout !== 'main') {
        gitPull.skippedReason = branchRes.ok
          ? `not on main branch (${branchRes.stdout || 'unknown'})`
          : 'failed to resolve current git branch';
      } else {
        const remoteRes = runCliSafe(
          gitBin,
          hardenedGitArgs(['remote', 'get-url', 'origin']),
          env,
          5000,
          repoRoot
        );
        if (!remoteRes.ok || !remoteRes.stdout) {
          gitPull.skippedReason = 'origin remote not configured';
        } else {
          const statusRes = runCliSafe(
            gitBin,
            hardenedGitArgs(['status', '--porcelain']),
            env,
            5000,
            repoRoot
          );
          if (!statusRes.ok || statusRes.stdout !== '') {
            gitPull.skippedReason = statusRes.ok
              ? 'working tree is dirty'
              : 'failed to check git working tree status';
          } else {
            gitPull.attempted = true;
            const pullRes = runCliSafe(
              gitBin,
              hardenedGitArgs(['pull', '--ff-only', 'origin', 'main', '--tags']),
              env,
              15000,
              repoRoot
            );
            gitPull.ok = pullRes.ok;
            if (!pullRes.ok) {
              gitPull.error = pullRes.stderr || `git pull exited with status ${pullRes.status}`;
            }
          }
        }
      }
    }
  }

  const version = readCurrentVersion();
  const commitSha = getLatestCommitSha(env);

  const bins = {
    claude: isSelected('claude') ? findBinaryOnPath('claude', env) : null,
    codex: isSelected('codex') ? findBinaryOnPath('codex', env) : null,
    copilot: isSelected('copilot') ? findBinaryOnPath('copilot', env) : null,
    grok: isSelected('grok') ? findBinaryOnPath('grok', env) : null,
    agy: isSelected('antigravity') ? findBinaryOnPath('agy', env) : null,
    gemini: isSelected('gemini') ? findBinaryOnPath('gemini', env) : null,
    pi: isSelected('pi') ? findBinaryOnPath('pi', env) : null,
    omp: isSelected('pi') ? findBinaryOnPath('omp', env) : null,
    opencode: isSelected('opencode') ? findBinaryOnPath('opencode', env) : null,
    kilo: isSelected('opencode') ? findBinaryOnPath('kilo', env) : null,
  };

  const antigravityMode = resolveAntigravityMode(options, env);
  const opts = { env, dryRun, skipCli, antigravityMode };
  const results = [
    isSelected('claude')
      ? runHarnessIsolated('claude', () => syncClaudeCode(bins.claude, home, version, commitSha, opts))
      : skippedResult('claude'),
    isSelected('codex')
      ? runHarnessIsolated('codex', () => syncCodex(bins.codex, home, version, opts))
      : skippedResult('codex'),
    isSelected('grok')
      ? runHarnessIsolated('grok', () => syncGrok(bins.grok, home, version, commitSha, opts))
      : skippedResult('grok'),
    isSelected('antigravity')
      ? runHarnessIsolated('antigravity', () => syncAntigravity(bins.agy, home, version, opts))
      : skippedResult('antigravity'),
    isSelected('gemini')
      ? runHarnessIsolated('gemini', () => syncGeminiCli(bins.gemini, home, version, opts))
      : skippedResult('gemini'),
    isSelected('copilot')
      ? runHarnessIsolated('copilot', () => syncCopilotCli(bins.copilot, home, version, opts))
      : skippedResult('copilot'),
    isSelected('pi')
      ? runHarnessIsolated('pi', () => syncPi(bins, home, version, opts))
      : skippedResult('pi'),
    isSelected('opencode')
      ? runHarnessIsolated('opencode', () => syncOpenCode(bins, home, version, opts))
      : skippedResult('opencode'),
    isSelected('cursor')
      ? runHarnessIsolated('cursor', () =>
          syncCursorHarness({
            rootDir: ROOT,
            pluginId: 'headhoncho',
            version,
            env,
            home,
            dryRun,
            syncItems: SYNC_ITEMS,
          })
        )
      : skippedResult('cursor'),
  ];

  const toolingIntegration = resolveToolingIntegrationOptions({
    env,
    sloptimizeMode: options.sloptimizeMode,
    graphNavigationMode: options.graphNavigationMode,
    sloptimizePromptPath: options.sloptimizePromptPath,
    graphNavigationPromptPath: options.graphNavigationPromptPath,
    strictEnv: true,
  });

  const registry = registerCrewPresence({ env, dryRun });
  const tooling = persistAgentToolingConfig(toolingIntegration, { env, dryRun });

  return {
    version,
    platform: `${process.platform} (${os.arch()})`,
    dryRun,
    gitPull,
    ...(selectedHarnesses ? { selectedHarnesses } : {}),
    antigravityMode,
    results,
    registry,
    toolingIntegration,
    tooling,
  };
}

function formatSyncReport(report) {
  const lines = [
    `HeadHoncho Multi-Harness Installer & Updater (v${report.version} · ${report.platform}${report.dryRun ? ' · DRY RUN' : ''})`,
    '─'.repeat(86),
  ];
  for (const r of report.results) {
    const icon = r.status === 'error' ? '✗' : r.detected ? '✓' : '○';
    const label = r.harness || (r.id && HARNESS_LABELS[r.id]) || String(r.id || 'Unknown');
    const name = label.padEnd(20, ' ');
    lines.push(`  ${icon} ${name} : ${r.action}`);
  }
  lines.push('─'.repeat(86));
  const updatedCount = report.results.filter((r) => r.detected && r.status !== 'error').length;
  lines.push(
    `  Harnesses updated : ${updatedCount} / ${report.results.length} compatible agent harnesses detected`
  );
  if (Array.isArray(report.selectedHarnesses) && report.selectedHarnesses.length > 0) {
    lines.push(`  Target Harnesses  : ${report.selectedHarnesses.join(', ')}`);
  }
  if (report.antigravityMode) {
    lines.push(`  Antigravity Mode  : ${report.antigravityMode}`);
  }
  if (report.registry) {
    lines.push(`  Crew Registry     : ${report.registry.action}`);
  }
  if (report.tooling) {
    lines.push(`  Tooling Policy    : ${report.tooling.action}`);
  }
  return lines.join('\n');
}

function parseInstallerCliArgs(argv = []) {
  const remaining = [];
  let antigravityMode;
  let selectedHarnesses;
  let pull = false;

  const appendHarnesses = (rawValue, flagName) => {
    const parsedIds = parseHarnessCsvValue(rawValue, flagName);
    if (!selectedHarnesses) selectedHarnesses = [];
    for (const id of parsedIds) {
      if (!selectedHarnesses.includes(id)) {
        selectedHarnesses.push(id);
      }
    }
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--pull') {
      pull = true;
    } else if (arg === '--harness' || arg === '--harnesses') {
      const next = i + 1 < argv.length ? String(argv[i + 1]) : '';
      if (!next || next.startsWith('-')) {
        throw new Error(
          `Invalid ${arg}: missing harness value. Allowed harnesses: ${ALLOWED_HARNESS_IDS.join(', ')}`
        );
      }
      appendHarnesses(next, arg);
      i += 1;
    } else if (arg.startsWith('--harness=')) {
      appendHarnesses(arg.slice('--harness='.length), '--harness');
    } else if (arg.startsWith('--harnesses=')) {
      appendHarnesses(arg.slice('--harnesses='.length), '--harnesses');
    } else if (arg === '--antigravity-skills') {
      antigravityMode = 'skills';
    } else if (arg === '--antigravity-agents') {
      antigravityMode = 'agents';
    } else if (arg.startsWith('--antigravity-mode=')) {
      antigravityMode = normalizeAntigravityMode(
        arg.slice('--antigravity-mode='.length),
        '--antigravity-mode',
        { requireValue: true }
      );
    } else if (arg === '--antigravity-mode') {
      throw new Error('Invalid --antigravity-mode: expected skills or agents');
    } else {
      remaining.push(arg);
    }
  }

  const parsed = parseToolingCliArgs(remaining);
  if (pull) {
    parsed.pull = true;
  }
  if (antigravityMode !== undefined) {
    parsed.antigravityMode = antigravityMode;
  }
  if (selectedHarnesses !== undefined) {
    parsed.harnesses = selectedHarnesses;
  }
  return parsed;
}

function formatCliHelp() {
  return [
    'Usage: node scripts/install-all.js [options]',
    '',
    'Options:',
    '  --dry-run                             Show actions without writing files',
    '  --json                                Print machine-readable JSON report',
    '  --pull                                Opt in to git pull --ff-only origin main before syncing (default: off)',
    '  --no-pull                             Skip git pull before syncing harnesses (default)',
    '  --harness <id[,id...]>                Sync only selected harness(es), repeatable or CSV (alias: --harnesses)',
    `                                        Allowed: ${ALLOWED_HARNESS_IDS.join(', ')}`,
    '  --antigravity-mode=<skills|agents>    Set Antigravity mode: skills (1x default) or agents (4x custom)',
    '  --antigravity-skills                  Use Antigravity 1x skills mode (same as --antigravity-mode=skills)',
    '  --antigravity-agents                  Use Antigravity 4x custom agents mode (same as --antigravity-mode=agents)',
    '  --sloptimize[=auto|enabled|disabled]  Configure SlopTimize (st) token-savings mode (default: CREW_SLOPTIMIZE_MODE or auto)',
    '  --no-sloptimize                       Disable SlopTimize (equivalent to --sloptimize=disabled)',
    '  --graph-nav[=auto|enabled|disabled]   Configure CrewGraph (crew-graph) graph-navigation mode (default: CREW_GRAPH_NAVIGATION_MODE or auto)',
    '  --no-graph-nav                        Disable graph navigation (equivalent to --graph-nav=disabled)',
    '  -h, --help                            Show this help message',
  ].join('\n');
}

if (require.main === module) {
  let cli;
  try {
    cli = parseInstallerCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }

  if (cli.help) {
    process.stdout.write(formatCliHelp() + '\n');
    return;
  }

  let report;
  try {
    report = syncAllHarnesses({
      dryRun: cli.dryRun,
      autoPull: Boolean(cli.pull) && !cli.noPull,
      harnesses: cli.harnesses,
      antigravityMode: cli.antigravityMode,
      sloptimizeMode: cli.sloptimizeMode,
      graphNavigationMode: cli.graphNavigationMode,
    });
  } catch (err) {
    process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }

  if (cli.asJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatSyncReport(report) + '\n');
  }
}

module.exports = {
  syncCursorHarness,
  mergeCursorHooksJson,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
  REPO_SLUG,
  REPO_URL,
  REPO_GIT_URL,
  SYNC_ITEMS,
  SAFE_PLUGIN_ID_RE,
  VALID_PERSONA_ID_RE,
  CANONICAL_HARNESS_IDS,
  ALLOWED_HARNESS_IDS,
  HARNESS_LABELS,
  VALID_TOOLING_MODES,
  normalizeToolingMode,
  parseHarnessCsvValue,
  normalizeHarnessSelection,
  parseInstallerCliArgs,
  resolveToolingIntegrationOptions,
  persistAgentToolingConfig,
  resolveCrewConfigDir,
  loadAndValidatePersonaManifest,
  registerCrewPresence,
  scrubChildEnv,
  findBinaryOnPath,
  resolveCmdShim,
  buildSafeSpawnSpec,
  runCliSafe,
  copyTreeFiltered,
  stripTomlCommentOutsideQuotes,
  mergeGrokEnabledPluginsToml,
  mergeCodexConfigToml,
  pruneSupersededCaches,
  syncClaudeCode,
  syncCodex,
  syncGrok,
  syncAntigravity,
  syncGeminiCli,
  syncCopilotCli,
  syncPi,
  syncOpenCode,
  syncPiAndOpenCode,
  syncAllHarnesses,
  formatSyncReport,
  formatCliHelp,
};
