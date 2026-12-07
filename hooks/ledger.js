'use strict';
// Single-owner Governance Ledger (.headhoncho.json), 12-Peer Arbitration Engine,
// Chairman's Veto Validator, Lock-Free .rainmaker-inbox.jsonl Writer, Crew Spark (✦)
// Reader, and 60-Second Delta-Only Board Brief Engine.
// Zero external dependencies, zero network calls.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const {
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  isPlainObject,
} = require('../lib/fs-safe');
const {
  DEFAULT_PERSONA,
  DEFAULT_MODE,
  normalizePersona,
  personaLabel,
  normalizeMode,
  normalizePosture,
  postureForMode,
  modeLabel,
  crewConfigDir,
  atomicWriteFile,
  readGuardStats,
  estimateTokens,
  truncateToTokenBudget,
  CREW_PIPELINE_ORDER,
} = require('./lib');

const HEADHONCHO_FILE = '.headhoncho.json';
const CREW_POLICY_FILE = '.crew.json';
const RAINMAKER_INBOX_FILE = '.rainmaker-inbox.jsonl';
const DECISIONS_LOG_FILE = 'DECISIONS.md';
const MAX_JSONL_LINE_BYTES = 4096;
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;

const SPARK_FILES = Object.freeze(['.crew/sparks.yaml', '.maestro/cue.yaml']);

const COMPARTMENTS = Object.freeze(['commercial', 'cmmc', 'finsec', 'hipaa']);
const REGULATED_COMPARTMENTS = new Set(['cmmc', 'finsec', 'hipaa']);

const SAFE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const CREW_PEER_FILES = Object.freeze({
  rainmaker: '.rainmaker.json',
  propellerhead: '.propellerhead.json',
  neckbeard: '.neckbeard.json',
  hipster: '.hipster.json',
  edgelord: '.edgelord.json',
  infrasmith: '.infrasmith.json',
  storyteller: '.storyteller.json',
  cloutchaser: '.cloutchaser.json',
  userchamp: '.userchamp.json',
  redline: '.redline.json',
  measureup: '.measureup.json',
  dealmaker: '.dealmaker.json',
});

// Deterministic tie-breaking metadata across all 12 sibling personas:
// Safe/Security/Compliance > Root-Cause Invariant > Verified User Pain/UX/Margin > Scope/Growth Velocity
const PEER_DOMAINS = Object.freeze({
  neckbeard: Object.freeze({
    squad: 'build',
    tier: 'safe-security-compliance',
    priority: 100,
    gateField: 'safeGate',
    label: 'NeckBeard(Larry)',
  }),
  edgelord: Object.freeze({
    squad: 'build',
    tier: 'safe-security-compliance',
    priority: 100,
    gateField: 'openBreaches',
    label: 'EdgeLord(Ronnie)',
  }),
  redline: Object.freeze({
    squad: 'ops',
    tier: 'safe-security-compliance',
    priority: 95,
    gateField: 'policyStatus',
    label: 'RedLine(Jules)',
  }),
  infrasmith: Object.freeze({
    squad: 'ops',
    tier: 'safe-security-compliance',
    priority: 90,
    gateField: 'rollbackReady',
    label: 'InfraSmith(Zack)',
  }),
  propellerhead: Object.freeze({
    squad: 'build',
    tier: 'root-cause-invariant',
    priority: 80,
    gateField: 'invariants',
    label: 'PropellerHead(Danny)',
  }),
  userchamp: Object.freeze({
    squad: 'ops',
    tier: 'verified-user-ux-margin',
    priority: 65,
    gateField: 'reproVerified',
    label: 'UserChamp(Ray)',
  }),
  hipster: Object.freeze({
    squad: 'build',
    tier: 'verified-user-ux-margin',
    priority: 60,
    gateField: 'glassStatus',
    label: 'Hipster(Sammy)',
  }),
  measureup: Object.freeze({
    squad: 'growth',
    tier: 'verified-user-ux-margin',
    priority: 55,
    gateField: 'marginStatus',
    label: 'MeasureUp(Dave)',
  }),
  rainmaker: Object.freeze({
    squad: 'build',
    tier: 'scope-growth-velocity',
    priority: 40,
    gateField: 'budgetCapUsd',
    label: 'RainMaker(Val)',
  }),
  storyteller: Object.freeze({
    squad: 'growth',
    tier: 'scope-growth-velocity',
    priority: 30,
    gateField: 'attributionWired',
    label: 'StoryTeller(Nate)',
  }),
  cloutchaser: Object.freeze({
    squad: 'growth',
    tier: 'scope-growth-velocity',
    priority: 25,
    gateField: 'safeToPublish',
    label: 'CloutChaser(Vic)',
  }),
  dealmaker: Object.freeze({
    squad: 'growth',
    tier: 'scope-growth-velocity',
    priority: 20,
    gateField: 'pipelineTruth',
    label: 'DealMaker(Quinn)',
  }),
});

const MAX_DIGEST_TOKENS = 800;
const CONTEXT_BUDGET = Math.min(3200, Number(process.env.HEADHONCHO_CONTEXT_CHARS || 1400));

// Censorship regex covering URLs, IPv4, IPv6, emails, internal hostnames,
// absolute local home/system paths, and common API tokens / private keys.
const SENSITIVE_TEXT = /(?:https?:\/\/\S+|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<![A-Za-z0-9:_-])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){2,7}:|:(?::[0-9a-f]{1,4}){1,7}|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?::[0-9a-f]{1,4}){1,6})(?![A-Za-z0-9:_-])|(?<![A-Za-z0-9_.+-])[\w.+-]+@[\w-]+\.[\w.-]+\b|(?<![A-Za-z0-9_-])[\w-]+\.(?:internal|corp|local|lan|intranet|home\.arpa|amazonaws\.com|rds\.amazonaws\.com|svc\.cluster\.local)\b|(?<![A-Za-z0-9_.-])(?:\/(?:Users|home|private|var\/folders|tmp|Volumes|etc|root)\/\S+|~\/[^\s"'<>]+)|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>]+|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|rk_live_[0-9A-Za-z]{20,}|pk_live_[0-9A-Za-z]{20,})\b|-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----)/gi;

const SENSITIVE_SECRET_RE =
  /(?:-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|rk_live_[0-9A-Za-z]{20,}|pk_live_[0-9A-Za-z]{20,})\b)/;

// Multi-view RT-GATE-01 de-obfuscation constants (bounded CPU & memory, zero ReDoS).
const MAX_DECODE_DEPTH = 3;
const MAX_BASE64_CANDIDATES = 128;
const MAX_BASE64_DECODED_BYTES = 4096;

const INVISIBLE_CHAR_RE =
  /[\u0000\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

const BASE64_SPAN_RE = /[A-Za-z0-9+/_-]{12,}={0,2}/g;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

const DEFAULT_CHARTER = Object.freeze({
  mission: 'Ship verified high-leverage outcomes with zero security regressions and crisp Board accountability',
  guardrails: Object.freeze([
    'Preserve SafeGateNonOverridable across all squads',
    'Enforce Worktree-Only Autopilot (INV-LLM-06) — never run unattended Autopilot on main checkout',
    'Require live-glass and hostile verification before accepting VV',
  ]),
  hardBudgetCapUsd: 50,
  alwaysConfirmActions: Object.freeze([
    'database-migration',
    'production-deploy',
    'public-publish',
    'delete-data',
    'legal-commitment',
  ]),
  delegations: Object.freeze([]),
});

const DEFAULT_VETO_RAILS = Object.freeze({
  safeGateNonOverridable: true,
  worktreeOnlyAutopilot: true,
  requireVerifiedVvProof: true,
  blockUnconfirmedIrreversible: true,
  regulatedStageAndPropose: true,
});

const PUSHBACK_SEVERITIES = new Set(['critical', 'strategic', 'hard-block']);

function stripInvisibleChars(input) {
  return String(input || '').replace(INVISIBLE_CHAR_RE, '');
}

function normalizeUnicode(input) {
  return stripInvisibleChars(input)
    .normalize('NFKC')
    .replace(/[\u2215\u2044\u29F8\uFF0F]/g, '/')
    .replace(/[\u29F5\u29F9\uFE68\uFF3C]/g, '\\')
    .replace(/[\u2024\u3002\uFF0E\uFF61]/g, '.')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-');
}

function parseHexRange(str, start, len) {
  if (start + len > str.length) return -1;
  let val = 0;
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(start + i);
    let nib = -1;
    if (code >= 48 && code <= 57) nib = code - 48;
    else if (code >= 97 && code <= 102) nib = code - 87;
    else if (code >= 65 && code <= 70) nib = code - 55;
    else return -1;
    val = (val << 4) | nib;
  }
  return val;
}

function collapseDoubleEscapedHexPrefixes(input) {
  const s = String(input || '');
  if (!s.includes('\\\\')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\' && i + 2 < s.length && s[i + 1] === '\\') {
      const third = s[i + 2];
      if (
        ((third === 'u' || third === 'U') && parseHexRange(s, i + 3, 4) >= 0) ||
        ((third === 'x' || third === 'X') && parseHexRange(s, i + 3, 2) >= 0)
      ) {
        out += '\\';
        i += 2;
        continue;
      }
    }
    out += s[i];
    i += 1;
  }
  return out;
}

function decodeEscapesOnce(input, decodeControlAndSlashes) {
  const s = String(input || '');
  if (!s.includes('\\')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if ((next === 'u' || next === 'U') && i + 6 <= s.length) {
        const hi = parseHexRange(s, i + 2, 4);
        if (hi >= 0) {
          if (
            hi >= 0xd800 &&
            hi <= 0xdbff &&
            i + 12 <= s.length &&
            s[i + 6] === '\\' &&
            (s[i + 7] === 'u' || s[i + 7] === 'U')
          ) {
            const lo = parseHexRange(s, i + 8, 4);
            if (lo >= 0xdc00 && lo <= 0xdfff) {
              const cp = 0x10000 + (((hi - 0xd800) << 10) | (lo - 0xdc00));
              out += String.fromCodePoint(cp);
              i += 12;
              continue;
            }
          }
          out += String.fromCharCode(hi);
          i += 6;
          continue;
        }
      }
      if ((next === 'x' || next === 'X') && i + 4 <= s.length) {
        const byteVal = parseHexRange(s, i + 2, 2);
        if (byteVal >= 0) {
          out += String.fromCharCode(byteVal);
          i += 4;
          continue;
        }
      }
      if (next === '/') {
        out += '/';
        i += 2;
        continue;
      }
      if (decodeControlAndSlashes) {
        if (next === '\\') {
          out += '\\';
          i += 2;
          continue;
        }
        if (next === '"') {
          out += '"';
          i += 2;
          continue;
        }
        if (next === 'n') {
          out += '\n';
          i += 2;
          continue;
        }
        if (next === 'r') {
          out += '\r';
          i += 2;
          continue;
        }
        if (next === 't') {
          out += '\t';
          i += 2;
          continue;
        }
      }
    }
    out += s[i];
    i += 1;
  }
  return out;
}

function decodeJsonEscapes(input) {
  let current = stripInvisibleChars(input);
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass++) {
    const next = stripInvisibleChars(decodeEscapesOnce(current, true));
    if (next === current) break;
    current = next;
  }
  return current;
}

function decodePathUnicodeEscapes(input) {
  let current = stripInvisibleChars(input);
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass++) {
    const pre = collapseDoubleEscapedHexPrefixes(current);
    const next = stripInvisibleChars(decodeEscapesOnce(pre, false));
    if (next === current) break;
    current = next;
  }
  return current;
}

function decodeUrlPercentOnce(input) {
  const s = String(input || '');
  if (!s.includes('%')) return { text: s, changed: false };
  const rawBytes = Buffer.from(s, 'utf8');
  const out = [];
  let changed = false;
  let i = 0;
  while (i < rawBytes.length) {
    if (rawBytes[i] === 0x25 && i + 2 < rawBytes.length) {
      const hexStr = String.fromCharCode(rawBytes[i + 1], rawBytes[i + 2]);
      const val = parseHexRange(hexStr, 0, 2);
      if (val >= 0) {
        out.push(val);
        changed = true;
        i += 3;
        continue;
      }
    }
    out.push(rawBytes[i]);
    i += 1;
  }
  if (!changed) return { text: s, changed: false };
  return { text: Buffer.from(out).toString('utf8'), changed: true };
}

function decodeUrlPercent(input) {
  let current = String(input || '');
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass++) {
    const { text, changed } = decodeUrlPercentOnce(current);
    if (!changed || text === current) break;
    current = text;
  }
  return current;
}

function decodeBase64Bytes(token) {
  const trimmed = String(token || '').trim();
  if (trimmed.length < 12) return null;

  const hasStd = trimmed.includes('+') || trimmed.includes('/');
  const hasUrl = trimmed.includes('-') || trimmed.includes('_');
  if (hasStd && hasUrl) return null;

  const unpadded = trimmed.replace(/(?<!=)=+$/, '');
  const padCount = trimmed.length - unpadded.length;
  if (padCount > 2 || unpadded.includes('=')) return null;
  if (padCount > 0 && trimmed.length % 4 !== 0) return null;
  if (unpadded.length % 4 === 1) return null;

  const estimated = Math.floor((unpadded.length * 3) / 4);
  if (estimated === 0 || estimated > MAX_BASE64_DECODED_BYTES) return null;

  const stdUnpadded = hasUrl ? unpadded.replace(/-/g, '+').replace(/_/g, '/') : unpadded;
  if (!/^[A-Za-z0-9+/]+$/.test(stdUnpadded)) return null;

  const mod = stdUnpadded.length % 4;
  const padded = mod === 0 ? stdUnpadded : stdUnpadded + '='.repeat(4 - mod);
  const buf = Buffer.from(padded, 'base64');
  if (buf.length === 0 || buf.length > MAX_BASE64_DECODED_BYTES) return null;
  return buf;
}

function decodeBase64Text(token) {
  const raw = decodeBase64Bytes(token);
  if (!raw) return null;
  let text;
  try {
    text = UTF8_FATAL_DECODER.decode(raw);
  } catch {
    return null;
  }
  let total = 0;
  let printable = 0;
  let cleaned = '';
  for (const ch of text) {
    total += 1;
    const cp = ch.codePointAt(0);
    if (ch === '\t' || ch === '\n' || ch === '\r' || (cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp <= 0x9f))) {
      printable += 1;
      cleaned += ch;
    } else if (cp === 0) {
      cleaned += ch;
    } else {
      cleaned += ' ';
    }
  }
  if (total < 7 || printable * 100 < total * 85) return null;
  return cleaned;
}

function collectBase64Subtokens(span) {
  const out = [span];
  const seen = new Set(out);
  if (!/[_\-/+]/.test(span)) return out;
  const add = (tok) => {
    if (tok.length >= 12 && !seen.has(tok) && out.length < MAX_BASE64_CANDIDATES) {
      seen.add(tok);
      out.push(tok);
    }
  };
  for (const delim of ['_', '-', '/']) {
    if (out.length >= MAX_BASE64_CANDIDATES) break;
    const pos = span.indexOf(delim);
    if (pos >= 0) {
      add(span.slice(pos + 1));
    }
    for (const part of span.split(delim)) {
      if (out.length >= MAX_BASE64_CANDIDATES) break;
      add(part);
    }
  }
  return out;
}

function isPureBase64Line(line) {
  const t = String(line || '').trim();
  if (t.length < 8) return false;
  const unpadded = t.replace(/(?<!=)=+$/, '');
  const pad = t.length - unpadded.length;
  if (pad > 2 || !unpadded) return false;
  return /^[A-Za-z0-9+/_-]+$/.test(unpadded);
}

function extractMultilineBase64Blocks(input) {
  const s = String(input || '');
  if (!s.includes('\n')) return [];
  const blocks = [];
  let current = '';
  let runLines = 0;
  const maxChars = MAX_BASE64_DECODED_BYTES * 2;
  for (const line of s.split('\n')) {
    const trimmed = line.trim();
    if (isPureBase64Line(trimmed) && current.length + trimmed.length <= maxChars) {
      current += trimmed;
      runLines += 1;
    } else {
      if (runLines >= 2 && current.length >= 12) blocks.push(current);
      current = '';
      runLines = 0;
    }
  }
  if (runLines >= 2 && current.length >= 12) blocks.push(current);
  return blocks;
}

function extractBase64DecodedViews(input) {
  const s = String(input || '');
  const decodedViews = [];
  const seenTokens = new Set();
  const seenDecoded = new Set();

  const tryCandidate = (cand) => {
    const decoded = decodeBase64Text(cand);
    if (!decoded) return;
    const norm = normalizeUnicode(decodeUrlPercent(decodeJsonEscapes(decoded)));
    if (!norm || seenDecoded.has(norm)) return;
    seenDecoded.add(norm);
    decodedViews.push(norm);

    // One nested Base64 layer (e.g., double-encoded PAT or path)
    if (decodedViews.length < MAX_BASE64_CANDIDATES) {
      BASE64_SPAN_RE.lastIndex = 0;
      let nm;
      while ((nm = BASE64_SPAN_RE.exec(norm)) !== null) {
        let added = false;
        for (const sub of collectBase64Subtokens(nm[0])) {
          const nested = decodeBase64Text(sub);
          if (!nested) continue;
          const nestedNorm = normalizeUnicode(decodeUrlPercent(decodeJsonEscapes(nested)));
          if (nestedNorm && !seenDecoded.has(nestedNorm)) {
            seenDecoded.add(nestedNorm);
            decodedViews.push(nestedNorm);
            added = true;
            break;
          }
        }
        if (added || decodedViews.length >= MAX_BASE64_CANDIDATES) break;
      }
      BASE64_SPAN_RE.lastIndex = 0;
    }
  };

  BASE64_SPAN_RE.lastIndex = 0;
  let m;
  while ((m = BASE64_SPAN_RE.exec(s)) !== null) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    for (const cand of collectBase64Subtokens(m[0])) {
      if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
      if (seenTokens.has(cand)) continue;
      seenTokens.add(cand);
      tryCandidate(cand);
    }
  }
  BASE64_SPAN_RE.lastIndex = 0;

  for (const block of extractMultilineBase64Blocks(s)) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    if (seenTokens.has(block)) continue;
    seenTokens.add(block);
    tryCandidate(block);
  }

  return decodedViews;
}

function buildInspectionViews(text) {
  const raw = String(text || '');
  if (!raw) return [];
  const views = [];
  const seen = new Set();
  const pushView = (view, value) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    views.push({ view, text: value });
  };

  pushView('raw', raw);

  const normalized = normalizeUnicode(raw);
  pushView('normalized', normalized);

  const pathUnescaped = normalizeUnicode(decodePathUnicodeEscapes(raw));
  pushView('json_unescaped', pathUnescaped);

  const jsonUnescaped = normalizeUnicode(decodeJsonEscapes(raw));
  pushView('json_unescaped', jsonUnescaped);

  if (jsonUnescaped.includes('%') || raw.includes('%')) {
    const urlDecoded = normalizeUnicode(decodeUrlPercent(jsonUnescaped));
    pushView('url_decoded', urlDecoded);
  }

  // Extract Base64 views from both raw and JSON-unescaped text
  for (const b64View of extractBase64DecodedViews(raw)) {
    pushView('base64_decoded', b64View);
  }
  if (jsonUnescaped !== raw) {
    for (const b64View of extractBase64DecodedViews(jsonUnescaped)) {
      pushView('base64_decoded', b64View);
    }
  }

  return views;
}

function findSensitiveMatch(text) {
  const views = buildInspectionViews(text);
  for (const v of views) {
    SENSITIVE_TEXT.lastIndex = 0;
    const match = SENSITIVE_TEXT.exec(v.text);
    SENSITIVE_TEXT.lastIndex = 0;
    if (match) {
      const hit = match[0];
      if (SENSITIVE_SECRET_RE.test(hit)) {
        return `[redacted-secret:${v.view}]`;
      }
      return v.view === 'raw' ? hit : `[${v.view}] ${hit}`;
    }
  }
  return null;
}

function sanitizeText(text, maxLen = 200) {
  if (typeof text !== 'string') return '';
  SENSITIVE_TEXT.lastIndex = 0;
  let cleaned = stripInvisibleChars(text)
    .replace(SENSITIVE_TEXT, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  SENSITIVE_TEXT.lastIndex = 0;

  // Multi-view RT-GATE-01 pass: redact obfuscated escape/URL/Base64 tokens if any remain sensitive
  if (findSensitiveMatch(cleaned)) {
    cleaned = cleaned
      .split(/\s+/)
      .map((tok) => (findSensitiveMatch(tok) ? '[redacted]' : tok))
      .join(' ');
  }
  if (findSensitiveMatch(cleaned)) {
    cleaned = '[redacted]';
  }
  return cleaned.slice(0, maxLen);
}

function sanitizeStringList(list, maxItems = 24, maxLen = 180) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const clean = sanitizeText(String(item || ''), maxLen);
    if (clean && !out.includes(clean) && out.length < maxItems) out.push(clean);
  }
  return out;
}

function sanitizeSlug(raw, fallback = null) {
  if (typeof raw !== 'string') return fallback;
  return SAFE_SLUG_RE.test(raw) ? raw : fallback;
}

function normalizeActionName(raw) {
  return sanitizeText(normalizeUnicode(String(raw || '')), 64)
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

function sanitizeIso(raw) {
  if (typeof raw === 'string' && raw.trim()) {
    const d = new Date(raw.trim());
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function sanitizeDelegations(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (out.length >= 24) break;
    if (typeof item === 'string') {
      const action = normalizeActionName(item);
      if (action && !out.includes(action)) out.push(action);
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const action = normalizeActionName(item.action || item.name || '');
      if (!action) continue;
      const entry = {
        action,
        scope: sanitizeText(String(item.scope || 'charter'), 80) || 'charter',
        grantedBy: sanitizeText(String(item.grantedBy || 'chairman'), 48) || 'chairman',
        revoked: item.revoked === true,
      };
      if (item.expiresAtIso) {
        entry.expiresAtIso = sanitizeIso(item.expiresAtIso);
      }
      out.push(entry);
    }
  }
  return out;
}

function sanitizeCharter(charter = {}) {
  const src = charter && typeof charter === 'object' && !Array.isArray(charter) ? charter : {};
  const mission =
    sanitizeText(String(src.mission !== undefined ? src.mission : DEFAULT_CHARTER.mission), 240) ||
    DEFAULT_CHARTER.mission;
  const guardrails =
    src.guardrails !== undefined
      ? sanitizeStringList(src.guardrails, 16, 180)
      : [...DEFAULT_CHARTER.guardrails];

  let hardBudgetCapUsd = DEFAULT_CHARTER.hardBudgetCapUsd;
  if (src.hardBudgetCapUsd !== undefined) {
    const num = Number(src.hardBudgetCapUsd);
    if (Number.isFinite(num) && num >= 0) {
      hardBudgetCapUsd = +num.toFixed(2);
    }
  }

  const rawActions =
    src.alwaysConfirmActions !== undefined
      ? src.alwaysConfirmActions
      : DEFAULT_CHARTER.alwaysConfirmActions;
  const alwaysConfirmActions = [];
  if (Array.isArray(rawActions)) {
    for (const act of rawActions) {
      const norm = normalizeActionName(act);
      if (norm && !alwaysConfirmActions.includes(norm) && alwaysConfirmActions.length < 24) {
        alwaysConfirmActions.push(norm);
      }
    }
  }

  const delegations = sanitizeDelegations(src.delegations);

  return {
    mission,
    guardrails,
    hardBudgetCapUsd,
    alwaysConfirmActions,
    delegations,
  };
}

function sanitizeDecision(dec = {}, index = 0) {
  const src = dec && typeof dec === 'object' && !Array.isArray(dec) ? dec : {};
  const mode = normalizeMode(src.mode || src.posture) || DEFAULT_MODE;
  const posture = normalizePosture(src.posture) || postureForMode(mode);
  const rawDelta = Number(src.budgetDeltaUsd);
  const budgetDeltaUsd = Number.isFinite(rawDelta) ? +rawDelta.toFixed(2) : 0;
  const rawVv = Number(src.vvAccepted);
  const vvAccepted = Number.isFinite(rawVv) && rawVv >= 0 ? +rawVv.toFixed(2) : 0;
  const nextOwner = Array.isArray(src.nextOwner)
    ? sanitizeText(src.nextOwner.map((o) => String(o || '').trim()).filter(Boolean).join(','), 120)
    : sanitizeText(String(src.nextOwner || ''), 120);

  return {
    id: sanitizeText(String(src.id || `HH-${String(index + 1).padStart(2, '0')}`), 32),
    timestampIso: sanitizeIso(src.timestampIso),
    mode,
    posture,
    topic: sanitizeText(String(src.topic || src.conflict || ''), 180),
    decision: sanitizeText(String(src.decision || src.recommendation || ''), 240),
    dissentNoted: sanitizeText(String(src.dissentNoted || ''), 200),
    budgetDeltaUsd,
    vvAccepted,
    nextOwner,
    charterAligned: src.charterAligned !== false,
    vetoCheck: src.vetoCheck === 'blocked' ? 'blocked' : 'pass',
    proof: sanitizeText(String(src.proof || ''), 200),
  };
}

function sanitizeVvRecord(rec = {}, index = 0) {
  const src = rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : {};
  const rawPts = Number(src.vvPoints !== undefined ? src.vvPoints : src.points);
  const vvPoints = Number.isFinite(rawPts) && rawPts >= 0 ? +rawPts.toFixed(2) : 0;
  return {
    taskId: sanitizeText(
      String(src.taskId || src.id || `VV-${String(index + 1).padStart(2, '0')}`),
      48
    ),
    vvPoints,
    acceptedBy: sanitizeText(String(src.acceptedBy || 'acting-ceo'), 32) || 'acting-ceo',
    timestampIso: sanitizeIso(src.timestampIso),
    proof: sanitizeText(String(src.proof || ''), 240),
    verified: src.verified !== false,
  };
}

function sanitizeBriefSnapshot(snap = {}, index = 0) {
  const src = snap && typeof snap === 'object' && !Array.isArray(snap) ? snap : {};
  return {
    id: sanitizeText(String(src.id || `BRIEF-${String(index + 1).padStart(2, '0')}`), 32),
    timestampIso: sanitizeIso(src.timestampIso),
    digestHash: sanitizeText(String(src.digestHash || ''), 64),
    summary: sanitizeText(String(src.summary || ''), 240),
  };
}

function sanitizeLedger(cfg = {}) {
  const src = cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : {};
  const persona = normalizePersona(src.persona) || DEFAULT_PERSONA;
  const mode = normalizeMode(src.mode || src.posture) || DEFAULT_MODE;
  const posture = postureForMode(mode);

  const rawTeam = typeof src.teamSlug === 'string' ? src.teamSlug.trim().toLowerCase() : 'default';
  const teamSlug = sanitizeSlug(rawTeam, 'default');

  const rawComp = String(src.compartment || 'commercial').trim().toLowerCase();
  const compartment = COMPARTMENTS.includes(rawComp) ? rawComp : 'commercial';

  const rawEnclave =
    typeof src.enclaveId === 'string' && src.enclaveId.trim()
      ? src.enclaveId.trim().toLowerCase()
      : null;
  const enclaveId = rawEnclave ? sanitizeSlug(rawEnclave, null) : null;

  const charter = sanitizeCharter(src.charter);
  const rawVeto = src.vetoRails && typeof src.vetoRails === 'object' ? src.vetoRails : {};
  // Non-overridable Chairman's Veto locks are ALWAYS preserved as true.
  const vetoRails = {
    safeGateNonOverridable: true,
    worktreeOnlyAutopilot: true,
    requireVerifiedVvProof: rawVeto.requireVerifiedVvProof !== false,
    blockUnconfirmedIrreversible: rawVeto.blockUnconfirmedIrreversible !== false,
    regulatedStageAndPropose: true,
  };

  const decisions = Array.isArray(src.decisions)
    ? src.decisions
        .filter((d) => d && typeof d === 'object' && !Array.isArray(d))
        .slice(-50)
        .map((d, idx) => sanitizeDecision(d, idx))
    : [];

  const vvAccepted = Array.isArray(src.vvAccepted)
    ? src.vvAccepted
        .filter((v) => v && typeof v === 'object' && !Array.isArray(v))
        .slice(-100)
        .map((v, idx) => sanitizeVvRecord(v, idx))
    : [];

  const briefSnapshots = Array.isArray(src.briefSnapshots)
    ? src.briefSnapshots
        .filter((s) => s && typeof s === 'object' && !Array.isArray(s))
        .slice(-30)
        .map((s, idx) => sanitizeBriefSnapshot(s, idx))
    : [];

  const rawMemCfg =
    src.memoryConfig && typeof src.memoryConfig === 'object' ? src.memoryConfig : {};
  const maxDigestTokens = Math.min(
    MAX_DIGEST_TOKENS,
    Math.max(100, Number(rawMemCfg.maxDigestTokens) || MAX_DIGEST_TOKENS)
  );
  const maxInjectionTokens = Math.min(
    2500,
    Math.max(200, Number(rawMemCfg.maxInjectionTokens) || 2500)
  );

  const sanitized = {
    shared: src.shared !== false,
    persona,
    mode,
    posture,
    teamSlug,
    enclaveId,
    compartment,
    charter,
    vetoRails,
    decisions,
    vvAccepted,
    briefSnapshots,
    memoryConfig: {
      maxDigestTokens,
      maxInjectionTokens,
    },
  };

  if (src.modeOverride === true) {
    sanitized.modeOverride = true;
  }

  return sanitized;
}

function checkHeadhonchoJson(rawText, options = {}) {
  const s = String(rawText || '').trim();
  if (!s) return 'empty .headhoncho.json file';

  const sensitive = findSensitiveMatch(s);
  if (sensitive) {
    return `sensitive value, URL, internal hostname, IP, email, or absolute local path ("${sensitive.slice(0, 24)}...") in .headhoncho.json`;
  }

  let parsed;
  try {
    parsed = JSON.parse(s);
  } catch {
    return 'invalid JSON in .headhoncho.json';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return '.headhoncho.json root must be a JSON object';
  }

  if (parsed.vetoRails && typeof parsed.vetoRails === 'object') {
    if (parsed.vetoRails.safeGateNonOverridable === false) {
      return 'Chairman Veto rail violation: vetoRails.safeGateNonOverridable cannot be set to false';
    }
    if (parsed.vetoRails.worktreeOnlyAutopilot === false) {
      return 'Chairman Veto rail violation (INV-LLM-06): vetoRails.worktreeOnlyAutopilot cannot be set to false';
    }
    if (parsed.vetoRails.regulatedStageAndPropose === false) {
      return 'Chairman Veto rail violation: vetoRails.regulatedStageAndPropose cannot be set to false';
    }
  }

  if (parsed.charter && typeof parsed.charter === 'object') {
    if (parsed.charter.hardBudgetCapUsd !== undefined) {
      const cap = parsed.charter.hardBudgetCapUsd;
      if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) {
        return 'invalid charter.hardBudgetCapUsd: must be a non-negative finite number';
      }
    }
  }

  if (parsed.compartment !== undefined) {
    const comp = String(parsed.compartment || '').trim().toLowerCase();
    if (!COMPARTMENTS.includes(comp)) {
      return `invalid compartment "${parsed.compartment}" in .headhoncho.json`;
    }
  }

  if (parsed.teamSlug !== undefined && parsed.teamSlug !== null) {
    if (!sanitizeSlug(String(parsed.teamSlug), null)) {
      return `invalid teamSlug "${parsed.teamSlug}" in .headhoncho.json`;
    }
  }

  if (parsed.enclaveId !== undefined && parsed.enclaveId !== null) {
    if (!sanitizeSlug(String(parsed.enclaveId), null)) {
      return `invalid enclaveId "${parsed.enclaveId}" in .headhoncho.json`;
    }
  }

  if (options.enforceVvGate && Array.isArray(parsed.vvAccepted)) {
    for (const rec of parsed.vvAccepted) {
      if (!rec || typeof rec !== 'object') {
        return 'invalid vvAccepted entry in .headhoncho.json';
      }
      const proof = String(rec.proof || '').trim();
      if (!proof || rec.verified === false) {
        return `cannot accept VV for "${rec.taskId || 'unknown'}" without a non-empty verified proof`;
      }
    }
  }

  return null;
}

function checkCrewStoreJson(rawText, fileName = '', options = {}) {
  const base = path.basename(String(fileName || ''));
  if (base === HEADHONCHO_FILE) {
    return checkHeadhonchoJson(rawText, options);
  }

  const raw = String(rawText || '');
  if (!raw.trim()) return 'empty crew store file';

  const sensitive = findSensitiveMatch(raw);
  if (sensitive) {
    return `contains a URL, internal hostname, IP address, email, secret, or absolute local path ("${sensitive.slice(0, 24)}...")`;
  }

  if (base.endsWith('.jsonl')) {
    if (raw.includes('\r')) {
      return `JSONL store "${base}" must use LF-only line endings (CR/CRLF forbidden)`;
    }
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const byteLen = Buffer.byteLength(line, 'utf8');
      if (byteLen >= MAX_JSONL_LINE_BYTES) {
        return `JSONL line ${i + 1} in "${base}" exceeds strict < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit (${byteLen} bytes)`;
      }
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        return `invalid JSONL on line ${i + 1} of "${base}"`;
      }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return `line ${i + 1} of "${base}" must be a JSON object`;
      }
    }
    return null;
  }

  if (base.endsWith('.yaml') || base.endsWith('.yml')) {
    if (raw.includes('\0')) {
      return `YAML file "${base}" contains NUL byte`;
    }
    const nonCommentLines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (
      nonCommentLines.length === 0 ||
      !nonCommentLines.some((l) => /^[\w.-]+\s*:/.test(l) || /^-\s+/.test(l))
    ) {
      return `invalid YAML structure in "${base}"`;
    }
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return `invalid JSON in "${base || 'crew store'}"`;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `root of "${base || 'crew store'}" must be a JSON object`;
  }
  return null;
}

function localLedgerFile(root = process.cwd(), env = process.env) {
  const resolved = path.resolve(root || process.cwd());
  const key = createHash('sha256').update(resolved).digest('hex').slice(0, 16);
  const name = path.basename(resolved).replace(/[^\w.-]/g, '_') || 'project';
  return path.join(crewConfigDir(env), 'projects', 'headhoncho', `${name}-${key}.json`);
}

function sharedLedgerFile(root = process.cwd()) {
  return path.join(root || process.cwd(), HEADHONCHO_FILE);
}

function setGitExclude(root, excluded) {
  try {
    const excludeFile = path.join(root, '.git', 'info', 'exclude');
    if (!fs.existsSync(path.dirname(excludeFile))) return;
    let current = '';
    try {
      current = readRegularFileBounded(excludeFile, MAX_CONFIG_BYTES, '.git/info/exclude');
    } catch {
      /* empty */
    }
    const lines = current
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((l) => l.trim() !== HEADHONCHO_FILE);
    if (excluded) lines.push(HEADHONCHO_FILE);
    writeAtomicNoFollow(
      excludeFile,
      lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n',
      '.git/info/exclude',
      0o644
    );
  } catch {
    /* best-effort */
  }
}

function readLedger(root = process.cwd(), env = process.env) {
  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);
  try {
    if (fs.existsSync(localFile)) {
      const parsed = JSON.parse(
        readRegularFileBounded(localFile, MAX_STORE_BYTES, 'local headhoncho ledger')
      );
      if (isPlainObject(parsed)) {
        const localCfg = sanitizeLedger(parsed);
        if (localCfg.shared === false) return localCfg;
      }
    }
  } catch {
    /* fall through */
  }
  try {
    if (fs.existsSync(sharedFile)) {
      const parsed = JSON.parse(
        readRegularFileBounded(sharedFile, MAX_STORE_BYTES, '.headhoncho.json')
      );
      if (isPlainObject(parsed)) {
        return sanitizeLedger(parsed);
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

function writeLedger(root = process.cwd(), patch = {}, env = process.env) {
  const existing = readLedger(root, env) || sanitizeLedger({});
  const p = patch && typeof patch === 'object' ? patch : {};

  const mergedCharter =
    p.charter && typeof p.charter === 'object'
      ? { ...existing.charter, ...p.charter }
      : existing.charter;

  const mergedVeto =
    p.vetoRails && typeof p.vetoRails === 'object'
      ? { ...existing.vetoRails, ...p.vetoRails }
      : existing.vetoRails;

  const mergedMemoryConfig =
    p.memoryConfig && typeof p.memoryConfig === 'object'
      ? { ...existing.memoryConfig, ...p.memoryConfig }
      : existing.memoryConfig;

  const nextMode =
    p.mode !== undefined || p.posture !== undefined
      ? normalizeMode(p.mode !== undefined ? p.mode : p.posture) || existing.mode
      : existing.mode;

  const merged = sanitizeLedger({
    shared: p.shared !== undefined ? p.shared : existing.shared,
    persona: p.persona !== undefined ? p.persona : existing.persona,
    mode: nextMode,
    posture: postureForMode(nextMode),
    modeOverride: p.modeOverride !== undefined ? p.modeOverride : existing.modeOverride,
    teamSlug: p.teamSlug !== undefined ? p.teamSlug : existing.teamSlug,
    enclaveId: p.enclaveId !== undefined ? p.enclaveId : existing.enclaveId,
    compartment: p.compartment !== undefined ? p.compartment : existing.compartment,
    charter: mergedCharter,
    vetoRails: mergedVeto,
    decisions: p.decisions !== undefined ? p.decisions : existing.decisions,
    vvAccepted: p.vvAccepted !== undefined ? p.vvAccepted : existing.vvAccepted,
    briefSnapshots: p.briefSnapshots !== undefined ? p.briefSnapshots : existing.briefSnapshots,
    memoryConfig: mergedMemoryConfig,
  });

  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);
  const serialized = JSON.stringify(merged, null, 2) + '\n';

  if (merged.shared === false) {
    atomicWriteFile(localFile, serialized, 0o600);
    try {
      if (fs.existsSync(sharedFile)) fs.unlinkSync(sharedFile);
    } catch {
      /* ignore */
    }
    try {
      execFileSync('git', ['rm', '--cached', '-f', HEADHONCHO_FILE], {
        cwd: root,
        stdio: 'ignore',
        timeout: 1500,
      });
    } catch {
      /* not tracked or not a git repo */
    }
    setGitExclude(root, true);
  } else {
    setGitExclude(root, false);
    atomicWriteFile(sharedFile, serialized, 0o644);
    try {
      if (fs.existsSync(localFile)) fs.unlinkSync(localFile);
    } catch {
      /* ignore */
    }
  }

  return merged;
}

// Strictly read-only .crew.json policy reader.
function readCrewPolicy(root = process.cwd()) {
  const fp = path.join(root || process.cwd(), CREW_POLICY_FILE);
  if (!fs.existsSync(fp)) return null;
  try {
    const raw = JSON.parse(readRegularFileBounded(fp, MAX_CONFIG_BYTES, '.crew.json'));
    if (!isPlainObject(raw)) return null;

    const escalationThreshold = raw.escalationThreshold
      ? sanitizeText(String(raw.escalationThreshold), 48).toLowerCase()
      : null;

    let missionBudgetCapUsd = null;
    if (raw.missionBudgetCapUsd !== undefined && raw.missionBudgetCapUsd !== null) {
      const cap = Number(raw.missionBudgetCapUsd);
      if (Number.isFinite(cap) && cap >= 0) {
        missionBudgetCapUsd = +cap.toFixed(2);
      }
    }

    const alwaysConfirmActions = [];
    if (Array.isArray(raw.alwaysConfirmActions)) {
      for (const act of raw.alwaysConfirmActions) {
        const norm = normalizeActionName(act);
        if (norm && !alwaysConfirmActions.includes(norm) && alwaysConfirmActions.length < 32) {
          alwaysConfirmActions.push(norm);
        }
      }
    }

    const customGuardrailRules = sanitizeStringList(raw.customGuardrailRules, 32, 180);
    const teamSlug =
      typeof raw.teamSlug === 'string'
        ? sanitizeSlug(raw.teamSlug.trim().toLowerCase(), null)
        : null;
    const enclaveId =
      typeof raw.enclaveId === 'string'
        ? sanitizeSlug(raw.enclaveId.trim().toLowerCase(), null)
        : null;
    const rawComp = String(raw.compartment || '').trim().toLowerCase();
    const compartment = COMPARTMENTS.includes(rawComp) ? rawComp : null;

    return {
      escalationThreshold,
      missionBudgetCapUsd,
      alwaysConfirmActions,
      customGuardrailRules,
      teamSlug,
      enclaveId,
      compartment,
    };
  } catch {
    return null;
  }
}

// Reads Crew Spark (✦) config from .crew/sparks.yaml (primary) or .maestro/cue.yaml (optional read-fallback).
function readSparkConfig(root = process.cwd()) {
  const baseRoot = root || process.cwd();
  for (let i = 0; i < SPARK_FILES.length; i++) {
    const rel = SPARK_FILES[i];
    const fp = path.join(baseRoot, rel);
    if (!fs.existsSync(fp)) continue;
    try {
      const raw = readRegularFileBounded(fp, MAX_CONFIG_BYTES, rel);
      const names = [];
      for (const rawLine of raw.replace(/\r\n/g, '\n').split('\n')) {
        const line = rawLine.replace(/#.*$/, '').trim();
        if (!line) continue;
        const m = /^(?:-\s+)?name\s*:\s*["']?([^"'\n]+?)["']?\s*$/.exec(line);
        if (m) {
          const clean = sanitizeText(m[1], 80);
          if (clean && !names.includes(clean)) names.push(clean);
        }
      }
      return {
        found: true,
        source: rel,
        isFallback: i > 0,
        sparkCount: names.length,
        names,
      };
    } catch {
      return {
        found: true,
        source: rel,
        isFallback: i > 0,
        sparkCount: 0,
        names: [],
      };
    }
  }

  return {
    found: false,
    source: null,
    isFallback: false,
    sparkCount: 0,
    names: [],
  };
}

function readInbox(root = process.cwd()) {
  const fp = path.join(root || process.cwd(), RAINMAKER_INBOX_FILE);
  if (!fs.existsSync(fp)) return [];
  const items = [];
  try {
    const raw = readRegularFileBounded(fp, MAX_STORE_BYTES, '.rainmaker-inbox.jsonl');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(t);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          items.push(parsed);
        }
      } catch {
        /* skip malformed line */
      }
    }
  } catch {
    /* ignore */
  }
  return items;
}

// Lock-free POSIX O_APPEND writer to .rainmaker-inbox.jsonl strictly < 4096 UTF-8 bytes and LF-only.
function appendInboxProposal(root = process.cwd(), proposal = {}) {
  const p = proposal && typeof proposal === 'object' ? proposal : {};
  let summary = sanitizeText(String(p.summary || p.title || ''), 600);
  if (!summary) return null;

  const from = sanitizeText(String(p.from || 'headhoncho').toLowerCase(), 32) || 'headhoncho';
  const record = {
    id: sanitizeText(String(p.id || `hh-${Date.now().toString(36)}`), 32),
    timestampIso: sanitizeIso(p.timestampIso),
    from,
    persona: sanitizeText(String(p.persona || 'Mandate Mike'), 32),
    kind: sanitizeText(String(p.kind || 'governance-escalation'), 40),
    boundary: sanitizeText(String(p.boundary || ''), 120),
    ePatch: sanitizeText(String(p.ePatch || '15m (10 LOC)'), 48),
    summary,
    status: sanitizeText(String(p.status || 'pending'), 24) || 'pending',
  };

  if (p.userImpact !== undefined && Number.isFinite(Number(p.userImpact))) {
    record.userImpact = Number(p.userImpact);
  }
  if (p.urgency !== undefined && Number.isFinite(Number(p.urgency))) {
    record.urgency = Number(p.urgency);
  }
  if (p.newBridges !== undefined && Number.isFinite(Number(p.newBridges))) {
    record.newBridges = Number(p.newBridges);
  }
  if (p.isSafeGateFailure !== undefined) {
    record.isSafeGateFailure = Boolean(p.isSafeGateFailure);
  }

  let serialized = JSON.stringify(record).replace(/\r/g, '') + '\n';
  while (Buffer.byteLength(serialized, 'utf8') >= MAX_JSONL_LINE_BYTES && record.summary.length > 16) {
    record.summary = record.summary.slice(0, Math.max(16, Math.floor(record.summary.length * 0.75)));
    serialized = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }
  while (Buffer.byteLength(serialized, 'utf8') >= MAX_JSONL_LINE_BYTES && record.boundary.length > 0) {
    record.boundary = record.boundary.slice(0, Math.floor(record.boundary.length * 0.5));
    serialized = JSON.stringify(record).replace(/\r/g, '') + '\n';
  }
  if (Buffer.byteLength(serialized, 'utf8') >= MAX_JSONL_LINE_BYTES) {
    throw new Error(`Proposal record exceeds strict < ${MAX_JSONL_LINE_BYTES}-byte JSONL limit`);
  }

  const fp = path.join(root || process.cwd(), RAINMAKER_INBOX_FILE);
  appendFileNoFollow(fp, serialized, '.rainmaker-inbox.jsonl', 0o644);
  return record;
}

function resolveOperatingMode(ledger = null, crewPolicy = null) {
  const hasExplicitOverride = Boolean(ledger && ledger.modeOverride === true);
  const ledgerMode = ledger ? normalizeMode(ledger.mode || ledger.posture) : null;
  const crewMode =
    crewPolicy && crewPolicy.escalationThreshold
      ? normalizeMode(crewPolicy.escalationThreshold)
      : null;

  let mode = DEFAULT_MODE;
  let source = 'default';

  if (hasExplicitOverride && ledgerMode) {
    mode = ledgerMode;
    source = 'explicit';
  } else if (crewMode) {
    mode = crewMode;
    source = 'crew-policy';
  } else if (ledgerMode) {
    mode = ledgerMode;
    source = 'ledger';
  }

  const posture = postureForMode(mode);
  return {
    mode,
    posture,
    label: modeLabel(mode),
    source,
  };
}

function transitionMode(root = process.cwd(), targetModeOrPosture, env = process.env) {
  const mode = normalizeMode(targetModeOrPosture);
  if (!mode) {
    throw new Error(
      `Invalid mode or posture "${targetModeOrPosture}". Expected autopilot|acting-ceo or hands-on|chief-of-staff.`
    );
  }
  const posture = postureForMode(mode);
  const ledger = writeLedger(
    root,
    {
      mode,
      posture,
      modeOverride: true,
    },
    env
  );
  return {
    mode: ledger.mode,
    posture: ledger.posture,
    label: modeLabel(ledger.mode),
    ledger,
  };
}

function isDelegated(actionName, delegations = []) {
  if (!actionName || !Array.isArray(delegations)) return false;
  const now = Date.now();
  for (const d of delegations) {
    if (typeof d === 'string') {
      if (normalizeActionName(d) === actionName) return true;
    } else if (d && typeof d === 'object') {
      if (d.revoked === true) continue;
      if (d.expiresAtIso) {
        const exp = new Date(d.expiresAtIso).getTime();
        if (!Number.isNaN(exp) && exp <= now) continue;
      }
      if (normalizeActionName(d.action || d.name || '') === actionName) return true;
    }
  }
  return false;
}

function effectiveBudgetCap(ledger = null, crewPolicy = null) {
  const caps = [];
  if (ledger && ledger.charter && typeof ledger.charter.hardBudgetCapUsd === 'number') {
    if (Number.isFinite(ledger.charter.hardBudgetCapUsd) && ledger.charter.hardBudgetCapUsd >= 0) {
      caps.push(ledger.charter.hardBudgetCapUsd);
    }
  }
  if (crewPolicy && typeof crewPolicy.missionBudgetCapUsd === 'number') {
    if (Number.isFinite(crewPolicy.missionBudgetCapUsd) && crewPolicy.missionBudgetCapUsd >= 0) {
      caps.push(crewPolicy.missionBudgetCapUsd);
    }
  }
  if (caps.length === 0) return DEFAULT_CHARTER.hardBudgetCapUsd;
  return Math.min(...caps);
}

// Worktree-Only Autopilot Lock (INV-LLM-06):
// Linked git worktrees contain a `.git` file pointing to `gitdir: .../.git/worktrees/<name>`,
// whereas the primary checkout contains a `.git` directory.
function isIsolatedGitWorktree(cwd = process.cwd(), env = process.env) {
  let dir = path.resolve(cwd || process.cwd());
  for (let depth = 0; depth < 32; depth += 1) {
    const dotGit = path.join(dir, '.git');
    try {
      const st = fs.lstatSync(dotGit);
      if (st.isDirectory()) return false;
      if (st.isFile()) {
        const raw = readRegularFileBounded(dotGit, 65536, '.git').slice(0, 4096);
        return /^[ \t]*gitdir:[ \t]*[^\r\n]*(?:\/|\\)worktrees(?:\/|\\)[^/\r\n\\]+/im.test(raw);
      }
      return false;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return false;
}

function isValidIsolationPort(raw) {
  const s = String(raw || '').trim();
  if (!/^\d{1,5}$/.test(s)) return false;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function isValidIsolationPath(raw) {
  const s = String(raw || '').trim();
  if (!s || /[\0\r\n]/.test(s)) return false;
  if (s === '/' || s === '\\' || /^[A-Za-z]:[\\/]?$/.test(s)) return false;
  return true;
}

function checkWorktreeAutopilotLock(cwd = process.cwd(), options = {}, env = process.env) {
  const safeEnv = env || process.env;
  const requested = normalizePosture(options.posture || options.mode || 'autopilot') || 'autopilot';
  const isWorktree = isIsolatedGitWorktree(cwd, safeEnv);
  const rawPortBase = safeEnv.CREW_PORT_BASE ? String(safeEnv.CREW_PORT_BASE).trim() : '';
  const rawDbPath = safeEnv.CREW_DB_PATH ? String(safeEnv.CREW_DB_PATH).trim() : '';
  const rawTmpDir = safeEnv.CREW_TMP_DIR ? String(safeEnv.CREW_TMP_DIR).trim() : '';
  const portBase = isValidIsolationPort(rawPortBase) ? rawPortBase : '';
  const dbPath = isValidIsolationPath(rawDbPath) ? rawDbPath : '';
  const tmpDir = isValidIsolationPath(rawTmpDir) ? rawTmpDir : '';
  const resourceIsolation = {
    portBase,
    dbPath,
    tmpDir,
    complete: Boolean(portBase && dbPath && tmpDir),
  };

  if (requested !== 'autopilot') {
    return {
      allowed: true,
      isWorktree,
      effectivePosture: 'supervised',
      invariant: 'INV-LLM-06',
      resourceIsolation,
      reason: 'Supervised posture active (new threads start Supervised).',
    };
  }

  if (!isWorktree) {
    return {
      allowed: false,
      isWorktree: false,
      effectivePosture: 'supervised',
      invariant: 'INV-LLM-06',
      resourceIsolation,
      reason:
        'Worktree-Only Autopilot Lock (INV-LLM-06): unattended Autopilot write/exec requires an isolated git worktree (never directly on the primary checkout); new threads start Supervised.',
    };
  }

  return {
    allowed: true,
    isWorktree: true,
    effectivePosture: 'autopilot',
    invariant: 'INV-LLM-06',
    resourceIsolation,
    reason: resourceIsolation.complete
      ? 'Isolated git worktree verified with dedicated CREW_PORT_BASE, CREW_DB_PATH, and CREW_TMP_DIR.'
      : 'Isolated git worktree verified (set CREW_PORT_BASE, CREW_DB_PATH, and CREW_TMP_DIR for full port/DB/tmp isolation).',
  };
}

// 1-Line DECISIONS.md Autonomous Assumption Log:
// Format: YYYY-MM-DD | headhoncho | <call> | <why> | revert: <how>
const DECISION_LOG_LINE_RE =
  /^(\d{4}-\d{2}-\d{2})[ \t]*\|[ \t]*([^\s|\r\n][^|\r\n]*)\|[ \t]*([^\s|\r\n][^|\r\n]*)\|[ \t]*([^\s|\r\n][^|\r\n]*)\|[ \t]*revert:[ \t]*([^\s\r\n][^\r\n]*)$/i;

function sanitizePipeField(raw, maxLen = 180) {
  return sanitizeText(String(raw || ''), maxLen).replace(/\|/g, '/').trim();
}

function formatDecisionLogLine(entry = {}) {
  const src = entry && typeof entry === 'object' ? entry : {};
  const rawDate = typeof src.date === 'string' ? src.date.trim() : '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);
  const persona =
    sanitizePipeField(String(src.persona || 'headhoncho').toLowerCase(), 32) || 'headhoncho';
  const call = sanitizePipeField(src.call !== undefined ? src.call : src.decision, 200);
  const why = sanitizePipeField(src.why !== undefined ? src.why : src.reason, 220);
  const revertRaw = String(src.revert !== undefined ? src.revert : src.revertHow || '').replace(
    /^revert:\s*/i,
    ''
  );
  const revert = sanitizePipeField(revertRaw, 200);

  if (!call || !why || !revert) {
    throw new Error('DECISIONS.md entry requires non-empty call, why, and revert fields.');
  }

  const line = `${date} | ${persona} | ${call} | ${why} | revert: ${revert}`;
  if (Buffer.byteLength(line + '\n', 'utf8') >= MAX_JSONL_LINE_BYTES) {
    throw new Error(`DECISIONS.md line exceeds strict < ${MAX_JSONL_LINE_BYTES} UTF-8 byte limit.`);
  }
  return line;
}

function appendDecisionLog(root = process.cwd(), entry = {}) {
  const line = formatDecisionLogLine(entry);
  const m = DECISION_LOG_LINE_RE.exec(line);
  const fp = path.join(root || process.cwd(), DECISIONS_LOG_FILE);
  appendFileNoFollow(fp, line + '\n', 'DECISIONS.md', 0o644);
  return {
    file: DECISIONS_LOG_FILE,
    line,
    entry: m
      ? {
          date: m[1],
          persona: m[2].trim(),
          call: m[3].trim(),
          why: m[4].trim(),
          revert: m[5].trim(),
        }
      : null,
  };
}

function readDecisionLog(root = process.cwd()) {
  const fp = path.join(root || process.cwd(), DECISIONS_LOG_FILE);
  if (!fs.existsSync(fp)) return [];
  const entries = [];
  try {
    const raw = readRegularFileBounded(fp, MAX_STORE_BYTES, 'DECISIONS.md');
    for (const rawLine of raw.replace(/\r\n/g, '\n').split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const m = DECISION_LOG_LINE_RE.exec(trimmed);
      if (!m) continue;
      entries.push({
        date: m[1],
        persona: sanitizePipeField(m[2], 32),
        call: sanitizePipeField(m[3], 200),
        why: sanitizePipeField(m[4], 220),
        revert: sanitizePipeField(m[5], 200),
        line: `${m[1]} | ${sanitizePipeField(m[2], 32)} | ${sanitizePipeField(m[3], 200)} | ${sanitizePipeField(m[4], 220)} | revert: ${sanitizePipeField(m[5], 200)}`,
      });
    }
  } catch {
    /* ignore unreadable DECISIONS.md */
  }
  return entries;
}

// 1-Line Mobile Approval Ping: `what · where · diff link`
function sanitizeDiffRef(raw, maxLen = 120) {
  const cleaned = stripInvisibleChars(String(raw || ''))
    .replace(SENSITIVE_SECRET_RE, '[redacted]')
    .replace(
      /(?<![A-Za-z0-9_.-])(?:\/(?:Users|home|private|var\/folders|tmp|Volumes|etc|root)\/\S+|~\/[^\s"'<>]+)|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>]+/g,
      '[redacted-path]'
    )
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/·/g, '-')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return (cleaned || 'diff:pending').slice(0, maxLen);
}

function formatMobileApprovalPing({ what, where, diffLink } = {}) {
  const cleanWhat =
    sanitizeText(String(what || 'Chairman approval needed'), 120).replace(/·/g, '-') ||
    'Chairman approval needed';
  const cleanWhere =
    sanitizeText(String(where || 'workspace'), 64).replace(/·/g, '-') || 'workspace';
  const cleanDiff = sanitizeDiffRef(diffLink || 'diff:pending', 120);
  return `${cleanWhat} · ${cleanWhere} · ${cleanDiff}`;
}

function validateChairmanVeto(action = {}, ledger = null, crewPolicy = null) {
  const act =
    typeof action === 'string'
      ? { action }
      : action && typeof action === 'object'
        ? action
        : {};
  const actionName = normalizeActionName(act.action || act.type || act.kind || act.name || '');

  // Rail 1: SafeGateNonOverridable (never overridable)
  if (
    (ledger && ledger.vetoRails && ledger.vetoRails.safeGateNonOverridable === false) ||
    act.overrideSafeGate === true ||
    act.bypassSafeGate === true ||
    act.safeGateFailed === true ||
    /^(?:override-safe-gate|bypass-safe-gate|disable-safe-gate|vibes-tamper|disable-vibes)$/.test(
      actionName
    )
  ) {
    return {
      allowed: false,
      rail: 'SafeGateNonOverridable',
      reason: 'Chairman Veto rail SafeGateNonOverridable cannot be overridden under any mode.',
    };
  }

  // Rail 1b: Worktree-Only Autopilot Lock (INV-LLM-06)
  if (ledger && ledger.vetoRails && ledger.vetoRails.worktreeOnlyAutopilot === false) {
    return {
      allowed: false,
      rail: 'WorktreeOnlyAutopilot',
      reason: 'Chairman Veto rail WorktreeOnlyAutopilot (INV-LLM-06) cannot be disabled.',
    };
  }
  const wantsUnattendedAutopilot =
    act.unattendedAutopilot === true ||
    act.autopilotWriteExec === true ||
    /^(?:autopilot-write|autopilot-exec|unattended-autopilot|unlock-autopilot|autopilot-on-main)$/.test(
      actionName
    );
  if (wantsUnattendedAutopilot) {
    const missingWorktree =
      act.onPrimaryCheckout === true ||
      act.inIsolatedWorktree === false ||
      (typeof act.cwd === 'string' && act.cwd.trim() !== '' && !isIsolatedGitWorktree(act.cwd, act.env));
    if (missingWorktree) {
      return {
        allowed: false,
        rail: 'WorktreeOnlyAutopilot',
        reason:
          'Worktree-Only Autopilot Lock (INV-LLM-06): unattended Autopilot write/exec requires an isolated git worktree (never directly on the main/primary checkout); new threads start Supervised.',
      };
    }
  }

  // Rail 2: hardBudgetCapUsd (strictest ceiling across Charter & .crew.json)
  if (
    ledger &&
    ledger.charter &&
    ledger.charter.hardBudgetCapUsd !== undefined &&
    (typeof ledger.charter.hardBudgetCapUsd !== 'number' ||
      !Number.isFinite(ledger.charter.hardBudgetCapUsd) ||
      ledger.charter.hardBudgetCapUsd < 0)
  ) {
    return {
      allowed: false,
      rail: 'hardBudgetCapUsd',
      reason: 'Invalid negative or NaN charter.hardBudgetCapUsd.',
    };
  }
  const capUsd = effectiveBudgetCap(ledger, crewPolicy);
  const hasBudgetMetric =
    act.budgetDeltaUsd !== undefined ||
    act.costUsd !== undefined ||
    act.amountUsd !== undefined ||
    act.totalSpendUsd !== undefined;
  if (hasBudgetMetric) {
    const rawDelta =
      act.budgetDeltaUsd !== undefined
        ? Number(act.budgetDeltaUsd)
        : act.costUsd !== undefined
          ? Number(act.costUsd)
          : act.amountUsd !== undefined
            ? Number(act.amountUsd)
            : 0;
    const rawCurrent = act.currentSpendUsd !== undefined ? Number(act.currentSpendUsd) : 0;
    const projected =
      act.totalSpendUsd !== undefined ? Number(act.totalSpendUsd) : rawCurrent + rawDelta;
    if (!Number.isFinite(projected) || projected > capUsd) {
      return {
        allowed: false,
        rail: 'hardBudgetCapUsd',
        reason: `Projected spend ($${Number.isFinite(projected) ? projected.toFixed(2) : 'NaN'}) exceeds strictest hardBudgetCapUsd ($${capUsd.toFixed(2)}).`,
      };
    }
  }

  // Rail 3: DeleteData (irreversible data deletion / destructive production loss)
  if (
    (act.deleteData === true ||
      act.destructive === true ||
      /^(?:delete-data|deletedata|drop-database|drop-table|wipe-data|purge-data)$/.test(
        actionName
      )) &&
    act.chairmanConfirmed !== true
  ) {
    return {
      allowed: false,
      rail: 'DeleteData',
      reason:
        'Chairman Veto rail DeleteData blocks irreversible data deletion without explicit Chairman confirmation.',
    };
  }

  // Rail 3b: Database / schema migrations always wait for human sign-off
  if (
    (act.migration === true ||
      /^(?:database-migration|db-migration|schema-migration|run-migration|migration)$/.test(
        actionName
      )) &&
    act.chairmanConfirmed !== true
  ) {
    return {
      allowed: false,
      rail: 'alwaysConfirmActions',
      reason:
        'Database/schema migrations always wait for explicit human Chairman sign-off (cannot run unattended under Autopilot).',
    };
  }

  // Rail 4: Regulated Enclave Stage & Propose change-control lock (INV-DC-10)
  // Strictest-wins across ledger, .crew.json, and action compartment (never let a
  // default 'commercial' ledger shadow a regulated .crew.json or unknown compartment).
  const candidateCompartments = [
    ledger && ledger.compartment,
    crewPolicy && crewPolicy.compartment,
    act.compartment,
  ]
    .filter((c) => c !== undefined && c !== null && String(c).trim() !== '')
    .map((c) => String(c).trim().toLowerCase());
  const regulatedCandidate = candidateCompartments.find((c) => REGULATED_COMPARTMENTS.has(c));
  const unknownCandidate = candidateCompartments.find((c) => !COMPARTMENTS.includes(c));
  const activeCompartment = regulatedCandidate || unknownCandidate || candidateCompartments[0] || 'commercial';
  const activeEnclave =
    (ledger && ledger.enclaveId) || (crewPolicy && crewPolicy.enclaveId) || act.enclaveId || null;
  const isRegulated =
    REGULATED_COMPARTMENTS.has(activeCompartment) ||
    Boolean(unknownCandidate) ||
    Boolean(activeEnclave);

  if (ledger && ledger.vetoRails && ledger.vetoRails.regulatedStageAndPropose === false) {
    return {
      allowed: false,
      rail: 'regulatedStageAndPropose',
      reason: 'Chairman Veto rail regulatedStageAndPropose cannot be disabled.',
    };
  }

  const isRegulatedChange =
    act.regulatedPromotion === true ||
    act.promoteRegulated === true ||
    act.complianceBoundaryChange === true ||
    /^(?:regulated-promote|promote-regulated|promote-dataset|promote-model|promote-tool|enclave-promote|compliance-boundary-change|stage-and-propose-bypass|production-deploy)$/.test(
      actionName
    );
  if (
    isRegulated &&
    isRegulatedChange &&
    act.signedChairmanSignOff !== true &&
    act.chairmanSigned !== true
  ) {
    return {
      allowed: false,
      rail: 'regulatedStageAndPropose',
      reason: `Regulated enclave (${activeEnclave || activeCompartment}) Stage & Propose change-control lock (INV-DC-10) requires signed human Chairman sign-off.`,
    };
  }

  // Rail 5: alwaysConfirmActions (union of Charter & .crew.json, unless explicitly delegated)
  const confirmSet = new Set();
  const charterActions =
    ledger && ledger.charter && Array.isArray(ledger.charter.alwaysConfirmActions)
      ? ledger.charter.alwaysConfirmActions
      : DEFAULT_CHARTER.alwaysConfirmActions;
  for (const a of charterActions) {
    const norm = normalizeActionName(a);
    if (norm) confirmSet.add(norm);
  }
  if (crewPolicy && Array.isArray(crewPolicy.alwaysConfirmActions)) {
    for (const a of crewPolicy.alwaysConfirmActions) {
      const norm = normalizeActionName(a);
      if (norm) confirmSet.add(norm);
    }
  }

  const delegations =
    ledger && ledger.charter && Array.isArray(ledger.charter.delegations)
      ? ledger.charter.delegations
      : [];
  if (
    actionName &&
    confirmSet.has(actionName) &&
    !isDelegated(actionName, delegations) &&
    act.chairmanConfirmed !== true
  ) {
    return {
      allowed: false,
      rail: 'alwaysConfirmActions',
      reason: `Action "${actionName}" is listed in alwaysConfirmActions and lacks an active Chairman delegation.`,
    };
  }

  return { allowed: true };
}

function parseKeyValues(headerArgs) {
  const map = {};
  const re = /(?<![a-zA-Z0-9_-])([a-zA-Z0-9_-]+)=([^\s\]]+)/g;
  let m;
  while ((m = re.exec(String(headerArgs || ''))) !== null) {
    map[m[1].toLowerCase()] = m[2];
  }
  return map;
}

function parseFieldLine(body, label) {
  const re = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'im');
  const m = re.exec(String(body || ''));
  return m ? sanitizeText(m[1], 240) : '';
}

function parseCrewPushback(text) {
  const s = String(text || '');
  const header = /\[CREW-PUSHBACK[ \t]+([^\s\[\]\r\n][^\[\]\r\n]*)\]/i.exec(s);
  if (!header) return null;

  const kv = parseKeyValues(header[1]);
  const from = sanitizeText(String(kv.from || '').toLowerCase(), 32);
  const severity = String(kv.severity || '').toLowerCase();
  const FORBIDDEN_PEERS = new Set(['__proto__', 'constructor', 'prototype']);
  if (!from || FORBIDDEN_PEERS.has(from) || !PUSHBACK_SEVERITIES.has(severity)) return null;

  const id = sanitizeText(String(kv.id || 'PB-01'), 32);
  const vs = kv.vs ? sanitizeText(String(kv.vs).toLowerCase(), 32) : null;
  if (vs && FORBIDDEN_PEERS.has(vs)) return null;
  const action = kv.action ? normalizeActionName(kv.action) : null;
  let budgetDeltaUsd;
  if (kv.budget !== undefined) {
    const cleanedBudget = String(kv.budget)
      .trim()
      .replace(/^\$/, '')
      .replace(/,/g, '')
      .replace(/usd$/i, '')
      .trim();
    const parsedBudget = Number(cleanedBudget);
    if (!cleanedBudget || !Number.isFinite(parsedBudget) || parsedBudget < 0) {
      return null;
    }
    budgetDeltaUsd = parsedBudget;
  }

  const rest = s.slice(header.index + header[0].length);
  return {
    id,
    from,
    severity,
    vs,
    action,
    ...(budgetDeltaUsd !== undefined ? { budgetDeltaUsd } : {}),
    conflict: parseFieldLine(rest, 'Conflict'),
    evidence: parseFieldLine(rest, 'Evidence'),
    recommendation: parseFieldLine(rest, 'Recommendation'),
  };
}

function formatCrewPushback(pb = {}) {
  const id = sanitizeText(String(pb.id || 'PB-01'), 32);
  const from = sanitizeText(String(pb.from || 'neckbeard').toLowerCase(), 32);
  const rawSev = String(pb.severity || 'strategic').toLowerCase();
  const severity = PUSHBACK_SEVERITIES.has(rawSev) ? rawSev : 'strategic';
  const vs = pb.vs ? sanitizeText(String(pb.vs).toLowerCase(), 32) : '';
  const vsAttr = vs ? ` vs=${vs}` : '';

  const conflict = sanitizeText(String(pb.conflict || 'Cross-VP conflict requiring governance ruling'), 240);
  const evidence = sanitizeText(String(pb.evidence || 'See peer store gates and audit trail'), 240);
  const recommendation = sanitizeText(String(pb.recommendation || 'Resolve inside Founder Charter bounds'), 240);

  return [
    `[CREW-PUSHBACK id=${id} from=${from} severity=${severity}${vsAttr}]`,
    `Conflict: ${conflict}`,
    `Evidence: ${evidence}`,
    `Recommendation: ${recommendation}`,
  ].join('\n');
}

function parseCrewSync(text) {
  const s = String(text || '');
  const header = /\[CREW-SYNC[ \t]+([^\s\[\]\r\n][^\[\]\r\n]*)\]/i.exec(s);
  if (!header) return null;

  const kv = parseKeyValues(header[1]);
  const from = sanitizeText(String(kv.from || '').toLowerCase(), 32);
  if (!from) return null;

  const id = sanitizeText(String(kv.id || 'SYNC-01'), 32);
  const to = String(kv.to || '')
    .split(',')
    .map((p) => sanitizeText(p.trim().toLowerCase(), 32))
    .filter(Boolean);
  const kind = sanitizeText(String(kv.kind || 'decision').toLowerCase(), 32);
  const vvNum = kv.vv !== undefined ? Number(kv.vv) : 0;
  const vv = Number.isFinite(vvNum) ? +vvNum.toFixed(2) : 0;

  const rest = s.slice(header.index + header[0].length);
  return {
    id,
    from,
    to,
    kind,
    vv,
    topic: parseFieldLine(rest, 'Topic'),
    impact: parseFieldLine(rest, 'Impact'),
    action: parseFieldLine(rest, 'Action'),
  };
}

function formatCrewSync(sync = {}) {
  const id = sanitizeText(String(sync.id || 'SYNC-01'), 32);
  const from = sanitizeText(String(sync.from || 'headhoncho').toLowerCase(), 32);
  const toList = Array.isArray(sync.to)
    ? sync.to.map((p) => sanitizeText(String(p || '').toLowerCase(), 32)).filter(Boolean)
    : sanitizeText(String(sync.to || 'rainmaker').toLowerCase(), 120)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
  const to = toList.length ? toList.join(',') : 'rainmaker';
  const kind = sanitizeText(String(sync.kind || 'decision').toLowerCase(), 32);
  const vvNum = Number(sync.vv);
  const vv = Number.isFinite(vvNum) ? +vvNum.toFixed(2) : 0;

  const topic = sanitizeText(String(sync.topic || 'Executive governance update'), 200);
  const impact = sanitizeText(String(sync.impact || 'Aligned with Founder Charter and Chairman Veto rails'), 240);
  const action = sanitizeText(String(sync.action || 'Acknowledge and align owning squad gate'), 200);

  return [
    `[CREW-SYNC id=${id} from=${from} to=${to} kind=${kind} vv=${vv}]`,
    `Topic: ${topic}`,
    `Impact: ${impact}`,
    `Action: ${action}`,
  ].join('\n');
}

function formatDecisionEnvelope(decision = {}) {
  const dec = sanitizeDecision(decision);
  const charterTag = dec.charterAligned ? 'aligned' : 'violation';
  const budgetStr = `$${dec.budgetDeltaUsd.toFixed(2)} budget delta; ${dec.vvAccepted} VV accepted`;
  const owner = dec.nextOwner || (dec.vetoCheck === 'blocked' ? 'chairman' : 'headhoncho');
  const dissent = dec.dissentNoted || 'None recorded.';
  const charterFooter =
    dec.vetoCheck === 'blocked'
      ? `Chairman Veto rail triggered (veto_check=blocked); escalated to human Chairman without override.`
      : `Founder Charter aligned; Chairman Veto rails intact (SafeGateNonOverridable=true).`;
  const briefLine =
    dec.mode === 'acting-ceo'
      ? `Acting CEO ruling issued (${dec.id}): ${dec.decision || dec.topic || 'resolved'}.`
      : `Chief of Staff Decision Brief prepared (${dec.id}) for CEO decision: ${dec.decision || dec.topic || 'recommended'}.`;
  const proofLine = dec.proof || `Logged in .headhoncho.json (${dec.id}).`;

  return [
    `[HEADHONCHO-DECISION id=${dec.id} mode=${dec.mode} posture=${dec.posture} charter=${charterTag} veto_check=${dec.vetoCheck}]`,
    `Decision: ${dec.decision || 'Escalate to Chairman for confirmation.'}`,
    `Dissent Noted: ${dissent}`,
    `Budget / VV Action: ${budgetStr}`,
    `Next Owner: ${owner}`,
    '',
    `Charter check: ${charterFooter}`,
    `Decision / Brief: ${briefLine}`,
    `Accountability proof: ${proofLine}`,
  ].join('\n');
}

function inferVetoActionFromPushback(pb, activeLedger) {
  const text = `${pb.conflict || ''} ${pb.evidence || ''} ${pb.recommendation || ''}`.toLowerCase();
  const inferred = {
    action: pb.action || '',
    budgetDeltaUsd: pb.budgetDeltaUsd,
    costUsd: pb.costUsd,
    totalSpendUsd: pb.totalSpendUsd,
    currentSpendUsd: pb.currentSpendUsd,
    overrideSafeGate: pb.overrideSafeGate === true,
    deleteData: pb.deleteData === true,
    regulatedPromotion: pb.regulatedPromotion === true,
    chairmanConfirmed: pb.chairmanConfirmed === true,
    signedChairmanSignOff: pb.signedChairmanSignOff === true,
  };

  if (!inferred.action) {
    if (/\b(?:database|db|schema)[- ]migration\b|\brun migration\b/.test(text)) {
      inferred.action = 'database-migration';
      inferred.migration = true;
    } else if (/\bautopilot on (?:main|primary)\b|\bwithout (?:an? isolated )?(?:git )?worktree\b|\bdisable worktree\b/.test(text)) {
      inferred.action = 'autopilot-on-main';
      inferred.onPrimaryCheckout = true;
    } else if (/\blegal[- ]commitment\b|\bcontractual indemnity\b|\bcustom legal clause\b|\bsign contract\b/.test(text)) {
      inferred.action = 'legal-commitment';
    } else if (/\bproduction[- ]deploy\b|\bprod[- ]deploy\b|\bdeploy to production\b/.test(text)) {
      inferred.action = 'production-deploy';
    } else if (/\bpublic[- ]publish\b|\bpublish publicly\b/.test(text)) {
      inferred.action = 'public-publish';
    } else if (/\bdelete[- ]data\b|\bdrop database\b|\bwipe production\b/.test(text)) {
      inferred.action = 'delete-data';
      inferred.deleteData = true;
    }
  }

  if (
    pb.severity === 'hard-block' &&
    (pb.from === 'neckbeard' || pb.from === 'edgelord') &&
    !inferred.overrideSafeGate
  ) {
    if (/safe[- ]?gate|security|hmac|auth|trust[- ]?boundary|secret|vibes|breach|unauthenticated/.test(text)) {
      inferred.overrideSafeGate = true;
    }
  }

  const isRegulated =
    activeLedger &&
    (REGULATED_COMPARTMENTS.has(activeLedger.compartment) || Boolean(activeLedger.enclaveId));
  if (isRegulated && /promot|stage\s*&\s*propose|enclave|compliance boundary/.test(text)) {
    inferred.regulatedPromotion = true;
  }

  return inferred;
}

function peerHasActiveGateFail(peerId, peerStores = {}) {
  const st = peerStores && peerStores[peerId];
  if (!st || typeof st !== 'object') return false;
  if (peerId === 'edgelord') {
    const open = Number(st.openBreaches || 0);
    return open > 0 || String(st.status || '').toUpperCase() === 'BREACHED';
  }
  if (peerId === 'neckbeard') return String(st.safeGate || '').toUpperCase() === 'FAIL';
  if (peerId === 'hipster') return String(st.glassStatus || '').toUpperCase() === 'FAIL';
  if (peerId === 'redline') return String(st.policyStatus || '').toUpperCase() === 'FAIL';
  if (peerId === 'infrasmith') return st.rollbackReady === false;
  if (peerId === 'measureup') return String(st.marginStatus || '').toUpperCase() === 'FAIL';
  return false;
}

function getPeerDomainMeta(peerId) {
  if (typeof peerId === 'string' && Object.prototype.hasOwnProperty.call(PEER_DOMAINS, peerId)) {
    return PEER_DOMAINS[peerId];
  }
  return { priority: 10, label: String(peerId || 'unknown'), tier: 'general' };
}

function rankConflictPeers(fromPeer, vsPeer, peerStores = {}) {
  const fromMeta = getPeerDomainMeta(fromPeer);
  const vsMeta = vsPeer ? getPeerDomainMeta(vsPeer) : null;

  if (!vsPeer || !vsMeta) {
    return { favoredPeer: fromPeer, opposingPeer: null, reason: `${fromMeta.label} holds uncontested domain priority` };
  }

  if (fromMeta.priority !== vsMeta.priority) {
    const favored = fromMeta.priority > vsMeta.priority ? fromPeer : vsPeer;
    const opposing = favored === fromPeer ? vsPeer : fromPeer;
    const fMeta = getPeerDomainMeta(favored);
    const oMeta = getPeerDomainMeta(opposing);
    return {
      favoredPeer: favored,
      opposingPeer: opposing,
      reason: `${fMeta.label} (${fMeta.tier}) takes precedence over ${oMeta.label} (${oMeta.tier})`,
    };
  }

  // Tie at identical priority tier (e.g., neckbeard vs edgelord): failing live gate takes precedence, then pipeline order.
  const fromFail = peerHasActiveGateFail(fromPeer, peerStores);
  const vsFail = peerHasActiveGateFail(vsPeer, peerStores);
  if (fromFail !== vsFail) {
    const favored = fromFail ? fromPeer : vsPeer;
    const opposing = favored === fromPeer ? vsPeer : fromPeer;
    return {
      favoredPeer: favored,
      opposingPeer: opposing,
      reason: `${getPeerDomainMeta(favored).label} carries an active failing gate`,
    };
  }

  const fromIdx = CREW_PIPELINE_ORDER.indexOf(fromPeer);
  const vsIdx = CREW_PIPELINE_ORDER.indexOf(vsPeer);
  const favored = fromIdx !== -1 && (vsIdx === -1 || fromIdx <= vsIdx) ? fromPeer : vsPeer;
  const opposing = favored === fromPeer ? vsPeer : fromPeer;
  return {
    favoredPeer: favored,
    opposingPeer: opposing,
    reason: `${getPeerDomainMeta(favored).label} leads in canonical Crew priority order`,
  };
}

function arbitratePushback(pushback, ledger = null, peerStores = {}, crewPolicy = null) {
  const pb = typeof pushback === 'string' ? parseCrewPushback(pushback) : pushback;
  if (!pb || typeof pb !== 'object' || !pb.from) {
    throw new Error('Invalid [CREW-PUSHBACK] payload: missing `from` persona');
  }

  const fromPeer = sanitizeText(String(pb.from).toLowerCase(), 32);
  const vsPeer = pb.vs ? sanitizeText(String(pb.vs).toLowerCase(), 32) : null;
  const severity = PUSHBACK_SEVERITIES.has(String(pb.severity || '').toLowerCase())
    ? String(pb.severity).toLowerCase()
    : 'strategic';

  const activeLedger = sanitizeLedger(ledger || {});
  const resolved = resolveOperatingMode(activeLedger, crewPolicy);
  const decisionId = sanitizeText(
    String(pb.decisionId || `HH-${String((activeLedger.decisions || []).length + 1).padStart(2, '0')}`),
    32
  );

  const inferredAction = inferVetoActionFromPushback({ ...pb, from: fromPeer, severity }, activeLedger);
  const veto = validateChairmanVeto(inferredAction, activeLedger, crewPolicy);

  // 1. Chairman's Veto OR hard-block ALWAYS escalates to human Chairman (even under Autopilot)
  if (!veto.allowed || severity === 'hard-block') {
    const rail = !veto.allowed ? veto.rail : 'HardBlock';
    const blockReason = !veto.allowed
      ? veto.reason
      : `Hard-block escalation from ${fromPeer} (${pb.conflict || 'non-overridable constraint'}) requires Chairman sign-off.`;

    const decision = sanitizeDecision({
      id: decisionId,
      mode: resolved.mode,
      posture: resolved.posture,
      topic: pb.conflict || `${fromPeer}${vsPeer ? ` vs ${vsPeer}` : ''} hard-block escalation`,
      decision: `HARD STOP — Escalate to Chairman (${rail}): ${blockReason}`,
      dissentNoted: vsPeer
        ? `${vsPeer} position paused pending Chairman sign-off on ${rail}.`
        : `${fromPeer} raised ${severity} block.`,
      budgetDeltaUsd: Number(pb.budgetDeltaUsd) || 0,
      vvAccepted: 0,
      nextOwner: 'chairman',
      charterAligned: false,
      vetoCheck: 'blocked',
      proof: `Veto check blocked (${rail}) for ${pb.id || 'pushback'} from ${fromPeer}`,
    });

    return {
      outcome: 'escalate-to-chairman',
      binding: false,
      vetoCheck: 'blocked',
      rail,
      reason: blockReason,
      nextOwner: 'chairman',
      decision,
      envelope: formatDecisionEnvelope(decision),
    };
  }

  const { favoredPeer, opposingPeer, reason: priorityReason } = rankConflictPeers(
    fromPeer,
    vsPeer,
    peerStores
  );
  const favoredLabel = (PEER_DOMAINS[favoredPeer] || { label: favoredPeer }).label;
  const opposingLabel = opposingPeer
    ? (PEER_DOMAINS[opposingPeer] || { label: opposingPeer }).label
    : null;

  const dissentNoted = opposingPeer
    ? `${opposingLabel} raised opposing trade-off (${pb.conflict || 'priority tension'}); recorded with re-evaluation trigger once ${favoredLabel} gate clears.`
    : `${fromPeer} escalation logged with evidence: ${pb.evidence || 'see peer store'}.`;

  // 2. Chief of Staff (Hands-On): NEVER usurps CEO seat; emits structured Decision Brief
  if (resolved.mode === 'chief-of-staff') {
    const options = [
      `Option A (Recommended — uphold ${favoredLabel}): ${pb.recommendation || `Prioritize ${favoredPeer} gate first (${priorityReason}).`}`,
      opposingPeer
        ? `Option B (Favor ${opposingLabel}): Advance ${opposingPeer} objective while accepting tracked follow-up risk.`
        : `Option B (Defer): Hold change in current scope until next review cycle.`,
      `Option C (Staged Gate): Satisfy ${favoredLabel} invariant first, then revisit ${opposingLabel || 'deferred scope'} on verified proof.`,
    ];
    const recommendation = `Recommend Option A (${favoredLabel}): ${priorityReason}.`;

    const decision = sanitizeDecision({
      id: decisionId,
      mode: 'chief-of-staff',
      posture: 'hands-on',
      topic: pb.conflict || `${fromPeer}${vsPeer ? ` vs ${vsPeer}` : ''} governance trade-off`,
      decision: recommendation,
      dissentNoted,
      budgetDeltaUsd: Number(pb.budgetDeltaUsd) || 0,
      vvAccepted: 0,
      nextOwner: 'ceo',
      charterAligned: true,
      vetoCheck: 'pass',
      proof: `Chief of Staff Decision Brief (${pb.id || 'PB'}) prepared for CEO sign-off`,
    });

    return {
      outcome: 'recommend-to-ceo',
      binding: false,
      vetoCheck: 'pass',
      favoredPeer,
      opposingPeer,
      options,
      dissentNoted,
      recommendation,
      nextOwner: 'ceo',
      decision,
      envelope: formatDecisionEnvelope(decision),
    };
  }

  // 3. Acting CEO (Autopilot): Issues binding ruling inside Founder Charter bounds
  const nextOwners = opposingPeer ? `${favoredPeer},${opposingPeer}` : favoredPeer;
  const rulingText = `Uphold ${favoredLabel} (${priorityReason}); ${pb.recommendation || `execute ${favoredPeer} gate before ${opposingLabel || 'downstream scope'}`}.`;

  const decision = sanitizeDecision({
    id: decisionId,
    mode: 'acting-ceo',
    posture: 'autopilot',
    topic: pb.conflict || `${fromPeer}${vsPeer ? ` vs ${vsPeer}` : ''} arbitration`,
    decision: rulingText,
    dissentNoted,
    budgetDeltaUsd: Number(pb.budgetDeltaUsd) || 0,
    vvAccepted: 0,
    nextOwner: nextOwners,
    charterAligned: true,
    vetoCheck: 'pass',
    proof: `Acting CEO binding ruling (${decisionId}) within Founder Charter & Chairman Veto rails`,
  });

  return {
    outcome: 'binding-ruling',
    binding: true,
    vetoCheck: 'pass',
    favoredPeer,
    opposingPeer,
    nextOwner: nextOwners,
    decision,
    envelope: formatDecisionEnvelope(decision),
  };
}

function recordDecision(root = process.cwd(), decision = {}, env = process.env) {
  const existing = readLedger(root, env) || sanitizeLedger({});
  const nextIndex = existing.decisions.length;
  const entry = sanitizeDecision(decision, nextIndex);
  const nextDecisions = [...existing.decisions, entry].slice(-50);
  const ledger = writeLedger(root, { decisions: nextDecisions }, env);
  return { decision: entry, ledger };
}

// Strictly read-only .ai-audit/ VIBES provenance reader.
function readVibesSummary(root = process.cwd()) {
  const auditDir = path.join(root || process.cwd(), '.ai-audit');
  let dirStat = null;
  try {
    dirStat = assertNotSymlinkIfExists(auditDir, '.ai-audit');
  } catch {
    return {
      exists: true,
      hasEvidence: false,
      tokens: 0,
      costUsd: 0,
      verifiedCount: 0,
      unverifiedCount: 0,
      totalAnnotations: 0,
      integrityOk: false,
      integrityReason: 'VIBES .ai-audit/ symlink refused',
    };
  }
  const exists = Boolean(dirStat);
  let hasManifest = false;
  let hasAnnotations = false;
  let tokens = 0;
  let costUsd = 0;
  let verifiedCount = 0;
  let unverifiedCount = 0;
  let totalAnnotations = 0;
  let integrityOk = true;
  let integrityReason = null;

  if (!exists) {
    return {
      exists: false,
      hasEvidence: false,
      tokens: 0,
      costUsd: 0,
      verifiedCount: 0,
      unverifiedCount: 0,
      totalAnnotations: 0,
      integrityOk: true,
      integrityReason: null,
    };
  }

  if (!dirStat.isDirectory()) {
    return {
      exists: true,
      hasEvidence: false,
      tokens: 0,
      costUsd: 0,
      verifiedCount: 0,
      unverifiedCount: 0,
      totalAnnotations: 0,
      integrityOk: false,
      integrityReason: 'VIBES .ai-audit is not a directory',
    };
  }

  const PASSING_INTEGRITY_RE = /^(?:pass|passed|ok|valid|verified)$/i;
  const FAILING_STATUS_RE = /^(?:tampered|fail|failed|corrupted|invalid|error)$/i;

  const manifestFile = path.join(auditDir, 'manifest.json');
  let manifestStat = null;
  try {
    manifestStat = assertNotSymlinkIfExists(manifestFile, '.ai-audit/manifest.json');
  } catch {
    integrityOk = false;
    integrityReason = 'VIBES .ai-audit/manifest.json symlink refused';
  }
  if (manifestStat) {
    hasManifest = true;
    try {
      const m = JSON.parse(readRegularFileBounded(manifestFile, MAX_CONFIG_BYTES, '.ai-audit/manifest.json'));
      const badIntegrityField =
        m &&
        (m.integrity === false ||
          (typeof m.integrity === 'string' &&
            m.integrity.trim() !== '' &&
            !PASSING_INTEGRITY_RE.test(m.integrity.trim())));
      const badStatusField =
        m &&
        typeof m.status === 'string' &&
        FAILING_STATUS_RE.test(m.status.trim());
      if (!isPlainObject(m) || m.tampered === true || badIntegrityField || badStatusField) {
        integrityOk = false;
        integrityReason = 'VIBES .ai-audit/manifest.json failed integrity check';
      }
    } catch {
      integrityOk = false;
      integrityReason = 'VIBES .ai-audit/manifest.json is unreadable or malformed';
    }
  }

  const annFile = path.join(auditDir, 'annotations.jsonl');
  let annStat = null;
  try {
    annStat = assertNotSymlinkIfExists(annFile, '.ai-audit/annotations.jsonl');
  } catch {
    integrityOk = false;
    integrityReason = 'VIBES .ai-audit/annotations.jsonl symlink refused';
  }
  if (annStat) {
    hasAnnotations = true;
    try {
      const lines = readRegularFileBounded(annFile, MAX_STORE_BYTES, '.ai-audit/annotations.jsonl').split('\n');
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        let row;
        try {
          row = JSON.parse(t);
        } catch {
          integrityOk = false;
          integrityReason = 'VIBES .ai-audit/annotations.jsonl contains malformed JSON';
          continue;
        }
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          integrityOk = false;
          integrityReason = 'VIBES .ai-audit/annotations.jsonl contains non-object row';
          continue;
        }
        totalAnnotations += 1;
        const rawTok = row.tokens_total !== undefined ? row.tokens_total : row.tokens;
        const tokVal =
          typeof rawTok === 'number' || (typeof rawTok === 'string' && rawTok.trim() !== '')
            ? Number(rawTok)
            : NaN;
        if (Number.isFinite(tokVal) && tokVal >= 0 && tokVal <= 1e15) {
          tokens = Math.min(1e15, tokens + tokVal);
        }
        const rawCost = row.cost_usd !== undefined ? row.cost_usd : row.costUsd;
        const costVal =
          typeof rawCost === 'number' || (typeof rawCost === 'string' && rawCost.trim() !== '')
            ? Number(rawCost)
            : NaN;
        if (Number.isFinite(costVal) && costVal >= 0 && costVal <= 1e12) {
          costUsd = Math.min(1e12, costUsd + costVal);
        }
        if (row.verified === true) verifiedCount += 1;
        else if (row.verified === false) unverifiedCount += 1;
        const badRowIntegrity =
          row.integrity === false ||
          row.auditIntegrity === false ||
          (typeof row.integrity === 'string' &&
            row.integrity.trim() !== '' &&
            !PASSING_INTEGRITY_RE.test(row.integrity.trim())) ||
          (typeof row.auditIntegrity === 'string' &&
            row.auditIntegrity.trim() !== '' &&
            !PASSING_INTEGRITY_RE.test(row.auditIntegrity.trim()));
        if (row.tampered === true || badRowIntegrity) {
          integrityOk = false;
          integrityReason = 'VIBES .ai-audit/annotations.jsonl reported integrity failure';
        }
      }
    } catch {
      integrityOk = false;
      integrityReason = 'VIBES .ai-audit/annotations.jsonl is unreadable';
    }
  }

  return {
    exists: true,
    hasEvidence: hasManifest || hasAnnotations,
    tokens,
    costUsd: +costUsd.toFixed(2),
    verifiedCount,
    unverifiedCount,
    totalAnnotations,
    integrityOk,
    integrityReason,
  };
}

function readCrewPeerStores(root = process.cwd()) {
  const baseRoot = root || process.cwd();
  const peers = {};
  for (const [peerId, relFile] of Object.entries(CREW_PEER_FILES)) {
    const fp = path.join(baseRoot, relFile);
    if (!fs.existsSync(fp)) continue;
    try {
      const parsed = JSON.parse(readRegularFileBounded(fp, MAX_STORE_BYTES, relFile));
      if (isPlainObject(parsed)) {
        peers[peerId] = parsed;
      }
    } catch {
      /* ignore malformed sibling store */
    }
  }
  const inboxItems = readInbox(baseRoot);
  const inboxPending = inboxItems.filter(
    (item) => !item.status || item.status === 'pending' || item.status === 'proposed'
  ).length;
  return { peers, inboxPending, inboxTotal: inboxItems.length };
}

function acceptVerifiedValue(root = process.cwd(), vvEntry = {}, env = process.env) {
  const entry = vvEntry && typeof vvEntry === 'object' ? vvEntry : {};
  const existing = readLedger(root, env) || sanitizeLedger({});
  const crewPolicy = readCrewPolicy(root);
  const resolved = resolveOperatingMode(existing, crewPolicy);

  // Gate 1: Authority check (acting-ceo or explicit ceoApproved: true)
  if (resolved.mode !== 'acting-ceo' && entry.ceoApproved !== true) {
    return {
      accepted: false,
      reason:
        'Chief of Staff (hands-on) mode cannot unilaterally accept Verified Value (VV) without explicit ceoApproved: true.',
    };
  }

  // Gate 2: Non-empty verified proof
  const proof = sanitizeText(String(entry.proof || ''), 240);
  if (!proof || entry.verified === false) {
    return {
      accepted: false,
      reason: 'VV acceptance requires a non-empty verified proof.',
    };
  }

  // Gate 3: Chairman's Veto validation
  const veto = validateChairmanVeto(
    {
      action: entry.action || 'accept-vv',
      budgetDeltaUsd: entry.budgetDeltaUsd,
      costUsd: entry.costUsd,
      totalSpendUsd: entry.totalSpendUsd,
      currentSpendUsd: entry.currentSpendUsd,
      overrideSafeGate: entry.overrideSafeGate === true,
      deleteData: entry.deleteData === true,
      regulatedPromotion: entry.regulatedPromotion === true,
      chairmanConfirmed: entry.chairmanConfirmed === true,
      signedChairmanSignOff: entry.signedChairmanSignOff === true,
    },
    existing,
    crewPolicy
  );
  if (!veto.allowed) {
    return {
      accepted: false,
      rail: veto.rail,
      reason: veto.reason,
    };
  }

  // Gate 4: Active sibling peer gates
  const { peers } = readCrewPeerStores(root);
  if (peers.edgelord) {
    const el = peers.edgelord;
    const openCount = Number(el.openBreaches || 0);
    const unresolvedList = Array.isArray(el.breaches)
      ? el.breaches.filter((b) => b && b.resolved !== true && b.status !== 'resolved').length
      : 0;
    if (openCount > 0 || unresolvedList > 0 || String(el.status || '').toUpperCase() === 'BREACHED') {
      return {
        accepted: false,
        reason: `EdgeLord gate FAIL: ${Math.max(openCount, unresolvedList)} open breach(es) must be resolved before accepting VV.`,
      };
    }
  }
  if (peers.hipster && String(peers.hipster.glassStatus || '').toUpperCase() === 'FAIL') {
    return {
      accepted: false,
      reason: 'Hipster gate FAIL: live-glass glassStatus is FAIL.',
    };
  }
  if (peers.redline && String(peers.redline.policyStatus || '').toUpperCase() === 'FAIL') {
    return {
      accepted: false,
      reason: 'RedLine gate FAIL: policyStatus is FAIL.',
    };
  }
  if (peers.infrasmith && peers.infrasmith.rollbackReady === false) {
    return {
      accepted: false,
      reason: 'InfraSmith gate FAIL: rollbackReady is false.',
    };
  }
  if (peers.neckbeard && String(peers.neckbeard.safeGate || '').toUpperCase() === 'FAIL') {
    return {
      accepted: false,
      reason: 'NeckBeard gate FAIL: safeGate is FAIL.',
    };
  }
  if (peers.measureup && String(peers.measureup.marginStatus || '').toUpperCase() === 'FAIL') {
    return {
      accepted: false,
      reason: 'MeasureUp gate FAIL: marginStatus is FAIL.',
    };
  }

  // Gate 5: .ai-audit/ VIBES provenance integrity when present
  const vibes = readVibesSummary(root);
  if (vibes.exists && !vibes.integrityOk) {
    return {
      accepted: false,
      reason: vibes.integrityReason || 'VIBES .ai-audit/ provenance integrity check FAILED.',
    };
  }

  const record = sanitizeVvRecord(
    {
      ...entry,
      proof,
      verified: true,
      acceptedBy:
        entry.acceptedBy ||
        (resolved.mode === 'acting-ceo' ? 'acting-ceo' : 'ceo-approved'),
    },
    existing.vvAccepted.length
  );

  const nextVv = [...existing.vvAccepted, record].slice(-100);
  const ledger = writeLedger(root, { vvAccepted: nextVv }, env);
  return {
    accepted: true,
    record,
    ledger,
  };
}

const STABLE_STRINGIFY_MAX_DEPTH = 64;
const STABLE_STRINGIFY_MAX_NODES = 50000;

function stableStringify(value, ancestors = new WeakSet(), depth = 0, state = { nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > STABLE_STRINGIFY_MAX_NODES) return '"[max-nodes]"';
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (depth > STABLE_STRINGIFY_MAX_DEPTH) return '"[max-depth]"';
  if (ancestors.has(value)) return '"[circular]"';
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => stableStringify(item, ancestors, depth + 1, state)).join(',')}]`;
    }
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined && typeof value[k] !== 'function' && typeof value[k] !== 'symbol')
      .sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k], ancestors, depth + 1, state)}`)
      .join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

function computeDeltaBrief(root = process.cwd(), env = process.env, options = {}) {
  const baseRoot = root || process.cwd();
  const ledger = readLedger(baseRoot, env) || sanitizeLedger({});
  const crewPolicy = readCrewPolicy(baseRoot);
  const resolved = resolveOperatingMode(ledger, crewPolicy);
  const { peers, inboxPending, inboxTotal } = readCrewPeerStores(baseRoot);
  const inboxItems = readInbox(baseRoot);
  const decisionLog = readDecisionLog(baseRoot);
  const vibes = readVibesSummary(baseRoot);
  const guardStats = readGuardStats(env);
  const spark = readSparkConfig(baseRoot);

  // Exclude briefSnapshots from the digest payload so persisting a snapshot stays idempotent.
  const digestPayload = {
    ledger: {
      shared: ledger.shared,
      persona: ledger.persona,
      mode: resolved.mode,
      posture: resolved.posture,
      teamSlug: ledger.teamSlug,
      enclaveId: ledger.enclaveId,
      compartment: ledger.compartment,
      charter: ledger.charter,
      vetoRails: ledger.vetoRails,
      decisions: ledger.decisions,
      vvAccepted: ledger.vvAccepted,
    },
    crewPolicy,
    peers,
    inboxPending,
    inboxTotal,
    decisionLogCount: decisionLog.length,
    latestDecisionLog: decisionLog.length ? decisionLog[decisionLog.length - 1].line : null,
    vibes,
    guardTotal: guardStats.total,
    guardByKind: guardStats.byKind,
    spark,
  };

  const digestHash = createHash('sha256')
    .update(stableStringify(digestPayload))
    .digest('hex')
    .slice(0, 16);

  const snapshots = Array.isArray(ledger.briefSnapshots) ? ledger.briefSnapshots : [];
  const lastSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;

  if (lastSnapshot && lastSnapshot.digestHash === digestHash) {
    return {
      changed: false,
      brief: 'No change',
      tokens: 2,
      digestHash,
      previousHash: lastSnapshot.digestHash,
    };
  }

  const totalVv = +ledger.vvAccepted
    .reduce((sum, rec) => sum + (Number(rec.vvPoints) || 0), 0)
    .toFixed(2);
  const capUsd = effectiveBudgetCap(ledger, crewPolicy);
  const activePeerIds = Object.keys(peers);
  const failingGates = [];
  for (const peerId of activePeerIds) {
    if (peerHasActiveGateFail(peerId, peers)) {
      failingGates.push((PEER_DOMAINS[peerId] || { label: peerId }).label);
    }
  }
  const latestDec = ledger.decisions.length > 0 ? ledger.decisions[ledger.decisions.length - 1] : null;
  const latestLog = decisionLog.length > 0 ? decisionLog[decisionLog.length - 1] : null;
  const enclaveTag = ledger.enclaveId
    ? `${ledger.compartment}/${ledger.enclaveId}`
    : ledger.compartment;
  const sparkLine = spark.found
    ? `${spark.source} (${spark.sparkCount} spark${spark.sparkCount === 1 ? '' : 's'}${spark.isFallback ? ', fallback' : ''})`
    : 'none configured';

  // Build 1-line mobile approval pings (`what · where · diff link`) for items waiting on human sign-off.
  const mobilePings = [];
  const waitingDecisions = ledger.decisions
    .filter(
      (d) =>
        d.vetoCheck === 'blocked' ||
        d.nextOwner === 'chairman' ||
        d.nextOwner === 'ceo'
    )
    .slice(-3);
  for (const d of waitingDecisions) {
    mobilePings.push(
      formatMobileApprovalPing({
        what: d.topic || d.decision || `Approve ${d.id}`,
        where: `${enclaveTag}/${d.id}`,
        diffLink: `diff:.headhoncho.json#${d.id}`,
      })
    );
  }
  const urgentInbox = inboxItems
    .filter(
      (it) =>
        (!it.status || it.status === 'pending' || it.status === 'proposed') &&
        (it.isSafeGateFailure === true ||
          /breach|p0|pushback|veto/i.test(String(it.kind || '')))
    )
    .slice(-2);
  for (const it of urgentInbox) {
    mobilePings.push(
      formatMobileApprovalPing({
        what: it.summary || `Triage ${it.id || 'inbox item'}`,
        where: it.boundary || it.from || 'inbox',
        diffLink: `diff:.rainmaker-inbox.jsonl#${it.id || 'pending'}`,
      })
    );
  }

  const doneSection = `${totalVv} VV (${ledger.vvAccepted.length} accepted), ${ledger.decisions.length} decision(s)${latestDec ? ` [latest ${latestDec.id} (${latestDec.vetoCheck}): ${latestDec.decision.slice(0, 72)}]` : ''}, ${decisionLog.length} DECISIONS.md log(s)${latestLog ? ` [latest: ${latestLog.call.slice(0, 48)}]` : ''} | Peers (${activePeerIds.length}/12): ${activePeerIds.length ? activePeerIds.join(', ') : 'none'} | Spark (✦): ${sparkLine}`;
  const waitingSection = mobilePings.length
    ? mobilePings.join(' ; ')
    : inboxPending > 0
      ? `None (${inboxPending}/${inboxTotal} non-blocking inbox item(s))`
      : 'None';
  const failedSection = `${failingGates.length ? `Gates(${failingGates.join(', ')})` : '0 failing gates'} | VIBES: ${vibes.verifiedCount}/${vibes.totalAnnotations} (${vibes.integrityOk ? 'PASS' : 'FAIL'}) | Guard Blocks: ${guardStats.total}`;
  const costSection = `$${vibes.costUsd.toFixed(2)} / $${capUsd.toFixed(2)} cap (${vibes.tokens} tok)`;

  const lines = [
    `60s Delta-Only Board Brief (${personaLabel(ledger.persona)} · ${resolved.label} [${resolved.posture}] · ${enclaveTag})`,
    `Delta Digest: ${lastSnapshot ? `${lastSnapshot.digestHash} -> ${digestHash}` : `initial (${digestHash})`}`,
    `- Done: ${doneSection}`,
    `- Waiting on You: ${waitingSection}`,
    `- Failed: ${failedSection}`,
    `- Cost: ${costSection}`,
    '',
    `Charter check: ${enclaveTag} aligned; SafeGateNonOverridable=true, WorktreeOnlyAutopilot=true (INV-LLM-06), cap=$${capUsd.toFixed(2)}.`,
    `Decision / Brief: ${failingGates.length ? `Address failing gate(s): ${failingGates.join(', ')}.` : mobilePings.length ? `${mobilePings.length} item(s) waiting on Chairman approval.` : 'Portfolio within Charter bounds; ready for next VV slice.'}`,
    `Accountability proof: digest=${digestHash}, ${ledger.decisions.length} decision(s), ${decisionLog.length} DECISIONS.md, ${totalVv} VV, VIBES ${vibes.integrityOk ? 'ok' : 'FAIL'}.`,
  ];

  const brief = truncateToTokenBudget(lines.join('\n'), MAX_DIGEST_TOKENS);
  const summary = sanitizeText(
    `${ledger.decisions.length} decision(s), ${decisionLog.length} DECISIONS.md, ${totalVv} VV, ${mobilePings.length} waiting, ${failingGates.length} failing gate(s), $${vibes.costUsd.toFixed(2)}/$${capUsd.toFixed(2)} spend`,
    220
  );

  if (options && options.persistSnapshot === true) {
    const snap = sanitizeBriefSnapshot(
      {
        id: `BRIEF-${String(snapshots.length + 1).padStart(2, '0')}`,
        timestampIso: new Date().toISOString(),
        digestHash,
        summary,
      },
      snapshots.length
    );
    writeLedger(baseRoot, { briefSnapshots: [...snapshots, snap].slice(-30) }, env);
  }

  return {
    changed: true,
    brief,
    tokens: estimateTokens(brief),
    digestHash,
    previousHash: lastSnapshot ? lastSnapshot.digestHash : null,
    summary,
    sections: {
      done: doneSection,
      waitingOnYou: waitingSection,
      failed: failedSection,
      cost: costSection,
    },
    mobilePings,
  };
}

function summarizePeer(peerId, data) {
  const label = (PEER_DOMAINS[peerId] || { label: peerId }).label;
  if (!data || typeof data !== 'object') return `${label}: active`;
  switch (peerId) {
    case 'rainmaker': {
      const cap = typeof data.budgetCapUsd === 'number' ? `$${data.budgetCapUsd.toFixed(0)}` : 'unset';
      const count = Array.isArray(data.approvedBacklog) ? data.approvedBacklog.length : 0;
      return `${label}: cap=${cap}, backlog=${count}`;
    }
    case 'propellerhead': {
      const inv = sanitizeText(
        String(
          (Array.isArray(data.invariants) &&
            data.invariants[0] &&
            (data.invariants[0].rule || data.invariants[0])) ||
            data.activeInvariant ||
            data.activeSlice ||
            'armed'
        ),
        40
      );
      return `${label}: ${inv}`;
    }
    case 'neckbeard': {
      const gate = sanitizeText(String(data.safeGate || data.load || 'armed'), 32);
      return `${label}: ${gate}`;
    }
    case 'hipster': {
      const ux = sanitizeText(String(data.glassStatus || data.activeFlow || 'armed'), 32);
      return `${label}: ${ux}`;
    }
    case 'edgelord': {
      const breaches =
        Number(data.openBreaches || (Array.isArray(data.breaches) ? data.breaches.length : 0)) || 0;
      return `${label}: ${breaches} breach(es)`;
    }
    case 'infrasmith': {
      const rb = data.rollbackReady === false ? 'rollback=NO' : 'rollback=OK';
      return `${label}: ${rb}`;
    }
    case 'redline': {
      const ps = sanitizeText(String(data.policyStatus || 'armed'), 24);
      return `${label}: policy=${ps}`;
    }
    case 'measureup': {
      const ms = sanitizeText(String(data.marginStatus || 'armed'), 24);
      return `${label}: margin=${ms}`;
    }
    case 'userchamp': {
      const rv = data.reproVerified === true ? 'repro=YES' : 'armed';
      return `${label}: ${rv}`;
    }
    case 'storyteller':
    case 'cloutchaser':
    case 'dealmaker': {
      const st = sanitizeText(String(data.status || data.activeCampaign || 'armed'), 28);
      return `${label}: ${st}`;
    }
    default:
      return `${label}: active`;
  }
}

function formatCrewContext(root = process.cwd()) {
  const { peers } = readCrewPeerStores(root);
  const spark = readSparkConfig(root);
  const parts = [];
  for (const peerId of Object.keys(CREW_PEER_FILES)) {
    if (peers[peerId]) {
      parts.push(summarizePeer(peerId, peers[peerId]));
    }
  }
  if (spark.found) {
    parts.push(`Spark(✦): ${spark.source} (${spark.sparkCount})`);
  }
  return parts.length > 0 ? `Crew Peers [active] ${parts.join(' | ')}` : '';
}

function formatLedgerContext(root = process.cwd(), env = process.env, options = {}) {
  const baseRoot = root || process.cwd();
  const cfg = readLedger(baseRoot, env);
  const crewPolicy = readCrewPolicy(baseRoot);
  const resolved = resolveOperatingMode(cfg, crewPolicy);
  const { inboxPending } = readCrewPeerStores(baseRoot);
  const spark = readSparkConfig(baseRoot);
  const lines = [];

  if (cfg) {
    const storageTag = cfg.shared === false ? 'local' : '.headhoncho.json, shared';
    const capUsd = effectiveBudgetCap(cfg, crewPolicy);
    const compTag = cfg.enclaveId ? `${cfg.compartment}/${cfg.enclaveId}` : cfg.compartment;
    lines.push(
      `HeadHoncho Ledger (${storageTag} · ${personaLabel(cfg.persona)} · ${resolved.label} [${resolved.posture}] · ${compTag} · cap: $${capUsd.toFixed(2)}):`
    );
    if (cfg.charter && cfg.charter.mission) {
      lines.push(`Charter Mission: ${cfg.charter.mission.slice(0, 140)}`);
    }
    lines.push(
      `Veto Rails: SafeGateNonOverridable=true | WorktreeOnlyAutopilot=true | Stage&Propose=true | Confirm=[${(cfg.charter.alwaysConfirmActions || []).slice(0, 5).join(', ')}]`
    );
    const totalVv = +cfg.vvAccepted
      .reduce((sum, v) => sum + (Number(v.vvPoints) || 0), 0)
      .toFixed(2);
    const lastDec = cfg.decisions.length > 0 ? cfg.decisions[cfg.decisions.length - 1] : null;
    lines.push(
      `Ledger Stats: ${cfg.decisions.length} decision(s), ${totalVv} VV accepted${lastDec ? ` | Latest ${lastDec.id}: ${lastDec.decision.slice(0, 70)}` : ''}`
    );
  } else {
    lines.push(
      `HeadHoncho Ledger: uninitialized (${resolved.label} [${resolved.posture}]; /headhoncho charter|mode)`
    );
  }

  if (crewPolicy) {
    lines.push(
      `Crew Policy (.crew.json, read-only): threshold=${crewPolicy.escalationThreshold || 'unset'}${crewPolicy.missionBudgetCapUsd !== null ? `, cap=$${crewPolicy.missionBudgetCapUsd.toFixed(2)}` : ''}`
    );
  }

  if (inboxPending > 0) {
    lines.push(`Crew Inbox (.rainmaker-inbox.jsonl): ${inboxPending} pending proposal(s)`);
  }

  if (spark.found && options.includeCrewPeers === false) {
    lines.push(
      `Crew Spark (✦): ${spark.source} (${spark.sparkCount}${spark.isFallback ? ', fallback' : ''})`
    );
  }

  if (options.includeCrewPeers !== false) {
    const crewLine = formatCrewContext(baseRoot);
    if (crewLine) lines.push(crewLine);
  }

  const maxChars = Math.min(CONTEXT_BUDGET, MAX_DIGEST_TOKENS * 4);
  const maxTokens = Math.min(
    MAX_DIGEST_TOKENS,
    (cfg && cfg.memoryConfig && Number(cfg.memoryConfig.maxDigestTokens)) || MAX_DIGEST_TOKENS
  );
  const joined = lines.join('\n').slice(0, maxChars);
  return truncateToTokenBudget(joined, maxTokens);
}

module.exports = {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  RAINMAKER_INBOX_FILE,
  DECISIONS_LOG_FILE,
  DECISION_LOG_LINE_RE,
  MAX_JSONL_LINE_BYTES,
  SPARK_FILES,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  SAFE_SLUG_RE,
  CREW_PEER_FILES,
  PEER_DOMAINS,
  MAX_DIGEST_TOKENS,
  CONTEXT_BUDGET,
  SENSITIVE_TEXT,
  MAX_DECODE_DEPTH,
  MAX_BASE64_CANDIDATES,
  MAX_BASE64_DECODED_BYTES,
  DEFAULT_CHARTER,
  DEFAULT_VETO_RAILS,
  stripInvisibleChars,
  normalizeUnicode,
  decodeJsonEscapes,
  decodePathUnicodeEscapes,
  decodeUrlPercent,
  isPureBase64Line,
  extractMultilineBase64Blocks,
  extractBase64DecodedViews,
  buildInspectionViews,
  findSensitiveMatch,
  sanitizeText,
  sanitizeStringList,
  sanitizeSlug,
  sanitizeCharter,
  sanitizeDecision,
  sanitizeVvRecord,
  sanitizeBriefSnapshot,
  sanitizeLedger,
  checkHeadhonchoJson,
  checkCrewStoreJson,
  localLedgerFile,
  sharedLedgerFile,
  setGitExclude,
  readLedger,
  writeLedger,
  readCrewPolicy,
  readSparkConfig,
  readInbox,
  appendInboxProposal,
  resolveOperatingMode,
  transitionMode,
  isIsolatedGitWorktree,
  checkWorktreeAutopilotLock,
  formatDecisionLogLine,
  appendDecisionLog,
  readDecisionLog,
  formatMobileApprovalPing,
  validateChairmanVeto,
  parseCrewPushback,
  formatCrewPushback,
  parseCrewSync,
  formatCrewSync,
  formatDecisionEnvelope,
  arbitratePushback,
  recordDecision,
  readVibesSummary,
  acceptVerifiedValue,
  computeDeltaBrief,
  readCrewPeerStores,
  formatCrewContext,
  formatLedgerContext,
};
