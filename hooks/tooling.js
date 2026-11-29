'use strict';
// Unified Crew tri-state tooling contract (auto | enabled | disabled, default auto)
// for SlopTimize (`st`) token savings and RustyGraphify graph navigation.
// Zero external dependencies, zero subprocesses, zero network calls.

const fs = require('fs');
const os = require('os');
const path = require('path');

const VALID_TOOLING_MODES = new Set(['auto', 'enabled', 'disabled']);
const DEFAULT_TOOLING_MODE = 'auto';
const MAX_CONFIG_BYTES = 65536;

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function resolveCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR && String(safeEnv.CREW_CONFIG_DIR).trim()) {
    return path.resolve(String(safeEnv.CREW_CONFIG_DIR).trim());
  }
  const configBase =
    safeEnv.XDG_CONFIG_HOME && String(safeEnv.XDG_CONFIG_HOME).trim()
      ? String(safeEnv.XDG_CONFIG_HOME).trim()
      : path.join(getHomeDir(safeEnv), '.config');
  return path.join(configBase, 'crew');
}

function resolveAgentConfigPath(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'agents', 'headhoncho', 'config.json');
}

function resolveCrewRegistryPath(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'registry.json');
}

function assertNotSymlinkIfExists(targetPath, label = 'path') {
  let st;
  try {
    st = fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${targetPath}`);
  }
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
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}

function readJsonFileBounded(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > MAX_CONFIG_BYTES) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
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

  assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  assertNotSymlinkIfExists(agentsDir, 'agents directory');
  assertNotSymlinkIfExists(hhDir, 'headhoncho agent directory');
  assertNotSymlinkIfExists(configPath, 'headhoncho config.json');

  fs.mkdirSync(hhDir, { recursive: true, mode: 0o700 });

  const existing = readPersistedAgentConfig(env);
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

  const suffix = `${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = path.join(hhDir, `.config.${suffix}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, configPath);

  return {
    persisted: true,
    dryRun: false,
    configPath,
    toolingIntegration: normalized,
    action: `persisted tooling (sloptimize=${normalized.sloptimize}, graphNavigation=${normalized.graphNavigation}) -> ${configPath}`,
  };
}

function findExecutableOnPath(binName, env = process.env) {
  if (typeof binName !== 'string' || !binName || /[\\/\0]/.test(binName)) return null;
  const safeEnv = env || process.env;
  const pathEnv = safeEnv.PATH || safeEnv.Path || '';
  if (!pathEnv) return null;
  const dirs = String(pathEnv).split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? (safeEnv.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (process.platform !== 'win32') {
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

/**
 * Fast (<1ms) pure-filesystem & PATH readiness probe matching Crew Core's
 * `probe_graph_tooling` semantics (zero subprocesses, zero network).
 */
function probeToolingEnvironment(cwd = process.cwd(), env = process.env) {
  const safeEnv = env || process.env;
  const root = cwd ? path.resolve(cwd) : process.cwd();
  const stBin = findExecutableOnPath('st', safeEnv);
  const rustygraphifyBin = findExecutableOnPath('rustygraphify', safeEnv);

  let hasWorktreeGraph = false;
  try {
    const graphSt = fs.lstatSync(path.join(root, 'rustygraphify-out', 'graph.json'));
    hasWorktreeGraph = !graphSt.isSymbolicLink() && graphSt.isFile();
  } catch {
    hasWorktreeGraph = false;
  }

  let hasSloptimizeDir = false;
  try {
    const slopSt = fs.lstatSync(path.join(root, '.sloptimize'));
    hasSloptimizeDir = !slopSt.isSymbolicLink() && slopSt.isDirectory();
  } catch {
    hasSloptimizeDir = false;
  }

  const hasSlopServerEnv = Boolean(safeEnv.SLOP_SERVER_URL && String(safeEnv.SLOP_SERVER_URL).trim());
  const hasSt = Boolean(stBin);
  const hasRustygraphify = Boolean(rustygraphifyBin);
  const isGraphReady =
    (hasSt && (hasWorktreeGraph || hasSloptimizeDir || hasSlopServerEnv)) ||
    (hasRustygraphify && hasWorktreeGraph);

  return {
    hasSt,
    hasRustygraphify,
    hasWorktreeGraph,
    hasSloptimizeDir,
    hasSlopServerEnv,
    isGraphReady,
    stBin,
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
    parts.push(`Graph nav active (lazy-load ${ref})`);
  }

  if (parts.length === 0) return '';
  return `Tooling: ${parts.join(' · ')}`;
}

module.exports = {
  VALID_TOOLING_MODES,
  DEFAULT_TOOLING_MODE,
  resolveCrewConfigDir,
  resolveAgentConfigPath,
  resolveCrewRegistryPath,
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
  probeToolingEnvironment,
  evaluateRuntimeTooling,
  formatRuntimeToolingDirective,
};
