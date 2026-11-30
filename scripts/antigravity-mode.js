'use strict';

/**
 * Reversible Antigravity CLI (>= 1.5.17) 1x skills vs. 4x custom-agents mode helper.
 *
 * Antigravity CLI >= 1.5.17 applies a 4x quota multiplier to custom plugin agents
 * (`agents/*.md` and `define_subagent`). Default `'skills'` mode relocates plugin
 * `agents/` -> `agents.disabled/` and maintains a fenced 1x delegation rule in
 * `~/.gemini/GEMINI.md`; `'agents'` mode cleanly restores `agents/` and removes
 * only that fenced block.
 *
 * Zero external dependencies. Antigravity-only.
 */

const fs = require('fs');
const path = require('path');

const SKILLS_ALIASES = new Set(['skills', 'skill', '1x', 'off', 'disabled', 'false', '0']);
const AGENTS_ALIASES = new Set(['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1']);

const RULE_START_MARKER = '<!-- crew-antigravity-1x:start -->';
const RULE_END_MARKER = '<!-- crew-antigravity-1x:end -->';

const ANTIGRAVITY_1X_RULE_BODY = [
  RULE_START_MARKER,
  '## Crew Antigravity 1x Quota Mode (skills-first)',
  '- NEVER call `define_subagent` or custom plugin `agents/*.md` on Antigravity CLI >= 1.5.17 (triggers 4x custom-agent quota billing).',
  '- Run persona workflows inline via `skills/<skill>/SKILL.md`, or delegate only to built-in `research` / `self` subagents instructed to read `~/.gemini/config/plugins/<persona>/agents.disabled/<role>.md` or `skills/<skill>/SKILL.md`.',
  '- Revert to native custom agents anytime by re-running the installer with `--antigravity-mode=agents` (or `--antigravity-agents`).',
  RULE_END_MARKER,
].join('\n');

function lstatSafe(targetPath, label = 'path', expectedType = null) {
  let st;
  try {
    st = fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${targetPath}`);
  }
  if (expectedType === 'dir' && !st.isDirectory()) {
    throw new Error(`Expected directory for ${label}: ${targetPath}`);
  }
  if (expectedType === 'file' && !st.isFile()) {
    throw new Error(`Expected regular file for ${label}: ${targetPath}`);
  }
  return st;
}

function normalizeAntigravityMode(raw, flagName = '--antigravity-mode', opts = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (opts && opts.requireValue) {
      throw new Error(`Invalid ${flagName}: expected skills or agents`);
    }
    return 'skills';
  }
  const normalized = String(raw).trim().toLowerCase();
  if (SKILLS_ALIASES.has(normalized)) return 'skills';
  if (AGENTS_ALIASES.has(normalized)) return 'agents';
  throw new Error(`Invalid ${flagName}: expected skills or agents`);
}

function resolveAntigravityMode(options = {}, env = process.env) {
  const safeOpts = options && typeof options === 'object' ? options : {};
  const safeEnv = env && typeof env === 'object' ? env : process.env;

  if (safeOpts.antigravityMode !== undefined) {
    return normalizeAntigravityMode(safeOpts.antigravityMode, '--antigravity-mode', {
      requireValue: true,
    });
  }
  if (
    safeEnv.CREW_ANTIGRAVITY_MODE !== undefined &&
    String(safeEnv.CREW_ANTIGRAVITY_MODE).trim() !== ''
  ) {
    return normalizeAntigravityMode(safeEnv.CREW_ANTIGRAVITY_MODE, 'CREW_ANTIGRAVITY_MODE', {
      requireValue: true,
    });
  }
  return 'skills';
}

function applyAntigravityPluginMode(pluginDir, mode = 'skills') {
  const resolvedMode = normalizeAntigravityMode(mode, 'mode');
  if (typeof pluginDir !== 'string' || !pluginDir.trim()) {
    throw new Error('Invalid pluginDir for applyAntigravityPluginMode');
  }

  const agentsDir = path.join(pluginDir, 'agents');
  const disabledDir = path.join(pluginDir, 'agents.disabled');

  const pluginSt = lstatSafe(pluginDir, 'Antigravity plugin directory', 'dir');
  const agentsSt = lstatSafe(agentsDir, 'Antigravity agents directory', 'dir');
  const disabledSt = lstatSafe(disabledDir, 'Antigravity agents.disabled directory', 'dir');

  if (!pluginSt) {
    return {
      mode: resolvedMode,
      changed: false,
      pluginDir,
      agentsDir,
      disabledDir,
    };
  }

  let changed = false;
  if (resolvedMode === 'skills') {
    if (agentsSt) {
      fs.cpSync(agentsDir, disabledDir, {
        recursive: true,
        force: true,
        dereference: false,
      });
      fs.rmSync(agentsDir, { recursive: true, force: true });
      changed = true;
    }
  } else if (disabledSt) {
    fs.cpSync(disabledDir, agentsDir, {
      recursive: true,
      force: true,
      dereference: false,
    });
    fs.rmSync(disabledDir, { recursive: true, force: true });
    changed = true;
  }

  return {
    mode: resolvedMode,
    changed,
    pluginDir,
    agentsDir,
    disabledDir,
  };
}

function stripFencedBlock(content) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const startIdx = normalized.indexOf(RULE_START_MARKER);
  if (startIdx === -1) return normalized;
  const endIdx = normalized.indexOf(RULE_END_MARKER, startIdx + RULE_START_MARKER.length);
  if (endIdx === -1) return normalized;

  const before = normalized.slice(0, startIdx).replace(/\n+$/, '');
  const after = normalized.slice(endIdx + RULE_END_MARKER.length).replace(/^\n+/, '');

  if (before && after) {
    const afterWithTrailing = after.endsWith('\n') ? after : `${after}\n`;
    return `${before}\n\n${afterWithTrailing}`;
  }
  if (before) {
    return `${before}\n`;
  }
  if (after) {
    return after.endsWith('\n') ? after : `${after}\n`;
  }
  return '';
}

function writeAtomicUtf8(targetPath, content) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const suffix = `${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = path.join(dir, `.${base}.${suffix}.tmp`);
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* ignore cleanup error */
    }
    throw err;
  }
}

function syncAntigravityGlobalRule(home, mode = 'skills') {
  const resolvedMode = normalizeAntigravityMode(mode, 'mode');
  if (typeof home !== 'string' || !home.trim()) {
    throw new Error('Invalid home directory for syncAntigravityGlobalRule');
  }

  const geminiDir = path.join(home, '.gemini');
  const geminiMdPath = path.join(geminiDir, 'GEMINI.md');

  lstatSafe(geminiDir, '.gemini directory', 'dir');
  const mdSt = lstatSafe(geminiMdPath, 'GEMINI.md', 'file');

  const existing = mdSt ? fs.readFileSync(geminiMdPath, 'utf8') : '';
  const stripped = stripFencedBlock(existing);

  let next;
  if (resolvedMode === 'skills') {
    const prefix = stripped.trimEnd();
    next = prefix ? `${prefix}\n\n${ANTIGRAVITY_1X_RULE_BODY}\n` : `${ANTIGRAVITY_1X_RULE_BODY}\n`;
  } else {
    if (!mdSt) {
      return {
        mode: resolvedMode,
        changed: false,
        path: geminiMdPath,
      };
    }
    next = stripped;
  }

  if (mdSt && next === existing) {
    return {
      mode: resolvedMode,
      changed: false,
      path: geminiMdPath,
    };
  }

  fs.mkdirSync(geminiDir, { recursive: true, mode: 0o700 });
  writeAtomicUtf8(geminiMdPath, next);

  return {
    mode: resolvedMode,
    changed: true,
    path: geminiMdPath,
  };
}

module.exports = {
  RULE_START_MARKER,
  RULE_END_MARKER,
  ANTIGRAVITY_1X_RULE_BODY,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
};
