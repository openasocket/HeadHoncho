'use strict';
const _act = require('./activation');
// HeadHoncho PreToolUse Security, Chairman's Veto, .ai-audit/ VIBES, .crew.json,
// Sibling Crew Store, and Unified $CREW_CONFIG_DIR Anti-Memory-Poisoning Guard (`hooks/guard.js`).
// Zero external dependencies, fail-closed security semantics, Node >= 18.

const fs = require('fs');
const path = require('path');
const {
  normalizeLevel,
  crewConfigDir,
  readLevel,
  recordGuardBlock,
  readInput,
  emitDeny,
  getSiblingStoreFiles,
  stateDir,
  defaultLevel,
} = require('./lib');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  RAINMAKER_INBOX_FILE,
  MAX_JSONL_LINE_BYTES,
  CREW_PEER_FILES,
  stripInvisibleChars,
  decodeJsonEscapes,
  decodeUrlPercent,
  buildInspectionViews,
  findSensitiveMatch,
  checkHeadhonchoJson,
  checkCrewStoreJson,
  readLedger,
  isIsolatedGitWorktree,
} = require('./ledger');
const {
  UNTRUSTED_PAYLOAD_RE,
  REGULATED_MARKING_RE,
} = require('./memory');

const FILE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'multi_edit',
  'notebookedit',
  'notebook_edit',
  'write_file',
  'edit_file',
  'create_file',
  'search_replace',
  'apply_patch',
  'patch_file',
]);

const EDIT_TOOLS = new Set([
  'edit',
  'multiedit',
  'multi_edit',
  'notebookedit',
  'notebook_edit',
  'edit_file',
  'search_replace',
  'apply_patch',
  'patch_file',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'shell',
  'run_command',
  'run_terminal_command',
  'terminal',
  'exec_command',
  'shell_command',
]);

const BUILTIN_SIBLING_STORE_SET = new Set(Object.values(CREW_PEER_FILES).map((f) => f.toLowerCase()));

function getSiblingStoreSet(env = process.env) {
  const set = new Set(BUILTIN_SIBLING_STORE_SET);
  try {
    const dynamicFiles = getSiblingStoreFiles('headhoncho', env || process.env);
    for (const file of dynamicFiles) {
      const lower = String(file || '').toLowerCase();
      if (lower && lower !== HEADHONCHO_FILE && lower !== CREW_POLICY_FILE && lower !== RAINMAKER_INBOX_FILE) {
        set.add(lower);
      }
    }
  } catch {
    /* keep built-in 12-peer fallback on registry read failure */
  }
  return set;
}

const SECRET_RULES = [
  { name: 'private key', re: /-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----/ },
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Stripe live key', re: /\b(?:sk|rk|pk)_live_[0-9A-Za-z]{20,}\b/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Anthropic/OpenAI API key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{20,}\b/ },
];

const GENERIC_SECRET_RE =
  /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|db[_-]?password|database[_-]?password|password|passwd|secret)\b\s*[:=]\s*["'`]([^"'`\s]{12,})["'`]/i;

const PLACEHOLDER_SECRET_RE =
  /(?:example|placeholder|dummy|changeme|change_me|your[_-]|xxxx|test|fake|sample|redacted|<[^<>]+>|\*{4,}|\$\{|process\.env|os\.environ|getenv)/i;

const UNSAFE_CODE_RULES = [
  [
    'Disabled TLS certificate validation',
    /\bverify\s*=\s*False\b|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)/,
  ],
];

const WORLD_WRITABLE_CHMOD_RE = /\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx|o\+w)\b/;
const DISABLED_TLS_ENV_RE =
  /\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0["']?|\bGIT_SSL_NO_VERIFY\s*=\s*["']?(?:1|true)["']?/i;
const SHELL_INTERPRETER_HEAD_RE = /^(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/i;

function unwrapShellTokens(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    const tk = tokens[idx];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tk)) {
      idx += 1;
      continue;
    }
    if (tk === 'sudo' || tk === 'env' || tk === 'command' || tk === 'nohup') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) idx += 1;
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

// O(N) scan for `curl ... | sh` / `wget ... | bash` without polynomial regex backtracking.
function hasRemotePipeToShell(cmd) {
  const s = String(cmd || '');
  let segStart = 0;
  let quote = null;
  let escaped = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '&') {
      segStart = i + 1;
      continue;
    }
    if (ch === '|') {
      if (s[i + 1] === '|') {
        i += 1;
        segStart = i + 1;
        continue;
      }
      const left = s.slice(segStart, i);
      let rhsStart = i + 1;
      while (rhsStart < s.length && (s[rhsStart] === ' ' || s[rhsStart] === '\t')) rhsStart += 1;
      const rhsHead = s.slice(rhsStart, rhsStart + 32);
      if (/\b(?:curl|wget)\b/i.test(left) && SHELL_INTERPRETER_HEAD_RE.test(rhsHead)) {
        return true;
      }
      segStart = i + 1;
    }
  }
  return false;
}

// O(N) check for unsafe shell commands (remote pipe-to-shell, disabled TLS, chmod 777, git --no-verify).
function findUnsafeShellRule(text) {
  const raw = String(text || '');
  if (!raw) return null;

  if (hasRemotePipeToShell(raw)) {
    return 'Unsafe remote script execution (curl|sh or wget|sh)';
  }
  if (DISABLED_TLS_ENV_RE.test(raw)) {
    return 'Disabled TLS verification';
  }
  if (WORLD_WRITABLE_CHMOD_RE.test(raw)) {
    return 'World-writable permissions (chmod 777/a+rwx/o+w)';
  }

  for (const seg of splitShellSegments(raw)) {
    const tokens = unwrapShellTokens(tokenizeShellSegment(seg));
    if (tokens.length === 0) continue;
    const cmd = path.posix.basename(tokens[0].replace(/^["']|["']$/g, '')).toLowerCase();
    const args = tokens.slice(1).map((t) => t.replace(/^["']|["']$/g, ''));

    if (cmd === 'curl') {
      if (args.some((a) => a === '-k' || a === '--insecure')) {
        return 'Disabled TLS verification';
      }
    } else if (cmd === 'wget') {
      if (args.some((a) => a === '--no-check-certificate')) {
        return 'Disabled TLS verification';
      }
    } else if (cmd === 'git') {
      const subIdx = args.findIndex((a) => !a.startsWith('-'));
      const sub = subIdx >= 0 ? args[subIdx].toLowerCase() : '';
      const subArgs = subIdx >= 0 ? args.slice(subIdx + 1) : [];
      if (sub === 'config') {
        const lowerArgs = subArgs.map((a) => a.toLowerCase());
        const sslIdx = lowerArgs.indexOf('http.sslverify');
        if (sslIdx >= 0 && lowerArgs[sslIdx + 1] === 'false') {
          return 'Disabled TLS verification';
        }
      } else if ((sub === 'commit' || sub === 'push') && subArgs.includes('--no-verify')) {
        return 'Bypassing git hooks (--no-verify)';
      }
    }
  }

  return null;
}

// O(N) check for destructive `rm -rf` targeting root, home, or `--no-preserve-root`.
function isDestructiveRmRfCommand(cmd) {
  const raw = String(cmd || '');
  if (!raw) return false;
  for (const seg of splitShellSegments(raw)) {
    const tokens = unwrapShellTokens(tokenizeShellSegment(seg));
    if (tokens.length === 0) continue;
    const base = path.posix.basename(tokens[0].replace(/^["']|["']$/g, '')).toLowerCase();
    if (base !== 'rm') continue;
    let hasRecursive = false;
    let hasForce = false;
    let hasNoPreserveRoot = false;
    const targets = [];
    let endOfFlags = false;
    for (let i = 1; i < tokens.length; i += 1) {
      const rawTok = tokens[i];
      const tok = rawTok.replace(/^["']|["']$/g, '');
      if (!endOfFlags && tok === '--') {
        endOfFlags = true;
        continue;
      }
      if (!endOfFlags && tok.startsWith('--')) {
        const lower = tok.toLowerCase();
        if (lower === '--recursive') hasRecursive = true;
        else if (lower === '--force') hasForce = true;
        else if (lower === '--no-preserve-root') hasNoPreserveRoot = true;
        continue;
      }
      if (!endOfFlags && tok.startsWith('-') && tok.length > 1) {
        const flags = tok.slice(1).toLowerCase();
        if (flags.includes('r')) hasRecursive = true;
        if (flags.includes('f')) hasForce = true;
        continue;
      }
      targets.push(tok);
    }
    if (!hasRecursive || !hasForce) continue;
    if (hasNoPreserveRoot) return true;
    for (const t of targets) {
      if (t === '/' || t === '/*' || t === '~' || t === '$HOME' || t === '${HOME}') {
        return true;
      }
    }
  }
  return false;
}

// O(N) check for inline script FS mutations (replaces polynomial Path(...)/open(...) regexes).
const INLINE_FS_MUTATION_KEYWORDS_RE =
  /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|unlink|unlinkSync|rmSync|rmdirSync|renameSync|truncateSync|copyFileSync|symlinkSync|symlink|createWriteStream|os\.remove|os\.unlink|os\.symlink|shutil\.rmtree)\b/i;

function hasInlineFsMutation(seg) {
  const s = String(seg || '');
  if (INLINE_FS_MUTATION_KEYWORDS_RE.test(s)) return true;
  const lower = s.toLowerCase();

  let pos = 0;
  while ((pos = lower.indexOf('path(', pos)) !== -1) {
    const close = lower.indexOf(')', pos + 5);
    if (close === -1) break;
    if (lower.startsWith('.write_', close + 1)) return true;
    pos = close + 1;
  }

  pos = 0;
  while ((pos = lower.indexOf('open(', pos)) !== -1) {
    const close = lower.indexOf(')', pos + 5);
    if (close === -1) break;
    const inner = lower.slice(pos + 5, close);
    if (/['"][wax+]/.test(inner)) return true;
    pos = close + 1;
  }

  return false;
}

function normalizeToolName(toolName) {
  return String(toolName || '').trim().toLowerCase();
}

function normalizeSegmentForBoundary(seg) {
  return String(seg || '')
    .replace(/:.*$/, '')
    .replace(/(?<![. ])[. ]+$/, '')
    .toLowerCase();
}

function normalizePosixPath(rawPath, cwdPosix = '') {
  let s = stripInvisibleChars(String(rawPath || '')).trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  if (s.includes('\\u') || s.includes('\\U') || s.includes('\\x') || s.includes('\\X')) {
    s = decodeJsonEscapes(s);
  }
  if (s.includes('%')) {
    s = decodeUrlPercent(s);
  }
  s = s.replace(/\\/g, '/');
  if (cwdPosix && !s.startsWith('/') && !/^[A-Za-z]:\//.test(s)) {
    return path.posix.normalize(path.posix.join(cwdPosix, s));
  }
  return path.posix.normalize(s);
}

/**
 * Resolves symlinks on existing files or nearest existing ancestor directories (`fs.realpathSync`)
 * so writing through a symlink pointing into `.ai-audit/**`, `.crew.json`, or protected stores
 * cannot evade guards (`EL-01`).
 */
function realpathCached(p, cache) {
  if (cache && cache.has(p)) return cache.get(p);
  let st;
  try {
    st = fs.lstatSync(p, { throwIfNoEntry: false });
  } catch {
    st = undefined;
  }
  if (!st) {
    if (cache) cache.set(p, null);
    return null;
  }
  let res = null;
  try {
    res = fs.realpathSync(p);
  } catch {
    res = null;
  }
  if (cache) cache.set(p, res);
  return res;
}

function resolveRealPathBestEffort(rawPath, cwd = process.cwd(), realpathCache = null) {
  const norm = normalizePosixPath(rawPath);
  if (!norm) return '';
  const abs = path.isAbsolute(norm) ? norm : path.resolve(cwd || process.cwd(), norm);
  const direct = realpathCached(abs, realpathCache);
  if (direct !== null) {
    return direct.replace(/\\/g, '/');
  }
  const suffix = [];
  let cur = abs;
  for (let depth = 0; depth < 32; depth += 1) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    suffix.unshift(path.basename(cur));
    cur = parent;
    const realParent = realpathCached(cur, realpathCache);
    if (realParent !== null) {
      return path.join(realParent, ...suffix).replace(/\\/g, '/');
    }
  }
  return abs.replace(/\\/g, '/');
}

function candidatePathsFor(rawPath, cwd = process.cwd(), ctx = null) {
  const norm = normalizePosixPath(rawPath);
  if (!norm) return [];
  const cacheKey = ctx && ctx.candidatesCache ? `${cwd}\0${norm}` : null;
  if (cacheKey && ctx.candidatesCache.has(cacheKey)) {
    return ctx.candidatesCache.get(cacheKey);
  }
  const real = resolveRealPathBestEffort(rawPath, cwd, ctx ? ctx.realpathCache : null);
  const res = real && real !== norm ? [norm, real] : [norm];
  if (cacheKey) ctx.candidatesCache.set(cacheKey, res);
  return res;
}

function getShellTargetsCached(cmd, ctx = null) {
  if (ctx && ctx.shellTargets !== null && ctx.shellTargets !== undefined) {
    return ctx.shellTargets;
  }
  const targets = extractShellMutatedPaths(cmd);
  if (ctx) ctx.shellTargets = targets;
  return targets;
}

function extractApplyPatchTargets(patchText) {
  const paths = [];
  const text = String(patchText || '');
  const re = /^\*\*\*\s+(?:Update File|Add File|Delete File|Move to):\s*(.+)$/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const p = m[1].trim();
    if (p) paths.push(p);
  }
  return paths;
}

function extractFilePath(toolInput) {
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  return String(
    inp.file_path ||
      inp.filePath ||
      inp.notebook_path ||
      inp.notebookPath ||
      inp.path ||
      inp.target_file ||
      inp.Path ||
      ''
  );
}

function extractFilePaths(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  if (tool === 'apply_patch' || tool === 'patch_file') {
    const rawPatch = String(inp.patch ?? inp.input ?? inp.content ?? inp.diff ?? '');
    const targets = extractApplyPatchTargets(rawPatch);
    const direct = extractFilePath(inp);
    if (direct) targets.push(direct);
    return [...new Set(targets)];
  }
  const single = extractFilePath(inp);
  return single ? [single] : [];
}

function payload(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (tool === 'write' || tool === 'write_file' || tool === 'create_file') {
    return typeof inp.content === 'string'
      ? inp.content
      : typeof inp.Content === 'string'
        ? inp.Content
        : '';
  }
  if (tool === 'edit' || tool === 'edit_file' || tool === 'search_replace') {
    return String(inp.new_string ?? inp.newString ?? inp.replacement ?? inp.Replacement ?? inp.new_str ?? '');
  }
  if (tool === 'multiedit' || tool === 'multi_edit') {
    if (!Array.isArray(inp.edits)) return '';
    return inp.edits
      .map((e) => (e && typeof e === 'object' ? String(e.new_string ?? e.newString ?? e.replacement ?? '') : ''))
      .join('\n');
  }
  if (tool === 'notebookedit' || tool === 'notebook_edit') {
    return String(inp.new_source ?? inp.newSource ?? inp.content ?? '');
  }
  if (tool === 'apply_patch' || tool === 'patch_file') {
    const raw = String(inp.patch ?? inp.input ?? inp.content ?? inp.diff ?? '');
    return raw
      .split('\n')
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .map((l) => l.slice(1))
      .join('\n');
  }
  if (SHELL_TOOLS.has(tool)) {
    return String(inp.command ?? inp.cmd ?? inp.CommandLine ?? '');
  }
  if (typeof inp.content === 'string') return inp.content;
  if (typeof inp.command === 'string') return inp.command;
  return '';
}

function extractOldPayload(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  if (tool === 'edit' || tool === 'edit_file' || tool === 'search_replace') {
    return String(inp.old_string ?? inp.oldString ?? inp.old_str ?? inp.target ?? inp.Target ?? '');
  }
  if (tool === 'multiedit' || tool === 'multi_edit') {
    if (!Array.isArray(inp.edits)) return '';
    return inp.edits
      .map((e) => (e && typeof e === 'object' ? String(e.old_string ?? e.oldString ?? e.target ?? '') : ''))
      .join('\n');
  }
  if (tool === 'apply_patch' || tool === 'patch_file') {
    const raw = String(inp.patch ?? inp.input ?? inp.content ?? inp.diff ?? '');
    return raw
      .split('\n')
      .filter((l) => l.startsWith('-') && !l.startsWith('---'))
      .map((l) => l.slice(1))
      .join('\n');
  }
  return '';
}

// Tokenize a shell command segment respecting single/double quotes and backslash escapes.
function tokenizeShellSegment(segment) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let escape = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

// Split a shell command into pipeline/statement segments outside quotes.
function splitShellSegments(command) {
  const segments = [];
  let cur = '';
  let quote = null;
  let escape = false;
  const s = String(command || '');

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      cur += ch;
      escape = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '\n') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }
    if (ch === '|' && next !== '>') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

// Extract normalized POSIX paths that a Bash command attempts to mutate (redirect, rm, mv, cp dest, sed -i, tee, truncate, dd of=, shred, unlink, inline scripts).
function extractShellMutatedPaths(command) {
  const targets = [];
  const seenTargets = new Set();
  const pushTarget = (op, rawArg, normPath) => {
    const key = `${op}\0${normPath || rawArg}`;
    if (seenTargets.has(key)) return;
    seenTargets.add(key);
    targets.push({ op, raw: rawArg, norm: normPath });
  };
  const raw = String(command || '');
  if (!raw.trim()) return targets;

  // 1. Capture redirection targets across the whole command (e.g. >file, >> file, 1>file, >|file, &>file)
  const redirRe = /(?<!<)(?:(?<!\d)\d{1,4}|&)?(?:>>?|>\||<>)\s*("[^"]+"|'[^']+'|[^\s;&|]+)/g;
  let m;
  while ((m = redirRe.exec(raw)) !== null) {
    const t = m[1];
    if (t && !t.startsWith('&')) {
      pushTarget('redirect', t, normalizePosixPath(t));
    }
  }

  // 2. Inspect each command segment (tracking `cd` across chained segments)
  const segments = splitShellSegments(raw);
  let simCwd = '';
  for (const seg of segments) {
    const tokens = tokenizeShellSegment(seg);
    if (tokens.length === 0) continue;

    // Skip env assignments and wrappers like sudo / env / command / xargs
    let idx = 0;
    while (idx < tokens.length) {
      const tk = tokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tk)) {
        idx += 1;
        continue;
      }
      if (tk === 'sudo' || tk === 'env' || tk === 'command' || tk === 'nohup') {
        idx += 1;
        while (idx < tokens.length && tokens[idx].startsWith('-')) idx += 1;
        continue;
      }
      break;
    }
    if (idx >= tokens.length) continue;

    const cmd = path.posix.basename(tokens[idx]).toLowerCase();
    const args = tokens.slice(idx + 1);

    if (cmd === 'cd' && args[0]) {
      simCwd = normalizePosixPath(args[0], simCwd);
      continue;
    }

    const pushArgPath = (op, p) => {
      if (!p || p === '-' || p === '--') return;
      pushTarget(op, p, normalizePosixPath(p, simCwd));
    };

    if (
      cmd === 'rm' ||
      cmd === 'unlink' ||
      cmd === 'shred' ||
      cmd === 'rmdir' ||
      cmd === 'touch' ||
      cmd === 'chmod' ||
      cmd === 'chown' ||
      cmd === 'chattr' ||
      cmd === 'sponge'
    ) {
      for (const a of args) {
        if (!a.startsWith('-')) pushArgPath(cmd, a);
      }
    } else if (cmd === 'truncate') {
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-s' || a === '--size' || a === '-r' || a === '--reference') {
          i += 1;
          continue;
        }
        if (!a.startsWith('-')) pushArgPath('truncate', a);
      }
    } else if (cmd === 'mv') {
      const pos = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-t' || a === '--target-directory') {
          if (args[i + 1]) pushArgPath('mv', args[i + 1]);
          i += 1;
          continue;
        }
        if (a.startsWith('--target-directory=')) {
          pushArgPath('mv', a.slice('--target-directory='.length));
          continue;
        }
        if (!a.startsWith('-')) pos.push(a);
      }
      // Both source and destination of mv mutate the path
      for (const p of pos) pushArgPath('mv', p);
    } else if (cmd === 'cp' || cmd === 'install' || cmd === 'ln') {
      const pos = [];
      let targetDir = null;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-t' || a === '--target-directory') {
          targetDir = args[i + 1] || null;
          i += 1;
          continue;
        }
        if (a.startsWith('--target-directory=')) {
          targetDir = a.slice('--target-directory='.length);
          continue;
        }
        if (!a.startsWith('-')) pos.push(a);
      }
      if (targetDir) {
        pushArgPath(cmd, targetDir);
        for (const src of pos) {
          // EL-01: inspect `ln` / `ln -s` source args so symlinks pointing into `.ai-audit/` or `.crew.json` are blocked.
          if (cmd === 'ln') pushArgPath('ln-source', src);
          pushArgPath(cmd, path.posix.join(normalizePosixPath(targetDir, simCwd), path.posix.basename(normalizePosixPath(src))));
        }
      } else if (pos.length >= 2) {
        const dest = pos[pos.length - 1];
        pushArgPath(cmd, dest);
        // If copying/linking into a directory like .ai-audit/, check dest + basename(src) and ln sources (EL-01)
        for (let i = 0; i < pos.length - 1; i++) {
          if (cmd === 'ln') pushArgPath('ln-source', pos[i]);
          pushArgPath(cmd, path.posix.join(normalizePosixPath(dest, simCwd), path.posix.basename(normalizePosixPath(pos[i]))));
        }
      } else if (pos.length === 1) {
        pushArgPath(cmd, pos[0]);
      }
    } else if (cmd === 'git') {
      const sub = (args[0] || '').toLowerCase();
      if (sub === 'rm' || sub === 'mv' || sub === 'clean' || sub === 'checkout' || sub === 'restore') {
        for (const a of args.slice(1)) {
          if (!a.startsWith('-')) pushArgPath(`git ${sub}`, a);
        }
      }
    } else if (cmd === 'tee') {
      for (const a of args) {
        if (!a.startsWith('-')) pushArgPath('tee', a);
      }
    } else if (cmd === 'dd') {
      for (const a of args) {
        if (a.startsWith('of=')) pushArgPath('dd', a.slice(3));
      }
    } else if (cmd === 'sed' || cmd === 'gsed') {
      const hasInPlace = args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place' || a.startsWith('--in-place='));
      if (hasInPlace) {
        let skipNext = false;
        let sawScript = false;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (skipNext) {
            skipNext = false;
            continue;
          }
          if (a === '-e' || a === '-f' || a === '--expression' || a === '--file') {
            sawScript = true;
            skipNext = true;
            continue;
          }
          if (a === '-i') {
            // BSD sed -i '' takes backup extension arg; inspect next arg if empty or starts with .
            if (args[i + 1] !== undefined && (args[i + 1] === '' || /^\.[A-Za-z0-9_-]+$/.test(args[i + 1]))) {
              skipNext = true;
            }
            continue;
          }
          if (a.startsWith('-')) continue;
          if (!sawScript) {
            sawScript = true;
            continue;
          }
          pushArgPath('sed -i', a);
        }
        // Fallback: also inspect all non-flag args containing path chars or known filenames so unusual sed flag ordering never slips past
        for (const a of args) {
          if (!a.startsWith('-') && (a.includes('/') || a.includes('.ai-audit') || a.includes('.crew.json') || a.includes('.headhoncho.json') || a.endsWith('.jsonl') || a.endsWith('.json'))) {
            pushArgPath('sed -i', a);
          }
        }
      }
    } else if (cmd === 'perl' && args.some((a) => /^-[a-zA-Z]*i/.test(a))) {
      for (const a of args) {
        if (!a.startsWith('-')) pushArgPath('perl -i', a);
      }
    } else if (cmd === 'find') {
      if (args.some((a) => a === '-delete' || a === '-exec' || a === '-execdir')) {
        for (const a of args) {
          if (a.startsWith('-')) break;
          pushArgPath('find', a);
        }
      }
    } else if (cmd === 'sqlite3') {
      // Any sqlite3 invocation containing mutating SQL keywords
      if (/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|VACUUM|REPLACE|ATTACH)\b/i.test(seg)) {
        for (const a of args) {
          if (!a.startsWith('-')) pushArgPath('sqlite3', a);
        }
      }
    } else if (cmd === 'node' || cmd === 'python' || cmd === 'python3' || cmd === 'ruby') {
      if (hasInlineFsMutation(seg)) {
        const quotedStrings = seg.match(/["']([^"'\n]+)["']/g) || [];
        for (const q of quotedStrings) {
          const inner = q.slice(1, -1);
          if (inner.includes('.ai-audit') || inner.includes('.crew.json') || inner.includes('.headhoncho.json') || inner.includes('memory/') || inner.includes('enclaves/') || inner.endsWith('.jsonl') || inner.endsWith('.json')) {
            pushArgPath(`${cmd}-fs`, inner);
          }
        }
      }
    }
  }

  return targets;
}

// 1. Immutable VIBES .ai-audit/ Protection (Fail-Closed on ALL paths under .ai-audit/)
function isVibesProtectedPath(normPath) {
  if (!normPath) return false;
  const segments = String(normPath).replace(/\\/g, '/').split('/').filter(Boolean);
  return segments.some((seg) => normalizeSegmentForBoundary(seg) === '.ai-audit');
}

function findVibesTamper(toolName, toolInput, cwd = process.cwd(), ctx = null) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    for (const rawPath of extractFilePaths(toolName, inp)) {
      for (const candidate of candidatePathsFor(rawPath, cwd, ctx)) {
        if (isVibesProtectedPath(candidate)) {
          return `Immutable VIBES audit path "${candidate}" is strictly read-only and cannot be modified via ${toolName}.`;
        }
      }
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = getShellTargetsCached(cmd, ctx);
    for (const t of targets) {
      for (const candidate of candidatePathsFor(t.norm || t.raw, cwd, ctx)) {
        if (isVibesProtectedPath(candidate)) {
          return `Immutable VIBES audit path "${candidate}" cannot be mutated via shell (${t.op}).`;
        }
      }
    }
  }

  return null;
}

// 2. Strictly Read-Only .crew.json Write-Protection
function isCrewPolicyPath(normPath) {
  if (!normPath) return false;
  const segments = String(normPath).replace(/\\/g, '/').split('/').filter(Boolean);
  return segments.some((seg) => normalizeSegmentForBoundary(seg) === CREW_POLICY_FILE);
}

function findCrewPolicyTamper(toolName, toolInput, cwd = process.cwd(), ctx = null) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    for (const rawPath of extractFilePaths(toolName, inp)) {
      for (const candidate of candidatePathsFor(rawPath, cwd, ctx)) {
        if (isCrewPolicyPath(candidate)) {
          return `Crew executive policy "${CREW_POLICY_FILE}" is strictly read-only for every persona agent (blocked ${toolName} on "${candidate}").`;
        }
      }
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = getShellTargetsCached(cmd, ctx);
    for (const t of targets) {
      for (const candidate of candidatePathsFor(t.norm || t.raw, cwd, ctx)) {
        if (isCrewPolicyPath(candidate)) {
          return `Crew executive policy "${CREW_POLICY_FILE}" is strictly read-only and cannot be mutated via shell (${t.op} on "${candidate}").`;
        }
      }
    }
  }

  return null;
}

// 4. Unified $CREW_CONFIG_DIR Memory Anti-Poisoning, Enclave Wall & JSONL Guard
function classifyMemoryTarget(normPath, env = process.env, resolvedCrewOverride = null) {
  if (!normPath) return null;
  const p = normPath.replace(/(?<!\/)\/+$/, '');
  const base = path.posix.basename(p);

  if (base === HEADHONCHO_FILE) {
    return { kind: 'headhoncho-store', isRegulatedPath: false, isJsonl: false, isProtectedBucket: false, path: p };
  }

  const resolvedCrew =
    resolvedCrewOverride !== null
      ? resolvedCrewOverride
      : normalizePosixPath(path.resolve(crewConfigDir(env || process.env)));
  const isInsideCrewMemory = p.startsWith(`${resolvedCrew}/memory/`) || p === `${resolvedCrew}/memory`;
  const isInsideCrewEnclave = p.startsWith(`${resolvedCrew}/enclaves/`) || p === `${resolvedCrew}/enclaves`;

  const matchesEnclavePattern = /(?:^|\/)enclaves\/[^/]+\//.test(p);
  const matchesCommercialPattern =
    !matchesEnclavePattern &&
    !isInsideCrewEnclave &&
    (/(?:^|\/)memory\/agents\/headhoncho(?:\/|$)/.test(p) ||
      /(?:^|\/)memory\/teams\/[^/]+(?:\/|$)/.test(p) ||
      /(?:^|\/)memory\/grpo-signals\.jsonl$/.test(p) ||
      isInsideCrewMemory);

  if (!matchesEnclavePattern && !isInsideCrewEnclave && !matchesCommercialPattern) {
    // Also catch direct grpo-signals.jsonl path anywhere under crew/memory
    if (/(?:^|\/)grpo-signals\.jsonl$/.test(p)) {
      return {
        kind: 'memory-grpo',
        isRegulatedPath: false,
        isJsonl: true,
        isProtectedBucket: false,
        path: p,
      };
    }
    return null;
  }

  const isRegulatedPath = matchesEnclavePattern || isInsideCrewEnclave;
  const isPreferences = /(?:^|\/)preferences\.jsonl$/.test(p);
  const isLearnedSkills = /(?:^|\/)learned-skills(?:\/|$)/.test(p);
  const isJsonl = p.endsWith('.jsonl');

  return {
    kind: isRegulatedPath ? 'enclave-memory' : 'commercial-memory',
    isRegulatedPath,
    isJsonl,
    isProtectedBucket: isPreferences || isLearnedSkills,
    isGrpo: base === 'grpo-signals.jsonl',
    path: p,
  };
}

function isCommercialHeadhonchoWrite(text, cwd, env) {
  const s = String(text || '');
  if (/"compartment"\s*:\s*"(?:cmmc|finsec|hipaa)"/i.test(s)) return false;
  if (/"enclaveId"\s*:\s*"[a-z0-9-]+"/i.test(s)) return false;
  if (/"compartment"\s*:\s*"commercial"/i.test(s)) return true;

  // For partial edits, inspect existing .headhoncho.json if present
  try {
    const ledger = readLedger(cwd || process.cwd(), env || process.env);
    if (ledger && (ledger.compartment !== 'commercial' || ledger.enclaveId)) {
      return false;
    }
  } catch {
    /* default fail-closed as commercial */
  }
  return true;
}

function validateMemoryContent(target, text, isFullWrite, cwd, env) {
  const raw = String(text || '');
  const views = buildInspectionViews(raw);

  // 4a. Anti-Memory-Poisoning Gate: block untrusted tags/tiers entering preferences, learned-skills, or .headhoncho.json
  for (const v of views) {
    const untrustedMatch = UNTRUSTED_PAYLOAD_RE.exec(v.text);
    if (target.isProtectedBucket) {
      if (untrustedMatch) {
        return `Anti-Memory-Poisoning Gate blocked untrusted marker ${untrustedMatch[0]} targeting "${target.path}".`;
      }
      if (/"trustTier"\s*:\s*"untrusted"/i.test(v.text) || /^trustTier\s*:\s*["']?untrusted["']?\s*$/im.test(v.text)) {
        return `Anti-Memory-Poisoning Gate blocked trustTier "untrusted" targeting "${target.path}".`;
      }
    } else if (target.kind === 'headhoncho-store') {
      if (untrustedMatch) {
        return `Anti-Memory-Poisoning Gate blocked untrusted marker ${untrustedMatch[0]} targeting "${HEADHONCHO_FILE}".`;
      }
      if (/"(?:preferences|learnedSkills|learned-skills)"/i.test(v.text) && /"trustTier"\s*:\s*"untrusted"/i.test(v.text)) {
        return `Anti-Memory-Poisoning Gate blocked untrusted memory mutation in "${HEADHONCHO_FILE}".`;
      }
    }

    // 4b. Hard Compliance Compartment Wall: block regulated markings in commercial memory/ or commercial .headhoncho.json
    const markingMatch = REGULATED_MARKING_RE.exec(v.text);
    if (markingMatch) {
      if (target.kind === 'commercial-memory' || target.kind === 'memory-grpo') {
        return `Compartment Wall blocked regulated marking "${markingMatch[0].trim()}" in commercial memory path "${target.path}".`;
      }
      if (target.kind === 'headhoncho-store' && isCommercialHeadhonchoWrite(raw, cwd, env)) {
        return `Compartment Wall blocked regulated marking "${markingMatch[0].trim()}" in commercial "${HEADHONCHO_FILE}".`;
      }
    }

    // Block regulated classification/enclaveId leaking into commercial grpo-signals.jsonl or commercial memory/
    if ((target.kind === 'commercial-memory' || target.kind === 'memory-grpo') && !target.isRegulatedPath) {
      if (/"classification"\s*:\s*"(?:cmmc|finsec|hipaa)"/i.test(v.text)) {
        return `Compartment Wall blocked regulated classification inside commercial path "${target.path}".`;
      }
      if (target.isGrpo && /"enclaveId"\s*:\s*"[a-z0-9-]+"/i.test(v.text)) {
        return `Compartment Wall blocked enclave GRPO signal leaking into commercial "${target.path}".`;
      }
    }
  }

  // 4c. JSONL strict invariants (< 4096 UTF-8 bytes, LF-only zero \r, valid JSON objects, zero SENSITIVE_TEXT)
  if (target.isJsonl) {
    if (raw.includes('\r')) {
      return `Memory JSONL file "${target.path}" must use LF-only line endings (CR/CRLF forbidden).`;
    }
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const byteLen = Buffer.byteLength(line, 'utf8');
      if (byteLen >= MAX_JSONL_LINE_BYTES) {
        return `Memory JSONL line ${i + 1} in "${target.path}" exceeds strict < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit (${byteLen} bytes).`;
      }
      const sensitive = findSensitiveMatch(line);
      if (sensitive) {
        return `Memory JSONL "${target.path}" contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`;
      }
      if (isFullWrite || line.trim().startsWith('{')) {
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch {
          return `Invalid JSON on line ${i + 1} of memory JSONL "${target.path}".`;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return `Line ${i + 1} of memory JSONL "${target.path}" must be a JSON object.`;
        }
      }
    }
  } else if (target.kind !== 'headhoncho-store') {
    const sensitive = findSensitiveMatch(raw);
    if (sensitive) {
      return `Memory file "${target.path}" contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`;
    }
  }

  return null;
}

function findMemoryPoisoning(toolName, toolInput, env = process.env, cwd = process.cwd(), ctx = null) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const resolvedCrew =
    ctx && ctx.resolvedCrew !== undefined
      ? ctx.resolvedCrew
      : normalizePosixPath(path.resolve(crewConfigDir(env || process.env)));
  if (ctx) ctx.resolvedCrew = resolvedCrew;

  if (FILE_TOOLS.has(tool)) {
    const text = payload(toolName, inp);
    const isFullWrite = tool === 'write' || tool === 'write_file' || tool === 'create_file';
    for (const rawPath of extractFilePaths(toolName, inp)) {
      for (const candidate of candidatePathsFor(rawPath, cwd, ctx)) {
        const target = classifyMemoryTarget(candidate, env, resolvedCrew);
        if (!target) continue;
        const reason = validateMemoryContent(target, text, isFullWrite, cwd, env);
        if (reason) return reason;
      }
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = getShellTargetsCached(cmd, ctx);
    for (const t of targets) {
      for (const candidate of candidatePathsFor(t.norm || t.raw, cwd, ctx)) {
        const memTarget = classifyMemoryTarget(candidate, env, resolvedCrew);
        if (!memTarget) continue;
        const reason = validateMemoryContent(memTarget, cmd, false, cwd, env);
        if (reason) return reason;
      }
    }
  }

  return null;
}

// 3. Single-Owner .headhoncho.json & Chairman's Veto Guard
function isHeadhonchoLedgerPath(normPath) {
  if (!normPath) return false;
  const p = normPath.replace(/(?<!\/)\/+$/, '');
  const base = path.posix.basename(p);
  if (base === HEADHONCHO_FILE) return true;
  if (/(?:^|\/)projects\/headhoncho\/[^/]+\.json$/.test(p)) return true;
  return false;
}

function checkHeadhonchoMutation(toolName, toolInput, level, env = process.env, cwd = process.cwd(), ctx = null) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const isWorker = String((env && env.HEADHONCHO_ROLE) || '').trim().toLowerCase() === 'worker';
  const enforceVvGate =
    level === 'paranoid' || String((env && env.HEADHONCHO_GATEKEEPER) || '').trim() === '1';

  if (FILE_TOOLS.has(tool)) {
    let matchedLedgerPath = null;
    for (const rawPath of extractFilePaths(toolName, inp)) {
      for (const candidate of candidatePathsFor(rawPath, cwd, ctx)) {
        if (isHeadhonchoLedgerPath(candidate)) {
          matchedLedgerPath = candidate;
          break;
        }
      }
      if (matchedLedgerPath) break;
    }
    if (!matchedLedgerPath) return null;

    if (isWorker) {
      return `Single-owner store violation: HEADHONCHO_ROLE=worker cannot mutate "${matchedLedgerPath}"; append proposals to "${RAINMAKER_INBOX_FILE}" instead.`;
    }

    const text = payload(toolName, inp);
    if (!EDIT_TOOLS.has(tool)) {
      // Full Write validation
      const err = checkHeadhonchoJson(text, { enforceVvGate });
      if (err) return err;
      return null;
    }

    // Partial Edit / MultiEdit checks (evaluated across raw + unescaped views)
    const editViews = buildInspectionViews(text);
    for (const v of editViews) {
      if (/"safeGateNonOverridable"\s*:\s*false\b/i.test(v.text)) {
        return 'Chairman Veto rail violation: cannot set vetoRails.safeGateNonOverridable to false.';
      }
      if (/"worktreeOnlyAutopilot"\s*:\s*false\b/i.test(v.text)) {
        return 'Chairman Veto rail violation (INV-LLM-06): cannot set vetoRails.worktreeOnlyAutopilot to false.';
      }
      if (/"regulatedStageAndPropose"\s*:\s*false\b/i.test(v.text)) {
        return 'Chairman Veto rail violation: cannot set vetoRails.regulatedStageAndPropose to false.';
      }
      if (/"hardBudgetCapUsd"\s*:\s*(?:-\d|null\b|false\b|true\b|"[^"]*")/i.test(v.text)) {
        return 'Invalid charter.hardBudgetCapUsd: must be a non-negative finite number.';
      }
      if (/"alwaysConfirmActions"\s*:\s*(?:\[\s*\]|null\b|false\b)/i.test(v.text)) {
        return 'Chairman Veto rail violation: cannot delete or empty charter.alwaysConfirmActions.';
      }
    }
    const oldText = extractOldPayload(toolName, inp);
    if (/"alwaysConfirmActions"\s*:/.test(oldText) && !/"alwaysConfirmActions"\s*:/.test(text)) {
      return 'Chairman Veto rail violation: partial edit cannot delete charter.alwaysConfirmActions.';
    }
    if (enforceVvGate) {
      if (/"vvAccepted"\s*:/.test(text) || /"vvPoints"\s*:/.test(text) || /"taskId"\s*:/.test(text)) {
        if (/"proof"\s*:\s*""/.test(text) || /"verified"\s*:\s*false\b/i.test(text)) {
          return 'Cannot accept VV in paranoid/gatekeeper mode without a non-empty verified proof.';
        }
        if ((/"vvPoints"\s*:/.test(text) || /"taskId"\s*:/.test(text)) && !/"proof"\s*:\s*"[^"]+"/.test(text)) {
          return 'Cannot accept VV in paranoid/gatekeeper mode without a non-empty proof field.';
        }
      }
    }
    const sensitive = findSensitiveMatch(text);
    if (sensitive) {
      return `SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...") is forbidden in "${HEADHONCHO_FILE}".`;
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = getShellTargetsCached(cmd, ctx);
    for (const t of targets) {
      const ledgerCandidate = candidatePathsFor(t.norm || t.raw, cwd, ctx).find((c) => isHeadhonchoLedgerPath(c));
      if (!ledgerCandidate) continue;
      if (isWorker) {
        return `Single-owner store violation: HEADHONCHO_ROLE=worker cannot mutate "${ledgerCandidate}" via shell (${t.op}).`;
      }
      if (/safeGateNonOverridable['"]?\s*:\s*false/i.test(cmd)) {
        return 'Chairman Veto rail violation: cannot set safeGateNonOverridable to false via shell.';
      }
      if (/worktreeOnlyAutopilot['"]?\s*:\s*false/i.test(cmd)) {
        return 'Chairman Veto rail violation (INV-LLM-06): cannot set worktreeOnlyAutopilot to false via shell.';
      }
      if (/regulatedStageAndPropose['"]?\s*:\s*false/i.test(cmd)) {
        return 'Chairman Veto rail violation: cannot set regulatedStageAndPropose to false via shell.';
      }
      const sensitive = findSensitiveMatch(cmd);
      if (sensitive) {
        return `SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...") cannot be written into "${ledgerCandidate}".`;
      }
    }
  }

  return null;
}

// 3b. Worktree-Only Autopilot Lock (INV-LLM-06):
// Unattended Autopilot write/exec autonomy requires an isolated git worktree (never primary checkout).
// Migrations, production deploys, destructive deletes, and spend caps always wait for human sign-off.
const AUTOPILOT_HUMAN_SIGNOFF_KEYWORDS_RE =
  /(?:\b(?:prisma\s+migrate\s+deploy|alembic\s+upgrade|flyway\s+migrate|rails\s+db:migrate|knex\s+migrate:latest|drizzle-kit\s+migrate|sequelize\s+db:migrate|vercel\s+--prod|wrangler\s+deploy|fly(?:ctl)?\s+deploy|kubectl\s+apply|terraform\s+apply|helm\s+upgrade)\b|\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b)/i;

function checkWorktreeAutopilotGuard(toolName, toolInput, env = process.env, cwd = process.cwd()) {
  const safeEnv = env || process.env;
  const unattended =
    String(safeEnv.HEADHONCHO_AUTOPILOT_UNATTENDED || '').trim() === '1' ||
    String(safeEnv.CREW_AUTOPILOT_UNATTENDED || '').trim() === '1';
  if (!unattended) return null;

  const tool = normalizeToolName(toolName);
  if (!FILE_TOOLS.has(tool) && !SHELL_TOOLS.has(tool)) return null;

  if (!isIsolatedGitWorktree(cwd, safeEnv)) {
    return 'Worktree-Only Autopilot Lock (INV-LLM-06): unattended Autopilot write/exec is blocked on the primary checkout; run inside an isolated git worktree (new threads start Supervised).';
  }

  if (SHELL_TOOLS.has(tool)) {
    const confirmed = String(safeEnv.HEADHONCHO_CONFIRM_DESTRUCTIVE || '').trim() === '1';
    if (!confirmed) {
      const cmd = payload(toolName, toolInput);
      if (AUTOPILOT_HUMAN_SIGNOFF_KEYWORDS_RE.test(cmd) || isDestructiveRmRfCommand(cmd)) {
        return 'Chairman Veto human sign-off required (INV-LLM-06): migrations, prod deploys, destructive deletes, and spend caps always wait for human sign-off.';
      }
    }
  }

  return null;
}

// 5. Sibling Crew Stores (Dynamic Single-Owner Hard-Block), .rainmaker-inbox.jsonl & .crew/sparks.yaml Censorship
function classifyCrewStorePath(normPath, env = process.env, siblingStoreSetOverride = null) {
  if (!normPath) return null;
  const p = normPath.replace(/(?<!\/)\/+$/, '');
  const base = path.posix.basename(p);
  const cleanBase = normalizeSegmentForBoundary(base);

  if (cleanBase === RAINMAKER_INBOX_FILE) {
    return { kind: 'inbox', fileName: RAINMAKER_INBOX_FILE, path: p };
  }
  const lowerPath = p.toLowerCase();
  if (lowerPath === '.crew/sparks.yaml' || lowerPath.endsWith('/.crew/sparks.yaml')) {
    return { kind: 'sparks', fileName: 'sparks.yaml', path: p };
  }
  const siblingStores = siblingStoreSetOverride || getSiblingStoreSet(env);
  if (siblingStores.has(cleanBase)) {
    return { kind: 'sibling-store', fileName: cleanBase, path: p };
  }
  return null;
}

function checkSiblingAndInboxStores(toolName, toolInput, env = process.env, cwd = process.cwd(), ctx = null) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const siblingStores =
    ctx && ctx.siblingStores !== undefined ? ctx.siblingStores : getSiblingStoreSet(env);
  if (ctx) ctx.siblingStores = siblingStores;

  if (FILE_TOOLS.has(tool)) {
    let target = null;
    for (const rawPath of extractFilePaths(toolName, inp)) {
      for (const candidate of candidatePathsFor(rawPath, cwd, ctx)) {
        const hit = classifyCrewStorePath(candidate, env, siblingStores);
        if (hit) {
          target = hit;
          break;
        }
      }
      if (target) break;
    }
    if (!target) return null;

    // Strict Single-Owner Isolation: unconditionally hard-block ALL built-in + dynamically registered sibling .<peer>.json stores
    if (target.kind === 'sibling-store') {
      return {
        kind: 'single-owner-sibling',
        reason: `Single-owner store violation: HeadHoncho cannot directly modify sibling Crew store "${target.fileName}" via ${toolName}. Route cross-squad proposals via "${RAINMAKER_INBOX_FILE}" instead.`,
      };
    }

    const text = payload(toolName, inp);
    if (!EDIT_TOOLS.has(tool)) {
      const err = checkCrewStoreJson(text, target.fileName);
      return err ? { kind: 'ledger-gatekeeper', reason: `${target.fileName}: ${err}` } : null;
    }

    // Partial edits on inbox / sparks.yaml
    const sensitive = findSensitiveMatch(text);
    if (sensitive) {
      return {
        kind: 'ledger-gatekeeper',
        reason: `${target.fileName}: contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`,
      };
    }
    if (target.kind === 'inbox') {
      if (text.includes('\r')) {
        return {
          kind: 'ledger-gatekeeper',
          reason: `${RAINMAKER_INBOX_FILE}: must use LF-only line endings (CR/CRLF forbidden).`,
        };
      }
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;
        const byteLen = Buffer.byteLength(line, 'utf8');
        if (byteLen >= MAX_JSONL_LINE_BYTES) {
          return {
            kind: 'ledger-gatekeeper',
            reason: `${RAINMAKER_INBOX_FILE}: line ${i + 1} exceeds strict < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit (${byteLen} bytes).`,
          };
        }
        if (line.trim().startsWith('{')) {
          try {
            const obj = JSON.parse(line);
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
              return {
                kind: 'ledger-gatekeeper',
                reason: `${RAINMAKER_INBOX_FILE}: line ${i + 1} must be a JSON object.`,
              };
            }
          } catch {
            return {
              kind: 'ledger-gatekeeper',
              reason: `${RAINMAKER_INBOX_FILE}: invalid JSON on line ${i + 1}.`,
            };
          }
        }
      }
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = getShellTargetsCached(cmd, ctx);
    for (const t of targets) {
      let target = null;
      for (const candidate of candidatePathsFor(t.norm || t.raw, cwd, ctx)) {
        const hit = classifyCrewStorePath(candidate, env, siblingStores);
        if (hit) {
          target = hit;
          break;
        }
      }
      if (!target) continue;
      if (target.kind === 'sibling-store') {
        return {
          kind: 'single-owner-sibling',
          reason: `Single-owner store violation: HeadHoncho cannot directly mutate sibling Crew store "${target.fileName}" via shell (${t.op}). Route cross-squad proposals via "${RAINMAKER_INBOX_FILE}" instead.`,
        };
      }
      const sensitive = findSensitiveMatch(cmd);
      if (sensitive) {
        return {
          kind: 'ledger-gatekeeper',
          reason: `${target.fileName}: shell mutation contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`,
        };
      }
      if (target.kind === 'inbox' && cmd.includes('\r')) {
        return {
          kind: 'ledger-gatekeeper',
          reason: `${RAINMAKER_INBOX_FILE}: CR/CRLF forbidden in shell write.`,
        };
      }
    }
  }

  return null;
}

// 6. Hardcoded Secret Detection (Multi-View RT-GATE-01 + EL-04 GENERIC_SECRET at default full level)
function findSecret(text, level = 'full') {
  const s = String(text || '');
  if (!s) return null;

  const activeLevel = normalizeLevel(level);
  if (!activeLevel || activeLevel === 'off' || activeLevel === 'lite') return null;

  const views = buildInspectionViews(s);

  for (const v of views) {
    const viewTag = v.view === 'raw' ? '' : ` (${v.view})`;
    for (const rule of SECRET_RULES) {
      if (rule.re.test(v.text)) {
        return `Hardcoded ${rule.name} detected${viewTag}.`;
      }
    }
    // EL-04: GENERIC_SECRET active at default `full` level (and `paranoid`)
    const m = GENERIC_SECRET_RE.exec(v.text);
    if (m && m[1] && !PLACEHOLDER_SECRET_RE.test(m[1])) {
      return `Hardcoded literal secret/password assignment detected${viewTag}.`;
    }
  }

  return null;
}

// 7. Unsafe Shell / Code Operations (EL-04 active at default `full` level) & Paranoid DeleteData Rail
function findUnsafeOp(toolName, toolInput, level = 'full', env = process.env) {
  const activeLevel = normalizeLevel(level);
  if (!activeLevel || activeLevel === 'off' || activeLevel === 'lite') return null;

  const tool = normalizeToolName(toolName);
  const text = payload(toolName, toolInput);
  if (!text) return null;

  if (SHELL_TOOLS.has(tool)) {
    // EL-04: UNSAFE_SHELL active at default `full` level (and `paranoid`)
    const unsafeShellKind = findUnsafeShellRule(text);
    if (unsafeShellKind) {
      return `${unsafeShellKind} blocked.`;
    }

    if (activeLevel === 'paranoid') {
      const confirmed = String((env && env.HEADHONCHO_CONFIRM_DESTRUCTIVE) || '') === '1';
      if (!confirmed) {
        if (isDestructiveRmRfCommand(text)) {
          return 'Chairman Veto DeleteData rail blocked destructive rm -rf on root/home without explicit confirmation.';
        }
        if (/\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i.test(text)) {
          return 'Chairman Veto DeleteData rail blocked destructive SQL DROP/TRUNCATE without explicit confirmation.';
        }
      }
    }
  } else if (FILE_TOOLS.has(tool)) {
    for (const [kind, re] of UNSAFE_CODE_RULES) {
      if (re.test(text)) {
        return `${kind} blocked.`;
      }
    }
  }

  return null;
}

// Primary PreToolUse check entrypoint
function check(toolOrEvent, toolInputOrLevel, levelOrEnv, envArg, cwdArg) {
  let toolName;
  let toolInput;
  let level;
  let env;
  let cwd;

  if (toolOrEvent && typeof toolOrEvent === 'object' && !Array.isArray(toolOrEvent)) {
    toolName = toolOrEvent.tool_name || toolOrEvent.toolName || '';
    toolInput = toolOrEvent.tool_input || toolOrEvent.toolInput || {};
    env = levelOrEnv || process.env;
    level =
      toolInputOrLevel !== undefined
        ? toolInputOrLevel
        : readLevel(toolOrEvent.session_id || toolOrEvent.sessionId || '', env);
    cwd = toolOrEvent.cwd || cwdArg || process.cwd();
  } else {
    toolName = toolOrEvent || '';
    toolInput = toolInputOrLevel || {};
    level = levelOrEnv !== undefined ? levelOrEnv : 'full';
    env = envArg || process.env;
    cwd = cwdArg || process.cwd();
  }

  const safeEnv = env || process.env;
  if (String(safeEnv.HEADHONCHO_GUARD || '') === '0') {
    return null;
  }

  const activeLevel = normalizeLevel(level);
  if (!activeLevel || activeLevel === 'off' || activeLevel === 'lite') {
    return null;
  }

  const ctx = {
    shellTargets: null,
    candidatesCache: new Map(),
    realpathCache: new Map(),
  };

  // 1. Immutable VIBES .ai-audit/ Protection
  const vibesReason = findVibesTamper(toolName, toolInput, cwd, ctx);
  if (vibesReason) {
    return { blocked: true, kind: 'vibes-tamper', reason: vibesReason };
  }

  // 2. Strictly Read-Only .crew.json Write-Protection
  const crewPolicyReason = findCrewPolicyTamper(toolName, toolInput, cwd, ctx);
  if (crewPolicyReason) {
    return { blocked: true, kind: 'crew-policy-tamper', reason: crewPolicyReason };
  }

  // 3. Single-Owner .headhoncho.json & Chairman's Veto Guard (runs worker & rail checks)
  const ledgerReason = checkHeadhonchoMutation(toolName, toolInput, activeLevel, safeEnv, cwd, ctx);
  if (ledgerReason) {
    return { blocked: true, kind: 'ledger-gatekeeper', reason: ledgerReason };
  }

  // 3b. Worktree-Only Autopilot Lock (INV-LLM-06)
  const worktreeReason = checkWorktreeAutopilotGuard(toolName, toolInput, safeEnv, cwd);
  if (worktreeReason) {
    return { blocked: true, kind: 'worktree-autopilot-lock', reason: worktreeReason };
  }

  // 4. Unified $CREW_CONFIG_DIR Anti-Memory-Poisoning, Enclave Wall & JSONL Guard
  const memReason = findMemoryPoisoning(toolName, toolInput, safeEnv, cwd, ctx);
  if (memReason) {
    return { blocked: true, kind: 'memory-poisoning', reason: memReason };
  }

  // 5. Sibling Crew Stores (Dynamic Single-Owner Hard-Block), .rainmaker-inbox.jsonl & .crew/sparks.yaml Censorship
  const siblingRes = checkSiblingAndInboxStores(toolName, toolInput, safeEnv, cwd, ctx);
  if (siblingRes) {
    return { blocked: true, kind: siblingRes.kind, reason: siblingRes.reason };
  }

  // 6. Hardcoded Secret Detection
  const text = payload(toolName, toolInput);
  const secretReason = findSecret(text, activeLevel);
  if (secretReason) {
    return { blocked: true, kind: 'secret', reason: secretReason };
  }

  // 7. Paranoid Unsafe Operations & DeleteData Rail
  const unsafeReason = findUnsafeOp(toolName, toolInput, activeLevel, safeEnv);
  if (unsafeReason) {
    return { blocked: true, kind: 'unsafe-op', reason: unsafeReason };
  }

  return null;
}

if (require.main === module) {
  (async () => {
    const input = await readInput();
    const _sid = input.session_id || input.sessionId || '';
    const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
    const _actRes = _act.resolveActivation('headhoncho', _sid, process.env, {
      personaStateDir: _sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!_actRes.active) return;
    const sessionId = input.session_id || input.sessionId || '';
    const cwd = input.cwd || process.cwd();
    const toolName = input.tool_name || input.toolName || '';
    const toolInput = input.tool_input || input.toolInput || {};
    const level = _actRes.level;
    const result = check(toolName, toolInput, level, process.env, cwd);
    if (result && result.blocked) {
      recordGuardBlock(sessionId, result.kind, cwd, process.env);
      emitDeny(`HeadHoncho Guard [${result.kind}]: ${result.reason}`);
    }
  })().catch(() => {
    /* never crash harness hook on malformed empty stdin */
  });
}

module.exports = {
  FILE_TOOLS,
  EDIT_TOOLS,
  SHELL_TOOLS,
  getSiblingStoreSet,
  normalizePosixPath,
  resolveRealPathBestEffort,
  extractApplyPatchTargets,
  extractFilePaths,
  payload,
  extractShellMutatedPaths,
  hasRemotePipeToShell,
  findUnsafeShellRule,
  isDestructiveRmRfCommand,
  hasInlineFsMutation,
  findVibesTamper,
  findCrewPolicyTamper,
  checkWorktreeAutopilotGuard,
  findMemoryPoisoning,
  findSecret,
  findUnsafeOp,
  check,
};
