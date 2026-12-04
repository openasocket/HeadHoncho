'use strict';
// Cross-platform Cursor IDE / CLI sync helper (scripts/cursor-sync.js).
// Zero external dependencies, zero shell interpolation, fail-closed symlink checks,
// and idempotent multi-persona merging into ~/.cursor/hooks.json.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  copyTreeSafe,
  copyFileSafe,
  isPlainObject,
} = require('../lib/fs-safe');

const MAX_HOOKS_JSON_BYTES = 1024 * 1024;
const UNSAFE_ADAPTER_PATH_RE = /["\r\n\0%$`;|&<>!]|\\$/;

const CURSOR_EVENTS = [
  { event: 'sessionStart' },
  { event: 'subagentStart' },
  { event: 'beforeSubmitPrompt' },
  { event: 'preToolUse', matcher: 'Write|Edit|MultiEdit|StrReplace|Shell|Bash' },
];

function resolveCursorRoot(home, env = process.env) {
  if (env && env.CURSOR_CONFIG_DIR && String(env.CURSOR_CONFIG_DIR).trim()) {
    return path.resolve(String(env.CURSOR_CONFIG_DIR).trim());
  }
  return path.join(home || os.homedir(), '.cursor');
}

function findCursorBinary(env = process.env) {
  const isWin = process.platform === 'win32';
  const home = (env && (env.HOME || env.USERPROFILE)) || os.homedir();
  const pathSep = isWin ? ';' : ':';
  const rawDirs = ((env && env.PATH) || '').split(pathSep).filter(Boolean);
  const extraDirs = isWin
    ? [path.join(home, 'AppData', 'Local', 'Programs', 'cursor', 'resources', 'app', 'bin')]
    : ['/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.local', 'bin')];
  const dirs = [...new Set([...rawDirs, ...extraDirs])];
  const names = isWin ? ['cursor.cmd', 'cursor.exe', 'cursor-agent.cmd', 'cursor-agent.exe'] : ['cursor', 'cursor-agent'];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch { /* next */ }
    }
  }
  return null;
}

function assertSafeCursorAdapterPath(adapterPath) {
  if (
    typeof adapterPath !== 'string' ||
    !adapterPath.trim() ||
    UNSAFE_ADAPTER_PATH_RE.test(adapterPath)
  ) {
    throw new Error(
      `Unsafe Cursor adapter path rejected (shell metacharacters or control characters): ${JSON.stringify(String(adapterPath).slice(0, 120))}`
    );
  }
}

function mergeCursorHooksJson(existing, pluginId, pluginDir) {
  if (existing !== undefined && existing !== null && !isPlainObject(existing)) {
    throw new Error('Invalid cursor hooks.json: root must be a JSON object');
  }
  const base = isPlainObject(existing) ? { ...existing } : {};
  base.version = 1;
  if (base.hooks !== undefined && !isPlainObject(base.hooks)) {
    throw new Error('Invalid cursor hooks.json: hooks must be a JSON object');
  }
  const hooks = isPlainObject(base.hooks) ? { ...base.hooks } : {};
  const adapterPath = path.join(pluginDir, 'hooks', 'cursor-adapter.js');
  assertSafeCursorAdapterPath(adapterPath);

  const marker = `/${pluginId}/hooks/cursor-adapter.js`;
  const winMarker = `\\${pluginId}\\hooks\\cursor-adapter.js`;

  for (const spec of CURSOR_EVENTS) {
    const prev = Array.isArray(hooks[spec.event]) ? hooks[spec.event] : [];
    const filtered = prev.filter((item) => {
      if (!item || typeof item !== 'object') return true;
      const cmd = String(item.command || '');
      return !cmd.includes(marker) && !cmd.includes(winMarker) && item._crewPersona !== pluginId;
    });
    const entry = {
      command: `node "${adapterPath}" ${spec.event}`,
      timeout: 10,
    };
    if (spec.matcher) entry.matcher = spec.matcher;
    filtered.push(entry);
    hooks[spec.event] = filtered;
  }

  base.hooks = hooks;
  return base;
}

function syncCursorHarness({ rootDir, pluginId, version, env = process.env, home, dryRun = false, syncItems = [] }) {
  const resolvedHome = home || (env && (env.HOME || env.USERPROFILE)) || os.homedir();
  const cursorRoot = resolveCursorRoot(resolvedHome, env);
  const binPath = findCursorBinary(env);
  const hasDir = fs.existsSync(cursorRoot);

  if (!binPath && !hasDir) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: false,
      status: 'skipped',
      pruned: [],
      targets: [],
      copiedCount: 0,
      action: 'skipped (not installed)',
    };
  }

  if (dryRun) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: true,
      binary: binPath || cursorRoot,
      status: 'would-sync',
      pruned: [],
      targets: [cursorRoot],
      copiedCount: 0,
      action: `would sync plugin, rules, skills, agents & hooks -> v${version}`,
    };
  }

  assertNoAncestorSymlinks(cursorRoot, 'cursor root');
  assertNotSymlinkIfExists(cursorRoot, 'cursor root');

  const pluginsDir = path.join(cursorRoot, 'plugins');
  const pluginDest = path.join(pluginsDir, pluginId);
  assertNoAncestorSymlinks(pluginDest, 'cursor plugin dir');
  assertNoSymlinksInTree(pluginDest, 'cursor plugin dir');

  // Validate and prepare ~/.cursor/hooks.json BEFORE mutating any files (fail-closed)
  const hooksFile = path.join(cursorRoot, 'hooks.json');
  assertNoAncestorSymlinks(hooksFile, 'cursor hooks.json');
  const hooksStat = assertNotSymlinkIfExists(hooksFile, 'cursor hooks.json');
  let existingHooks = {};
  if (hooksStat) {
    const rawHooks = readRegularFileBounded(hooksFile, MAX_HOOKS_JSON_BYTES, 'cursor hooks.json');
    let parsedHooks;
    try {
      parsedHooks = JSON.parse(rawHooks);
    } catch (err) {
      throw new Error(`Invalid JSON in cursor hooks.json (${hooksFile}): ${err.message}`);
    }
    if (!isPlainObject(parsedHooks)) {
      throw new Error(`Invalid cursor hooks.json: root must be a JSON object (${hooksFile})`);
    }
    existingHooks = parsedHooks;
  }
  const mergedHooks = mergeCursorHooksJson(existingHooks, pluginId, pluginDest);

  fs.mkdirSync(cursorRoot, { recursive: true });
  fs.mkdirSync(pluginDest, { recursive: true });

  const items = syncItems.length > 0
    ? syncItems
    : ['AGENTS.md', 'README.md', 'package.json', 'crew-persona.json', '.cursor-plugin', 'rules', 'skills', 'agents', 'hooks', 'lib', 'assets'];
  for (const item of items) {
    const src = path.join(rootDir, item);
    if (!fs.existsSync(src)) continue;
    copyTreeSafe(src, path.join(pluginDest, item), `cursor plugin item ${item}`);
  }

  // Sync skills into ~/.cursor/skills/<skill-name>
  const srcSkills = path.join(rootDir, 'skills');
  if (fs.existsSync(srcSkills)) {
    const destSkills = path.join(cursorRoot, 'skills');
    assertNoAncestorSymlinks(destSkills, 'cursor skills dir');
    assertNotSymlinkIfExists(destSkills, 'cursor skills dir');
    fs.mkdirSync(destSkills, { recursive: true });
    for (const ent of fs.readdirSync(srcSkills, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (!fs.existsSync(path.join(srcSkills, ent.name, 'SKILL.md'))) continue;
      const target = path.join(destSkills, ent.name);
      copyTreeSafe(path.join(srcSkills, ent.name), target, 'cursor skill dir');
    }
  }

  // Sync agents into ~/.cursor/agents/
  const srcAgents = path.join(rootDir, 'agents');
  if (fs.existsSync(srcAgents)) {
    const destAgents = path.join(cursorRoot, 'agents');
    assertNoAncestorSymlinks(destAgents, 'cursor agents dir');
    assertNoSymlinksInTree(destAgents, 'cursor agents dir');
    fs.mkdirSync(destAgents, { recursive: true });
    for (const ent of fs.readdirSync(srcAgents, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const target = path.join(destAgents, ent.name);
      copyFileSafe(path.join(srcAgents, ent.name), target, 'cursor agent file');
    }
  }

  // Sync Cursor MDC rule into ~/.cursor/rules/<pluginId>.mdc
  const srcRules = path.join(rootDir, 'rules');
  if (fs.existsSync(srcRules)) {
    const destRules = path.join(cursorRoot, 'rules');
    assertNoAncestorSymlinks(destRules, 'cursor rules dir');
    assertNoSymlinksInTree(destRules, 'cursor rules dir');
    fs.mkdirSync(destRules, { recursive: true });
    for (const ent of fs.readdirSync(srcRules, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.mdc')) continue;
      const target = path.join(destRules, ent.name);
      copyFileSafe(path.join(srcRules, ent.name), target, 'cursor rule file');
    }
  }

  writeAtomicNoFollow(hooksFile, JSON.stringify(mergedHooks, null, 2) + '\n', 'cursor hooks.json', 0o600);

  return {
    harness: 'Cursor',
    id: 'cursor',
    detected: true,
    binary: binPath || cursorRoot,
    status: 'synced',
    pruned: [],
    targets: [pluginDest],
    copiedCount: items.length,
    action: `synced plugin, rules, skills, agents & hooks -> v${version}`,
  };
}

module.exports = {
  CURSOR_EVENTS,
  resolveCursorRoot,
  findCursorBinary,
  assertSafeCursorAdapterPath,
  mergeCursorHooksJson,
  syncCursorHarness,
};
