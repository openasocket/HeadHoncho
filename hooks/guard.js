'use strict';
// HeadHoncho PreToolUse Security, Chairman's Veto, .ai-audit/ VIBES, .crew.json,
// Sibling Crew Store, and Unified $CREW_CONFIG_DIR Anti-Memory-Poisoning Guard (`hooks/guard.js`).
// Zero external dependencies, fail-closed security semantics, Node >= 18.

const path = require('path');
const {
  normalizeLevel,
  crewConfigDir,
  readLevel,
  recordGuardBlock,
  readInput,
  emitDeny,
} = require('./lib');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  RAINMAKER_INBOX_FILE,
  MAX_JSONL_LINE_BYTES,
  CREW_PEER_FILES,
  findSensitiveMatch,
  checkHeadhonchoJson,
  checkCrewStoreJson,
  readLedger,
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
]);

const EDIT_TOOLS = new Set([
  'edit',
  'multiedit',
  'multi_edit',
  'notebookedit',
  'notebook_edit',
  'edit_file',
]);

const SHELL_TOOLS = new Set(['bash', 'shell', 'run_command', 'terminal']);

const SIBLING_STORE_SET = new Set(Object.values(CREW_PEER_FILES));

const VIBES_PROTECTED_SUBPATHS = [
  'manifest.json',
  'annotations.jsonl',
  '.session_state.json',
  'blobs',
  'attestations',
  'incidents',
  'evidence',
  'wal',
];

const SECRET_RULES = [
  { name: 'private key', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/ },
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Stripe live key', re: /\b(?:sk|rk|pk)_live_[0-9A-Za-z]{20,}\b/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Anthropic/OpenAI API key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{20,}\b/ },
];

const PARANOID_GENERIC_SECRET_RE =
  /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|db[_-]?password|database[_-]?password|password)\s*[:=]\s*["']([A-Za-z0-9/+_=-]{16,})["']/i;

const PLACEHOLDER_SECRET_RE =
  /(?:example|placeholder|dummy|changeme|your[_-]|xxxx|test[_-]|fake[_-]|sample|redacted|<[^>]+>|\*{4,})/i;

function normalizeToolName(toolName) {
  return String(toolName || '').trim().toLowerCase();
}

function normalizePosixPath(rawPath) {
  let s = String(rawPath || '').trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  s = s.replace(/\\/g, '/');
  return path.posix.normalize(s);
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

function payload(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (tool === 'write' || tool === 'write_file') {
    return typeof inp.content === 'string'
      ? inp.content
      : typeof inp.Content === 'string'
        ? inp.Content
        : '';
  }
  if (tool === 'edit' || tool === 'edit_file') {
    return String(inp.new_string ?? inp.newString ?? inp.replacement ?? inp.Replacement ?? '');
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
  if (tool === 'edit' || tool === 'edit_file') {
    return String(inp.old_string ?? inp.oldString ?? inp.target ?? inp.Target ?? '');
  }
  if (tool === 'multiedit' || tool === 'multi_edit') {
    if (!Array.isArray(inp.edits)) return '';
    return inp.edits
      .map((e) => (e && typeof e === 'object' ? String(e.old_string ?? e.oldString ?? e.target ?? '') : ''))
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
  const raw = String(command || '');
  if (!raw.trim()) return targets;

  // 1. Capture redirection targets across the whole command (e.g. >file, >> file, 1>file, >|file, &>file)
  const redirRe = /(?:^|[^<])(?:\d+|&)?(?:>>?|>\||<>)\s*("[^"]+"|'[^']+'|[^\s;&|]+)/g;
  let m;
  while ((m = redirRe.exec(raw)) !== null) {
    const t = m[1];
    if (t && !t.startsWith('&')) {
      targets.push({ op: 'redirect', raw: t, norm: normalizePosixPath(t) });
    }
  }

  // 2. Inspect each command segment
  const segments = splitShellSegments(raw);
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

    const pushArgPath = (op, p) => {
      if (!p || p === '-' || p === '--') return;
      targets.push({ op, raw: p, norm: normalizePosixPath(p) });
    };

    if (cmd === 'rm' || cmd === 'unlink' || cmd === 'shred' || cmd === 'rmdir' || cmd === 'touch' || cmd === 'chmod' || cmd === 'chown') {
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
    } else if (cmd === 'cp' || cmd === 'install') {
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
          pushArgPath(cmd, path.posix.join(normalizePosixPath(targetDir), path.posix.basename(normalizePosixPath(src))));
        }
      } else if (pos.length >= 2) {
        const dest = pos[pos.length - 1];
        pushArgPath(cmd, dest);
        // If copying into a directory like .ai-audit/, check dest + basename(src)
        for (let i = 0; i < pos.length - 1; i++) {
          pushArgPath(cmd, path.posix.join(normalizePosixPath(dest), path.posix.basename(normalizePosixPath(pos[i]))));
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
      const mutatesFs =
        /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|unlink|unlinkSync|rmSync|rmdirSync|renameSync|truncateSync|copyFileSync|createWriteStream|os\.remove|os\.unlink|shutil\.rmtree|Path\([^)]+\)\.write_|open\([^)]*['"][wax+])/i.test(
          seg
        );
      if (mutatesFs) {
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

// 1. Immutable VIBES .ai-audit/ Protection
function isVibesProtectedPath(normPath) {
  if (!normPath) return false;
  const p = normPath.replace(/\/+$/, '');
  if (p === '.ai-audit' || p.endsWith('/.ai-audit')) return true;

  const marker = '/.ai-audit/';
  let sub = null;
  if (p.startsWith('.ai-audit/')) {
    sub = p.slice('.ai-audit/'.length);
  } else {
    const idx = p.indexOf(marker);
    if (idx >= 0) sub = p.slice(idx + marker.length);
  }
  if (!sub) return false;

  const firstSeg = sub.split('/')[0];
  if (VIBES_PROTECTED_SUBPATHS.includes(firstSeg)) return true;
  if (firstSeg === 'audit.db' || firstSeg.startsWith('audit.db')) return true;
  if (firstSeg.startsWith('.pending')) return true;
  return false;
}

function findVibesTamper(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    const norm = normalizePosixPath(extractFilePath(inp));
    if (isVibesProtectedPath(norm)) {
      return `Immutable VIBES audit path "${norm}" is strictly read-only and cannot be modified via ${toolName}.`;
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = extractShellMutatedPaths(cmd);
    for (const t of targets) {
      if (isVibesProtectedPath(t.norm)) {
        return `Immutable VIBES audit path "${t.norm}" cannot be mutated via shell (${t.op}).`;
      }
    }
  }

  return null;
}

// 2. Strictly Read-Only .crew.json Write-Protection
function isCrewPolicyPath(normPath) {
  if (!normPath) return false;
  const p = normPath.replace(/\/+$/, '');
  return p === CREW_POLICY_FILE || p.endsWith(`/${CREW_POLICY_FILE}`);
}

function findCrewPolicyTamper(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    const norm = normalizePosixPath(extractFilePath(inp));
    if (isCrewPolicyPath(norm)) {
      return `Crew executive policy "${CREW_POLICY_FILE}" is strictly read-only for every persona agent (blocked ${toolName} on "${norm}").`;
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = extractShellMutatedPaths(cmd);
    for (const t of targets) {
      if (isCrewPolicyPath(t.norm)) {
        return `Crew executive policy "${CREW_POLICY_FILE}" is strictly read-only and cannot be mutated via shell (${t.op} on "${t.norm}").`;
      }
    }
  }

  return null;
}

// 4. Unified $CREW_CONFIG_DIR Memory Anti-Poisoning, Enclave Wall & JSONL Guard
function classifyMemoryTarget(normPath, env = process.env) {
  if (!normPath) return null;
  const p = normPath.replace(/\/+$/, '');
  const base = path.posix.basename(p);

  if (base === HEADHONCHO_FILE) {
    return { kind: 'headhoncho-store', isRegulatedPath: false, isJsonl: false, isProtectedBucket: false, path: p };
  }

  const resolvedCrew = normalizePosixPath(path.resolve(crewConfigDir(env || process.env)));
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

  // 4a. Anti-Memory-Poisoning Gate: block untrusted tags/tiers entering preferences, learned-skills, or .headhoncho.json
  const untrustedMatch = UNTRUSTED_PAYLOAD_RE.exec(raw);
  if (target.isProtectedBucket) {
    if (untrustedMatch) {
      return `Anti-Memory-Poisoning Gate blocked untrusted marker ${untrustedMatch[0]} targeting "${target.path}".`;
    }
    if (/"trustTier"\s*:\s*"untrusted"/i.test(raw) || /^trustTier\s*:\s*["']?untrusted["']?\s*$/im.test(raw)) {
      return `Anti-Memory-Poisoning Gate blocked trustTier "untrusted" targeting "${target.path}".`;
    }
  } else if (target.kind === 'headhoncho-store') {
    if (untrustedMatch) {
      return `Anti-Memory-Poisoning Gate blocked untrusted marker ${untrustedMatch[0]} targeting "${HEADHONCHO_FILE}".`;
    }
    if (/"(?:preferences|learnedSkills|learned-skills)"/i.test(raw) && /"trustTier"\s*:\s*"untrusted"/i.test(raw)) {
      return `Anti-Memory-Poisoning Gate blocked untrusted memory mutation in "${HEADHONCHO_FILE}".`;
    }
  }

  // 4b. Hard Compliance Compartment Wall: block regulated markings in commercial memory/ or commercial .headhoncho.json
  const markingMatch = REGULATED_MARKING_RE.exec(raw);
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
    if (/"classification"\s*:\s*"(?:cmmc|finsec|hipaa)"/i.test(raw)) {
      return `Compartment Wall blocked regulated classification inside commercial path "${target.path}".`;
    }
    if (target.isGrpo && /"enclaveId"\s*:\s*"[a-z0-9-]+"/i.test(raw)) {
      return `Compartment Wall blocked enclave GRPO signal leaking into commercial "${target.path}".`;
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

function findMemoryPoisoning(toolName, toolInput, env = process.env, cwd = process.cwd()) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    const norm = normalizePosixPath(extractFilePath(inp));
    const target = classifyMemoryTarget(norm, env);
    if (!target) return null;
    const text = payload(toolName, inp);
    const isFullWrite = tool === 'write' || tool === 'write_file';
    return validateMemoryContent(target, text, isFullWrite, cwd, env);
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = extractShellMutatedPaths(cmd);
    for (const t of targets) {
      const memTarget = classifyMemoryTarget(t.norm, env);
      if (!memTarget) continue;
      const reason = validateMemoryContent(memTarget, cmd, false, cwd, env);
      if (reason) return reason;
    }
  }

  return null;
}

// 3. Single-Owner .headhoncho.json & Chairman's Veto Guard
function isHeadhonchoLedgerPath(normPath) {
  if (!normPath) return false;
  const p = normPath.replace(/\/+$/, '');
  const base = path.posix.basename(p);
  if (base === HEADHONCHO_FILE) return true;
  if (/(?:^|\/)projects\/headhoncho\/[^/]+\.json$/.test(p)) return true;
  return false;
}

function checkHeadhonchoMutation(toolName, toolInput, level, env = process.env) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const isWorker = String((env && env.HEADHONCHO_ROLE) || '').trim().toLowerCase() === 'worker';
  const enforceVvGate =
    level === 'paranoid' || String((env && env.HEADHONCHO_GATEKEEPER) || '').trim() === '1';

  if (FILE_TOOLS.has(tool)) {
    const norm = normalizePosixPath(extractFilePath(inp));
    if (!isHeadhonchoLedgerPath(norm)) return null;

    if (isWorker) {
      return `Single-owner store violation: HEADHONCHO_ROLE=worker cannot mutate "${norm}"; append proposals to "${RAINMAKER_INBOX_FILE}" instead.`;
    }

    const text = payload(toolName, inp);
    if (!EDIT_TOOLS.has(tool)) {
      // Full Write validation
      const err = checkHeadhonchoJson(text, { enforceVvGate });
      if (err) return err;
      return null;
    }

    // Partial Edit / MultiEdit checks
    if (/"safeGateNonOverridable"\s*:\s*false\b/i.test(text)) {
      return 'Chairman Veto rail violation: cannot set vetoRails.safeGateNonOverridable to false.';
    }
    if (/"regulatedStageAndPropose"\s*:\s*false\b/i.test(text)) {
      return 'Chairman Veto rail violation: cannot set vetoRails.regulatedStageAndPropose to false.';
    }
    if (/"hardBudgetCapUsd"\s*:\s*(?:-\d|null\b|false\b|true\b|"[^"]*")/i.test(text)) {
      return 'Invalid charter.hardBudgetCapUsd: must be a non-negative finite number.';
    }
    if (/"alwaysConfirmActions"\s*:\s*(?:\[\s*\]|null\b|false\b)/i.test(text)) {
      return 'Chairman Veto rail violation: cannot delete or empty charter.alwaysConfirmActions.';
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
    const targets = extractShellMutatedPaths(cmd);
    for (const t of targets) {
      if (!isHeadhonchoLedgerPath(t.norm)) continue;
      if (isWorker) {
        return `Single-owner store violation: HEADHONCHO_ROLE=worker cannot mutate "${t.norm}" via shell (${t.op}).`;
      }
      if (/safeGateNonOverridable['"]?\s*:\s*false/i.test(cmd)) {
        return 'Chairman Veto rail violation: cannot set safeGateNonOverridable to false via shell.';
      }
      if (/regulatedStageAndPropose['"]?\s*:\s*false/i.test(cmd)) {
        return 'Chairman Veto rail violation: cannot set regulatedStageAndPropose to false via shell.';
      }
      const sensitive = findSensitiveMatch(cmd);
      if (sensitive) {
        return `SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...") cannot be written into "${t.norm}".`;
      }
    }
  }

  return null;
}

// 5. Sibling Crew Stores, .rainmaker-inbox.jsonl & .crew/sparks.yaml Censorship
function classifyCrewStorePath(normPath) {
  if (!normPath) return null;
  const p = normPath.replace(/\/+$/, '');
  const base = path.posix.basename(p);

  if (base === RAINMAKER_INBOX_FILE) {
    return { kind: 'inbox', fileName: base, path: p };
  }
  if (p === '.crew/sparks.yaml' || p.endsWith('/.crew/sparks.yaml')) {
    return { kind: 'sparks', fileName: 'sparks.yaml', path: p };
  }
  if (SIBLING_STORE_SET.has(base)) {
    return { kind: 'sibling-store', fileName: base, path: p };
  }
  return null;
}

function checkSiblingAndInboxStores(toolName, toolInput) {
  const tool = normalizeToolName(toolName);
  const inp = toolInput && typeof toolInput === 'object' ? toolInput : {};

  if (FILE_TOOLS.has(tool)) {
    const norm = normalizePosixPath(extractFilePath(inp));
    const target = classifyCrewStorePath(norm);
    if (!target) return null;

    const text = payload(toolName, inp);
    if (!EDIT_TOOLS.has(tool)) {
      const err = checkCrewStoreJson(text, target.fileName);
      return err ? `${target.fileName}: ${err}` : null;
    }

    // Partial edits on inbox / sibling stores / sparks.yaml
    const sensitive = findSensitiveMatch(text);
    if (sensitive) {
      return `${target.fileName}: contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`;
    }
    if (target.kind === 'inbox') {
      if (text.includes('\r')) {
        return `${RAINMAKER_INBOX_FILE}: must use LF-only line endings (CR/CRLF forbidden).`;
      }
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;
        const byteLen = Buffer.byteLength(line, 'utf8');
        if (byteLen >= MAX_JSONL_LINE_BYTES) {
          return `${RAINMAKER_INBOX_FILE}: line ${i + 1} exceeds strict < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit (${byteLen} bytes).`;
        }
        if (line.trim().startsWith('{')) {
          try {
            const obj = JSON.parse(line);
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
              return `${RAINMAKER_INBOX_FILE}: line ${i + 1} must be a JSON object.`;
            }
          } catch {
            return `${RAINMAKER_INBOX_FILE}: invalid JSON on line ${i + 1}.`;
          }
        }
      }
    }
    return null;
  }

  if (SHELL_TOOLS.has(tool)) {
    const cmd = payload(toolName, inp);
    const targets = extractShellMutatedPaths(cmd);
    for (const t of targets) {
      const target = classifyCrewStorePath(t.norm);
      if (!target) continue;
      const sensitive = findSensitiveMatch(cmd);
      if (sensitive) {
        return `${target.fileName}: shell mutation contains uncensored SENSITIVE_TEXT ("${sensitive.slice(0, 24)}...").`;
      }
      if (target.kind === 'inbox' && cmd.includes('\r')) {
        return `${RAINMAKER_INBOX_FILE}: CR/CRLF forbidden in shell write.`;
      }
    }
  }

  return null;
}

// 6. Hardcoded Secret Detection
function findSecret(text, level = 'full') {
  const s = String(text || '');
  if (!s) return null;

  for (const rule of SECRET_RULES) {
    if (rule.re.test(s)) {
      return `Hardcoded ${rule.name} detected.`;
    }
  }

  if (normalizeLevel(level) === 'paranoid') {
    const m = PARANOID_GENERIC_SECRET_RE.exec(s);
    if (m && m[1] && !PLACEHOLDER_SECRET_RE.test(m[1])) {
      return 'Hardcoded literal secret/password assignment detected (paranoid mode).';
    }
  }

  return null;
}

// 7. Paranoid Unsafe Operations & DeleteData Rail
function findUnsafeOp(toolName, toolInput, level = 'full', env = process.env) {
  if (normalizeLevel(level) !== 'paranoid') return null;

  const tool = normalizeToolName(toolName);
  const text = payload(toolName, toolInput);
  if (!text) return null;

  if (SHELL_TOOLS.has(tool)) {
    if (/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/i.test(text)) {
      return 'Unsafe remote script execution (curl|sh or wget|sh) blocked in paranoid mode.';
    }
    if (
      /\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0["']?/.test(text) ||
      /\bGIT_SSL_NO_VERIFY\s*=\s*["']?(?:1|true)["']?/i.test(text) ||
      /\bcurl\b[^\n]*(?:\s-k\b|\s--insecure\b)/.test(text) ||
      /\bwget\b[^\n]*\s--no-check-certificate\b/.test(text)
    ) {
      return 'Disabled TLS verification blocked in paranoid mode.';
    }
    if (/\bchmod\b[^\n]*\s0?777\b/.test(text)) {
      return 'World-writable permissions (chmod 777) blocked in paranoid mode.';
    }
    if (/\bgit\b[^\n]*\s--no-verify\b/.test(text)) {
      return 'Bypassing git hooks (--no-verify) blocked in paranoid mode.';
    }

    const confirmed = String((env && env.HEADHONCHO_CONFIRM_DESTRUCTIVE) || '') === '1';
    if (!confirmed) {
      if (
        /(?:^|[;&|]\s*)(?:sudo\s+)?rm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force|--force\s+--recursive)[^\n]*(?:\s+(?:\/(?:\*)?|~|"?\$HOME"?)(?:\s|$|[;&|])|--no-preserve-root)/i.test(
          text
        )
      ) {
        return 'Chairman Veto DeleteData rail blocked destructive rm -rf on root/home without explicit confirmation.';
      }
      if (/\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i.test(text)) {
        return 'Chairman Veto DeleteData rail blocked destructive SQL DROP/TRUNCATE without explicit confirmation.';
      }
    }
  } else if (FILE_TOOLS.has(tool)) {
    if (/\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0["']?/.test(text) || /\brejectUnauthorized\s*:\s*false\b/.test(text)) {
      return 'Disabled TLS certificate validation (rejectUnauthorized: false / NODE_TLS_REJECT_UNAUTHORIZED=0) blocked in paranoid mode.';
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

  // 1. Immutable VIBES .ai-audit/ Protection
  const vibesReason = findVibesTamper(toolName, toolInput);
  if (vibesReason) {
    return { blocked: true, kind: 'vibes-tamper', reason: vibesReason };
  }

  // 2. Strictly Read-Only .crew.json Write-Protection
  const crewPolicyReason = findCrewPolicyTamper(toolName, toolInput);
  if (crewPolicyReason) {
    return { blocked: true, kind: 'crew-policy-tamper', reason: crewPolicyReason };
  }

  // 3. Single-Owner .headhoncho.json & Chairman's Veto Guard (runs worker & rail checks)
  const ledgerReason = checkHeadhonchoMutation(toolName, toolInput, activeLevel, safeEnv);
  if (ledgerReason) {
    return { blocked: true, kind: 'ledger-gatekeeper', reason: ledgerReason };
  }

  // 4. Unified $CREW_CONFIG_DIR Anti-Memory-Poisoning, Enclave Wall & JSONL Guard
  const memReason = findMemoryPoisoning(toolName, toolInput, safeEnv, cwd);
  if (memReason) {
    return { blocked: true, kind: 'memory-poisoning', reason: memReason };
  }

  // 5. Sibling Crew Stores, .rainmaker-inbox.jsonl & .crew/sparks.yaml Censorship
  const siblingReason = checkSiblingAndInboxStores(toolName, toolInput);
  if (siblingReason) {
    return { blocked: true, kind: 'ledger-gatekeeper', reason: siblingReason };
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
    const sessionId = input.session_id || input.sessionId || '';
    const cwd = input.cwd || process.cwd();
    const toolName = input.tool_name || input.toolName || '';
    const toolInput = input.tool_input || input.toolInput || {};
    const level = readLevel(sessionId, process.env);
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
  normalizePosixPath,
  payload,
  extractShellMutatedPaths,
  findVibesTamper,
  findCrewPolicyTamper,
  findMemoryPoisoning,
  findSecret,
  findUnsafeOp,
  check,
};
