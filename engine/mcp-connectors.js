#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Read-Only MCP Connector Recipes, INV-16 Config Validator &
 * `<untrusted_external_human_data>` Payload Fencing (`engine/mcp-connectors.js`).
 *
 * Runs strictly ON DEMAND (0 standby hook bytes).
 *
 * Security & operational invariants:
 * - Declarative read-only connector catalog (`MCP_CONNECTOR_RECIPES`):
 *   `github-org`, `linear`, `jira`, `notion`, `cloud-billing`. All declare
 *   env-var-only auth (`${ENV_VAR}`), explicit read-only tool allowlists, and
 *   `enclaveAllowed: false`.
 * - `validateConnectorConfig(config, options)` (`INV-16`):
 *   Rejects embedded secret literals (API keys, PATs, private keys, raw passwords,
 *   Bearer/Basic credentials, obfuscated Base64/URL/JSON-escaped secrets), enforces
 *   `${ENV_VAR}` reference format only, rejects any mutating or non-allowlisted
 *   tools, and fails closed under `--enclave` or regulated compartments
 *   (`cmmc`, `finsec`, `hipaa`).
 * - `fenceExternalMcpPayload(source, rawPayload, options)`:
 *   Strips ANSI escapes and invisible/bidi control chars, neutralizes nested
 *   `<untrusted_*>` / `</untrusted_*>` breakout attempts and Crew wire-tag smuggling
 *   (`[CREW-SYNC]`, `[CREW-PUSHBACK]`, `[HEADHONCHO-DECISION]`), redacts sensitive
 *   secrets via `hooks/ledger.js` (`sanitizeText`, `findSensitiveMatch`) &
 *   `hooks/guard.js` (`findSecret`), truncates cleanly on UTF-8 code-point
 *   boundaries to `<= 8192` UTF-8 bytes default (`<= 16384` hard ceiling), and
 *   wraps in `<untrusted_external_human_data source="...">...</untrusted_external_human_data>`.
 * - On-demand CLI: `--list`, `--recipe <id>`, `--validate <json-path>`,
 *   `--check-env` (boolean `present: true|false` only — NEVER prints values),
 *   `--enclave`, `--cwd <dir>`, `--max-bytes <n>`, `--json` (`<= 8192` UTF-8 bytes).
 *
 * Zero external dependencies. Zero raw `fs` imports. Zero network imports.
 */

const path = require('path');

const {
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
} = require('../lib/fs-safe');
const {
  HEADHONCHO_FILE,
  CREW_POLICY_FILE,
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  SENSITIVE_TEXT,
  localLedgerFile,
  stripInvisibleChars,
  normalizeUnicode,
  decodeUrlPercent,
  isPureBase64Line,
  buildInspectionViews,
  findSensitiveMatch,
  sanitizeText,
} = require('../hooks/ledger');
const { findSecret, hasRemotePipeToShell } = require('../hooks/guard');
const { MAX_STDOUT_BYTES, MIN_STDOUT_BYTES } = require('./rollup');

const SCHEMA_VERSION = '1.0.0';
const DEFAULT_FENCE_MAX_BYTES = 8192;
const HARD_FENCE_MAX_BYTES = 16384;
const MIN_FENCE_MAX_BYTES = 256;
const MAX_CONNECTOR_CONFIG_BYTES = 256 * 1024;
const MAX_STORE_BYTES = 4 * 1024 * 1024;
const MAX_RAW_PAYLOAD_CHARS = 256 * 1024;
const MAX_TRAVERSE_DEPTH = 16;
const MAX_TRAVERSE_NODES = 2048;

const ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const ENV_VAR_REF_RE = /^\$\{[A-Z][A-Z0-9_]{1,63}\}$/;
const AUTH_HEADER_REF_RE = /^(?:Bearer|Basic|Token)\s+\$\{[A-Z][A-Z0-9_]{1,63}\}$/i;
const ALLOWED_TRANSPORTS = new Set(['stdio', 'streamable-http', 'sse']);
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UNSAFE_SHELL_BINARIES = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'ash',
  'csh',
  'tcsh',
  'fish',
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
]);

// ANSI CSI / OSC / DCS / PM / APC / 2-byte ESC / 8-bit CSI sequences.
const ANSI_ESCAPE_RE =
  /(?:\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[PX^_][^\u001B]*\u001B\\|\u001B[@-Z\\-_]|\u009B[0-?]*[ -/]*[@-~])/g;

// Residual C0/C1 control chars (preserving \n and \t) and Unicode bidi isolates/overrides.
const CONTROL_AND_BIDI_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Nested or breakout <untrusted_*> / </untrusted_*> tags (ASCII and fullwidth angle brackets).
const UNTRUSTED_TAG_SMUGGLE_RE =
  /[<\uFF1C]\s*(?:\/\s*)?untrusted_[^<\uFF1C>\uFF1E]*[>\uFF1E]?/gi;

// Crew / HeadHoncho wire-tag smuggling (ASCII and fullwidth square brackets).
const CREW_WIRE_TAG_SMUGGLE_RE =
  /[\[\uFF3B]\s*(?:CREW-(?:SYNC|PUSHBACK|[A-Z0-9_-]+)|HEADHONCHO-(?:DECISION|AUDIT|BRIEF|[A-Z0-9_-]+))\b[^\]\uFF3D]*[\]\uFF3D]?/gi;

// Provider-specific secret patterns augmenting hooks/ledger.js & hooks/guard.js.
const CONNECTOR_SECRET_RULES = Object.freeze([
  Object.freeze({ name: 'Linear API key', re: /\blin_api_[A-Za-z0-9]{12,}\b/ }),
  Object.freeze({ name: 'Notion integration token', re: /\b(?:secret_[A-Za-z0-9]{16,}|ntn_[A-Za-z0-9]{16,})\b/ }),
  Object.freeze({ name: 'Atlassian/Jira API token', re: /\bATATT[A-Za-z0-9_=+-]{16,}\b/ }),
  Object.freeze({
    name: 'LLM admin/service API key',
    re: /\bsk-(?:ant|proj|admin|svcacct|live|test)-[A-Za-z0-9_-]{12,}\b/,
  }),
  Object.freeze({
    name: 'literal Bearer/Basic/Token credential',
    re: /\b(?:Bearer|Basic|Token)\s+(?!\$\{[A-Z][A-Z0-9_]{1,63}\})[A-Za-z0-9._~+/=-]{8,}/i,
  }),
  Object.freeze({
    name: 'embedded URL credentials',
    re: /https?:\/\/[^/\s:@]+:[^/\s@]+@/i,
  }),
]);

// Global redaction patterns for fenceExternalMcpPayload (in addition to SENSITIVE_TEXT).
const CONNECTOR_SECRET_REDACT_RE =
  /(?:\blin_api_[A-Za-z0-9]{12,}\b|\b(?:secret_[A-Za-z0-9]{16,}|ntn_[A-Za-z0-9]{16,})\b|\bATATT[A-Za-z0-9_=+-]{16,}\b|\bsk-(?:ant|proj|admin|svcacct|live|test)-[A-Za-z0-9_-]{12,}\b|\b(?:Bearer|Basic|Token)\s+(?!\$\{[A-Z][A-Z0-9_]{1,63}\})[A-Za-z0-9._~+/=-]{8,}|https?:\/\/[^/\s:@]+:[^/\s@]+@)/gi;

const INLINE_ASSIGN_SECRET_REDACT_RE =
  /(\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|db[_-]?password|database[_-]?password|password|passwd|secret)\b\s*[:=]\s*["'`]?)([^"'`\s]{8,})(["'`]?)/gi;

const SECRET_KEY_NAME_RE =
  /(?:^|[_-])(?:token|secret|pat|api[_-]?key|access[_-]?key|private[_-]?key|pass(?:word|wd|phrase)?|auth(?:orization)?|credential|credentials|cookie|bearer|jwt|session[_-]?id|signing[_-]?key|x-api-key)(?:$|[_-])/i;

const PEM_PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----[\s\S]{0,16384}?(?:-----END (?:[A-Z0-9 ]{1,64} )?PRIVATE KEY-----|$)/gi;

const TOOL_LIST_KEYS = Object.freeze([
  'allowedTools',
  'tools',
  'alwaysAllow',
  'autoApprove',
  'enabledTools',
  'permittedTools',
  'toolAllowlist',
]);

const SINGLE_CONNECTOR_ROOT_KEYS = Object.freeze([
  'env',
  'allowedTools',
  'tools',
  'alwaysAllow',
  'autoApprove',
  'enabledTools',
  'permittedTools',
  'toolAllowlist',
  'command',
  'args',
  'headers',
  'auth',
  'credentials',
  'secrets',
  'url',
  'endpoint',
  'baseUrl',
  'base_url',
]);

function isSecretKeyName(keyName) {
  if (!keyName || typeof keyName !== 'string') return false;
  const snake = keyName.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  return SECRET_KEY_NAME_RE.test(keyName) || SECRET_KEY_NAME_RE.test(snake);
}

const MUTATING_TOOL_VERBS = new Set([
  'create',
  'write',
  'edit',
  'update',
  'upsert',
  'delete',
  'destroy',
  'remove',
  'drop',
  'truncate',
  'purge',
  'merge',
  'rebase',
  'push',
  'force',
  'post',
  'put',
  'patch',
  'append',
  'insert',
  'replace',
  'modify',
  'mutate',
  'set',
  'assign',
  'unassign',
  'approve',
  'reject',
  'close',
  'reopen',
  'cancel',
  'archive',
  'unarchive',
  'publish',
  'unpublish',
  'deploy',
  'rollback',
  'trigger',
  'dispatch',
  'rerun',
  'comment',
  'reply',
  'send',
  'invite',
  'revoke',
  'grant',
  'rotate',
  'transfer',
  'rename',
  'move',
  'copy',
  'fork',
  'sync',
  'import',
  'exec',
  'execute',
  'run',
  'eval',
  'bash',
  'shell',
  'apply',
  'commit',
  'tag',
  'release',
  'label',
  'add',
  'disable',
  'enable',
  'lock',
  'unlock',
]);

const ALWAYS_FORBIDDEN_TOOL_TOKENS = new Set([
  'create',
  'write',
  'edit',
  'update',
  'upsert',
  'delete',
  'destroy',
  'remove',
  'drop',
  'truncate',
  'purge',
  'merge',
  'rebase',
  'push',
  'force',
  'post',
  'put',
  'patch',
  'append',
  'insert',
  'replace',
  'modify',
  'mutate',
  'assign',
  'unassign',
  'approve',
  'reject',
  'reopen',
  'cancel',
  'archive',
  'unarchive',
  'publish',
  'unpublish',
  'rollback',
  'trigger',
  'dispatch',
  'rerun',
  'invite',
  'revoke',
  'grant',
  'rotate',
  'transfer',
  'rename',
  'exec',
  'execute',
  'eval',
  'bash',
  'shell',
  'disable',
  'enable',
  'unlock',
  'deploy',
  'commit',
  'apply',
  'send',
  'close',
  'release',
  'fork',
  'move',
  'import',
  'set',
  'lock',
  'add',
  'tag',
  'label',
  'copy',
  'sync',
  'comment',
  'reply',
]);

const READONLY_TOOL_PREFIXES = new Set([
  'get',
  'list',
  'read',
  'search',
  'query',
  'find',
  'fetch',
  'describe',
  'show',
  'view',
  'inspect',
  'check',
  'status',
  'count',
  'stats',
  'summary',
  'lookup',
  'resolve',
  'verify',
  'audit',
  'diff',
]);

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

const MCP_CONNECTOR_RECIPES = deepFreeze({
  'github-org': {
    id: 'github-org',
    title: 'GitHub Organization (Read-Only)',
    purpose: 'Read-only org, repository, PR, workflow run, issue, and security advisory readouts.',
    accessMode: 'read-only',
    enclaveAllowed: false,
    untrustedFenceTag: 'untrusted_external_human_data',
    requiredEnvVars: ['GITHUB_TOKEN'],
    alternativeEnvVars: [],
    optionalEnvVars: ['GITHUB_ORG'],
    allowedTools: [
      'list_org_repos',
      'get_repo',
      'list_pull_requests',
      'get_pull_request',
      'list_workflow_runs',
      'get_workflow_run',
      'list_security_advisories',
      'list_dependabot_alerts',
      'list_issues',
      'get_issue',
    ],
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    templateConfig: {
      id: 'github-org',
      accessMode: 'read-only',
      enclaveAllowed: false,
      transport: 'stdio',
      env: {
        GITHUB_TOKEN: '${GITHUB_TOKEN}',
      },
      allowedTools: [
        'list_org_repos',
        'get_repo',
        'list_pull_requests',
        'get_pull_request',
        'list_workflow_runs',
        'get_workflow_run',
        'list_security_advisories',
        'list_dependabot_alerts',
        'list_issues',
        'get_issue',
      ],
      maxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    },
  },
  linear: {
    id: 'linear',
    title: 'Linear Workspace (Read-Only)',
    purpose: 'Read-only cycle, issue, project, and team status readouts.',
    accessMode: 'read-only',
    enclaveAllowed: false,
    untrustedFenceTag: 'untrusted_external_human_data',
    requiredEnvVars: ['LINEAR_API_KEY'],
    alternativeEnvVars: [],
    optionalEnvVars: ['LINEAR_TEAM_ID'],
    allowedTools: [
      'list_cycles',
      'get_cycle',
      'list_issues',
      'get_issue',
      'list_projects',
      'get_project',
      'list_teams',
    ],
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    templateConfig: {
      id: 'linear',
      accessMode: 'read-only',
      enclaveAllowed: false,
      transport: 'stdio',
      env: {
        LINEAR_API_KEY: '${LINEAR_API_KEY}',
      },
      allowedTools: [
        'list_cycles',
        'get_cycle',
        'list_issues',
        'get_issue',
        'list_projects',
        'get_project',
        'list_teams',
      ],
      maxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    },
  },
  jira: {
    id: 'jira',
    title: 'Jira Cloud / Server (Read-Only)',
    purpose: 'Read-only sprint, issue, epic, and project status readouts.',
    accessMode: 'read-only',
    enclaveAllowed: false,
    untrustedFenceTag: 'untrusted_external_human_data',
    requiredEnvVars: ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'],
    alternativeEnvVars: [],
    optionalEnvVars: ['JIRA_PROJECT_KEY'],
    allowedTools: [
      'list_sprints',
      'get_sprint',
      'search_issues',
      'get_issue',
      'list_epics',
      'get_epic',
      'list_projects',
    ],
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    templateConfig: {
      id: 'jira',
      accessMode: 'read-only',
      enclaveAllowed: false,
      transport: 'stdio',
      env: {
        JIRA_BASE_URL: '${JIRA_BASE_URL}',
        JIRA_EMAIL: '${JIRA_EMAIL}',
        JIRA_API_TOKEN: '${JIRA_API_TOKEN}',
      },
      allowedTools: [
        'list_sprints',
        'get_sprint',
        'search_issues',
        'get_issue',
        'list_epics',
        'get_epic',
        'list_projects',
      ],
      maxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    },
  },
  notion: {
    id: 'notion',
    title: 'Notion Workspace (Read-Only)',
    purpose: 'Read-only board doc, KPI page, database query, and block children readouts.',
    accessMode: 'read-only',
    enclaveAllowed: false,
    untrustedFenceTag: 'untrusted_external_human_data',
    requiredEnvVars: ['NOTION_API_KEY'],
    alternativeEnvVars: [],
    optionalEnvVars: ['NOTION_ROOT_PAGE_ID'],
    allowedTools: [
      'get_page',
      'search_pages',
      'query_database',
      'get_database',
      'list_block_children',
    ],
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    templateConfig: {
      id: 'notion',
      accessMode: 'read-only',
      enclaveAllowed: false,
      transport: 'stdio',
      env: {
        NOTION_API_KEY: '${NOTION_API_KEY}',
      },
      allowedTools: [
        'get_page',
        'search_pages',
        'query_database',
        'get_database',
        'list_block_children',
      ],
      maxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    },
  },
  'cloud-billing': {
    id: 'cloud-billing',
    title: 'LLM & Cloud Billing (Read-Only)',
    purpose: 'Read-only LLM and cloud spend, budget status, token usage, and invoice readouts.',
    accessMode: 'read-only',
    enclaveAllowed: false,
    untrustedFenceTag: 'untrusted_external_human_data',
    requiredEnvVars: ['BILLING_READONLY_API_KEY'],
    alternativeEnvVars: [
      'OPENAI_ADMIN_READONLY_KEY',
      'ANTHROPIC_ADMIN_READONLY_KEY',
      'AWS_PROFILE',
    ],
    optionalEnvVars: [
      'OPENAI_ADMIN_READONLY_KEY',
      'ANTHROPIC_ADMIN_READONLY_KEY',
      'AWS_PROFILE',
    ],
    allowedTools: [
      'get_spend_summary',
      'get_budget_status',
      'list_cost_usage',
      'get_token_usage',
      'list_invoices',
    ],
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    templateConfig: {
      id: 'cloud-billing',
      accessMode: 'read-only',
      enclaveAllowed: false,
      transport: 'stdio',
      env: {
        BILLING_READONLY_API_KEY: '${BILLING_READONLY_API_KEY}',
      },
      allowedTools: [
        'get_spend_summary',
        'get_budget_status',
        'list_cost_usage',
        'get_token_usage',
        'list_invoices',
      ],
      maxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    },
  },
});

const RECIPE_IDS = Object.freeze(Object.keys(MCP_CONNECTOR_RECIPES));

function utf8Bytes(str) {
  return Buffer.byteLength(String(str || ''), 'utf8');
}

function serializedBytes(obj) {
  return Buffer.byteLength(JSON.stringify(obj) + '\n', 'utf8');
}

/**
 * Truncate a string cleanly to `<= maxBytes` UTF-8 bytes without splitting
 * multi-byte UTF-8 sequences or UTF-16 surrogate pairs.
 */
function truncateUtf8Safe(input, maxBytes) {
  const s = String(input || '');
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let out = '';
  let bytes = 0;
  for (const cp of s) {
    const cpBytes = Buffer.byteLength(cp, 'utf8');
    if (bytes + cpBytes > maxBytes) break;
    out += cp;
    bytes += cpBytes;
  }
  return out;
}

function sanitizeSourceLabel(rawSource) {
  const raw = String(rawSource || '');
  const stripped = stripInvisibleChars(raw.replace(ANSI_ESCAPE_RE, ''))
    .replace(CONTROL_AND_BIDI_RE, '')
    .trim();
  if (!stripped) return 'unknown-mcp';
  if (findConnectorSecret(stripped) || findSensitiveMatch(stripped)) {
    return 'redacted-source';
  }
  const safe = stripped
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.:/]+/, '')
    .replace(/(?<![-.:/])[-.:/]+$/, '')
    .slice(0, 64);
  return safe || 'unknown-mcp';
}

/**
 * Detect embedded secret literals across raw and multi-view decoded representations
 * (Unicode normalization, JSON escapes, URL percent encoding, Base64), composing
 * `hooks/guard.js` (`findSecret`) and `hooks/ledger.js` (`findSensitiveMatch`,
 * `buildInspectionViews`) plus MCP provider token rules.
 *
 * Returns a sanitized description (never the secret value) or `null`.
 */
function findConnectorSecret(value) {
  const str = String(value || '');
  if (!str) return null;

  const guardHit = findSecret(str, 'full');
  if (guardHit) {
    return sanitizeText(guardHit, 120);
  }

  const views = buildInspectionViews(str);
  for (const v of views) {
    const viewTag = v.view === 'raw' ? '' : ` (${v.view})`;
    for (const rule of CONNECTOR_SECRET_RULES) {
      if (rule.re.test(v.text)) {
        return `Embedded ${rule.name} detected${viewTag}.`;
      }
    }
  }

  const sensitiveHit = findSensitiveMatch(str);
  if (sensitiveHit && sensitiveHit.startsWith('[redacted-secret:')) {
    return `Embedded secret literal detected (${sensitiveHit.slice('[redacted-secret:'.length, -1)}).`;
  }

  return null;
}

function redactForMessage(text, maxLen = 180) {
  let s = String(text || '');
  CONNECTOR_SECRET_REDACT_RE.lastIndex = 0;
  s = s.replace(CONNECTOR_SECRET_REDACT_RE, '[redacted-secret]');
  CONNECTOR_SECRET_REDACT_RE.lastIndex = 0;
  SENSITIVE_TEXT.lastIndex = 0;
  s = s.replace(SENSITIVE_TEXT, '[redacted]');
  SENSITIVE_TEXT.lastIndex = 0;
  const cleaned = sanitizeText(s, maxLen);
  if (findConnectorSecret(cleaned) || findSensitiveMatch(cleaned) || findSecret(cleaned, 'full')) {
    return '[redacted-secret]';
  }
  return cleaned;
}

function normalizeToolSegment(rawTool) {
  const cleaned = normalizeUnicode(String(rawTool || ''))
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
  const segments = cleaned.split(/[:.]/);
  const tail = segments[segments.length - 1] || cleaned;
  return { cleaned, tail, segments };
}

function isMutatingToolName(rawTool) {
  const { cleaned, tail, segments } = normalizeToolSegment(rawTool);
  if (!cleaned) return true;
  if (
    cleaned === '*' ||
    cleaned.includes('*') ||
    cleaned === 'all' ||
    cleaned === 'any' ||
    cleaned.includes('/') ||
    cleaned.includes('\\') ||
    cleaned.includes('..')
  ) {
    return true;
  }
  if (segments.some((seg) => !seg)) return true;

  // Prefix namespace segments must never contain mutating verbs.
  for (let s = 0; s < segments.length - 1; s += 1) {
    const prefixTokens = segments[s].split(/[_-]+/).filter(Boolean);
    if (prefixTokens.length === 0) return true;
    for (const tok of prefixTokens) {
      if (MUTATING_TOOL_VERBS.has(tok) || ALWAYS_FORBIDDEN_TOOL_TOKENS.has(tok)) {
        return true;
      }
    }
  }

  const tokens = tail.split(/[_-]+/).filter(Boolean);
  if (tokens.length === 0) return true;
  if (MUTATING_TOOL_VERBS.has(tokens[0])) {
    return true;
  }
  const startsReadOnly = READONLY_TOOL_PREFIXES.has(tokens[0]);
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (startsReadOnly ? ALWAYS_FORBIDDEN_TOOL_TOKENS.has(tok) : MUTATING_TOOL_VERBS.has(tok)) {
      return true;
    }
  }
  return false;
}

function hasReadOnlyToolPrefix(rawTool) {
  const { tail } = normalizeToolSegment(rawTool);
  const tokens = tail.split(/[_-]+/).filter(Boolean);
  return tokens.length > 0 && READONLY_TOOL_PREFIXES.has(tokens[0]);
}

function readJsonStoreFailClosed(filePath, label) {
  try {
    assertNoAncestorSymlinks(filePath, label);
    const st = assertNotSymlinkIfExists(filePath, label);
    if (!st) return { exists: false, data: null, error: null };
    const raw = readRegularFileBounded(filePath, MAX_STORE_BYTES, label);
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { exists: true, data: null, error: `${label} root must be a JSON object` };
    }
    return { exists: true, data: parsed, error: null };
  } catch (err) {
    return {
      exists: true,
      data: null,
      error: sanitizeText(err && err.message ? err.message : `Unable to read ${label}`, 160),
    };
  }
}

/**
 * Determine whether regulated enclave isolation blocks external MCP connectors.
 * Fails closed on `--enclave`, regulated compartments (`cmmc|finsec|hipaa`),
 * unknown compartments, non-empty `enclaveId`, enclave env flags, or tampered/symlinked
 * workspace governance stores when `options.cwd` is specified.
 */
function resolveEnclaveStatus(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const env = isPlainObject(opts.env) ? opts.env : process.env;
  const reasons = [];
  let compartment = 'commercial';
  let enclaveId = null;

  if (opts.enclave === true) {
    reasons.push('Explicit --enclave isolation mode is active');
  }

  if (typeof opts.enclaveId === 'string' && opts.enclaveId.trim()) {
    enclaveId = sanitizeText(opts.enclaveId.trim(), 64);
    reasons.push('Explicit enclaveId is configured');
  }

  if (opts.compartment !== undefined && opts.compartment !== null && opts.compartment !== '') {
    const normComp = String(opts.compartment).trim().toLowerCase();
    compartment = normComp;
    if (REGULATED_COMPARTMENTS.has(normComp)) {
      reasons.push(`Regulated compartment "${normComp}" forbids external MCP connectors`);
    } else if (!COMPARTMENTS.includes(normComp)) {
      reasons.push(`Unrecognized compartment "${sanitizeText(normComp, 32)}" fails closed`);
    }
  }

  const envEnclaveFlag =
    String(env.CREW_ENCLAVE || '').trim().toLowerCase() === '1' ||
    String(env.CREW_ENCLAVE || '').trim().toLowerCase() === 'true' ||
    String(env.HEADHONCHO_ENCLAVE || '').trim().toLowerCase() === '1' ||
    String(env.HEADHONCHO_ENCLAVE || '').trim().toLowerCase() === 'true';
  if (envEnclaveFlag) {
    reasons.push('Environment enclave flag (CREW_ENCLAVE / HEADHONCHO_ENCLAVE) is active');
  }
  if (typeof env.CREW_ENCLAVE_ID === 'string' && env.CREW_ENCLAVE_ID.trim()) {
    enclaveId = enclaveId || sanitizeText(env.CREW_ENCLAVE_ID.trim(), 64);
    reasons.push('Environment CREW_ENCLAVE_ID is set');
  }

  if (typeof opts.cwd === 'string' && opts.cwd.trim()) {
    const absCwd = path.resolve(opts.cwd.trim());
    const localPath = localLedgerFile(absCwd, env);
    for (const [storePath, label] of [
      [localPath, 'local headhoncho ledger'],
      [path.join(absCwd, HEADHONCHO_FILE), HEADHONCHO_FILE],
      [path.join(absCwd, CREW_POLICY_FILE), CREW_POLICY_FILE],
    ]) {
      const res = readJsonStoreFailClosed(storePath, label);
      if (res.error) {
        reasons.push(`Fail-closed: unreadable or unsafe ${label}`);
        continue;
      }
      if (!res.exists || !res.data) continue;
      if (res.data.enclave === true) {
        reasons.push(`${label} enables enclave mode`);
      }
      if (typeof res.data.enclaveId === 'string' && res.data.enclaveId.trim()) {
        enclaveId = enclaveId || sanitizeText(res.data.enclaveId.trim(), 64);
        reasons.push(`${label} specifies enclaveId`);
      }
      if (res.data.compartment !== undefined && res.data.compartment !== null && res.data.compartment !== '') {
        const storeComp = String(res.data.compartment).trim().toLowerCase();
        if (REGULATED_COMPARTMENTS.has(storeComp)) {
          compartment = storeComp;
          reasons.push(`${label} sets regulated compartment "${storeComp}"`);
        } else if (!COMPARTMENTS.includes(storeComp)) {
          compartment = storeComp;
          reasons.push(`${label} sets unrecognized compartment (fail-closed)`);
        }
      }
    }
  }

  return {
    enclaveActive: reasons.length > 0,
    compartment: COMPARTMENTS.includes(compartment) ? compartment : 'unknown',
    enclaveId,
    reasons: [...new Set(reasons)],
  };
}

function extractEnvVarNameFromRef(ref) {
  if (typeof ref !== 'string') return null;
  if (!ENV_VAR_REF_RE.test(ref)) return null;
  return ref.slice(2, -1);
}

function validateSingleConnectorConfig(config, options = {}, pathPrefix = '') {
  const violations = [];
  const warnings = [];
  const prefix = pathPrefix ? `${pathPrefix}.` : '';

  const addViolation = (code, field, message) => {
    violations.push({
      code,
      field: field ? redactForMessage(field, 96) : '(root)',
      message: redactForMessage(message, 180),
    });
  };

  if (!isPlainObject(config)) {
    addViolation('INVALID_CONFIG', pathPrefix || '(root)', 'Connector config must be a plain JSON object');
    return { connector: null, violations, warnings };
  }

  const rawId =
    config.id ?? config.recipe ?? config.connector ?? options.recipeId ?? null;
  let recipe = null;
  let connectorId = null;

  if (rawId !== null && rawId !== undefined && rawId !== '') {
    if (typeof rawId !== 'string') {
      addViolation('INVALID_RECIPE_ID', `${prefix}id`, 'Connector id/recipe must be a string');
    } else {
      const normId = rawId.trim().toLowerCase();
      connectorId = normId;
      if (Object.prototype.hasOwnProperty.call(MCP_CONNECTOR_RECIPES, normId)) {
        recipe = MCP_CONNECTOR_RECIPES[normId];
      } else {
        connectorId = redactForMessage(normId, 48);
        addViolation(
          'UNKNOWN_CONNECTOR_RECIPE',
          `${prefix}id`,
          `Unknown MCP connector recipe "${redactForMessage(normId, 48)}"; allowed: ${RECIPE_IDS.join(', ')}`
        );
      }
    }
  }

  if (config.enclaveAllowed === true) {
    addViolation(
      'ENCLAVE_POLICY_VIOLATION',
      `${prefix}enclaveAllowed`,
      'External MCP connectors must keep enclaveAllowed: false'
    );
  }

  if (config.accessMode !== undefined) {
    const mode = String(config.accessMode || '').trim().toLowerCase();
    if (mode !== 'read-only' && mode !== 'readonly') {
      addViolation(
        'NON_READONLY_ACCESS_MODE',
        `${prefix}accessMode`,
        'External MCP connectors must enforce accessMode "read-only"'
      );
    }
  }

  if (config.transport !== undefined) {
    const transport = String(config.transport || '').trim().toLowerCase();
    if (!ALLOWED_TRANSPORTS.has(transport)) {
      addViolation(
        'INVALID_TRANSPORT',
        `${prefix}transport`,
        `Unsupported MCP transport; allowed: ${[...ALLOWED_TRANSPORTS].join(', ')}`
      );
    }
  }

  if (config.maxPayloadBytes !== undefined) {
    const n = config.maxPayloadBytes;
    if (!Number.isInteger(n) || n < MIN_FENCE_MAX_BYTES || n > HARD_FENCE_MAX_BYTES) {
      addViolation(
        'INVALID_MAX_PAYLOAD_BYTES',
        `${prefix}maxPayloadBytes`,
        `maxPayloadBytes must be an integer in [${MIN_FENCE_MAX_BYTES}, ${HARD_FENCE_MAX_BYTES}]`
      );
    }
  }

  // Validate command/args for shell wrappers, curl|sh, or literal credential flags
  if (config.command !== undefined) {
    if (typeof config.command !== 'string' || !config.command.trim()) {
      addViolation('INVALID_COMMAND', `${prefix}command`, 'command must be a non-empty string');
    } else {
      const baseCmd = (config.command.trim().split(/[\\/]/).pop() || '')
        .replace(/(?<![. ])[. ]+$/, '')
        .toLowerCase();
      if (UNSAFE_SHELL_BINARIES.has(baseCmd) || /[|;&`$<>]/.test(config.command)) {
        addViolation(
          'UNSAFE_COMMAND_FORBIDDEN',
          `${prefix}command`,
          'Shell wrapper commands and shell metacharacters are forbidden in MCP connector configs'
        );
      }
    }
  }

  if (config.args !== undefined) {
    if (!Array.isArray(config.args)) {
      addViolation('INVALID_ARGS', `${prefix}args`, 'args must be an array of strings');
    } else {
      for (let idx = 0; idx < config.args.length; idx += 1) {
        const arg = config.args[idx];
        if (typeof arg !== 'string') {
          addViolation('INVALID_ARGS', `${prefix}args[${idx}]`, 'Each arg must be a string');
          continue;
        }
        if (hasRemotePipeToShell(arg)) {
          addViolation(
            'UNSAFE_COMMAND_FORBIDDEN',
            `${prefix}args[${idx}]`,
            'Remote pipe-to-shell execution is forbidden in MCP connector args'
          );
        }
        // Reject `--token=<literal>` / `-p=<literal>` and `["--password", "<literal>"]`
        const eqMatch = /^--?([A-Za-z][A-Za-z0-9_-]{1,63})=(.*)$/.exec(arg);
        if (eqMatch && isSecretKeyName(eqMatch[1])) {
          const val = eqMatch[2];
          if (!ENV_VAR_REF_RE.test(val) && !AUTH_HEADER_REF_RE.test(val)) {
            addViolation(
              'EMBEDDED_SECRET_LITERAL',
              `${prefix}args[${idx}]`,
              `INV-16 violation: secret-bearing CLI flag "--${redactForMessage(eqMatch[1], 32)}" must use \${ENV_VAR} reference only`
            );
          }
        } else {
          const flagMatch = /^--?([A-Za-z][A-Za-z0-9_-]{1,63})$/.exec(arg);
          if (flagMatch && isSecretKeyName(flagMatch[1]) && idx + 1 < config.args.length) {
            const nextVal = config.args[idx + 1];
            if (typeof nextVal === 'string' && !ENV_VAR_REF_RE.test(nextVal) && !AUTH_HEADER_REF_RE.test(nextVal)) {
              addViolation(
                'EMBEDDED_SECRET_LITERAL',
                `${prefix}args[${idx + 1}]`,
                `INV-16 violation: value for CLI flag "--${redactForMessage(flagMatch[1], 32)}" must use \${ENV_VAR} reference only`
              );
            }
          }
        }
      }
    }
  }

  // Validate URL / endpoint fields (no cleartext http://, file://, embedded user:pass@, or secret query/fragment params)
  for (const urlField of ['url', 'endpoint', 'baseUrl', 'base_url']) {
    if (config[urlField] !== undefined) {
      const val = config[urlField];
      if (typeof val !== 'string' || !val.trim()) {
        addViolation('INVALID_ENDPOINT', `${prefix}${urlField}`, `${urlField} must be a non-empty string`);
      } else if (!ENV_VAR_REF_RE.test(val)) {
        if (/^https?:\/\/[^/\s:@]+:[^/\s@]+@/i.test(val)) {
          addViolation(
            'EMBEDDED_SECRET_LITERAL',
            `${prefix}${urlField}`,
            'Endpoint URL must not embed credentials; use ${ENV_VAR} references'
          );
        } else if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[^\s]*)?$/.test(val)) {
          addViolation(
            'ENV_VAR_REF_REQUIRED',
            `${prefix}${urlField}`,
            `${urlField} must be an \${ENV_VAR} reference or credential-free https:// URL`
          );
        } else {
          // Inspect query & fragment params for secret-bearing keys (e.g. ?token=..., #api_key=...)
          const qIdx = val.search(/[?#]/);
          if (qIdx >= 0) {
            const tail = val.slice(qIdx + 1);
            for (const pair of tail.split(/[&#?]/)) {
              const eq = pair.indexOf('=');
              if (eq <= 0) continue;
              const paramKey = decodeUrlPercent(pair.slice(0, eq).trim());
              const paramVal = pair.slice(eq + 1).trim();
              if (isSecretKeyName(paramKey) && !ENV_VAR_REF_RE.test(paramVal)) {
                addViolation(
                  'EMBEDDED_SECRET_LITERAL',
                  `${prefix}${urlField}`,
                  `INV-16 violation: secret-bearing URL parameter "${redactForMessage(paramKey, 32)}" must not embed literal credentials`
                );
                break;
              }
            }
          }
        }
      }
    }
  }

  // Validate `env` object strictly: every value MUST match `${ENV_VAR}`
  const referencedEnvVars = new Set();
  if (config.env !== undefined) {
    if (!isPlainObject(config.env)) {
      addViolation('INVALID_ENV_MAP', `${prefix}env`, 'env must be a plain object mapping VAR -> "${VAR}"');
    } else {
      for (const key of Object.keys(config.env)) {
        if (FORBIDDEN_OBJECT_KEYS.has(key)) {
          addViolation('FORBIDDEN_KEY', `${prefix}env.${key}`, 'Prototype-polluting key is forbidden');
          continue;
        }
        const fieldPath = `${prefix}env.${key}`;
        if (!ENV_VAR_NAME_RE.test(key)) {
          addViolation(
            'INVALID_ENV_VAR_NAME',
            fieldPath,
            'Env var key must match ^[A-Z][A-Z0-9_]{1,63}$'
          );
        }
        const val = config.env[key];
        if (typeof val !== 'string') {
          addViolation(
            'ENV_VAR_REF_REQUIRED',
            fieldPath,
            'INV-16 violation: env values must be ${ENV_VAR} string references only'
          );
          continue;
        }
        const secretHit = findConnectorSecret(val);
        if (secretHit) {
          addViolation(
            'EMBEDDED_SECRET_LITERAL',
            fieldPath,
            `INV-16 violation: ${secretHit} Use \${${ENV_VAR_NAME_RE.test(key) ? key : 'ENV_VAR'}} instead.`
          );
        }
        if (!ENV_VAR_REF_RE.test(val)) {
          addViolation(
            'ENV_VAR_REF_REQUIRED',
            fieldPath,
            'INV-16 violation: literal values are forbidden in env; use exact ${ENV_VAR} reference format'
          );
        } else {
          const refName = extractEnvVarNameFromRef(val);
          if (refName) referencedEnvVars.add(refName);
        }
      }
    }
  }

  // Validate `headers`, `auth`, `credentials`, `secrets` objects
  for (const containerKey of ['headers', 'auth', 'credentials', 'secrets']) {
    if (config[containerKey] === undefined) continue;
    const container = config[containerKey];
    if (!isPlainObject(container)) {
      addViolation(
        'INVALID_AUTH_SECTION',
        `${prefix}${containerKey}`,
        `${containerKey} must be a plain object`
      );
      continue;
    }
    for (const key of Object.keys(container)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        addViolation('FORBIDDEN_KEY', `${prefix}${containerKey}.${key}`, 'Prototype-polluting key is forbidden');
        continue;
      }
      const fieldPath = `${prefix}${containerKey}.${key}`;
      const val = container[key];
      const isAuthField =
        containerKey !== 'headers' || isSecretKeyName(key) || /^authorization$/i.test(key);
      if (typeof val === 'string') {
        const secretHit = findConnectorSecret(val);
        if (secretHit) {
          addViolation(
            'EMBEDDED_SECRET_LITERAL',
            fieldPath,
            `INV-16 violation: ${secretHit}`
          );
        }
        if (isAuthField) {
          const okAuthHeader =
            containerKey === 'headers' && /^authorization$/i.test(key) && AUTH_HEADER_REF_RE.test(val);
          if (!ENV_VAR_REF_RE.test(val) && !okAuthHeader) {
            addViolation(
              'ENV_VAR_REF_REQUIRED',
              fieldPath,
              'INV-16 violation: auth/secret header values must reference ${ENV_VAR} only'
            );
          } else {
            const m = /\$\{([A-Z][A-Z0-9_]{1,63})\}/.exec(val);
            if (m) referencedEnvVars.add(m[1]);
          }
        }
      } else if (isAuthField) {
        addViolation(
          'ENV_VAR_REF_REQUIRED',
          fieldPath,
          'INV-16 violation: auth/secret values must be ${ENV_VAR} string references'
        );
      }
    }
  }

  // Validate recipe requiredEnvVars when recipe is known and env/auth map is present (or check completeness)
  if (recipe && config.env !== undefined && isPlainObject(config.env)) {
    const missingRequired = recipe.requiredEnvVars.filter((v) => !referencedEnvVars.has(v));
    const hasAlternative =
      Array.isArray(recipe.alternativeEnvVars) &&
      recipe.alternativeEnvVars.length > 0 &&
      recipe.alternativeEnvVars.some((v) => referencedEnvVars.has(v));
    if (missingRequired.length > 0 && !hasAlternative) {
      warnings.push(
        `Recipe "${recipe.id}" typically references env var(s): ${missingRequired.join(', ')}`
      );
    }
  }

  // Validate read-only tool allowlist (`allowedTools`, `tools`, and client alias keys)
  let hasExplicitToolList = false;
  for (const toolListKey of TOOL_LIST_KEYS) {
    if (config[toolListKey] === undefined) continue;
    const list = config[toolListKey];
    if (!Array.isArray(list)) {
      addViolation('INVALID_TOOL_LIST', `${prefix}${toolListKey}`, `${toolListKey} must be an array of tool names`);
      continue;
    }
    if ((toolListKey === 'allowedTools' || toolListKey === 'tools') && list.length > 0) {
      hasExplicitToolList = true;
    }
    const recipeAllowSet = recipe ? new Set(recipe.allowedTools.map((t) => t.toLowerCase())) : null;
    list.forEach((toolName, idx) => {
      const fieldPath = `${prefix}${toolListKey}[${idx}]`;
      if (typeof toolName !== 'string' || !toolName.trim()) {
        addViolation('INVALID_TOOL_NAME', fieldPath, 'Tool name must be a non-empty string');
        return;
      }
      const { cleaned, tail } = normalizeToolSegment(toolName);
      if (cleaned === '*' || cleaned.includes('*') || cleaned === 'all' || cleaned === 'any') {
        addViolation(
          'WILDCARD_TOOL_FORBIDDEN',
          fieldPath,
          'Wildcard tool allowlists are forbidden; enumerate explicit read-only tools'
        );
        return;
      }
      if (isMutatingToolName(toolName)) {
        addViolation(
          'MUTATING_TOOL_FORBIDDEN',
          fieldPath,
          `Mutating tool "${redactForMessage(toolName, 64)}" is forbidden on read-only MCP connectors`
        );
        return;
      }
      if (recipeAllowSet) {
        const singleSafeNamespaceMatch =
          /^[a-z0-9_-]+:[a-z0-9_-]+$/.test(cleaned) && recipeAllowSet.has(tail);
        if (!recipeAllowSet.has(cleaned) && !singleSafeNamespaceMatch) {
          addViolation(
            'TOOL_NOT_IN_ALLOWLIST',
            fieldPath,
            `Tool "${redactForMessage(toolName, 64)}" is outside "${recipe.id}" read-only allowlist`
          );
        }
      } else if (!hasReadOnlyToolPrefix(toolName)) {
        addViolation(
          'TOOL_NOT_IN_ALLOWLIST',
          fieldPath,
          `Tool "${redactForMessage(toolName, 64)}" does not match an explicit read-only tool verb`
        );
      }
    });
  }

  if (!hasExplicitToolList) {
    addViolation(
      'MISSING_TOOL_ALLOWLIST',
      `${prefix}allowedTools`,
      'Read-only MCP connector configs must declare a non-empty allowedTools (or tools) array'
    );
  }

  // Deep recursive INV-16 scan across ALL config values (catches secrets anywhere in object)
  let visitedNodes = 0;
  const seenObjects = new Set();
  const recordedSecretFields = new Set(
    violations.filter((v) => v.code === 'EMBEDDED_SECRET_LITERAL').map((v) => v.field)
  );
  const recordedEnvRefFields = new Set(
    violations.filter((v) => v.code === 'ENV_VAR_REF_REQUIRED').map((v) => v.field)
  );

  function scanValue(node, fieldPath, keyName, depth) {
    if (depth > MAX_TRAVERSE_DEPTH || visitedNodes >= MAX_TRAVERSE_NODES) {
      addViolation(
        'CONFIG_COMPLEXITY_LIMIT',
        fieldPath || '(root)',
        'Connector config exceeds maximum nesting depth or node count'
      );
      return;
    }
    visitedNodes += 1;

    if (typeof node === 'string') {
      const secretHit = findConnectorSecret(node);
      if (secretHit && !recordedSecretFields.has(fieldPath)) {
        recordedSecretFields.add(fieldPath);
        addViolation('EMBEDDED_SECRET_LITERAL', fieldPath, `INV-16 violation: ${secretHit}`);
      }
      if (
        keyName &&
        isSecretKeyName(keyName) &&
        !ENV_VAR_REF_RE.test(node) &&
        !AUTH_HEADER_REF_RE.test(node) &&
        !recordedEnvRefFields.has(fieldPath)
      ) {
        recordedEnvRefFields.add(fieldPath);
        addViolation(
          'ENV_VAR_REF_REQUIRED',
          fieldPath,
          `INV-16 violation: secret-bearing field "${redactForMessage(keyName, 48)}" must use \${ENV_VAR} reference only`
        );
      }
      return;
    }

    if (node === null || typeof node !== 'object') {
      if (keyName && isSecretKeyName(keyName) && !recordedEnvRefFields.has(fieldPath)) {
        recordedEnvRefFields.add(fieldPath);
        addViolation(
          'ENV_VAR_REF_REQUIRED',
          fieldPath,
          `INV-16 violation: secret-bearing field "${redactForMessage(keyName, 48)}" must be an \${ENV_VAR} string reference`
        );
      }
      return;
    }

    if (seenObjects.has(node)) {
      addViolation('CIRCULAR_CONFIG', fieldPath || '(root)', 'Circular reference in connector config');
      return;
    }
    seenObjects.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        scanValue(node[i], `${fieldPath}[${i}]`, null, depth + 1);
      }
      return;
    }

    for (const k of Object.keys(node)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        addViolation('FORBIDDEN_KEY', fieldPath ? `${fieldPath}.${k}` : k, 'Prototype-polluting key is forbidden');
        continue;
      }
      const nextPath = fieldPath ? `${fieldPath}.${k}` : k;
      const keySecretHit = findConnectorSecret(k);
      if (keySecretHit) {
        addViolation(
          'EMBEDDED_SECRET_LITERAL',
          fieldPath || '(root)',
          `INV-16 violation: ${keySecretHit} (found in object key)`
        );
      }
      scanValue(node[k], nextPath, k, depth + 1);
    }
  }

  scanValue(config, pathPrefix || '', null, 0);

  return {
    connector: connectorId,
    recipeId: recipe ? recipe.id : null,
    violations,
    warnings,
  };
}

/**
 * Validate a declarative MCP connector config under HeadHoncho INV-16,
 * read-only allowlist, and regulated enclave isolation rails.
 *
 * Supports both single-connector objects and `{ mcpServers: { ... } }` maps.
 */
function validateConnectorConfig(config, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const enclaveStatus = resolveEnclaveStatus(opts);
  const violations = [];
  const warnings = [];

  if (enclaveStatus.enclaveActive) {
    violations.push({
      code: 'ENCLAVE_BLOCKED',
      field: '(enclave)',
      message: `External MCP connectors are blocked in enclave / regulated compartment "${enclaveStatus.compartment}": ${enclaveStatus.reasons.join('; ')}`,
    });
  }

  let connector = null;
  let recipeId = null;

  if (!isPlainObject(config)) {
    violations.push({
      code: 'INVALID_CONFIG',
      field: '(root)',
      message: 'Connector config must be a plain JSON object',
    });
  } else if (Object.prototype.hasOwnProperty.call(config, 'mcpServers')) {
    if (!isPlainObject(config.mcpServers)) {
      violations.push({
        code: 'INVALID_CONFIG',
        field: 'mcpServers',
        message: 'mcpServers must be a plain JSON object mapping server names to connector configs',
      });
    } else {
      const serverNames = Object.keys(config.mcpServers);
      if (serverNames.length === 0) {
        violations.push({
          code: 'EMPTY_MCP_SERVERS',
          field: 'mcpServers',
          message: 'mcpServers map must contain at least one connector entry',
        });
      } else {
        connector = serverNames.map((n) => redactForMessage(n, 48)).join(',');
        for (const name of serverNames) {
          if (FORBIDDEN_OBJECT_KEYS.has(name)) {
            violations.push({
              code: 'FORBIDDEN_KEY',
              field: `mcpServers.${name}`,
              message: 'Prototype-polluting key is forbidden',
            });
            continue;
          }
          const keySecret = findConnectorSecret(name);
          if (keySecret) {
            violations.push({
              code: 'EMBEDDED_SECRET_LITERAL',
              field: 'mcpServers',
              message: `INV-16 violation: ${keySecret} (found in mcpServers key)`,
            });
          }
          const entry = config.mcpServers[name];
          const inferredRecipe = Object.prototype.hasOwnProperty.call(MCP_CONNECTOR_RECIPES, name)
            ? name
            : undefined;
          const res = validateSingleConnectorConfig(
            entry,
            { ...opts, recipeId: opts.recipeId || inferredRecipe },
            `mcpServers.${redactForMessage(name, 48)}`
          );
          violations.push(...res.violations);
          warnings.push(...res.warnings);
        }
      }
    }

    // Reject mixed root single-connector fields alongside `mcpServers` and scan ALL sibling root keys
    if (config.enclaveAllowed === true) {
      violations.push({
        code: 'ENCLAVE_POLICY_VIOLATION',
        field: 'enclaveAllowed',
        message: 'External MCP connectors must keep enclaveAllowed: false',
      });
    }
    if (config.accessMode !== undefined) {
      const mode = String(config.accessMode || '').trim().toLowerCase();
      if (mode !== 'read-only' && mode !== 'readonly') {
        violations.push({
          code: 'NON_READONLY_ACCESS_MODE',
          field: 'accessMode',
          message: 'External MCP connectors must enforce accessMode "read-only"',
        });
      }
    }
    for (const rootKey of SINGLE_CONNECTOR_ROOT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(config, rootKey)) {
        violations.push({
          code: 'MIXED_CONNECTOR_SCHEMA',
          field: rootKey,
          message: `Root field "${rootKey}" cannot be combined with mcpServers map`,
        });
      }
    }
    const siblingRoot = {};
    for (const k of Object.keys(config)) {
      if (k === 'mcpServers') continue;
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        violations.push({
          code: 'FORBIDDEN_KEY',
          field: k,
          message: 'Prototype-polluting key is forbidden',
        });
        continue;
      }
      siblingRoot[k] = config[k];
    }
    if (Object.keys(siblingRoot).length > 0) {
      // Scan sibling root keys recursively for INV-16 secrets, secret-bearing fields, and prototype keys
      const seenSiblings = new Set();
      let siblingNodes = 0;
      const scanSibling = (node, fp, kName, depth) => {
        if (depth > MAX_TRAVERSE_DEPTH || siblingNodes >= MAX_TRAVERSE_NODES) {
          violations.push({
            code: 'CONFIG_COMPLEXITY_LIMIT',
            field: redactForMessage(fp || '(root)', 96),
            message: 'Connector config exceeds maximum nesting depth or node count',
          });
          return;
        }
        siblingNodes += 1;
        if (typeof node === 'string') {
          const hit = findConnectorSecret(node);
          if (hit) {
            violations.push({
              code: 'EMBEDDED_SECRET_LITERAL',
              field: redactForMessage(fp, 96),
              message: `INV-16 violation: ${redactForMessage(hit, 140)}`,
            });
          }
          if (kName && isSecretKeyName(kName) && !ENV_VAR_REF_RE.test(node) && !AUTH_HEADER_REF_RE.test(node)) {
            violations.push({
              code: 'ENV_VAR_REF_REQUIRED',
              field: redactForMessage(fp, 96),
              message: `INV-16 violation: secret-bearing field "${redactForMessage(kName, 48)}" must use \${ENV_VAR} reference only`,
            });
          }
          return;
        }
        if (node === null || typeof node !== 'object') {
          if (kName && isSecretKeyName(kName)) {
            violations.push({
              code: 'ENV_VAR_REF_REQUIRED',
              field: redactForMessage(fp, 96),
              message: `INV-16 violation: secret-bearing field "${redactForMessage(kName, 48)}" must be an \${ENV_VAR} string reference`,
            });
          }
          return;
        }
        if (seenSiblings.has(node)) {
          violations.push({
            code: 'CIRCULAR_CONFIG',
            field: redactForMessage(fp || '(root)', 96),
            message: 'Circular reference in connector config',
          });
          return;
        }
        seenSiblings.add(node);
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i += 1) {
            scanSibling(node[i], `${fp}[${i}]`, null, depth + 1);
          }
          return;
        }
        for (const key of Object.keys(node)) {
          if (FORBIDDEN_OBJECT_KEYS.has(key)) {
            violations.push({
              code: 'FORBIDDEN_KEY',
              field: redactForMessage(fp ? `${fp}.${key}` : key, 96),
              message: 'Prototype-polluting key is forbidden',
            });
            continue;
          }
          const kHit = findConnectorSecret(key);
          if (kHit) {
            violations.push({
              code: 'EMBEDDED_SECRET_LITERAL',
              field: redactForMessage(fp || '(root)', 96),
              message: `INV-16 violation: ${redactForMessage(kHit, 140)} (found in object key)`,
            });
          }
          scanSibling(node[key], fp ? `${fp}.${key}` : key, key, depth + 1);
        }
      };
      scanSibling(siblingRoot, '', null, 0);
    }
  } else {
    const res = validateSingleConnectorConfig(config, opts, '');
    connector = res.connector;
    recipeId = res.recipeId;
    violations.push(...res.violations);
    warnings.push(...res.warnings);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    valid: violations.length === 0,
    connector,
    recipeId,
    enclaveBlocked: enclaveStatus.enclaveActive,
    compartment: enclaveStatus.compartment,
    enclaveReasons: enclaveStatus.reasons,
    violationCount: violations.length,
    violations,
    warnings,
  };
}

function redactPayloadLine(line) {
  let redactedCount = 0;
  let current = line;

  CONNECTOR_SECRET_REDACT_RE.lastIndex = 0;
  current = current.replace(CONNECTOR_SECRET_REDACT_RE, () => {
    redactedCount += 1;
    return '[redacted-secret]';
  });
  CONNECTOR_SECRET_REDACT_RE.lastIndex = 0;

  INLINE_ASSIGN_SECRET_REDACT_RE.lastIndex = 0;
  current = current.replace(INLINE_ASSIGN_SECRET_REDACT_RE, (full, prefix, val, suffix) => {
    if (ENV_VAR_REF_RE.test(val) || /^\[redacted[^\]]*\]$/i.test(val)) return full;
    redactedCount += 1;
    return `${prefix}[redacted-secret]${suffix}`;
  });
  INLINE_ASSIGN_SECRET_REDACT_RE.lastIndex = 0;

  SENSITIVE_TEXT.lastIndex = 0;
  current = current.replace(SENSITIVE_TEXT, () => {
    redactedCount += 1;
    return '[redacted]';
  });
  SENSITIVE_TEXT.lastIndex = 0;

  // Multi-view RT-GATE-01 pass (catches Base64, URL-encoded, JSON-escaped, or Unicode-obfuscated secrets)
  if (findSensitiveMatch(current) || findSecret(current, 'full') || findConnectorSecret(current)) {
    const tokens = current.split(/(\s+)/);
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok || /^\s+$/.test(tok)) continue;
      if (findSensitiveMatch(tok) || findSecret(tok, 'full') || findConnectorSecret(tok)) {
        tokens[i] = '[redacted-secret]';
        redactedCount += 1;
      }
    }
    current = tokens.join('');
  }

  // Whole-line fallback via hooks/ledger.js sanitizeText if multi-token obfuscation remains
  if (findSensitiveMatch(current) || findSecret(current, 'full') || findConnectorSecret(current)) {
    const fallback = sanitizeText(current, Math.max(current.length + 32, 256));
    redactedCount += 1;
    if (findSensitiveMatch(fallback) || findSecret(fallback, 'full') || findConnectorSecret(fallback)) {
      current = '[redacted-secret]';
    } else {
      current = fallback;
    }
  }

  return { line: current, redactedCount };
}

function neutralizeTagsToFixedPoint(text) {
  let current = text;
  let neutralizedTags = 0;
  let neutralizedWireTags = 0;

  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;

    UNTRUSTED_TAG_SMUGGLE_RE.lastIndex = 0;
    const afterUntrusted = current.replace(UNTRUSTED_TAG_SMUGGLE_RE, () => {
      neutralizedTags += 1;
      changed = true;
      return '[neutralized-untrusted-tag]';
    });
    UNTRUSTED_TAG_SMUGGLE_RE.lastIndex = 0;

    CREW_WIRE_TAG_SMUGGLE_RE.lastIndex = 0;
    const afterWire = afterUntrusted.replace(CREW_WIRE_TAG_SMUGGLE_RE, () => {
      neutralizedWireTags += 1;
      changed = true;
      return '[neutralized-wire-tag]';
    });
    CREW_WIRE_TAG_SMUGGLE_RE.lastIndex = 0;

    current = afterWire;
    if (!changed) break;
  }

  return { text: current, neutralizedTags, neutralizedWireTags };
}

/**
 * Sanitize and fence an untrusted external MCP response payload inside
 * `<untrusted_external_human_data source="...">...</untrusted_external_human_data>`.
 *
 * Returns `{ fenced, source, bytes, originalBytes, maxBytes, truncated,
 * neutralizedTags, neutralizedWireTags, redactedSecrets }`.
 */
function fenceExternalMcpPayload(source, rawPayload, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const requestedCap =
    typeof opts.maxBytes === 'number' && Number.isFinite(opts.maxBytes)
      ? Math.floor(opts.maxBytes)
      : DEFAULT_FENCE_MAX_BYTES;
  const maxBytes = Math.min(Math.max(MIN_FENCE_MAX_BYTES, requestedCap), HARD_FENCE_MAX_BYTES);

  const safeSource = sanitizeSourceLabel(source);
  const openTag = `<untrusted_external_human_data source="${safeSource}">\n`;
  const closeTag = '\n</untrusted_external_human_data>';

  let rawStr;
  if (rawPayload === null || rawPayload === undefined) {
    rawStr = '';
  } else if (Buffer.isBuffer(rawPayload)) {
    rawStr = rawPayload.toString('utf8');
  } else if (typeof rawPayload === 'string') {
    rawStr = rawPayload;
  } else {
    try {
      rawStr = JSON.stringify(rawPayload, null, 2);
    } catch {
      rawStr = String(rawPayload);
    }
  }

  const originalBytes = utf8Bytes(rawStr);
  let truncated = false;
  if (rawStr.length > MAX_RAW_PAYLOAD_CHARS) {
    let sliceEnd = MAX_RAW_PAYLOAD_CHARS;
    const lastCode = rawStr.charCodeAt(sliceEnd - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      sliceEnd -= 1;
    }
    rawStr = rawStr.slice(0, sliceEnd);
    truncated = true;
  }

  // 1. Strip ANSI escapes, normalize line endings, fold NFKC/invisible/lookalike chars, and strip bidi/C0/C1 controls
  ANSI_ESCAPE_RE.lastIndex = 0;
  let cleaned = rawStr
    .replace(ANSI_ESCAPE_RE, '')
    .replace(/\r\n?/g, '\n');
  ANSI_ESCAPE_RE.lastIndex = 0;

  cleaned = normalizeUnicode(cleaned);
  CONTROL_AND_BIDI_RE.lastIndex = 0;
  cleaned = cleaned.replace(CONTROL_AND_BIDI_RE, '');
  CONTROL_AND_BIDI_RE.lastIndex = 0;

  // 2. Neutralize nested <untrusted_*> closing-tag breakouts and Crew wire tags
  const pass1 = neutralizeTagsToFixedPoint(cleaned);
  let neutralizedTags = pass1.neutralizedTags;
  let neutralizedWireTags = pass1.neutralizedWireTags;

  // 3. Redact multi-line PEM private keys and multi-line Base64-obfuscated secrets before line splitting
  let redactedSecrets = 0;
  PEM_PRIVATE_KEY_BLOCK_RE.lastIndex = 0;
  let preRedacted = pass1.text.replace(PEM_PRIVATE_KEY_BLOCK_RE, () => {
    redactedSecrets += 1;
    return '[redacted-private-key]';
  });
  PEM_PRIVATE_KEY_BLOCK_RE.lastIndex = 0;

  const rawLines = preRedacted.split('\n');
  const lines = [];
  for (let i = 0; i < rawLines.length; ) {
    if (isPureBase64Line(rawLines[i])) {
      let j = i;
      let joined = '';
      while (j < rawLines.length && isPureBase64Line(rawLines[j]) && joined.length < 16384) {
        joined += rawLines[j].trim();
        j += 1;
      }
      if (
        j - i >= 2 &&
        joined.length >= 12 &&
        (findSensitiveMatch(joined) || findSecret(joined, 'full') || findConnectorSecret(joined))
      ) {
        redactedSecrets += 1;
        lines.push('[redacted-secret]');
        i = j;
        continue;
      }
      for (let k = i; k < j; k += 1) lines.push(rawLines[k]);
      i = j;
      continue;
    }
    lines.push(rawLines[i]);
    i += 1;
  }

  // 4. Redact sensitive secrets line-by-line (hooks/ledger.js + hooks/guard.js + provider rules)
  const safeLines = [];
  for (const line of lines) {
    const res = redactPayloadLine(line);
    redactedSecrets += res.redactedCount;
    safeLines.push(res.line);
  }

  // 4. Second tag neutralization pass after redaction (prevents splice-reconstructed tags)
  const pass2 = neutralizeTagsToFixedPoint(safeLines.join('\n'));
  neutralizedTags += pass2.neutralizedTags;
  neutralizedWireTags += pass2.neutralizedWireTags;

  let body = pass2.text;

  // 5. Enforce hard UTF-8 byte ceiling including open/close fence tags
  const overheadBytes = utf8Bytes(openTag) + utf8Bytes(closeTag);
  const bodyBudget = Math.max(0, maxBytes - overheadBytes);
  const truncMarker = '\n...[truncated]';
  const truncMarkerBytes = utf8Bytes(truncMarker);

  if (utf8Bytes(body) > bodyBudget) {
    truncated = true;
    if (bodyBudget > truncMarkerBytes) {
      body = truncateUtf8Safe(body, bodyBudget - truncMarkerBytes) + truncMarker;
    } else {
      body = truncateUtf8Safe(body, bodyBudget);
    }
  } else if (truncated && utf8Bytes(body) + truncMarkerBytes <= bodyBudget) {
    body = body + truncMarker;
  }

  const fenced = `${openTag}${body}${closeTag}`;
  const finalBytes = utf8Bytes(fenced);

  return {
    fenced,
    source: safeSource,
    bytes: finalBytes,
    originalBytes,
    maxBytes,
    truncated,
    neutralizedTags,
    neutralizedWireTags,
    redactedSecrets,
  };
}

function summarizeRecipeForList(recipe, enclaveActive) {
  return {
    id: recipe.id,
    title: recipe.title,
    purpose: recipe.purpose,
    accessMode: recipe.accessMode,
    enclaveAllowed: recipe.enclaveAllowed,
    permittedInCurrentMode: !enclaveActive && recipe.enclaveAllowed === false ? true : false,
    requiredEnvVars: [...recipe.requiredEnvVars],
    alternativeEnvVars: [...recipe.alternativeEnvVars],
    allowedToolCount: recipe.allowedTools.length,
    allowedTools: [...recipe.allowedTools],
    untrustedFenceTag: recipe.untrustedFenceTag,
    defaultMaxPayloadBytes: recipe.defaultMaxPayloadBytes,
    hardMaxPayloadBytes: recipe.hardMaxPayloadBytes,
  };
}

/**
 * Inspect required/optional environment variable presence for MCP recipes.
 * Reports ONLY boolean `present: true|false` — NEVER reads, stores, hashes,
 * or prints any environment variable value.
 */
function checkConnectorEnv(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const env = isPlainObject(opts.env) ? opts.env : process.env;
  const enclaveStatus = resolveEnclaveStatus(opts);

  const targetIds = opts.recipeId ? [opts.recipeId] : RECIPE_IDS;
  const connectors = [];

  for (const id of targetIds) {
    const normId = String(id || '').trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(MCP_CONNECTOR_RECIPES, normId)) {
      const err = new Error(`Unknown MCP connector recipe: ${redactForMessage(normId, 48)}`);
      err.code = 'UNKNOWN_RECIPE';
      throw err;
    }
    const recipe = MCP_CONNECTOR_RECIPES[normId];

    const isPresent = (varName) =>
      Object.prototype.hasOwnProperty.call(env, varName) &&
      typeof env[varName] === 'string' &&
      env[varName].trim().length > 0;

    const required = recipe.requiredEnvVars.map((name) => ({
      name,
      present: isPresent(name),
    }));
    const alternatives = recipe.alternativeEnvVars.map((name) => ({
      name,
      present: isPresent(name),
    }));
    const optional = recipe.optionalEnvVars
      .filter((name) => !recipe.alternativeEnvVars.includes(name))
      .map((name) => ({
        name,
        present: isPresent(name),
      }));

    const allRequiredPresent = required.every((v) => v.present);
    const anyAlternativePresent = alternatives.some((v) => v.present);
    const envReady = allRequiredPresent || anyAlternativePresent;

    connectors.push({
      id: recipe.id,
      accessMode: recipe.accessMode,
      enclaveAllowed: recipe.enclaveAllowed,
      blockedByEnclave: enclaveStatus.enclaveActive,
      ready: !enclaveStatus.enclaveActive && envReady,
      requiredEnvVars: required,
      alternativeEnvVars: alternatives,
      optionalEnvVars: optional,
    });
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    action: 'check-env',
    enclaveActive: enclaveStatus.enclaveActive,
    compartment: enclaveStatus.compartment,
    externalConnectorsPermitted: !enclaveStatus.enclaveActive,
    connectors,
    truncated: false,
  };
}

function listConnectorRecipes(options = {}) {
  const enclaveStatus = resolveEnclaveStatus(options);
  return {
    schemaVersion: SCHEMA_VERSION,
    action: 'list',
    enclaveActive: enclaveStatus.enclaveActive,
    compartment: enclaveStatus.compartment,
    externalConnectorsPermitted: !enclaveStatus.enclaveActive,
    defaultMaxPayloadBytes: DEFAULT_FENCE_MAX_BYTES,
    hardMaxPayloadBytes: HARD_FENCE_MAX_BYTES,
    count: RECIPE_IDS.length,
    recipes: RECIPE_IDS.map((id) => summarizeRecipeForList(MCP_CONNECTOR_RECIPES[id], enclaveStatus.enclaveActive)),
    truncated: false,
  };
}

function getConnectorRecipe(recipeId, options = {}) {
  const normId = String(recipeId || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MCP_CONNECTOR_RECIPES, normId)) {
    const err = new Error(
      `Unknown MCP connector recipe "${redactForMessage(normId, 48)}". Valid recipes: ${RECIPE_IDS.join(', ')}`
    );
    err.code = 'UNKNOWN_RECIPE';
    throw err;
  }
  const enclaveStatus = resolveEnclaveStatus(options);
  return {
    schemaVersion: SCHEMA_VERSION,
    action: 'recipe',
    enclaveActive: enclaveStatus.enclaveActive,
    compartment: enclaveStatus.compartment,
    externalConnectorsPermitted: !enclaveStatus.enclaveActive,
    recipe: MCP_CONNECTOR_RECIPES[normId],
    truncated: false,
  };
}

function validateConnectorFile(filePath, options = {}) {
  const resolved = path.resolve(String(filePath || ''));
  assertNoAncestorSymlinks(resolved, 'connector config');
  const raw = readRegularFileBounded(resolved, MAX_CONNECTOR_CONFIG_BYTES, 'connector config');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const enclaveStatus = resolveEnclaveStatus(options);
    return {
      schemaVersion: SCHEMA_VERSION,
      action: 'validate',
      valid: false,
      connector: null,
      recipeId: null,
      enclaveBlocked: enclaveStatus.enclaveActive,
      compartment: enclaveStatus.compartment,
      enclaveReasons: enclaveStatus.reasons,
      violationCount: 1,
      violations: [
        {
          code: 'INVALID_JSON',
          field: '(root)',
          message: 'Invalid connector JSON syntax',
        },
      ],
      warnings: [],
      truncated: false,
    };
  }
  const result = validateConnectorConfig(parsed, options);
  return {
    ...result,
    action: 'validate',
    truncated: false,
  };
}

/**
 * Deterministically cap any CLI JSON payload to `<= maxBytes` UTF-8 bytes
 * without losing top-level contract fields.
 */
function boundJsonPayload(payload, maxBytes = MAX_STDOUT_BYTES) {
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= MIN_STDOUT_BYTES
      ? Math.min(maxBytes, MAX_STDOUT_BYTES)
      : MAX_STDOUT_BYTES;
  const candidate = JSON.parse(JSON.stringify(payload));
  candidate.truncated = false;

  if (serializedBytes(candidate) <= cap) {
    return candidate;
  }

  candidate.truncated = true;

  // Stage 1: Trim verbose lists (allowedTools, violations, warnings, enclaveReasons)
  if (Array.isArray(candidate.recipes)) {
    for (const r of candidate.recipes) {
      if (Array.isArray(r.allowedTools) && r.allowedTools.length > 4) {
        r.allowedTools = r.allowedTools.slice(0, 4);
      }
      if (typeof r.purpose === 'string') {
        r.purpose = truncateUtf8Safe(r.purpose, 72);
      }
    }
    if (serializedBytes(candidate) <= cap) return candidate;
    for (const r of candidate.recipes) {
      delete r.allowedTools;
      delete r.alternativeEnvVars;
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (Array.isArray(candidate.violations)) {
    for (const limit of [12, 6, 3, 1]) {
      candidate.violations = candidate.violations.slice(0, limit).map((v) => ({
        code: v.code,
        field: truncateUtf8Safe(v.field, 48),
        message: truncateUtf8Safe(v.message, 96),
      }));
      if (serializedBytes(candidate) <= cap) return candidate;
    }
  }

  if (Array.isArray(candidate.warnings) && candidate.warnings.length > 0) {
    candidate.warnings = candidate.warnings.slice(0, 2).map((w) => truncateUtf8Safe(w, 80));
    if (serializedBytes(candidate) <= cap) return candidate;
    candidate.warnings = [];
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (Array.isArray(candidate.enclaveReasons) && candidate.enclaveReasons.length > 0) {
    candidate.enclaveReasons = candidate.enclaveReasons.slice(0, 2).map((r) => truncateUtf8Safe(r, 80));
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (Array.isArray(candidate.connectors)) {
    for (const c of candidate.connectors) {
      delete c.optionalEnvVars;
      delete c.alternativeEnvVars;
    }
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  if (candidate.recipe && candidate.recipe.templateConfig) {
    delete candidate.recipe.templateConfig;
    if (serializedBytes(candidate) <= cap) return candidate;
  }

  // Stage 2: Minimal guaranteed-fit summary
  const minimal = {
    schemaVersion: SCHEMA_VERSION,
    action: candidate.action || 'summary',
    compartment: candidate.compartment || 'commercial',
    enclaveActive: Boolean(candidate.enclaveActive || candidate.enclaveBlocked),
    valid: typeof candidate.valid === 'boolean' ? candidate.valid : undefined,
    violationCount: typeof candidate.violationCount === 'number' ? candidate.violationCount : undefined,
    count: typeof candidate.count === 'number' ? candidate.count : undefined,
    truncated: true,
  };
  return minimal;
}

function formatTextOutput(result) {
  const comp = result.compartment || 'unknown';
  if (result.action === 'list') {
    const defaultCap = result.defaultMaxPayloadBytes || DEFAULT_FENCE_MAX_BYTES;
    const hardCap = result.hardMaxPayloadBytes || HARD_FENCE_MAX_BYTES;
    const lines = [
      `HeadHoncho Read-Only MCP Connectors (${result.count ?? 0}) | compartment=${comp} | enclave=${result.enclaveActive ? 'BLOCKED' : 'off'}`,
      `Payload fence: <untrusted_external_human_data> (default <= ${defaultCap}B, hard cap <= ${hardCap}B)`,
      '',
    ];
    for (const r of result.recipes || []) {
      lines.push(
        `- ${r.id} [${r.accessMode}, enclaveAllowed=${r.enclaveAllowed}]: ${r.purpose} | env: ${(r.requiredEnvVars || []).join(', ')} (${r.allowedToolCount} read-only tools)`
      );
    }
    if (result.truncated) lines.push('...[truncated]');
    return lines.join('\n') + '\n';
  }

  if (result.action === 'recipe' && result.recipe) {
    const r = result.recipe;
    return [
      `Recipe: ${r.id} — ${r.title}`,
      `Access: ${r.accessMode} | enclaveAllowed: ${r.enclaveAllowed} | permitted: ${result.externalConnectorsPermitted}`,
      `Required env vars: ${r.requiredEnvVars.join(', ')}`,
      ...(r.alternativeEnvVars.length > 0 ? [`Alternative env vars: ${r.alternativeEnvVars.join(', ')}`] : []),
      `Allowed tools (${r.allowedTools.length}): ${r.allowedTools.join(', ')}`,
      '',
    ].join('\n');
  }

  if (result.action === 'check-env') {
    const lines = [
      `HeadHoncho MCP Env Check | compartment=${comp} | enclave=${result.enclaveActive ? 'BLOCKED' : 'off'}`,
    ];
    for (const c of result.connectors || []) {
      const vars = [
        ...(c.requiredEnvVars || []),
        ...(c.alternativeEnvVars || []),
      ]
        .map((v) => `${v.name}=${v.present ? 'present' : 'missing'}`)
        .join(', ');
      lines.push(`- ${c.id}: ready=${c.ready} | blockedByEnclave=${c.blockedByEnclave} | ${vars}`);
    }
    if (result.truncated) lines.push('...[truncated]');
    return lines.join('\n') + '\n';
  }

  if (result.action === 'validate') {
    const lines = [
      `HeadHoncho MCP Config Validation: ${result.valid ? 'VALID' : 'INVALID'} | connector=${result.connector || 'unspecified'} | enclaveBlocked=${Boolean(result.enclaveBlocked || result.enclaveActive)}`,
    ];
    for (const v of result.violations || []) {
      lines.push(`  [FAIL] ${v.code} (${v.field}): ${v.message}`);
    }
    for (const w of result.warnings || []) {
      lines.push(`  [WARN] ${w}`);
    }
    if (result.truncated) lines.push('  ...[truncated]');
    return lines.join('\n') + '\n';
  }

  return JSON.stringify(result) + '\n';
}

function requireNonEmptyFlagValue(flag, value) {
  const s = String(value || '').trim();
  if (!s || s.startsWith('--')) {
    const err = new Error(`Missing value for ${flag}`);
    err.code = 'INVALID_ARGS';
    throw err;
  }
  return s;
}

function parseCliArgs(argv = []) {
  const opts = {
    action: null,
    recipeId: null,
    validatePath: null,
    enclave: false,
    asJson: false,
    cwd: process.cwd(),
    maxBytes: MAX_STDOUT_BYTES,
    help: false,
  };

  const setAction = (nextAction) => {
    if (opts.action && opts.action !== nextAction) {
      // Allow combining --check-env with --recipe <id> to filter env check to one recipe
      if (
        (opts.action === 'check-env' && nextAction === 'recipe') ||
        (opts.action === 'recipe' && nextAction === 'check-env')
      ) {
        opts.action = 'check-env';
        return;
      }
      const err = new Error(`Conflicting actions: --${opts.action} and --${nextAction}`);
      err.code = 'INVALID_ARGS';
      throw err;
    }
    opts.action = nextAction;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--list') {
      setAction('list');
    } else if (arg === '--check-env') {
      setAction('check-env');
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '--json') {
      opts.asJson = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--recipe') {
      if (i + 1 >= argv.length) {
        const err = new Error('Missing value for --recipe');
        err.code = 'INVALID_ARGS';
        throw err;
      }
      opts.recipeId = requireNonEmptyFlagValue('--recipe', argv[++i]).toLowerCase();
      setAction('recipe');
    } else if (arg.startsWith('--recipe=')) {
      opts.recipeId = requireNonEmptyFlagValue('--recipe', arg.slice('--recipe='.length)).toLowerCase();
      setAction('recipe');
    } else if (arg === '--validate') {
      if (i + 1 >= argv.length) {
        const err = new Error('Missing value for --validate');
        err.code = 'INVALID_ARGS';
        throw err;
      }
      opts.validatePath = requireNonEmptyFlagValue('--validate', argv[++i]);
      setAction('validate');
    } else if (arg.startsWith('--validate=')) {
      opts.validatePath = requireNonEmptyFlagValue('--validate', arg.slice('--validate='.length));
      setAction('validate');
    } else if (arg === '--cwd') {
      if (i + 1 >= argv.length) {
        const err = new Error('Missing value for --cwd');
        err.code = 'INVALID_ARGS';
        throw err;
      }
      opts.cwd = requireNonEmptyFlagValue('--cwd', argv[++i]);
    } else if (arg.startsWith('--cwd=')) {
      opts.cwd = requireNonEmptyFlagValue('--cwd', arg.slice('--cwd='.length));
    } else if (arg === '--max-bytes') {
      if (i + 1 >= argv.length) {
        const err = new Error('Missing value for --max-bytes');
        err.code = 'INVALID_ARGS';
        throw err;
      }
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < MIN_STDOUT_BYTES || n > MAX_STDOUT_BYTES) {
        const err = new Error(`Invalid --max-bytes: expected integer in [${MIN_STDOUT_BYTES}, ${MAX_STDOUT_BYTES}]`);
        err.code = 'INVALID_ARGS';
        throw err;
      }
      opts.maxBytes = n;
    } else if (arg.startsWith('--max-bytes=')) {
      const n = Number(arg.slice('--max-bytes='.length));
      if (!Number.isInteger(n) || n < MIN_STDOUT_BYTES || n > MAX_STDOUT_BYTES) {
        const err = new Error(`Invalid --max-bytes: expected integer in [${MIN_STDOUT_BYTES}, ${MAX_STDOUT_BYTES}]`);
        err.code = 'INVALID_ARGS';
        throw err;
      }
      opts.maxBytes = n;
    } else {
      const err = new Error(`Unknown option: ${sanitizeText(arg, 48)}`);
      err.code = 'INVALID_ARGS';
      throw err;
    }
  }

  if (!opts.action) {
    opts.action = 'list';
  }

  return opts;
}

function printHelp() {
  const text = [
    'Usage: node engine/mcp-connectors.js [options]',
    '',
    'HeadHoncho On-Demand Read-Only MCP Connector Recipes, INV-16 Validator & Untrusted Fencing.',
    '',
    'Options:',
    '  --list                 List all declarative read-only MCP connector recipes (default)',
    '  --recipe <id>          Show full recipe template (github-org|linear|jira|notion|cloud-billing)',
    '  --validate <json-path> Validate a connector config JSON file against INV-16 & allowlists',
    '  --check-env            Check required env var presence (boolean present: true|false only)',
    '  --enclave              Enforce regulated enclave block on all external MCP connectors',
    '  --cwd <dir>            Workspace directory for compartment/enclave checks',
    '  --max-bytes <n>        Cap JSON stdout in [512, 8192] UTF-8 bytes (default: 8192)',
    '  --json                 Emit bounded JSON output (<= 8192 UTF-8 bytes)',
    '  -h, --help             Show this help message',
  ].join('\n');
  process.stdout.write(text + '\n');
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const cleanMsg = sanitizeText(err && err.message ? err.message : 'Invalid CLI arguments', 200);
    if (argv.includes('--json')) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code: 'INVALID_ARGS' }) + '\n');
    } else {
      process.stderr.write(`Error: ${cleanMsg}\n`);
    }
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  try {
    let result;
    const sharedOpts = {
      enclave: opts.enclave,
      cwd: opts.cwd,
      env: process.env,
      recipeId: opts.recipeId,
    };

    if (opts.action === 'list') {
      result = listConnectorRecipes(sharedOpts);
    } else if (opts.action === 'recipe') {
      result = getConnectorRecipe(opts.recipeId, sharedOpts);
    } else if (opts.action === 'check-env') {
      result = checkConnectorEnv(sharedOpts);
    } else if (opts.action === 'validate') {
      result = validateConnectorFile(opts.validatePath, sharedOpts);
    } else {
      result = listConnectorRecipes(sharedOpts);
    }

    const bounded = boundJsonPayload(result, opts.maxBytes);
    if (opts.asJson) {
      process.stdout.write(JSON.stringify(bounded) + '\n');
    } else {
      const rawTextOut = formatTextOutput(bounded);
      const cappedText =
        utf8Bytes(rawTextOut) <= opts.maxBytes
          ? rawTextOut
          : truncateUtf8Safe(rawTextOut, Math.max(0, opts.maxBytes - 1)) + '\n';
      process.stdout.write(cappedText);
    }

    if (opts.action === 'validate' && !result.valid) {
      process.exitCode = 1;
    }
  } catch (err) {
    const code = (err && err.code) || 'MCP_CONNECTOR_ERROR';
    const cleanMsg = redactForMessage(err && err.message ? err.message : 'MCP connector command failed', 200);
    if (opts.asJson) {
      process.stdout.write(JSON.stringify({ error: cleanMsg, code }) + '\n');
    } else {
      process.stderr.write(`Error [${code}]: ${cleanMsg}\n`);
    }
    process.exitCode = code === 'UNKNOWN_RECIPE' || code === 'INVALID_ARGS' ? 2 : 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_FENCE_MAX_BYTES,
  HARD_FENCE_MAX_BYTES,
  MIN_FENCE_MAX_BYTES,
  MAX_STDOUT_BYTES,
  MIN_STDOUT_BYTES,
  ENV_VAR_NAME_RE,
  ENV_VAR_REF_RE,
  MCP_CONNECTOR_RECIPES,
  RECIPE_IDS,
  findConnectorSecret,
  isMutatingToolName,
  resolveEnclaveStatus,
  validateConnectorConfig,
  validateConnectorFile,
  fenceExternalMcpPayload,
  checkConnectorEnv,
  listConnectorRecipes,
  getConnectorRecipe,
  boundJsonPayload,
  truncateUtf8Safe,
  formatTextOutput,
  parseCliArgs,
};
