'use strict';
/**
 * Shared zero-dependency filesystem safety helpers for HeadHoncho.
 *
 * Enforces fail-closed `lstatSync` symlink checks (ancestor chains, leaf targets,
 * and recursive directory trees), bounded regular-file UTF-8 reads (`O_NOFOLLOW`
 * where supported), atomic `wx` sibling-temp writes with guaranteed `.tmp`
 * cleanup on failure, `O_NOFOLLOW` appends, safe tree/file copies, plain-object
 * validation, and `$CREW_CONFIG_DIR` path resolution.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DARWIN_SYSTEM_SYMLINKS = new Set(['/var', '/tmp', '/etc']);
const DEFAULT_MAX_COPY_BYTES = 32 * 1024 * 1024;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function assertNonEmptyPath(targetPath, label) {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) {
    throw new Error(`Invalid ${label || 'path'}: expected non-empty path without null bytes`);
  }
}

/**
 * Inspect `targetPath` via `fs.lstatSync` without following symlinks.
 * Throws if `targetPath` is a symlink (including dangling symlinks); returns `null` on `ENOENT`.
 */
function assertNotSymlinkIfExists(targetPath, label = 'path') {
  assertNonEmptyPath(targetPath, label);
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refused symlink ${label}: ${targetPath}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Walk every path component from `stopDir` (or filesystem root) down to `targetPath`
 * and verify no component is a symlink. Skips macOS system root symlinks (`/var`,
 * `/tmp`, `/etc`) only when they are intermediate ancestors, never when they are the leaf.
 */
function assertNoAncestorSymlinks(targetPath, label = 'path', stopDir = null) {
  assertNonEmptyPath(targetPath, label);
  const resolved = path.resolve(targetPath);
  const root = path.parse(resolved).root;
  const stop = stopDir ? path.resolve(stopDir) : root;
  const chain = [];
  let current = resolved;
  while (true) {
    chain.push(current);
    if (current === stop || current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const p of chain.reverse()) {
    if (process.platform === 'darwin' && p !== resolved && DARWIN_SYSTEM_SYMLINKS.has(p)) {
      continue;
    }
    assertNotSymlinkIfExists(p, label);
  }
}

/**
 * Walk an existing directory tree iteratively with `fs.lstatSync` (never following
 * symlinks) and throw immediately if the root or any nested file/subdirectory is a symlink,
 * or if directory cycles, excessive depth, or excessive entry counts are encountered.
 * Returns `null` if `rootPath` does not exist (`ENOENT`).
 */
function assertNoSymlinksInTree(rootPath, label = 'directory tree', opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const maxDepth = Number.isInteger(cfg.maxDepth) && cfg.maxDepth >= 0 ? cfg.maxDepth : 64;
  const maxEntries = Number.isInteger(cfg.maxEntries) && cfg.maxEntries > 0 ? cfg.maxEntries : 10000;

  const rootStat = assertNotSymlinkIfExists(rootPath, label);
  if (!rootStat || !rootStat.isDirectory()) return rootStat;

  const seenDirs = new Set();
  if (rootStat.ino !== undefined && rootStat.ino !== 0) {
    seenDirs.add(`${rootStat.dev}:${rootStat.ino}`);
  }

  let visitedEntries = 0;
  const stack = [{ dir: path.resolve(rootPath), depth: 0 }];
  while (stack.length > 0) {
    const { dir: currentDir, depth } = stack.pop();
    const entries = fs.readdirSync(currentDir).sort().reverse();
    for (const entryName of entries) {
      visitedEntries += 1;
      if (visitedEntries > maxEntries) {
        throw new Error(`Refused oversized ${label}: entry count exceeds ${maxEntries}`);
      }
      const entryPath = path.join(currentDir, entryName);
      const st = fs.lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Refused nested symlink in ${label}: ${entryPath}`);
      }
      if (st.isDirectory()) {
        if (depth + 1 > maxDepth) {
          throw new Error(`Refused overly deep ${label}: depth exceeds ${maxDepth} (${entryPath})`);
        }
        if (st.ino !== undefined && st.ino !== 0) {
          const dirKey = `${st.dev}:${st.ino}`;
          if (seenDirs.has(dirKey)) {
            throw new Error(`Refused directory cycle in ${label}: ${entryPath}`);
          }
          seenDirs.add(dirKey);
        }
        stack.push({ dir: entryPath, depth: depth + 1 });
      }
    }
  }
  return rootStat;
}

/**
 * List entries of a regular (non-symlinked) directory sorted lexicographically,
 * reporting `totalCount` and `truncated` when entries exceed `maxEntries`.
 * Returns `null` if `dirPath` does not exist (`ENOENT`).
 */
function readDirBoundedNoFollow(dirPath, maxEntries = 500, label = 'directory') {
  if (!Number.isInteger(maxEntries) || maxEntries < 0) {
    throw new Error(`Invalid maxEntries for ${label}: ${maxEntries}`);
  }
  assertNoAncestorSymlinks(dirPath, label);
  const st = assertNotSymlinkIfExists(dirPath, label);
  if (!st) return null;
  if (!st.isDirectory()) {
    throw new Error(`Invalid ${label}: must be a directory (${dirPath})`);
  }
  const all = fs.readdirSync(path.resolve(dirPath)).sort();
  return {
    entries: all.slice(0, maxEntries),
    totalCount: all.length,
    truncated: all.length > maxEntries,
  };
}

/**
 * Read a regular file into a Buffer with `O_NOFOLLOW` and strict size enforcement.
 */
function readRegularBufferBounded(filePath, maxBytes, label = 'file', stopDir = null, checkAncestors = true) {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new Error(`Invalid maxBytes for ${label}: ${maxBytes}`);
  }
  if (checkAncestors) {
    assertNoAncestorSymlinks(filePath, label, stopDir);
  } else {
    assertNotSymlinkIfExists(filePath, label);
  }
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
  }
  if (st.size > maxBytes) {
    throw new Error(`Invalid ${label}: size ${st.size} bytes exceeds ${maxBytes} byte limit (${filePath})`);
  }

  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, openFlags);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    if (fdSt.size > maxBytes) {
      throw new Error(`Invalid ${label}: size ${fdSt.size} bytes exceeds ${maxBytes} byte limit (${filePath})`);
    }
    if (maxBytes === 0) {
      const probe = Buffer.alloc(1);
      if (fs.readSync(fd, probe, 0, 1, 0) > 0) {
        throw new Error(`Invalid ${label}: content exceeds 0 byte limit (${filePath})`);
      }
      return Buffer.alloc(0);
    }
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(65536, maxBytes + 1));
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new Error(`Invalid ${label}: content exceeds ${maxBytes} byte limit (${filePath})`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Read up to `maxHeadBytes` from the beginning of a regular file with `O_NOFOLLOW`
 * and strict symlink / regular-file validation (for bounded header inspection such as
 * SQLite WAL headers without loading entire multi-MB files into memory).
 */
function readRegularHeadBounded(filePath, maxHeadBytes, label = 'file', stopDir = null, checkAncestors = true) {
  if (!Number.isInteger(maxHeadBytes) || maxHeadBytes < 0) {
    throw new Error(`Invalid maxHeadBytes for ${label}: ${maxHeadBytes}`);
  }
  if (checkAncestors) {
    assertNoAncestorSymlinks(filePath, label, stopDir);
  } else {
    assertNotSymlinkIfExists(filePath, label);
  }
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
  }
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, openFlags);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    const targetBytes = Math.min(maxHeadBytes, fdSt.size);
    if (targetBytes === 0) {
      return { buffer: Buffer.alloc(0), fileSize: fdSt.size };
    }
    const buf = Buffer.allocUnsafe(targetBytes);
    let offset = 0;
    while (offset < targetBytes) {
      const n = fs.readSync(fd, buf, offset, targetBytes - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    return { buffer: buf.subarray(0, offset), fileSize: fdSt.size };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Read a UTF-8 regular file after verifying no ancestor or leaf symlinks exist,
 * `st.isFile()` holds, and byte size does not exceed `maxBytes`.
 */
function readRegularFileBounded(filePath, maxBytes, label = 'file', stopDir = null) {
  return readRegularBufferBounded(filePath, maxBytes, label, stopDir, true).toString('utf8');
}

/**
 * Atomically write `content` to `filePath` via an exclusive (`wx`) sibling `.tmp` file
 * after verifying `assertNoAncestorSymlinks`. Guarantees `.tmp` cleanup if write or rename fails.
 */
function writeAtomicNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null, dirMode = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  assertNoAncestorSymlinks(resolved, label, stopDir);
  const effectiveDirMode =
    typeof dirMode === 'number' && Number.isInteger(dirMode)
      ? dirMode
      : mode === 0o600
        ? 0o700
        : 0o755;
  fs.mkdirSync(dir, { recursive: true, mode: effectiveDirMode });

  const tmpPath = `${resolved}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  let createdTmp = false;
  try {
    const writeOpts = Buffer.isBuffer(content)
      ? { mode, flag: 'wx' }
      : { encoding: 'utf8', mode, flag: 'wx' };
    fs.writeFileSync(tmpPath, content, writeOpts);
    createdTmp = true;
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, mode);
    }
    assertNotSymlinkIfExists(resolved, label);
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    if (createdTmp || (err && err.code !== 'EEXIST')) {
      try {
        const st = fs.lstatSync(tmpPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Best-effort cleanup if tmpPath was never created or already removed
      }
    }
    throw err;
  }
}

/**
 * Append `content` to `filePath` without following symlinks (`O_NOFOLLOW`),
 * verifying ancestor symlinks and `fstatSync().isFile()`.
 */
function appendFileNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null, dirMode = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  const resolved = path.resolve(filePath);
  assertNoAncestorSymlinks(resolved, label, stopDir);
  assertNotSymlinkIfExists(resolved, label);
  const effectiveDirMode =
    typeof dirMode === 'number' && Number.isInteger(dirMode)
      ? dirMode
      : mode === 0o600
        ? 0o700
        : 0o755;
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: effectiveDirMode });

  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_APPEND |
    fs.constants.O_CREAT |
    (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, flags, mode);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    if (process.platform !== 'win32') {
      fs.fchmodSync(fd, mode);
    }
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) {
        throw new Error(`Short write while appending to ${label}: ${filePath}`);
      }
      offset += written;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Copy a single regular file safely without following symlinks (bounded `O_NOFOLLOW` read
 * + atomic `wx` temp write and rename).
 */
function copyFileSafe(srcPath, destPath, label = 'file', mode = null, stopDir = null) {
  const srcStat = assertNotSymlinkIfExists(srcPath, `${label} source`);
  if (!srcStat || !srcStat.isFile()) {
    throw new Error(`Invalid ${label} source: must be a regular file (${srcPath})`);
  }
  const data = readRegularBufferBounded(srcPath, DEFAULT_MAX_COPY_BYTES, `${label} source`, null, false);
  const effectiveMode =
    typeof mode === 'number' && Number.isInteger(mode)
      ? mode
      : (srcStat.mode & 0o777) || 0o644;
  writeAtomicNoFollow(destPath, data, label, effectiveMode, stopDir);
}

/**
 * Copy a file or directory tree safely, rejecting ancestor symlinks and any existing
 * nested symlinks in the destination tree (or source tree) fail-closed before copying.
 */
function copyTreeSafe(srcPath, destPath, label = 'directory tree', stopDir = null) {
  const srcStat = assertNoSymlinksInTree(srcPath, `${label} source`);
  if (!srcStat) {
    throw new Error(`Missing ${label} source: ${srcPath}`);
  }
  if (srcStat.isFile()) {
    copyFileSafe(srcPath, destPath, label, (srcStat.mode & 0o777) || 0o644, stopDir);
    return;
  }
  if (!srcStat.isDirectory()) {
    throw new Error(`Invalid ${label} source: unsupported file type (${srcPath})`);
  }
  assertNoAncestorSymlinks(destPath, label, stopDir);
  assertNoSymlinksInTree(destPath, label);
  fs.mkdirSync(path.dirname(path.resolve(destPath)), { recursive: true });
  fs.cpSync(srcPath, destPath, { recursive: true, force: true, dereference: false });
}

function getHomeDir(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = [safeEnv.HOME, safeEnv.USERPROFILE].find(
    (v) => typeof v === 'string' && v.trim() !== ''
  );
  return fromEnv ? fromEnv.trim() : os.homedir();
}

/**
 * Resolve the Crew configuration root directory supporting `CREW_CONFIG_DIR`,
 * `XDG_CONFIG_HOME`, and `HOME` / `USERPROFILE` fallbacks.
 */
function resolveCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR && String(safeEnv.CREW_CONFIG_DIR).trim()) {
    return path.resolve(String(safeEnv.CREW_CONFIG_DIR).trim());
  }
  const home = getHomeDir(safeEnv);
  const configBase =
    safeEnv.XDG_CONFIG_HOME && String(safeEnv.XDG_CONFIG_HOME).trim()
      ? path.resolve(String(safeEnv.XDG_CONFIG_HOME).trim())
      : path.join(home, '.config');
  return path.join(configBase, 'crew');
}

module.exports = {
  DARWIN_SYSTEM_SYMLINKS,
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readDirBoundedNoFollow,
  readRegularBufferBounded,
  readRegularHeadBounded,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  copyFileSafe,
  copyTreeSafe,
  getHomeDir,
  resolveCrewConfigDir,
};
