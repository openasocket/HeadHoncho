#!/usr/bin/env node
'use strict';
/**
 * HeadHoncho Cross-Platform Safe Local CLI Installer (`scripts/install-tools.js`).
 *
 * Explicit, user-invoked installer for HeadHoncho's optional local CLI tools
 * (`crew-graph`, `jq`, `sqlite3`, `gh`). Runs strictly ON DEMAND (0 standby hook
 * bytes) and is never invoked automatically by hooks or `engine/rollup.js`.
 *
 * Option A graph ownership:
 * - Solo persona mode (no `crew-flashmob` in `$CREW_CONFIG_DIR/graph-owner.json`):
 *   installs `crew-graph` from `openasocket/crew-graph` (preferring SHA-256-verified
 *   GitHub Release binaries, with `cargo install --git https://github.com/openasocket/crew-graph.git --locked crew-graph` fallback).
 * - CrewFlashMob ownership takeover (`owner === "crew-flashmob"`): cleanly reports
 *   that `crew-flashmob` owns graph tooling without conflicting or overwriting.
 *
 * Security invariants:
 * - Unconditional `shell: false` on every `spawnSync` invocation (strict argv
 *   arrays, zero remote pipe-to-shell scripts).
 * - HTTPS release downloads restricted to allowlisted GitHub hosts, verified via
 *   `SHA256SUMS.txt` + `crypto.timingSafeEqual`, symlink/traversal-refusing archive
 *   extraction, and atomic `O_NOFOLLOW` binary placement.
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

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  getHomeDir,
  resolveCrewConfigDir,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const {
  CREW_GRAPH_REPO_URL,
  FLASHMOB_OWNER,
  findExecutableOnPath,
  readGraphOwner,
  resolveSafeWinPathExts,
} = require('../hooks/tooling');
const { SENSITIVE_TEXT, sanitizeText, findSensitiveMatch } = require('../hooks/ledger');
const { findSecret } = require('../hooks/guard');

const SCHEMA_VERSION = '1.0.0';
const MAX_STDOUT_BYTES = 8192;
const DEFAULT_INSTALL_TIMEOUT_MS = 300000;
const DEFAULT_CHECK_TIMEOUT_MS = 10000;
const DEFAULT_HTTPS_TIMEOUT_MS = 30000;
const MAX_CHECKSUMS_BYTES = 64 * 1024;
const MAX_RELEASE_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_RELEASE_BINARY_BYTES = 16 * 1024 * 1024;
const MAX_RELEASE_REDIRECTS = 5;
const HEX_SHA256_RE = /^[a-f0-9]{64}$/i;
const SAFE_ASSET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/;

const CREW_GRAPH_RELEASE_BASE = `${CREW_GRAPH_REPO_URL}/releases/latest/download`;
const ALLOWED_RELEASE_HOST_SET = Object.freeze(new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]));

const CREW_GRAPH_RELEASE_TARGETS = Object.freeze({
  'darwin:arm64': Object.freeze({
    target: 'aarch64-apple-darwin',
    archiveExt: '.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'darwin:x64': Object.freeze({
    target: 'x86_64-apple-darwin',
    archiveExt: '.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:x64': Object.freeze({
    target: 'x86_64-unknown-linux-gnu',
    archiveExt: '.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:arm64': Object.freeze({
    target: 'aarch64-unknown-linux-gnu',
    archiveExt: '.tar.gz',
    archiveFormat: 'tar.gz',
    binaryName: 'crew-graph',
  }),
  'win32:x64': Object.freeze({
    target: 'x86_64-pc-windows-msvc',
    archiveExt: '.zip',
    archiveFormat: 'zip',
    binaryName: 'crew-graph.exe',
  }),
});

const VALID_CATEGORIES = Object.freeze(new Set(['graph', 'json', 'ledger', 'vcs', 'all']));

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
  'crew-graph': {
    id: 'crew-graph',
    category: 'graph',
    binaries: ['crew-graph'],
    purpose: 'Standalone pure-Rust 25-language code-graph builder (AGPL-3.0-only) producing .crew/graph.json',
    homepage: CREW_GRAPH_REPO_URL,
    readinessCheck: false,
    recipes: {
      darwin: [
        {
          manager: 'github-release',
          args: [],
          note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph GitHub Releases into ~/.local/bin.',
        },
        {
          manager: 'cargo',
          args: [
            'install',
            '--git',
            `${CREW_GRAPH_REPO_URL}.git`,
            '--locked',
            'crew-graph',
          ],
          note: 'Builds crew-graph (25 languages, zero C deps) into ~/.cargo/bin.',
        },
      ],
      linux: [
        {
          manager: 'github-release',
          args: [],
          note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph GitHub Releases into ~/.local/bin.',
        },
        {
          manager: 'cargo',
          args: [
            'install',
            '--git',
            `${CREW_GRAPH_REPO_URL}.git`,
            '--locked',
            'crew-graph',
          ],
          note: 'Builds crew-graph (25 languages, zero C deps) into ~/.cargo/bin.',
        },
      ],
      win32: [
        {
          manager: 'github-release',
          args: [],
          note: 'Downloads SHA-256-verified prebuilt crew-graph.exe from openasocket/crew-graph GitHub Releases into %USERPROFILE%\\.local\\bin.',
        },
        {
          manager: 'cargo',
          args: [
            'install',
            '--git',
            `${CREW_GRAPH_REPO_URL}.git`,
            '--locked',
            'crew-graph',
          ],
          note: 'Builds crew-graph (25 languages, zero C deps) into %USERPROFILE%\\.cargo\\bin.',
        },
      ],
    },
  },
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
  cargo: ['cargo'],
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
        path.join(home, '.local', 'bin'),
        path.join(home, '.cargo', 'bin')
      );
    } else {
      if (typeof safeEnv.HOMEBREW_PREFIX === 'string' && safeEnv.HOMEBREW_PREFIX.trim()) {
        extraDirs.push(path.join(safeEnv.HOMEBREW_PREFIX.trim(), 'bin'));
      }
      extraDirs.push(
        '/opt/homebrew/bin',
        '/usr/local/bin',
        path.posix.join('/', 'home', 'linuxbrew', '.linuxbrew', 'bin'),
        path.join(home, '.local', 'bin'),
        path.join(home, '.cargo', 'bin')
      );
    }
    try {
      extraDirs.push(path.join(resolveCrewConfigDir(safeEnv), 'bin'));
    } catch {
      /* ignore invalid config dir */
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

function normalizeArch(rawArch) {
  const a = String(rawArch || process.arch).trim().toLowerCase();
  if (a === 'arm64' || a === 'aarch64') return 'arm64';
  if (a === 'x64' || a === 'amd64' || a === 'x86_64') return 'x64';
  return a;
}

function getCrewGraphReleaseAsset(rawPlatform = process.platform, rawArch = process.arch) {
  const platform = normalizePlatform(rawPlatform);
  const arch = normalizeArch(rawArch);
  const key = `${platform}:${arch}`;
  const spec = Object.prototype.hasOwnProperty.call(CREW_GRAPH_RELEASE_TARGETS, key)
    ? CREW_GRAPH_RELEASE_TARGETS[key]
    : null;
  if (!spec) return null;

  const assetName = `crew-graph-${spec.target}${spec.archiveExt}`;
  const checksumsName = 'SHA256SUMS.txt';
  return Object.freeze({
    platform,
    arch,
    target: spec.target,
    binaryName: spec.binaryName,
    assetName,
    archiveFormat: spec.archiveFormat,
    checksumsName,
    downloadUrl: `${CREW_GRAPH_RELEASE_BASE}/${assetName}`,
    checksumsUrl: `${CREW_GRAPH_RELEASE_BASE}/${checksumsName}`,
  });
}

function parseSha256Sums(checksumsText, assetName) {
  if (typeof checksumsText !== 'string' || !checksumsText.trim()) {
    throw new Error('Empty or invalid SHA256SUMS.txt content');
  }
  if (Buffer.byteLength(checksumsText, 'utf8') > MAX_CHECKSUMS_BYTES) {
    throw new Error(`Oversized SHA256SUMS.txt content (> ${MAX_CHECKSUMS_BYTES} bytes)`);
  }
  const targetAsset = String(assetName || '').trim();
  if (!targetAsset || !SAFE_ASSET_NAME_RE.test(targetAsset) || targetAsset.includes('..') || targetAsset === '.') {
    throw new Error(`Invalid release asset name for SHA-256 lookup: "${String(assetName)}"`);
  }

  let matchedHash = null;
  for (const rawLine of checksumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.match(/^([a-fA-F0-9]{64})[ \t]+\*?([^\s]+)$/);
    if (!parts) continue;
    const hash = parts[1].toLowerCase();
    const entryFile = parts[2].replace(/^\.\//, '');
    if (entryFile.includes('/') || entryFile.includes('\\') || entryFile.includes('..')) {
      continue;
    }
    if (entryFile === targetAsset) {
      if (matchedHash && matchedHash !== hash) {
        throw new Error(`Conflicting SHA-256 entries in SHA256SUMS.txt for ${targetAsset}`);
      }
      matchedHash = hash;
    }
  }
  if (!matchedHash) {
    throw new Error(`Missing SHA-256 entry in SHA256SUMS.txt for ${targetAsset}`);
  }
  return matchedHash;
}

function verifyBinarySha256(binaryData, expectedOrChecksums, assetName = null) {
  let buf;
  if (Buffer.isBuffer(binaryData)) {
    buf = binaryData;
  } else if (binaryData instanceof Uint8Array) {
    buf = Buffer.from(binaryData);
  } else {
    throw new Error('Invalid binary payload for SHA-256 verification: expected Buffer or Uint8Array');
  }
  if (buf.length === 0) {
    throw new Error('Refusing empty binary payload during SHA-256 verification');
  }

  let expectedHex = '';
  const resolvedAsset = typeof assetName === 'string' && assetName.trim() ? assetName.trim() : null;
  if (typeof expectedOrChecksums === 'string') {
    const trimmed = expectedOrChecksums.trim();
    if (HEX_SHA256_RE.test(trimmed)) {
      expectedHex = trimmed.toLowerCase();
    } else if (resolvedAsset) {
      expectedHex = parseSha256Sums(expectedOrChecksums, resolvedAsset);
    } else {
      throw new Error('Invalid expected SHA-256 digest: expected 64 hex characters');
    }
  } else {
    throw new Error('Missing expected SHA-256 digest or SHA256SUMS.txt content');
  }

  const actualHex = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error(`SHA-256 verification failed${resolvedAsset ? ` for ${resolvedAsset}` : ''}: expected ${expectedHex}, got ${actualHex}`);
  }

  return {
    ok: true,
    sha256: actualHex,
    bytes: buf.length,
    ...(resolvedAsset ? { assetName: resolvedAsset } : {}),
  };
}

function readTarString(block, start, length) {
  const slice = block.subarray(start, start + length);
  const nulIdx = slice.indexOf(0);
  return (nulIdx === -1 ? slice : slice.subarray(0, nulIdx)).toString('utf8').trim();
}

function extractBinaryFromTarGz(archiveBuf, binaryName, maxBinaryBytes = MAX_RELEASE_BINARY_BYTES) {
  const maxTarBytes = Math.max(maxBinaryBytes + 1024 * 1024, 4 * 1024 * 1024);
  const tarBuf = zlib.gunzipSync(archiveBuf, { maxOutputLength: maxTarBytes });
  let offset = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const fullName = (prefix ? `${prefix}/${name}` : name).replace(/\\/g, '/');
    const sizeRaw = readTarString(header, 124, 12);
    const size = sizeRaw ? parseInt(sizeRaw, 8) : 0;
    if (!Number.isFinite(size) || size < 0 || offset + 512 + size > tarBuf.length) {
      throw new Error('Malformed tar archive header in crew-graph release asset');
    }

    const typeByte = header[156];
    const isRegular = typeByte === 0 || typeByte === 0x30;
    const isSymlink = typeByte === 0x32 || typeByte === 0x31;
    const segments = fullName.split('/').filter(Boolean);
    if (segments.includes('..')) {
      throw new Error(`Refusing path-traversal tar entry: ${fullName}`);
    }
    const base = segments.length > 0 ? segments[segments.length - 1] : '';
    if (base === binaryName) {
      if (isSymlink || !isRegular) {
        throw new Error(`Refusing non-regular tar entry for ${binaryName}`);
      }
      if (size === 0 || size > maxBinaryBytes) {
        throw new Error(`Refusing invalid ${binaryName} binary size (${size} bytes)`);
      }
      return Buffer.from(tarBuf.subarray(offset + 512, offset + 512 + size));
    }

    const padded = Math.ceil(size / 512) * 512;
    offset += 512 + padded;
  }

  throw new Error(`Binary "${binaryName}" not found inside .tar.gz release archive`);
}

function extractBinaryFromZip(archiveBuf, binaryName, maxBinaryBytes = MAX_RELEASE_BINARY_BYTES) {
  if (archiveBuf.length < 22) {
    throw new Error('Malformed zip archive: too small');
  }
  const minEocdOffset = Math.max(0, archiveBuf.length - 65557);
  let eocdOffset = -1;
  for (let pos = archiveBuf.length - 22; pos >= minEocdOffset; pos -= 1) {
    if (archiveBuf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Malformed zip archive: End of Central Directory not found');
  }

  const totalEntries = archiveBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = archiveBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = archiveBuf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > archiveBuf.length) {
    throw new Error('Malformed zip archive: Central Directory out of bounds');
  }

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (ptr + 46 > archiveBuf.length || archiveBuf.readUInt32LE(ptr) !== 0x02014b4d) {
      throw new Error('Malformed zip archive: invalid Central Directory entry');
    }
    const method = archiveBuf.readUInt16LE(ptr + 10);
    const compSize = archiveBuf.readUInt32LE(ptr + 20);
    const uncompSize = archiveBuf.readUInt32LE(ptr + 24);
    const nameLen = archiveBuf.readUInt16LE(ptr + 28);
    const extraLen = archiveBuf.readUInt16LE(ptr + 30);
    const commentLen = archiveBuf.readUInt16LE(ptr + 32);
    const externalAttrs = archiveBuf.readUInt32LE(ptr + 38);
    const localHeaderOffset = archiveBuf.readUInt32LE(ptr + 42);
    if (ptr + 46 + nameLen + extraLen + commentLen > archiveBuf.length) {
      throw new Error('Malformed zip archive: truncated entry metadata');
    }
    const entryName = archiveBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;

    const segments = entryName.split('/').filter(Boolean);
    if (segments.includes('..')) {
      throw new Error(`Refusing path-traversal zip entry: ${entryName}`);
    }
    const base = segments.length > 0 ? segments[segments.length - 1] : '';
    if (base !== binaryName || entryName.endsWith('/')) continue;

    const unixFileType = (externalAttrs >>> 16) & 0o170000;
    if (unixFileType === 0o120000) {
      throw new Error(`Refusing symlink zip entry for ${binaryName}`);
    }
    if (uncompSize === 0 || uncompSize > maxBinaryBytes) {
      throw new Error(`Refusing invalid ${binaryName} binary size (${uncompSize} bytes)`);
    }
    if (localHeaderOffset + 30 > archiveBuf.length || archiveBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Malformed zip archive: invalid Local File Header');
    }
    const localNameLen = archiveBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = archiveBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > archiveBuf.length) {
      throw new Error('Malformed zip archive: compressed data out of bounds');
    }
    const rawData = archiveBuf.subarray(dataStart, dataEnd);
    let extracted;
    if (method === 0) {
      extracted = Buffer.from(rawData);
    } else if (method === 8) {
      extracted = zlib.inflateRawSync(rawData, { maxOutputLength: maxBinaryBytes });
    } else {
      throw new Error(`Unsupported zip compression method ${method} for ${binaryName}`);
    }
    if (extracted.length !== uncompSize) {
      throw new Error(`Zip size mismatch for ${binaryName}: expected ${uncompSize}, got ${extracted.length}`);
    }
    return extracted;
  }

  throw new Error(`Binary "${binaryName}" not found inside .zip release archive`);
}

function validateReleaseHttpsUrl(rawUrl, allowedHosts = ALLOWED_RELEASE_HOST_SET) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new Error(`Invalid release download URL: ${String(rawUrl)}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS release URL: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refusing release URL containing embedded credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(host)) {
    throw new Error(`Refusing untrusted release host "${host}"`);
  }
  return parsed;
}

function fetchHttpsBufferAsync(rawUrl, options = {}) {
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_RELEASE_ARCHIVE_BYTES;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_HTTPS_TIMEOUT_MS;
  const maxRedirects = Number.isInteger(options.maxRedirects) ? options.maxRedirects : MAX_RELEASE_REDIRECTS;
  const allowedHosts = options.allowedHosts instanceof Set ? options.allowedHosts : ALLOWED_RELEASE_HOST_SET;
  const httpsGet = options.httpsGetFn || https.get;

  return new Promise((resolve, reject) => {
    const step = (targetUrl, redirectsRemaining) => {
      let parsedUrl;
      try {
        parsedUrl = validateReleaseHttpsUrl(targetUrl, allowedHosts);
      } catch (err) {
        reject(err);
        return;
      }

      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const succeed = (buf) => {
        if (settled) return;
        settled = true;
        resolve(buf);
      };

      const req = httpsGet(
        parsedUrl.toString(),
        { headers: { 'User-Agent': 'headhoncho-install-tools/1.0' } },
        (res) => {
          const status = res.statusCode || 0;
          if (status >= 300 && status < 400 && res.headers && res.headers.location) {
            res.resume();
            if (redirectsRemaining <= 0) {
              fail(new Error('Too many HTTPS redirects while fetching crew-graph release'));
              return;
            }
            const nextUrl = new URL(res.headers.location, parsedUrl).toString();
            step(nextUrl, redirectsRemaining - 1);
            return;
          }
          if (status !== 200) {
            res.resume();
            fail(new Error(`HTTPS download failed (${status}) for ${parsedUrl.pathname}`));
            return;
          }
          const chunks = [];
          let total = 0;
          res.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
              req.destroy();
              fail(new Error(`Release download exceeded ${maxBytes} bytes limit`));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => succeed(Buffer.concat(chunks, total)));
          res.on('error', fail);
        }
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`HTTPS download timed out after ${timeoutMs}ms`));
      });
      req.on('error', fail);
    };

    step(rawUrl, maxRedirects);
  });
}

async function installCrewGraphReleaseBinary(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = normalizeArch(options.arch || process.arch);
  const asset = getCrewGraphReleaseAsset(platform, arch);
  if (!asset) {
    throw new Error(`No prebuilt crew-graph release asset for ${platform}/${arch}`);
  }

  const fetchFn =
    typeof options.fetchFn === 'function'
      ? options.fetchFn
      : (url, fetchOpts) => fetchHttpsBufferAsync(url, { ...fetchOpts, httpsGetFn: options.httpsGetFn });

  const checksumsBuf = await fetchFn(asset.checksumsUrl, { maxBytes: MAX_CHECKSUMS_BYTES });
  const checksumsText = Buffer.isBuffer(checksumsBuf) ? checksumsBuf.toString('utf8') : String(checksumsBuf || '');
  const archiveBuf = await fetchFn(asset.downloadUrl, { maxBytes: MAX_RELEASE_ARCHIVE_BYTES });
  const verified = verifyBinarySha256(archiveBuf, checksumsText, asset.assetName);

  const binaryBuf =
    asset.archiveFormat === 'zip'
      ? extractBinaryFromZip(archiveBuf, asset.binaryName, MAX_RELEASE_BINARY_BYTES)
      : extractBinaryFromTarGz(archiveBuf, asset.binaryName, MAX_RELEASE_BINARY_BYTES);

  const installDir = options.installDir
    ? path.resolve(options.installDir)
    : path.join(getHomeDir(env), '.local', 'bin');
  const destPath = path.join(installDir, asset.binaryName);

  assertNoAncestorSymlinks(destPath, 'crew-graph install path');
  assertNotSymlinkIfExists(installDir, 'crew-graph install dir');
  assertNotSymlinkIfExists(destPath, 'crew-graph binary');
  fs.mkdirSync(installDir, { recursive: true, mode: 0o755 });
  assertNoAncestorSymlinks(destPath, 'crew-graph install path');
  writeAtomicNoFollow(destPath, binaryBuf, 'crew-graph binary', 0o755);

  return {
    ok: true,
    installedPath: destPath,
    assetName: asset.assetName,
    sha256: verified.sha256,
    bytes: binaryBuf.length,
  };
}

function selectTargetTools({ tools = [], categories = [] } = {}) {
  const allIds = Object.keys(HEADHONCHO_TOOLS);

  // Always validate EVERY provided category and tool ID fail-closed before any short-circuit.
  const wantedCats = new Set();
  for (const cat of categories) {
    if (!VALID_CATEGORIES.has(cat)) {
      throw invalidArgsError(
        `Unknown category "${sanitizeText(cat, 32)}". Valid categories: graph, json, ledger, vcs, all`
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
  arch = process.arch,
  managers = {},
  noSudo = false,
  preferCargo = false,
  isRoot = (typeof process.getuid === 'function' ? process.getuid() === 0 : false),
} = {}) {
  const plat = normalizePlatform(platform);
  if (typeof toolId !== 'string' || !Object.prototype.hasOwnProperty.call(TOOL_INSTALL_RECIPES, toolId)) {
    return null;
  }
  const recipe = TOOL_INSTALL_RECIPES[toolId];
  const strategies = recipe[plat] || [];

  for (const strat of strategies) {
    if (strat.manager === 'github-release') {
      if (preferCargo) continue;
      const asset = getCrewGraphReleaseAsset(plat, arch);
      if (!asset) continue;
      const cargoFallback = managers.cargo
        ? {
            manager: 'cargo',
            binary: managers.cargo,
            args: ['install', '--git', `${CREW_GRAPH_REPO_URL}.git`, '--locked', 'crew-graph'],
            display: `${path.basename(managers.cargo)} install --git ${CREW_GRAPH_REPO_URL}.git --locked crew-graph`,
          }
        : null;
      return {
        manager: 'github-release',
        binary: 'github-release',
        args: [asset.downloadUrl],
        display: `download+sha256 ${asset.downloadUrl}`,
        note: strat.note || null,
        homepage: recipe.homepage,
        releaseAsset: asset,
        fallback: cargoFallback,
      };
    }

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
  const arch = normalizeArch(options.arch || process.arch);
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

  let graphOwnerInfo = { exists: false, owner: null, ownedByFlashmob: false };
  try {
    graphOwnerInfo = readGraphOwner({ env });
  } catch {
    graphOwnerInfo = { exists: false, owner: null, ownedByFlashmob: false, symlinkError: true };
  }

  const items = selectedIds.map((id) => {
    const spec = HEADHONCHO_TOOLS[id];
    const installedPath = options.skipDetectInstalled
      ? null
      : detectToolBinary(id, env, {
          platform,
          includeDefaultDirs: options.includeDefaultDirs,
        });

    // Option A ownership deferral: when CrewFlashMob owns graph tooling in
    // `$CREW_CONFIG_DIR/graph-owner.json`, HeadHoncho reports cleanly instead of
    // fighting over installing or managing `crew-graph`.
    if (id === 'crew-graph' && graphOwnerInfo.ownedByFlashmob) {
      return {
        id,
        category: spec.category,
        binaries: [...spec.binaries],
        purpose: spec.purpose,
        installed: Boolean(installedPath),
        installedPath: installedPath || null,
        action: installedPath ? 'already-installed' : 'managed-by-owner',
        managedBy: FLASHMOB_OWNER,
        manager: null,
        binary: null,
        args: [],
        command: null,
        note: installedPath
          ? 'Graph tooling is owned by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json); HeadHoncho reads .crew/graph.json read-only (refresh via `crew-flashmob graph refresh`).'
          : 'Graph tooling is owned by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json); deferring crew-graph management to CrewFlashMob (`crew-flashmob graph status` / `crew-flashmob graph build`).',
        homepage: spec.homepage,
        suggestedManagers: [],
      };
    }

    const plan = resolveInstallCommand(id, {
      platform,
      arch,
      managers,
      noSudo,
      isRoot,
      preferCargo: Boolean(options.preferCargo),
    });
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
      ...(plan && plan.releaseAsset ? { releaseAsset: plan.releaseAsset } : {}),
      ...(plan && plan.fallback ? { fallback: plan.fallback } : {}),
    };
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    platform,
    arch,
    managers: Object.keys(managers).sort(),
    graphOwner: {
      owner: graphOwnerInfo.owner || null,
      ownedByFlashmob: Boolean(graphOwnerInfo.ownedByFlashmob),
    },
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed).length,
    managedByOwner: items.filter((i) => i.action === 'managed-by-owner').length,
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

    if (item.action === 'managed-by-owner') {
      const rec = {
        ...item,
        status: 'managed-by-owner',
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
    if (item.manager === 'github-release') {
      try {
        if (typeof options.releaseInstallerFn === 'function') {
          const relRes = options.releaseInstallerFn(item, {
            env,
            platform: plan.platform,
            arch: plan.arch || process.arch,
          });
          const ok = Boolean(relRes && relRes.ok);
          rec = {
            ...item,
            status: ok ? 'installed' : 'failed',
            ok,
            installedPath: ok && relRes.installedPath ? relRes.installedPath : item.installedPath,
            exitCode: ok ? 0 : 1,
            error: ok ? null : sanitizeOutputSnippet((relRes && relRes.error) || 'Release install failed'),
            ...(readiness ? { readiness } : {}),
          };
        } else if (item.fallback && item.fallback.binary) {
          const inv = resolveWindowsSafeInvocation(item.fallback.binary, item.fallback.args, env, {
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
            manager: item.fallback.manager,
            command: item.fallback.display,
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
        } else {
          rec = {
            ...item,
            status: 'manual-required',
            ok: false,
            error: `Use async CLI installer or cargo install --git ${CREW_GRAPH_REPO_URL}.git --locked crew-graph`,
            ...(readiness ? { readiness } : {}),
          };
        }
      } catch (err) {
        rec = {
          ...item,
          status: 'failed',
          ok: false,
          exitCode: -1,
          error: sanitizeOutputSnippet(err && err.message ? err.message : 'Release install failed'),
          ...(readiness ? { readiness } : {}),
        };
      }
      results.push(rec);
      if (onProgress) onProgress(rec);
      if (!rec.ok && failFast) break;
      continue;
    }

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
  const managedCount = results.filter((r) => r.status === 'managed-by-owner').length;
  const wouldInstallCount = results.filter((r) => r.status === 'would-install').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const manualCount = results.filter((r) => r.status === 'manual-required').length;

  return {
    schemaVersion: SCHEMA_VERSION,
    platform: plan.platform,
    mode,
    dryRun,
    managers: plan.managers,
    ...(plan.graphOwner ? { graphOwner: plan.graphOwner } : {}),
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      managedByOwner: managedCount,
      installed: installedCount,
      wouldInstall: wouldInstallCount,
      failed: failedCount,
      manualRequired: manualCount,
    },
    ...(ghReadiness ? { ghReadiness } : {}),
    results,
  };
}

/**
 * Async wrapper around `executeInstallPlan` that supports SHA-256-verified HTTPS
 * prebuilt GitHub Release binary installation for `crew-graph` (falling back to
 * `cargo install --git https://github.com/openasocket/crew-graph.git --locked crew-graph`
 * if download fails and `cargo` is available).
 */
async function executeInstallPlanAsync(plan, options = {}) {
  const dryRun = Boolean(options.dryRun);
  if (dryRun || typeof options.releaseInstallerFn === 'function') {
    return executeInstallPlan(plan, options);
  }
  const hasReleaseItem = plan.items.some(
    (i) => i.action === 'install' && i.manager === 'github-release'
  );
  if (!hasReleaseItem) {
    return executeInstallPlan(plan, options);
  }

  const preInstalled = new Map();
  const env = options.env || process.env;
  for (const item of plan.items) {
    if (item.action === 'install' && item.manager === 'github-release' && item.id === 'crew-graph') {
      try {
        const rel = await installCrewGraphReleaseBinary({
          env,
          platform: plan.platform,
          arch: plan.arch || process.arch,
          installDir: options.installDir,
          fetchFn: options.fetchFn,
          httpsGetFn: options.httpsGetFn,
        });
        preInstalled.set(item.id, rel);
      } catch (err) {
        if (item.fallback && item.fallback.binary) {
          preInstalled.set(item.id, { fallbackToCargo: true, releaseError: err && err.message });
        } else {
          preInstalled.set(item.id, {
            ok: false,
            error: sanitizeOutputSnippet(err && err.message ? err.message : 'GitHub Release download failed'),
          });
        }
      }
    }
  }

  const adjustedPlan = {
    ...plan,
    items: plan.items.map((item) => {
      const outcome = preInstalled.get(item.id);
      if (outcome && outcome.fallbackToCargo && item.fallback) {
        return {
          ...item,
          manager: item.fallback.manager,
          binary: item.fallback.binary,
          args: item.fallback.args,
          command: item.fallback.display,
        };
      }
      return item;
    }),
  };

  return executeInstallPlan(adjustedPlan, {
    ...options,
    releaseInstallerFn: (item) => preInstalled.get(item.id) || { ok: false, error: 'Release download skipped' },
  });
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
    '  --category <list>               Filter by category: graph, json, ledger, vcs, all',
    '  --tools <csv>                   Target specific tool IDs (comma-separated: crew-graph,jq,sqlite3,gh)',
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
  const idPad = String(rec.id).padEnd(10);
  const catPad = String(rec.category).padEnd(6);
  if (rec.status === 'skipped-installed') {
    const extra = rec.readiness
      ? ` [gh=${rec.readiness.status}${rec.readiness.version ? ` v${rec.readiness.version}` : ''}]`
      : rec.managedBy
        ? ` [owner=${rec.managedBy}]`
        : '';
    return `  [ok]      ${idPad} (${catPad}) installed at ${rec.installedPath}${extra}`;
  }
  if (rec.status === 'managed-by-owner') {
    return `  [owner]   ${idPad} (${catPad}) owned by ${rec.managedBy || FLASHMOB_OWNER} (${rec.note || 'managed by CrewFlashMob'})`;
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

async function main(argv = process.argv.slice(2)) {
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

  const report = await executeInstallPlanAsync(plan, {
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
        (s.managedByOwner ? `managedByOwner=${s.managedByOwner} ` : '') +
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
  main().catch((err) => {
    process.stderr.write(`[headhoncho-install-tools] ${sanitizeText(err && err.message ? err.message : 'Unexpected error', 200)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  SCHEMA_VERSION,
  MAX_STDOUT_BYTES,
  CREW_GRAPH_RELEASE_BASE,
  CREW_GRAPH_RELEASE_TARGETS,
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
  normalizeArch,
  getCrewGraphReleaseAsset,
  parseSha256Sums,
  verifyBinarySha256,
  extractBinaryFromTarGz,
  extractBinaryFromZip,
  validateReleaseHttpsUrl,
  installCrewGraphReleaseBinary,
  selectTargetTools,
  resolveInstallCommand,
  resolveWindowsSafeInvocation,
  checkGhReadiness,
  buildInstallPlan,
  executeInstallPlan,
  executeInstallPlanAsync,
  serializeBoundedJson,
  parseCliArgs,
  formatProgressLine,
  main,
};
