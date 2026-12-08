'use strict';
// Unified Crew tri-state tooling contract (auto | enabled | disabled, default auto)
// for SlopTimize (`st`) token savings and CrewGraph (`crew-graph`) code-graph navigation,
// including Option A solo-persona -> CrewFlashMob graph ownership handoff.
// Zero external dependencies, zero subprocesses, zero network calls.

const fs = require('fs');
const path = require('path');
const {
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  getHomeDir,
  readRegularFileBounded,
  writeAtomicNoFollow,
  isPlainObject,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');

const VALID_TOOLING_MODES = new Set(['auto', 'enabled', 'disabled']);
const DEFAULT_TOOLING_MODE = 'auto';
const MAX_CONFIG_BYTES = 65536;
const MAX_OWNER_FILE_BYTES = 16384;
const MAX_GRAPH_FILE_BYTES = 16 * 1024 * 1024;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);

const CREW_GRAPH_BINARY = 'crew-graph';
const CREW_GRAPH_REPO_URL = 'https://github.com/openasocket/crew-graph';
const CREW_GRAPH_OWNER_SLUG = 'headhoncho';
const FLASHMOB_OWNER = 'crew-flashmob';
const OWNER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// Canonical read-only graph discovery precedence:
//   1. .crew/graph.json (canonical crew-graph store)
//   2. .propellerhead-graph/graph.json (read-only legacy fallback)
//   3. rustygraphify-out/graph.json (read-only legacy fallback)
const GRAPH_FILE_CANDIDATES = Object.freeze([
  Object.freeze({ rel: '.crew/graph.json', source: 'crew-graph' }),
  Object.freeze({ rel: '.propellerhead-graph/graph.json', source: 'propeller-graph' }),
  Object.freeze({ rel: 'rustygraphify-out/graph.json', source: 'rustygraphify' }),
]);

function resolveSafeWinPathExts(rawPathext) {
  const parts = String(rawPathext || '.exe;.cmd;.bat')
    .split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => SAFE_WIN_PATHEXT.has(e));
  return parts.length > 0 ? [...new Set(parts)] : ['.exe', '.cmd', '.bat'];
}

function resolveAgentConfigPath(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'agents', 'headhoncho', 'config.json');
}

function resolveCrewRegistryPath(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'registry.json');
}

function normalizeToolingMode(raw, flagName = 'tooling mode', opts = {}) {
  const allowEmpty = opts.allowEmpty !== false;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (allowEmpty) return DEFAULT_TOOLING_MODE;
    throw new Error(`Invalid ${flagName}: expected auto, enabled, or disabled`);
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === 'on' || normalized === '1' || normalized === 'yes') {
    return 'enabled';
  }
  if (normalized === 'false' || normalized === 'off' || normalized === '0' || normalized === 'no') {
    return 'disabled';
  }
  if (!VALID_TOOLING_MODES.has(normalized)) {
    throw new Error(
      `Invalid ${flagName}: expected auto, enabled, or disabled, got ${JSON.stringify(String(raw).slice(0, 40))}`
    );
  }
  return normalized;
}

function parseToolingModeLenient(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  try {
    return normalizeToolingMode(raw, 'tooling mode', { allowEmpty: false });
  } catch {
    return null;
  }
}

function isStDisabledEnv(env = process.env) {
  const safeEnv = env || process.env;
  const raw = safeEnv.ST_DISABLED;
  if (raw === undefined || raw === null) return false;
  const v = String(raw).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

function isExplicitZeroEnv(value) {
  if (value === undefined || value === null) return false;
  const v = String(value).trim().toLowerCase();
  return v === '0' || v === 'false' || v === 'no' || v === 'off';
}

function resolveSafePromptPath(candidate) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) return null;
  const resolved = path.resolve(trimmed);
  try {
    assertNoAncestorSymlinks(resolved, 'prompt path');
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}

function readJsonFileBounded(filePath) {
  try {
    const raw = readRegularFileBounded(filePath, MAX_CONFIG_BYTES, 'tooling config');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readPersistedAgentConfig(env = process.env) {
  return readJsonFileBounded(resolveAgentConfigPath(env)) || {};
}

function readCrewRegistryReadOnly(env = process.env) {
  return readJsonFileBounded(resolveCrewRegistryPath(env));
}

/**
 * Parses HeadHoncho standalone installer CLI flags, including Crew Canon tri-state
 * SlopTimize and Graph Navigation tooling flags. Throws on invalid values or unknown flags.
 */
function parseInstallerCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    asJson: false,
    noPull: false,
    help: false,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '--no-pull') {
      opts.noPull = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--sloptimize') {
      opts.sloptimizeMode = 'enabled';
    } else if (arg === '--no-sloptimize') {
      opts.sloptimizeMode = 'disabled';
    } else if (arg.startsWith('--sloptimize=')) {
      opts.sloptimizeMode = normalizeToolingMode(
        arg.slice('--sloptimize='.length),
        '--sloptimize',
        { allowEmpty: false }
      );
    } else if (arg === '--graph-nav') {
      opts.graphNavigationMode = 'enabled';
    } else if (arg === '--no-graph-nav') {
      opts.graphNavigationMode = 'disabled';
    } else if (arg.startsWith('--graph-nav=')) {
      opts.graphNavigationMode = normalizeToolingMode(
        arg.slice('--graph-nav='.length),
        '--graph-nav',
        { allowEmpty: false }
      );
    } else {
      throw new Error(`Unknown HeadHoncho installer option: ${arg.slice(0, 80)}`);
    }
  }

  return opts;
}

/**
 * Resolves effective SlopTimize & Graph Navigation tooling configuration with deterministic
 * precedence:
 *   1. Explicit options (CLI flags)
 *   2. Crew env vars (`CREW_SLOPTIMIZE_MODE`, `CREW_GRAPH_NAVIGATION_MODE`, `ST_DISABLED=1`)
 *   3. Persisted HeadHoncho agent config (`$CREW_CONFIG_DIR/agents/headhoncho/config.json`)
 *   4. Read-only Crew registry (`$CREW_CONFIG_DIR/registry.json`)
 *   5. Default (`auto`)
 */
function resolveToolingIntegrationOptions(options = {}) {
  const env = options.env || process.env;
  const strictEnv = Boolean(options.strictEnv);
  const agentCfg = readPersistedAgentConfig(env);
  const savedTooling =
    agentCfg.toolingIntegration && typeof agentCfg.toolingIntegration === 'object'
      ? agentCfg.toolingIntegration
      : {};
  const registry = readCrewRegistryReadOnly(env);
  const execModel =
    registry && registry.executiveModel && typeof registry.executiveModel === 'object'
      ? registry.executiveModel
      : {};
  const regTooling =
    execModel.toolingIntegration && typeof execModel.toolingIntegration === 'object'
      ? execModel.toolingIntegration
      : {};

  let sloptimize;
  if (options.sloptimizeMode !== undefined) {
    sloptimize = normalizeToolingMode(options.sloptimizeMode, '--sloptimize', { allowEmpty: false });
  } else if (env.CREW_SLOPTIMIZE_MODE !== undefined && String(env.CREW_SLOPTIMIZE_MODE).trim() !== '') {
    sloptimize = strictEnv
      ? normalizeToolingMode(env.CREW_SLOPTIMIZE_MODE, 'CREW_SLOPTIMIZE_MODE', { allowEmpty: false })
      : parseToolingModeLenient(env.CREW_SLOPTIMIZE_MODE) || DEFAULT_TOOLING_MODE;
  } else if (isStDisabledEnv(env)) {
    sloptimize = 'disabled';
  } else {
    sloptimize =
      parseToolingModeLenient(savedTooling.sloptimize) ||
      parseToolingModeLenient(regTooling.sloptimize) ||
      DEFAULT_TOOLING_MODE;
  }

  let graphNavigation;
  if (options.graphNavigationMode !== undefined) {
    graphNavigation = normalizeToolingMode(options.graphNavigationMode, '--graph-nav', {
      allowEmpty: false,
    });
  } else if (
    env.CREW_GRAPH_NAVIGATION_MODE !== undefined &&
    String(env.CREW_GRAPH_NAVIGATION_MODE).trim() !== ''
  ) {
    graphNavigation = strictEnv
      ? normalizeToolingMode(env.CREW_GRAPH_NAVIGATION_MODE, 'CREW_GRAPH_NAVIGATION_MODE', {
          allowEmpty: false,
        })
      : parseToolingModeLenient(env.CREW_GRAPH_NAVIGATION_MODE) || DEFAULT_TOOLING_MODE;
  } else {
    graphNavigation =
      parseToolingModeLenient(savedTooling.graphNavigation) ||
      parseToolingModeLenient(regTooling.graphNavigation) ||
      DEFAULT_TOOLING_MODE;
  }

  const sloptimizePromptPath =
    resolveSafePromptPath(options.sloptimizePromptPath) ||
    resolveSafePromptPath(env.CREW_SLOPTIMIZE_PROMPT) ||
    resolveSafePromptPath(savedTooling.sloptimizePromptPath) ||
    resolveSafePromptPath(execModel.sloptimizePromptPath) ||
    resolveSafePromptPath(regTooling.sloptimizePromptPath) ||
    null;

  const graphNavigationPromptPath =
    resolveSafePromptPath(options.graphNavigationPromptPath) ||
    resolveSafePromptPath(env.CREW_GRAPH_NAVIGATION_PROMPT) ||
    resolveSafePromptPath(savedTooling.graphNavigationPromptPath) ||
    resolveSafePromptPath(execModel.graphNavigationPromptPath) ||
    resolveSafePromptPath(regTooling.graphNavigationPromptPath) ||
    null;

  return {
    sloptimize,
    graphNavigation,
    sloptimizePromptPath,
    graphNavigationPromptPath,
  };
}

/**
 * Atomically persists HeadHoncho's standalone tooling configuration to its sole-owner
 * config file (`$CREW_CONFIG_DIR/agents/headhoncho/config.json`) without clobbering
 * unrelated keys (defaultLevel, persona, mode) and without touching disk under dryRun.
 */
function persistAgentToolingConfig(tooling, opts = {}) {
  const env = opts.env || process.env;
  const dryRun = Boolean(opts.dryRun);
  const crewDir = resolveCrewConfigDir(env);
  const agentsDir = path.join(crewDir, 'agents');
  const hhDir = path.join(agentsDir, 'headhoncho');
  const configPath = path.join(hhDir, 'config.json');

  const normalized = {
    sloptimize: normalizeToolingMode(tooling && tooling.sloptimize, '--sloptimize'),
    graphNavigation: normalizeToolingMode(tooling && tooling.graphNavigation, '--graph-nav'),
    sloptimizePromptPath: resolveSafePromptPath(tooling && tooling.sloptimizePromptPath),
    graphNavigationPromptPath: resolveSafePromptPath(tooling && tooling.graphNavigationPromptPath),
  };

  if (dryRun) {
    return {
      persisted: false,
      dryRun: true,
      configPath,
      toolingIntegration: normalized,
      action: `would persist tooling (sloptimize=${normalized.sloptimize}, graphNavigation=${normalized.graphNavigation}) -> ${configPath}`,
    };
  }

  assertNoAncestorSymlinks(configPath, 'headhoncho config.json');
  assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  assertNotSymlinkIfExists(agentsDir, 'agents directory');
  assertNotSymlinkIfExists(hhDir, 'headhoncho agent directory');
  const cfgStat = assertNotSymlinkIfExists(configPath, 'headhoncho config.json');

  let existing = {};
  if (cfgStat) {
    const raw = readRegularFileBounded(configPath, MAX_CONFIG_BYTES, 'headhoncho config.json');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON in headhoncho config.json (${configPath}): ${err.message}`);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`Invalid headhoncho config.json: root must be a JSON object (${configPath})`);
    }
    existing = parsed;
  }

  const next = {
    ...existing,
    toolingIntegration: {
      sloptimize: normalized.sloptimize,
      graphNavigation: normalized.graphNavigation,
      ...(normalized.sloptimizePromptPath ? { sloptimizePromptPath: normalized.sloptimizePromptPath } : {}),
      ...(normalized.graphNavigationPromptPath
        ? { graphNavigationPromptPath: normalized.graphNavigationPromptPath }
        : {}),
      updatedAt: new Date().toISOString(),
    },
  };

  writeAtomicNoFollow(configPath, JSON.stringify(next, null, 2) + '\n', 'headhoncho config.json', 0o600);

  return {
    persisted: true,
    dryRun: false,
    configPath,
    toolingIntegration: normalized,
    action: `persisted tooling (sloptimize=${normalized.sloptimize}, graphNavigation=${normalized.graphNavigation}) -> ${configPath}`,
  };
}

function findExecutableOnPath(binName, env = process.env, opts = {}) {
  if (typeof binName !== 'string' || !binName || /[\\/\0]/.test(binName)) return null;
  const safeEnv = env || process.env;
  const pathEnv = safeEnv.PATH || safeEnv.Path || '';
  if (!pathEnv) return null;
  const platform = (opts && opts.platform) || process.platform;
  const isWin = platform === 'win32';
  const pathSep = isWin ? ';' : path.delimiter;
  const dirs = String(pathEnv).split(pathSep).filter(Boolean);
  const exts = isWin ? resolveSafeWinPathExts(safeEnv.PATHEXT) : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        /* continue scanning PATH */
      }
    }
  }
  return null;
}

function isValidOwnerId(raw) {
  return typeof raw === 'string' && OWNER_ID_RE.test(raw.trim());
}

function resolveGraphOwnerPath(env = process.env, crewConfigDir = null) {
  const baseDir = crewConfigDir ? path.resolve(crewConfigDir) : resolveCrewConfigDir(env);
  return {
    configDir: baseDir,
    ownerPath: path.join(baseDir, 'graph-owner.json'),
  };
}

function resolveOwnerStopDir(configDir, env = process.env) {
  const home = getHomeDir(env);
  if (!home) return path.dirname(configDir);
  const resolvedHome = path.resolve(home);
  const resolvedCfg = path.resolve(configDir);
  if (resolvedCfg === resolvedHome || resolvedCfg.startsWith(`${resolvedHome}${path.sep}`)) {
    return resolvedHome;
  }
  return path.dirname(resolvedCfg);
}

/**
 * Read `$CREW_CONFIG_DIR/graph-owner.json` fail-closed on symlinks.
 * Throws if symlink tampering is detected; returns `{ exists: false, ownedByFlashmob: false }` when absent.
 */
function readGraphOwner(options = {}) {
  const env = options.env || process.env;
  const { configDir, ownerPath } = resolveGraphOwnerPath(env, options.crewConfigDir || null);
  const stopDir = resolveOwnerStopDir(configDir, env);

  assertNoAncestorSymlinks(ownerPath, 'graph-owner.json', stopDir);
  const st = assertNotSymlinkIfExists(ownerPath, 'graph-owner.json');
  if (!st || !st.isFile()) {
    return {
      exists: false,
      owner: null,
      ownedByFlashmob: false,
      version: null,
      binary: CREW_GRAPH_BINARY,
      storePath: '.crew/graph.json',
      repoUrl: CREW_GRAPH_REPO_URL,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
    };
  }

  const raw = readRegularFileBounded(ownerPath, MAX_OWNER_FILE_BYTES, 'graph-owner.json', stopDir);
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      exists: true,
      owner: null,
      ownedByFlashmob: false,
      version: null,
      binary: CREW_GRAPH_BINARY,
      storePath: '.crew/graph.json',
      repoUrl: CREW_GRAPH_REPO_URL,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
      invalid: true,
    };
  }

  const owner = isPlainObject(parsed) && isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;
  return {
    exists: true,
    owner,
    ownedByFlashmob: owner === FLASHMOB_OWNER,
    version: isPlainObject(parsed) && typeof parsed.version === 'string' ? parsed.version : null,
    binary: isPlainObject(parsed) && typeof parsed.binary === 'string' ? parsed.binary : CREW_GRAPH_BINARY,
    storePath: isPlainObject(parsed) && typeof parsed.storePath === 'string' ? parsed.storePath : '.crew/graph.json',
    repoUrl: isPlainObject(parsed) && typeof parsed.repoUrl === 'string' ? parsed.repoUrl : CREW_GRAPH_REPO_URL,
    ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
  };
}

function isRegularExecutableNoSymlink(candidatePath, platform = process.platform) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || /[\0\r\n]/.test(candidatePath)) {
    return false;
  }
  try {
    const resolved = path.resolve(candidatePath);
    assertNoAncestorSymlinks(resolved, 'crew-graph binary');
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    if (platform !== 'win32') {
      fs.accessSync(resolved, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate the `crew-graph` executable on PATH or standard user bin directories
 * (`~/.local/bin`, `~/.cargo/bin`, `$CREW_CONFIG_DIR/bin`) with symlink-safe checks.
 */
function findCrewGraphExecutable(env = process.env, opts = {}) {
  const safeEnv = env || process.env;
  const platform = (opts && opts.platform) || process.platform;
  const fromPath = findExecutableOnPath(CREW_GRAPH_BINARY, safeEnv, { platform });
  if (fromPath) return fromPath;

  const extraDirs = [];
  const home = getHomeDir(safeEnv);
  if (home) {
    extraDirs.push(path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'));
  }
  try {
    extraDirs.push(path.join(resolveCrewConfigDir(safeEnv), 'bin'));
  } catch {
    /* ignore invalid config dir */
  }

  const binNames = platform === 'win32' ? ['crew-graph.exe', 'crew-graph'] : ['crew-graph'];
  for (const dir of extraDirs) {
    for (const binName of binNames) {
      const candidate = path.join(dir, binName);
      if (isRegularExecutableNoSymlink(candidate, platform)) {
        return path.resolve(candidate);
      }
    }
  }
  return null;
}

/**
 * Locate the active worktree code graph in canonical Option A precedence:
 *   1. `.crew/graph.json`
 *   2. `.propellerhead-graph/graph.json` (read-only legacy fallback)
 *   3. `rustygraphify-out/graph.json` (read-only legacy fallback)
 * Refuses symlinked directories or files fail-closed.
 */
function findWorktreeGraph(cwd = process.cwd()) {
  const root = cwd ? path.resolve(cwd) : process.cwd();
  for (const cand of GRAPH_FILE_CANDIDATES) {
    const fullPath = path.join(root, ...cand.rel.split('/'));
    try {
      assertNoAncestorSymlinks(fullPath, cand.rel, root);
      const st = fs.lstatSync(fullPath);
      if (!st.isSymbolicLink() && st.isFile()) {
        return {
          path: fullPath,
          relPath: cand.rel,
          source: cand.source,
          bytes: st.size,
        };
      }
    } catch {
      /* missing or symlinked candidate -> skip fail-closed */
    }
  }
  return null;
}

/**
 * Parse a `crew.code-graph.v1`, `propellerhead.code-graph.v1`, or legacy `rustygraphify`
 * JSON payload into a normalized read-only structure (`nodes[].{id,file}`, `edges[].{from,to,relation}`).
 */
function parseCodeGraphPayload(parsed) {
  if (!isPlainObject(parsed)) return null;
  const schema = typeof parsed.schema === 'string' ? parsed.schema : null;
  const owner = isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;

  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const nodes = [];
  for (const n of rawNodes) {
    if (!isPlainObject(n)) continue;
    const id = typeof n.id === 'string' ? n.id : typeof n.file === 'string' ? n.file : null;
    const file =
      typeof n.file === 'string'
        ? n.file
        : typeof n.source_file === 'string'
          ? n.source_file
          : id;
    if (!id && !file) continue;
    nodes.push({
      id: id || file,
      file: file || id,
      ...(typeof n.language === 'string' ? { language: n.language } : {}),
    });
  }

  const rawEdges = Array.isArray(parsed.edges)
    ? parsed.edges
    : Array.isArray(parsed.links)
      ? parsed.links
      : [];
  const edges = [];
  for (const e of rawEdges) {
    if (!isPlainObject(e)) continue;
    const from = typeof e.from === 'string' ? e.from : typeof e.source === 'string' ? e.source : null;
    const to = typeof e.to === 'string' ? e.to : typeof e.target === 'string' ? e.target : null;
    if (!from || !to) continue;
    edges.push({
      from,
      to,
      relation: typeof e.relation === 'string' ? e.relation : typeof e.type === 'string' ? e.type : 'references',
    });
  }

  return {
    schema,
    owner,
    summary: isPlainObject(parsed.summary) ? parsed.summary : null,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
  };
}

/**
 * Read and parse the highest-priority worktree code graph strictly read-only (`O_NOFOLLOW`, bounded).
 */
function readWorktreeGraph(cwd = process.cwd(), opts = {}) {
  const root = cwd ? path.resolve(cwd) : process.cwd();
  const found = findWorktreeGraph(root);
  if (!found) return null;

  const maxBytes =
    Number.isInteger(opts.maxBytes) && opts.maxBytes > 0
      ? Math.min(opts.maxBytes, MAX_GRAPH_FILE_BYTES)
      : MAX_GRAPH_FILE_BYTES;
  try {
    const raw = readRegularFileBounded(found.path, maxBytes, found.relPath, root);
    const parsed = JSON.parse(raw);
    const normalized = parseCodeGraphPayload(parsed);
    if (!normalized) return null;
    return {
      path: found.relPath,
      source: found.source,
      ...normalized,
    };
  } catch {
    return null;
  }
}

/**
 * Inspect effective Option A graph ownership combining `$CREW_CONFIG_DIR/graph-owner.json`
 * and any existing `.crew/graph.json` `"owner"` field.
 */
function inspectGraphOwnership(cwd = process.cwd(), env = process.env, opts = {}) {
  const safeEnv = env || process.env;
  const root = cwd ? path.resolve(cwd) : process.cwd();
  let globalOwner;
  try {
    globalOwner = readGraphOwner({ env: safeEnv, crewConfigDir: opts.crewConfigDir });
  } catch (err) {
    if (opts.throwOnSymlink) throw err;
    globalOwner = {
      exists: false,
      owner: null,
      ownedByFlashmob: false,
      symlinkError: true,
    };
  }

  let repoGraphOwner = null;
  const crewGraphFull = path.join(root, '.crew', 'graph.json');
  try {
    assertNoAncestorSymlinks(crewGraphFull, '.crew/graph.json', root);
    const st = assertNotSymlinkIfExists(crewGraphFull, '.crew/graph.json');
    if (st && st.isFile() && st.size > 0 && st.size <= MAX_GRAPH_FILE_BYTES) {
      const raw = readRegularFileBounded(crewGraphFull, MAX_GRAPH_FILE_BYTES, '.crew/graph.json', root);
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed) && isValidOwnerId(parsed.owner)) {
        repoGraphOwner = parsed.owner.trim();
      }
    }
  } catch (err) {
    if (opts.throwOnSymlink && /symlink/i.test(String(err && err.message))) throw err;
    repoGraphOwner = null;
  }

  const ownedByFlashmob =
    globalOwner.ownedByFlashmob || repoGraphOwner === FLASHMOB_OWNER;
  const effectiveOwner = ownedByFlashmob
    ? FLASHMOB_OWNER
    : repoGraphOwner || globalOwner.owner || CREW_GRAPH_OWNER_SLUG;

  return {
    owner: effectiveOwner,
    globalOwner: globalOwner.owner || null,
    repoGraphOwner,
    ownedByFlashmob,
    canWriteGraph: !ownedByFlashmob,
    recommendedBuildCommand: ownedByFlashmob
      ? 'crew-flashmob graph refresh'
      : `crew-graph build --json --owner ${CREW_GRAPH_OWNER_SLUG} --respect-owner`,
  };
}

/**
 * Build safe argv for solo-persona `crew-graph` invocations (always tagging
 * `--owner headhoncho --respect-owner` on mutating `build` calls).
 */
function buildCrewGraphArgs(subcommand = 'build', opts = {}) {
  const cmd = String(subcommand || 'build').trim().toLowerCase();
  const args = [cmd];
  if (opts.json !== false) {
    args.push('--json');
  }
  if (cmd === 'build') {
    args.push('--owner', CREW_GRAPH_OWNER_SLUG, '--respect-owner');
    if (opts.force) args.push('--force');
  }
  if (typeof opts.root === 'string' && opts.root.trim() && !/[\0\r\n]/.test(opts.root)) {
    args.push('--root', path.resolve(opts.root));
  }
  if (Array.isArray(opts.extraArgs)) {
    for (const extra of opts.extraArgs) {
      const s = String(extra);
      if (!/[\0\r\n]/.test(s)) args.push(s);
    }
  }
  return args;
}

/**
 * Plan a graph build/refresh respecting Option A ownership handoff.
 * When `owner === "crew-flashmob"`, HeadHoncho NEVER writes `.crew/graph.json` and
 * instead delegates cleanly to `crew-flashmob graph refresh`.
 */
function planGraphRefresh(cwd = process.cwd(), env = process.env, opts = {}) {
  const ownership = inspectGraphOwnership(cwd, env, {
    crewConfigDir: opts.crewConfigDir,
    throwOnSymlink: Boolean(opts.throwOnSymlink),
  });
  if (ownership.ownedByFlashmob) {
    return {
      allowed: false,
      owner: FLASHMOB_OWNER,
      ownedByFlashmob: true,
      delegatedTo: FLASHMOB_OWNER,
      binary: null,
      args: [],
      recommendedCommand: 'crew-flashmob graph refresh',
      reason:
        'Graph ownership is held by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json or .crew/graph.json); HeadHoncho reads .crew/graph.json read-only and delegates rebuilds to crew-flashmob graph refresh.',
    };
  }
  const binary = findCrewGraphExecutable(env, opts);
  const args = buildCrewGraphArgs('build', {
    root: cwd,
    json: opts.json !== false,
    force: Boolean(opts.force),
  });
  return {
    allowed: Boolean(binary),
    owner: CREW_GRAPH_OWNER_SLUG,
    ownedByFlashmob: false,
    delegatedTo: null,
    binary,
    args,
    recommendedCommand: `crew-graph ${args.join(' ')}`,
    reason: binary
      ? null
      : `crew-graph binary not found; install via node scripts/install-tools.js --tools crew-graph (or cargo install --git ${CREW_GRAPH_REPO_URL}.git --locked crew-graph).`,
  };
}

/**
 * Fast (<1ms) pure-filesystem & PATH readiness probe matching Crew Core's
 * `probe_graph_tooling` semantics (zero subprocesses, zero network).
 * Prioritizes `crew-graph` + `.crew/graph.json`, with read-only legacy fallbacks
 * for `.propellerhead-graph/graph.json` and `rustygraphify-out/graph.json`.
 */
function probeToolingEnvironment(cwd = process.cwd(), env = process.env) {
  const safeEnv = env || process.env;
  const root = cwd ? path.resolve(cwd) : process.cwd();
  const stBin = findExecutableOnPath('st', safeEnv);
  const crewGraphBin = findCrewGraphExecutable(safeEnv);
  const propellerGraphBin = findExecutableOnPath('propeller-graph', safeEnv);
  const rustygraphifyBin = findExecutableOnPath('rustygraphify', safeEnv);

  const worktreeGraph = findWorktreeGraph(root);
  const hasWorktreeGraph = Boolean(worktreeGraph);

  let hasSloptimizeDir = false;
  try {
    const slopSt = fs.lstatSync(path.join(root, '.sloptimize'));
    hasSloptimizeDir = !slopSt.isSymbolicLink() && slopSt.isDirectory();
  } catch {
    hasSloptimizeDir = false;
  }

  const ownership = inspectGraphOwnership(root, safeEnv);
  const hasSlopServerEnv = Boolean(safeEnv.SLOP_SERVER_URL && String(safeEnv.SLOP_SERVER_URL).trim());
  const hasSt = Boolean(stBin);
  const hasCrewGraph = Boolean(crewGraphBin);
  const hasPropellerGraph = Boolean(propellerGraphBin);
  const hasRustygraphify = Boolean(rustygraphifyBin);
  const isGraphReady =
    (hasSt && (hasWorktreeGraph || hasSloptimizeDir || hasSlopServerEnv)) ||
    (hasCrewGraph && hasWorktreeGraph) ||
    (hasPropellerGraph && Boolean(worktreeGraph && worktreeGraph.source !== 'rustygraphify')) ||
    (hasRustygraphify && Boolean(worktreeGraph && worktreeGraph.source === 'rustygraphify'));

  return {
    hasSt,
    hasCrewGraph,
    hasPropellerGraph,
    hasRustygraphify,
    hasWorktreeGraph,
    worktreeGraphPath: worktreeGraph ? worktreeGraph.relPath : null,
    worktreeGraphSource: worktreeGraph ? worktreeGraph.source : null,
    graphOwner: ownership.owner,
    ownedByFlashmob: ownership.ownedByFlashmob,
    hasSloptimizeDir,
    hasSlopServerEnv,
    isGraphReady,
    stBin,
    crewGraphBin,
    propellerGraphBin,
    rustygraphifyBin,
  };
}

/**
 * Evaluates live standalone runtime tooling status by combining persisted/env policy,
 * hard opt-outs (`disabled`, `ST_DISABLED=1`, `CREW_*_ENABLED=0`), and live environment probes.
 */
function evaluateRuntimeTooling(cwd = process.cwd(), env = process.env) {
  const safeEnv = env || process.env;
  const policy = resolveToolingIntegrationOptions({ env: safeEnv, strictEnv: false });
  const stDisabledByEnv = isStDisabledEnv(safeEnv);
  const probe = probeToolingEnvironment(cwd, safeEnv);

  const sloptimizeMode = stDisabledByEnv ? 'disabled' : policy.sloptimize;
  const graphNavigationMode = policy.graphNavigation;

  const sloptimizeActive =
    sloptimizeMode !== 'disabled' &&
    !isExplicitZeroEnv(safeEnv.CREW_SLOPTIMIZE_ENABLED) &&
    probe.hasSt;

  const graphNavigationActive =
    graphNavigationMode !== 'disabled' &&
    !isExplicitZeroEnv(safeEnv.CREW_GRAPH_NAVIGATION_ENABLED) &&
    probe.isGraphReady;

  return {
    sloptimizeMode,
    graphNavigationMode,
    stDisabledByEnv,
    sloptimizeActive,
    graphNavigationActive,
    sloptimizePromptPath: sloptimizeActive ? policy.sloptimizePromptPath : null,
    graphNavigationPromptPath: graphNavigationActive ? policy.graphNavigationPromptPath : null,
    probe,
  };
}

/**
 * Formats a compact, zero-bloat runtime tooling status line for SessionStart/SubagentStart.
 * Emits nothing when running default auto with neither tool active; emits explicit opt-out
 * when disabled or ST_DISABLED=1, and verified lazy-load pointers only when active.
 */
function formatRuntimeToolingDirective(cwd = process.cwd(), env = process.env) {
  const state = evaluateRuntimeTooling(cwd, env);
  const parts = [];

  if (state.sloptimizeMode === 'disabled' || state.stDisabledByEnv) {
    parts.push('SlopTimize disabled (ordinary cmds, zero st)');
  } else if (state.sloptimizeActive) {
    const ref = state.sloptimizePromptPath ? '$CREW_SLOPTIMIZE_PROMPT' : 'sloptimize.md';
    parts.push(`SlopTimize (st) active (lazy-load ${ref})`);
  }

  if (state.graphNavigationMode === 'disabled') {
    parts.push('Graph nav disabled');
  } else if (state.graphNavigationActive) {
    const ref = state.graphNavigationPromptPath
      ? '$CREW_GRAPH_NAVIGATION_PROMPT'
      : 'graph-navigation.md';
    const ownerNote = state.probe && state.probe.ownedByFlashmob
      ? '; owner: crew-flashmob, read-only'
      : '';
    parts.push(`Graph nav active (lazy-load ${ref}${ownerNote})`);
  }

  if (parts.length === 0) return '';
  return `Tooling: ${parts.join(' · ')}`;
}

module.exports = {
  VALID_TOOLING_MODES,
  DEFAULT_TOOLING_MODE,
  SAFE_WIN_PATHEXT,
  CREW_GRAPH_BINARY,
  CREW_GRAPH_REPO_URL,
  CREW_GRAPH_OWNER_SLUG,
  FLASHMOB_OWNER,
  GRAPH_FILE_CANDIDATES,
  resolveSafeWinPathExts,
  resolveCrewConfigDir,
  resolveAgentConfigPath,
  resolveCrewRegistryPath,
  resolveGraphOwnerPath,
  readGraphOwner,
  inspectGraphOwnership,
  normalizeToolingMode,
  parseToolingModeLenient,
  isStDisabledEnv,
  resolveSafePromptPath,
  readPersistedAgentConfig,
  readCrewRegistryReadOnly,
  parseInstallerCliArgs,
  resolveToolingIntegrationOptions,
  persistAgentToolingConfig,
  findExecutableOnPath,
  findCrewGraphExecutable,
  findWorktreeGraph,
  parseCodeGraphPayload,
  readWorktreeGraph,
  buildCrewGraphArgs,
  planGraphRefresh,
  probeToolingEnvironment,
  evaluateRuntimeTooling,
  formatRuntimeToolingDirective,
};
