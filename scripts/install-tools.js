#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Cross-Platform Safe Local CLI Installer (`scripts/install-tools.js`).
 *
 * Explicit, user-invoked installer for HeadHoncho's optional local CLI tools
 * (`jq`, `sqlite3`, `gh`). Runs strictly ON DEMAND (0 standby hook bytes) and is
 * never invoked automatically by hooks or `engine/rollup.js`.
 *
 * Security invariants:
 * - Unconditional `shell: false` on every `spawnSync` invocation (strict argv
 *   arrays, zero remote pipe-to-shell scripts).
 * - Scrubbed child environment stripping `NODE_OPTIONS`, `LD_PRELOAD`,
 *   `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`, `BASH_ENV`,
 *   `ENV`, `PROMPT_COMMAND`, `GIT_SSH_COMMAND`, and `GIT_EXEC_PATH`.
 * - Windows-safe `.cmd`/`.bat` -> sibling `.ps1` resolution avoiding `cmd.exe /c`.
 * - Read-only `gh` readiness inspection (`gh --version` + `gh auth status`) under
 *   `--check` that never writes auth/config, never mutates repos, and never prints
 *   any token value.
 * - Fail-closed exit code `2` on unknown flags, categories, tool IDs, or platforms.
 * - Compact JSON stdout strictly bounded to `<= 8192` UTF-8 bytes.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { getHomeDir } = require('../lib/fs-safe');
const { findExecutableOnPath, resolveSafeWinPathExts } = require('../hooks/tooling');
const { SENSITIVE_TEXT, sanitizeText, findSensitiveMatch } = require('../hooks/ledger');
const { findSecret } = require('../hooks/guard');

const SCHEMA_VERSION = '1.0.0';
const MAX_STDOUT_BYTES = 8192;
const DEFAULT_INSTALL_TIMEOUT_MS = 300000;
const DEFAULT_CHECK_TIMEOUT_MS = 10000;

const VALID_CATEGORIES = Object.freeze(new Set(['json', 'ledger', 'vcs', 'all']));

const SCRUBBED_ENV_KEYS = Object.freeze(new Set([
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
]));

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

const HEADHONCHO_TOOLS = deepFreeze({
  jq: {
    id: 'jq',
    category: 'json',
    binaries: ['jq'],
    purpose: 'Structured JSON inspection and filtering for HeadHoncho briefs, ledgers, and compliance reports',
    homepage: 'https://jqlang.org/download/',
    readinessCheck: false,
    recipes: {
      darwin: [
        { manager: 'brew', args: ['install', 'jq'] },
      ],
      linux: [
        { manager: 'apt', args: ['install', '-y', 'jq'], needsRoot: true },
        { manager: 'dnf', args: ['install', '-y', 'jq'], needsRoot: true },
        { manager: 'pacman', args: ['-S', '--noconfirm', 'jq'], needsRoot: true },
        { manager: 'brew', args: ['install', 'jq'] },
      ],
      win32: [
        {
          manager: 'winget',
          args: [
            'install',
            '--id',
            'jqlang.jq',
            '-e',
            '--accept-package-agreements',
            '--accept-source-agreements',
          ],
        },
        { manager: 'scoop', args: ['install', 'jq'] },
        { manager: 'choco', args: ['install', 'jq', '-y'] },
      ],
    },
  },
  sqlite3: {
    id: 'sqlite3',
    category: 'ledger',
    binaries: ['sqlite3'],
    purpose: 'Read-only Crew SQLite ledger queries for executive rollup telemetry',
    homepage: 'https://www.sqlite.org/download.html',
    readinessCheck: false,
    recipes: {
      darwin: [
        { manager: 'brew', args: ['install', 'sqlite'] },
      ],
      linux: [
        { manager: 'apt', args: ['install', '-y', 'sqlite3'], needsRoot: true },
        { manager: 'dnf', args: ['install', '-y', 'sqlite'], needsRoot: true },
        { manager: 'pacman', args: ['-S', '--noconfirm', 'sqlite'], needsRoot: true },
        { manager: 'brew', args: ['install', 'sqlite'] },
      ],
      win32: [
        {
          manager: 'winget',
          args: [
            'install',
            '--id',
            'SQLite.SQLite',
            '-e',
            '--accept-package-agreements',
            '--accept-source-agreements',
          ],
        },
        { manager: 'scoop', args: ['install', 'sqlite'] },
        { manager: 'choco', args: ['install', 'sqlite', '-y'] },
      ],
    },
  },
  gh: {
    id: 'gh',
    category: 'vcs',
    binaries: ['gh'],
    purpose: 'GitHub CLI for read-only repository, PR, and release governance checks',
    homepage: 'https://cli.github.com/',
    readinessCheck: true,
    recipes: {
      darwin: [
        { manager: 'brew', args: ['install', 'gh'] },
      ],
      linux: [
        { manager: 'apt', args: ['install', '-y', 'gh'], needsRoot: true },
        { manager: 'dnf', args: ['install', '-y', 'gh'], needsRoot: true },
        { manager: 'pacman', args: ['-S', '--noconfirm', 'github-cli'], needsRoot: true },
        { manager: 'brew', args: ['install', 'gh'] },
      ],
      win32: [
        {
          manager: 'winget',
          args: [
            'install',
            '--id',
            'GitHub.cli',
            '-e',
            '--accept-package-agreements',
            '--accept-source-agreements',
          ],
        },
        { manager: 'scoop', args: ['install', 'gh'] },
        { manager: 'choco', args: ['install', 'gh', '-y'] },
      ],
    },
  },
});

const TOOL_INSTALL_RECIPES = deepFreeze(
  Object.fromEntries(
    Object.entries(HEADHONCHO_TOOLS).map(([id, spec]) => [
      id,
      {
        homepage: spec.homepage,
        darwin: spec.recipes.darwin,
        linux: spec.recipes.linux,
        win32: spec.recipes.win32,
      },
    ])
  )
);

const PACKAGE_MANAGER_BINARIES = deepFreeze({
  brew: ['brew'],
  apt: ['apt-get'],
  dnf: ['dnf'],
  pacman: ['pacman'],
  winget: ['winget'],
  scoop: ['scoop'],
  choco: ['choco'],
  sudo: ['sudo'],
});

function invalidArgsError(message) {
  const err = new Error(message);
  err.code = 'INVALID_ARGS';
  return err;
}

const FORBIDDEN_ENV_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function scrubChildEnv(env = process.env) {
  const clean = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (v === undefined) continue;
    if (FORBIDDEN_ENV_KEYS.has(k)) continue;
    if (!SCRUBBED_ENV_KEYS.has(k.toUpperCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

function sanitizeOutputSnippet(raw, maxLen = 280) {
  if (!raw) return '';
  let text = String(raw).replace(/\r\n?/g, '\n').trim();
  if (!text) return '';
  SENSITIVE_TEXT.lastIndex = 0;
  text = text.replace(SENSITIVE_TEXT, '[redacted]');
  SENSITIVE_TEXT.lastIndex = 0;
  text = sanitizeText(text, maxLen);
  if (findSensitiveMatch(text) || findSecret(text, 'full')) {
    return '[redacted-output]';
  }
  return text;
}

function findExecutable(binName, env = process.env, options = {}) {
  if (typeof binName !== 'string' || !binName || /[\\/\0\r\n]/.test(binName)) {
    return null;
  }
  const safeEnv = env || process.env;
  const platform = options.platform || process.platform;
  const isWin = platform === 'win32';
  const pathSep = isWin ? ';' : path.delimiter;
  const rawPath = String(safeEnv.PATH || safeEnv.Path || '');
  const rawDirs = rawPath.split(pathSep).filter(Boolean);
  const extraDirs = [];

  if (options.includeDefaultDirs !== false) {
    const home = getHomeDir(safeEnv);
    if (isWin) {
      extraDirs.push(
        path.join(home, 'scoop', 'shims'),
        path.join(home, '.local', 'bin')
      );
    } else {
      if (typeof safeEnv.HOMEBREW_PREFIX === 'string' && safeEnv.HOMEBREW_PREFIX.trim()) {
        extraDirs.push(path.join(safeEnv.HOMEBREW_PREFIX.trim(), 'bin'));
      }
      extraDirs.push(
        '/opt/homebrew/bin',
        '/usr/local/bin',
        path.posix.join('/', 'home', 'linuxbrew', '.linuxbrew', 'bin'),
        path.join(home, '.local', 'bin')
      );
    }
  }

  const dirs = [...new Set([...rawDirs, ...extraDirs])];
  const augmentedEnv = {
    ...safeEnv,
    PATH: dirs.join(pathSep),
    ...(isWin ? { PATHEXT: resolveSafeWinPathExts(safeEnv.PATHEXT).join(';') } : {}),
  };

  return findExecutableOnPath(binName, augmentedEnv, { platform });
}

function detectPackageManagers(env = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const detected = {};
  for (const [mgr, bins] of Object.entries(PACKAGE_MANAGER_BINARIES)) {
    for (const bin of bins) {
      const found = findExecutable(bin, env, {
        platform,
        includeDefaultDirs: options.includeDefaultDirs,
      });
      if (found) {
        detected[mgr] = found;
        break;
      }
    }
  }
  return detected;
}

function detectToolBinary(toolId, env = process.env, options = {}) {
  if (typeof toolId !== 'string' || !Object.prototype.hasOwnProperty.call(HEADHONCHO_TOOLS, toolId)) {
    return null;
  }
  const spec = HEADHONCHO_TOOLS[toolId];
  for (const bin of spec.binaries) {
    const found = findExecutable(bin, env, options);
    if (found) return found;
  }
  return null;
}

function normalizePlatform(rawPlatform) {
  const p = String(rawPlatform || process.platform).trim().toLowerCase();
  if (p === 'darwin' || p === 'macos' || p === 'mac' || p === 'osx') return 'darwin';
  if (p === 'linux') return 'linux';
  if (p === 'win32' || p === 'windows' || p === 'win') return 'win32';
  throw invalidArgsError(
    `Unsupported platform "${sanitizeText(String(rawPlatform || ''), 32)}". Expected darwin, linux, or win32.`
  );
}

function selectTargetTools({ tools = [], categories = [] } = {}) {
  const allIds = Object.keys(HEADHONCHO_TOOLS);

  // Always validate EVERY provided category and tool ID fail-closed before any short-circuit.
  const wantedCats = new Set();
  for (const cat of categories) {
    if (!VALID_CATEGORIES.has(cat)) {
      throw invalidArgsError(
        `Unknown category "${sanitizeText(cat, 32)}". Valid categories: json, ledger, vcs, all`
      );
    }
    wantedCats.add(cat);
  }

  if (tools.length > 0) {
    const unknown = tools.filter((id) => !Object.prototype.hasOwnProperty.call(HEADHONCHO_TOOLS, id));
    if (unknown.length > 0) {
      throw invalidArgsError(
        `Unknown tool ID(s): ${unknown.map((u) => sanitizeText(u, 32)).join(', ')}. Valid IDs: ${allIds.join(', ')}`
      );
    }
    return [...new Set(tools)];
  }
  if (categories.length === 0 || wantedCats.has('all')) {
    return allIds;
  }
  return allIds.filter((id) => wantedCats.has(HEADHONCHO_TOOLS[id].category));
}

function resolveInstallCommand(toolId, {
  platform = process.platform,
  managers = {},
  noSudo = false,
  isRoot = (typeof process.getuid === 'function' ? process.getuid() === 0 : false),
} = {}) {
  const plat = normalizePlatform(platform);
  if (typeof toolId !== 'string' || !Object.prototype.hasOwnProperty.call(TOOL_INSTALL_RECIPES, toolId)) {
    return null;
  }
  const recipe = TOOL_INSTALL_RECIPES[toolId];
  const strategies = recipe[plat] || [];

  for (const strat of strategies) {
    const mgrBin = managers[strat.manager];
    if (!mgrBin) continue;

    if (strat.needsRoot && plat === 'linux' && !isRoot) {
      if (noSudo || !managers.sudo) continue;
      return {
        manager: strat.manager,
        binary: managers.sudo,
        args: ['--', mgrBin, ...strat.args],
        display: `sudo -- ${path.basename(mgrBin)} ${strat.args.join(' ')}`,
        note: strat.note || null,
        homepage: recipe.homepage,
      };
    }

    return {
      manager: strat.manager,
      binary: mgrBin,
      args: [...strat.args],
      display: `${path.basename(mgrBin)} ${strat.args.join(' ')}`,
      note: strat.note || null,
      homepage: recipe.homepage,
    };
  }

  return {
    manager: null,
    binary: null,
    args: [],
    display: null,
    note: `No supported package manager found on PATH for ${toolId} on ${plat}. Install manually: ${recipe.homepage}`,
    homepage: recipe.homepage,
    suggestedManagers: [...new Set(strategies.map((s) => s.manager))],
  };
}

function resolveWindowsSafeInvocation(binary, args = [], env = process.env, options = {}) {
  const safeArgs = Array.isArray(args) ? [...args] : [];
  const platform = options.platform || process.platform;
  if (platform !== 'win32' || typeof binary !== 'string') {
    return { binary, args: safeArgs, resolvedFromShim: false };
  }
  const trimmed = binary.trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) {
    throw new Error('Refused invalid Windows executable path');
  }
  const lower = trimmed.toLowerCase();
  const stripped = lower.replace(/(?<![. ])[. ]+$/, '');
  if (stripped !== lower && (stripped.endsWith('.cmd') || stripped.endsWith('.bat'))) {
    throw new Error('Refused Windows batch shim with trailing dots or spaces');
  }
  if (!lower.endsWith('.cmd') && !lower.endsWith('.bat')) {
    return { binary: trimmed, args: safeArgs, resolvedFromShim: false };
  }
  // Prefer sibling .ps1 executed directly by pwsh.exe/powershell.exe with shell: false
  // (avoids cmd.exe /c and Node.js CVE-2024-27980 EINVAL on .cmd/.bat).
  const siblingPs1 = path.resolve(trimmed.slice(0, -4) + '.ps1');
  let hasRegularPs1 = false;
  try {
    const st = fs.lstatSync(siblingPs1);
    hasRegularPs1 = !st.isSymbolicLink() && st.isFile();
  } catch {
    hasRegularPs1 = false;
  }
  if (hasRegularPs1) {
    const exeOnlyEnv = { ...(env || process.env), PATHEXT: '.exe' };
    const pwsh =
      findExecutable('pwsh', exeOnlyEnv, { platform, includeDefaultDirs: options.includeDefaultDirs }) ||
      findExecutable('powershell', exeOnlyEnv, { platform, includeDefaultDirs: options.includeDefaultDirs }) ||
      'powershell.exe';
    return {
      binary: pwsh,
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', siblingPs1, ...safeArgs],
      resolvedFromShim: true,
    };
  }
  return { binary: trimmed, args: safeArgs, resolvedFromShim: false };
}

function assertSafeArgv(binary, args) {
  if (typeof binary !== 'string' || !binary.trim() || /[\0\r\n]/.test(binary)) {
    throw new Error('Invalid spawn binary');
  }
  if (!Array.isArray(args)) {
    throw new Error('Invalid spawn args: expected array');
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || /[\0\r\n]/.test(arg)) {
      throw new Error('Invalid spawn argument');
    }
  }
}

/**
 * Strictly read-only GitHub CLI readiness check (`gh --version` + `gh auth status`).
 * Never writes auth/config, never mutates repositories, and never outputs any token value.
 */
function checkGhReadiness(options = {}) {
  const rawEnv = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const spawnFn = options.spawnFn || spawnSync;
  const timeoutMs = Math.max(1000, Math.min(30000, Number(options.timeoutMs) || DEFAULT_CHECK_TIMEOUT_MS));
  const ghPath =
    options.ghPath !== undefined
      ? options.ghPath
      : detectToolBinary('gh', rawEnv, {
          platform,
          includeDefaultDirs: options.includeDefaultDirs,
        });

  if (!ghPath) {
    return {
      installed: false,
      binaryPath: null,
      version: null,
      authenticated: false,
      status: 'missing',
      warning: 'gh CLI is not installed on PATH; install gh to enable read-only GitHub checks.',
    };
  }

  const env = scrubChildEnv(rawEnv);
  const spawnOpts = {
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  };

  let version = null;
  try {
    const verInv = resolveWindowsSafeInvocation(ghPath, ['--version'], env, {
      platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
    assertSafeArgv(verInv.binary, verInv.args);
    const verRes = spawnFn(verInv.binary, verInv.args, spawnOpts);
    if (verRes && !verRes.error && verRes.status === 0) {
      const verOut = String(verRes.stdout || '');
      const m = /\bgh\s+version\s+([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)/i.exec(verOut);
      if (m) version = m[1];
    }
  } catch {
    version = null;
  }

  try {
    const authInv = resolveWindowsSafeInvocation(ghPath, ['auth', 'status'], env, {
      platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
    assertSafeArgv(authInv.binary, authInv.args);
    const authRes = spawnFn(authInv.binary, authInv.args, spawnOpts);
    if (!authRes || authRes.error) {
      return {
        installed: true,
        binaryPath: ghPath,
        version,
        authenticated: false,
        status: 'error',
        warning: 'Read-only gh auth status check failed to execute; verify gh binary permissions and PATH.',
      };
    }

    const combined = `${String(authRes.stdout || '')}\n${String(authRes.stderr || '')}`;
    const looksUnauthenticated =
      /not logged into|no github hosts|failed to log in|token[^\n]{0,120}invalid|authentication failed|not authenticated/i.test(
        combined
      );

    if (authRes.status === 0 && !looksUnauthenticated) {
      return {
        installed: true,
        binaryPath: ghPath,
        version,
        authenticated: true,
        status: 'ready',
        warning: null,
      };
    }

    return {
      installed: true,
      binaryPath: ghPath,
      version,
      authenticated: false,
      status: 'unauthenticated',
      warning:
        'gh CLI token appears missing or unverified; run "gh auth login" or export GH_TOKEN externally.',
    };
  } catch {
    return {
      installed: true,
      binaryPath: ghPath,
      version,
      authenticated: false,
      status: 'error',
      warning: 'Read-only gh auth status check encountered an unexpected error.',
    };
  }
}

function buildInstallPlan(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const managers =
    options.managers ||
    detectPackageManagers(env, {
      platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
  const selectedIds = selectTargetTools({
    tools: options.tools || [],
    categories: options.categories || [],
  });
  const noSudo = Boolean(options.noSudo);
  const isRoot =
    typeof options.isRoot === 'boolean'
      ? options.isRoot
      : typeof process.getuid === 'function'
        ? process.getuid() === 0
        : false;

  const items = selectedIds.map((id) => {
    const spec = HEADHONCHO_TOOLS[id];
    const installedPath = options.skipDetectInstalled
      ? null
      : detectToolBinary(id, env, {
          platform,
          includeDefaultDirs: options.includeDefaultDirs,
        });
    const plan = resolveInstallCommand(id, { platform, managers, noSudo, isRoot });
    return {
      id,
      category: spec.category,
      binaries: [...spec.binaries],
      purpose: spec.purpose,
      installed: Boolean(installedPath),
      installedPath: installedPath || null,
      action: installedPath
        ? 'already-installed'
        : plan && plan.binary
          ? 'install'
          : 'manual-required',
      manager: plan ? plan.manager : null,
      binary: plan ? plan.binary : null,
      args: plan ? plan.args : [],
      command: plan ? plan.display : null,
      note: plan ? plan.note : null,
      homepage: plan ? plan.homepage : spec.homepage,
      suggestedManagers: (plan && plan.suggestedManagers) || [],
    };
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    platform,
    managers: Object.keys(managers).sort(),
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed).length,
    toInstall: items.filter((i) => i.action === 'install').length,
    manualRequired: items.filter((i) => i.action === 'manual-required').length,
    items,
  };
}

function executeInstallPlan(plan, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const checkGh = Boolean(options.checkGh);
  const mode = options.mode || (dryRun ? 'dry-run' : 'install');
  const rawEnv = options.env || process.env;
  const env = scrubChildEnv(rawEnv);
  const spawnFn = options.spawnFn || spawnSync;
  const failFast = Boolean(options.failFast);
  const timeoutMs = Math.max(10000, Number(options.timeoutMs) || DEFAULT_INSTALL_TIMEOUT_MS);
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const canLiveCheckGh =
    checkGh && (typeof options.spawnFn === 'function' || plan.platform === process.platform);

  const results = [];
  let ghReadiness = null;

  for (const item of plan.items) {
    let readiness;
    if (item.id === 'gh' && checkGh) {
      if (!item.installed) {
        readiness = checkGhReadiness({
          ghPath: null,
          env: rawEnv,
          platform: plan.platform,
          spawnFn,
          includeDefaultDirs: options.includeDefaultDirs,
        });
      } else if (canLiveCheckGh) {
        readiness = checkGhReadiness({
          ghPath: item.installedPath,
          env: rawEnv,
          platform: plan.platform,
          spawnFn,
          includeDefaultDirs: options.includeDefaultDirs,
        });
      } else {
        readiness = {
          installed: true,
          binaryPath: item.installedPath,
          version: null,
          authenticated: false,
          status: 'skipped-cross-platform',
          warning: `Skipped live gh auth check for non-host platform (${plan.platform}).`,
        };
      }
      ghReadiness = readiness;
    }

    if (item.action === 'already-installed') {
      const rec = {
        ...item,
        status: 'skipped-installed',
        ok: true,
        ...(readiness ? { readiness } : {}),
      };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    if (item.action === 'manual-required' || !item.binary) {
      const rec = {
        ...item,
        status: 'manual-required',
        ok: false,
        ...(readiness ? { readiness } : {}),
      };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    if (dryRun) {
      const rec = {
        ...item,
        status: 'would-install',
        ok: true,
        ...(readiness ? { readiness } : {}),
      };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    let rec;
    try {
      const inv = resolveWindowsSafeInvocation(item.binary, item.args, env, {
        platform: plan.platform,
        includeDefaultDirs: options.includeDefaultDirs,
      });
      assertSafeArgv(inv.binary, inv.args);
      const res = spawnFn(inv.binary, inv.args, {
        env,
        encoding: 'utf8',
        timeout: timeoutMs,
        shell: false,
        stdio: options.inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      });
      const ok = Boolean(res && !res.error && res.status === 0);
      rec = {
        ...item,
        status: ok ? 'installed' : 'failed',
        ok,
        exitCode: res && typeof res.status === 'number' ? res.status : -1,
        error: res && res.error
          ? sanitizeOutputSnippet(res.error.message)
          : !ok
            ? sanitizeOutputSnippet((res && (res.stderr || res.stdout)) || '') || null
            : null,
        ...(readiness ? { readiness } : {}),
      };
    } catch (err) {
      rec = {
        ...item,
        status: 'failed',
        ok: false,
        exitCode: -1,
        error: sanitizeOutputSnippet(err && err.message ? err.message : 'Install invocation failed'),
        ...(readiness ? { readiness } : {}),
      };
    }

    results.push(rec);
    if (onProgress) onProgress(rec);
    if (!rec.ok && failFast) break;
  }

  const installedCount = results.filter((r) => r.status === 'installed').length;
  const wouldInstallCount = results.filter((r) => r.status === 'would-install').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const manualCount = results.filter((r) => r.status === 'manual-required').length;

  return {
    schemaVersion: SCHEMA_VERSION,
    platform: plan.platform,
    mode,
    dryRun,
    managers: plan.managers,
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      installed: installedCount,
      wouldInstall: wouldInstallCount,
      failed: failedCount,
      manualRequired: manualCount,
    },
    ...(ghReadiness ? { ghReadiness } : {}),
    results,
  };
}

function utf8Bytes(str) {
  return Buffer.byteLength(String(str || ''), 'utf8');
}

function serializeBoundedJson(payload, maxBytes = MAX_STDOUT_BYTES) {
  const cap = Math.max(512, Math.min(MAX_STDOUT_BYTES, Number(maxBytes) || MAX_STDOUT_BYTES));
  const pretty = JSON.stringify(payload, null, 2) + '\n';
  if (utf8Bytes(pretty) <= cap) return pretty;

  const compact = JSON.stringify(payload) + '\n';
  if (utf8Bytes(compact) <= cap) return compact;

  const trimmed = {
    schemaVersion: payload.schemaVersion || SCHEMA_VERSION,
    platform: payload.platform,
    mode: payload.mode,
    dryRun: Boolean(payload.dryRun),
    managers: Array.isArray(payload.managers) ? payload.managers : [],
    summary: payload.summary,
    ...(payload.ghReadiness ? { ghReadiness: payload.ghReadiness } : {}),
    results: Array.isArray(payload.results)
      ? payload.results.map((r) => ({
          id: r.id,
          category: r.category,
          installed: Boolean(r.installed),
          action: r.action,
          status: r.status,
          ok: Boolean(r.ok),
          manager: r.manager || null,
          command: r.command ? String(r.command).slice(0, 120) : null,
          ...(r.readiness
            ? {
                readiness: {
                  installed: Boolean(r.readiness.installed),
                  version: r.readiness.version || null,
                  authenticated: Boolean(r.readiness.authenticated),
                  status: r.readiness.status,
                },
              }
            : {}),
          ...(r.error ? { error: String(r.error).slice(0, 120) } : {}),
        }))
      : [],
    truncated: true,
  };

  const trimmedJson = JSON.stringify(trimmed) + '\n';
  if (utf8Bytes(trimmedJson) <= cap) return trimmedJson;

  return (
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      platform: payload.platform,
      mode: payload.mode,
      dryRun: Boolean(payload.dryRun),
      summary: payload.summary,
      truncated: true,
    }) + '\n'
  );
}

function requireFlagValue(flag, value) {
  if (value === undefined || value === null) {
    throw invalidArgsError(`Missing value for ${flag}`);
  }
  const s = String(value).trim();
  if (!s || s.startsWith('-')) {
    throw invalidArgsError(`Missing value for ${flag}`);
  }
  return s;
}

function parseCsvList(flag, raw) {
  const s = requireFlagValue(flag, raw);
  const parts = s.split(',').map((p) => p.trim().toLowerCase());
  if (parts.length === 0 || parts.some((p) => p === '')) {
    throw invalidArgsError(`Invalid comma-separated list for ${flag}`);
  }
  return parts;
}

function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    checkOnly: false,
    listOnly: false,
    json: false,
    noSudo: false,
    failFast: false,
    help: false,
    platform: null,
    categories: [],
    tools: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i]);
    if (a === '--dry-run') {
      opts.dryRun = true;
    } else if (a === '--check') {
      opts.checkOnly = true;
      opts.dryRun = true;
    } else if (a === '--list') {
      opts.listOnly = true;
      opts.dryRun = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--no-sudo') {
      opts.noSudo = true;
    } else if (a === '--fail-fast') {
      opts.failFast = true;
    } else if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--platform') {
      opts.platform = requireFlagValue('--platform', argv[++i]);
    } else if (a.startsWith('--platform=')) {
      opts.platform = requireFlagValue('--platform', a.slice('--platform='.length));
    } else if (a === '--category' || a === '--categories') {
      opts.categories.push(...parseCsvList(a, argv[++i]));
    } else if (a.startsWith('--category=') || a.startsWith('--categories=')) {
      const idx = a.indexOf('=');
      opts.categories.push(...parseCsvList(a.slice(0, idx), a.slice(idx + 1)));
    } else if (a === '--tool' || a === '--tools') {
      opts.tools.push(...parseCsvList(a, argv[++i]));
    } else if (a.startsWith('--tool=') || a.startsWith('--tools=')) {
      const idx = a.indexOf('=');
      opts.tools.push(...parseCsvList(a.slice(0, idx), a.slice(idx + 1)));
    } else {
      throw invalidArgsError(`Unknown option: ${sanitizeText(a, 64)}`);
    }
  }

  return opts;
}

function printUsage() {
  const text = [
    'HeadHoncho Cross-Platform Safe Local CLI Installer (macOS / Linux / Windows)',
    '',
    'Usage: node scripts/install-tools.js [options]  (or: npm run install:tools -- [options])',
    '',
    'Options:',
    '  --check                         Check installed status + read-only gh auth readiness',
    '  --list                          List supported local CLI tools and detected install paths',
    '  --dry-run                       Preview exact install plan without installing anything',
    '  --category <list>               Filter by category: json, ledger, vcs, all',
    '  --tools <csv>                   Target specific tool IDs (comma-separated: jq,sqlite3,gh)',
    '  --platform <darwin|linux|win32> Override OS target for inspection or --dry-run',
    '  --no-sudo                       Skip Linux root package managers (use user-space managers only)',
    '  --fail-fast                     Stop on first install failure (default: continue remaining tools)',
    '  --json                          Output compact machine-readable JSON (<= 8192 UTF-8 bytes)',
    '  -h, --help                      Show this help text',
    '',
    `Supported tools (${Object.keys(HEADHONCHO_TOOLS).length}):`,
    `  ${Object.keys(HEADHONCHO_TOOLS).join(', ')}`,
    '',
    'Note: Strictly user-invoked on demand (shell: false, scrubbed env, zero auto-install in hooks).',
  ].join('\n');
  process.stdout.write(text + '\n');
}

function formatProgressLine(rec) {
  const idPad = String(rec.id).padEnd(9);
  const catPad = String(rec.category).padEnd(6);
  if (rec.status === 'skipped-installed') {
    const extra = rec.readiness
      ? ` [gh=${rec.readiness.status}${rec.readiness.version ? ` v${rec.readiness.version}` : ''}]`
      : '';
    return `  [ok]      ${idPad} (${catPad}) installed at ${rec.installedPath}${extra}`;
  }
  if (rec.status === 'would-install') {
    return `  [plan]    ${idPad} (${catPad}) -> ${rec.command}`;
  }
  if (rec.status === 'installed') {
    return `  [added]   ${idPad} (${catPad}) installed via ${rec.manager}`;
  }
  if (rec.status === 'manual-required') {
    return `  [manual]  ${idPad} (${catPad}) ${rec.note}`;
  }
  return `  [failed]  ${idPad} (${catPad}) ${rec.command || rec.id} -> ${rec.error || `exit ${rec.exitCode}`}`;
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const cleanMsg = sanitizeText(err && err.message ? err.message : 'Invalid arguments', 200);
    if (argv.includes('--json')) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code: 'INVALID_ARGS' }) + '\n');
    } else {
      process.stderr.write(`[headhoncho-install-tools] ${cleanMsg}\n`);
    }
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printUsage();
    return;
  }

  let plan;
  try {
    plan = buildInstallPlan({
      platform: opts.platform || process.platform,
      categories: opts.categories,
      tools: opts.tools,
      noSudo: opts.noSudo,
    });
  } catch (err) {
    const code = (err && err.code) || 'INSTALL_PLAN_ERROR';
    const cleanMsg = sanitizeText(err && err.message ? err.message : 'Failed to build install plan', 200);
    if (opts.json) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code }) + '\n');
    } else {
      process.stderr.write(`[headhoncho-install-tools] ${cleanMsg}\n`);
    }
    process.exitCode = code === 'INVALID_ARGS' ? 2 : 1;
    return;
  }

  const mode = opts.checkOnly
    ? 'check'
    : opts.listOnly
      ? 'list'
      : opts.dryRun
        ? 'dry-run'
        : 'install';

  if (!opts.json) {
    process.stdout.write(
      `HeadHoncho Local Tool Installer (${plan.platform}, mode=${mode}) — managers: ${plan.managers.join(', ') || 'none'}\n`
    );
  }

  const report = executeInstallPlan(plan, {
    mode,
    dryRun: opts.dryRun,
    checkGh: opts.checkOnly,
    failFast: opts.failFast,
    inheritStdio: !opts.json && !opts.dryRun,
    onProgress: (rec) => {
      if (opts.json) return;
      process.stdout.write(formatProgressLine(rec) + '\n');
      if (rec.readiness && rec.readiness.warning) {
        process.stdout.write(`  [warn]    ${rec.readiness.warning}\n`);
      }
    },
  });

  if (opts.json) {
    process.stdout.write(serializeBoundedJson(report, MAX_STDOUT_BYTES));
  } else {
    const s = report.summary;
    process.stdout.write('\n');
    process.stdout.write(
      `Summary: total=${s.total} installed=${s.alreadyInstalled + s.installed} ` +
        (opts.dryRun
          ? `wouldInstall=${s.wouldInstall} `
          : `newlyInstalled=${s.installed} failed=${s.failed} `) +
        `manualRequired=${s.manualRequired}\n`
    );
  }

  if (!opts.dryRun && (report.summary.failed > 0 || report.summary.manualRequired > 0)) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SCHEMA_VERSION,
  MAX_STDOUT_BYTES,
  HEADHONCHO_TOOLS,
  TOOL_INSTALL_RECIPES,
  PACKAGE_MANAGER_BINARIES,
  VALID_CATEGORIES,
  SCRUBBED_ENV_KEYS,
  scrubChildEnv,
  findExecutable,
  detectPackageManagers,
  detectToolBinary,
  normalizePlatform,
  selectTargetTools,
  resolveInstallCommand,
  resolveWindowsSafeInvocation,
  checkGhReadiness,
  buildInstallPlan,
  executeInstallPlan,
  serializeBoundedJson,
  parseCliArgs,
  formatProgressLine,
  main,
};
