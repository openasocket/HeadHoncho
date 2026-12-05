'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALLER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'install-all.js');

const fsSafe = require('../lib/fs-safe');
const installer = require('../scripts/install-all');
const cursorSync = require('../scripts/cursor-sync');
const codexConfig = require('../scripts/codex-config');
const hookLib = require('../hooks/lib');
const activation = require('../hooks/activation');

function makeSandbox(prefix = 'hh-harden-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = path.join(root, 'home');
  const crewDir = path.join(root, 'crew-cfg');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  return {
    root,
    home,
    crewDir,
    binDir,
    env: {
      PATH: binDir,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      CREW_CONFIG_DIR: crewDir,
    },
    installFakeBin(name, exitCode = 0, dir = binDir, mode = 0o755) {
      const isWin = process.platform === 'win32';
      const file = path.join(dir, isWin ? `${name}.cmd` : name);
      const body = isWin
        ? `@echo off\r\nexit /b ${exitCode}\r\n`
        : `#!/bin/sh\nexit ${exitCode}\n`;
      fs.writeFileSync(file, body, { encoding: 'utf8', mode });
      if (!isWin) fs.chmodSync(file, mode);
      return file;
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// ============================================================================
// Class 1 & Class 6: lib/fs-safe.js primitives
// ============================================================================

test('lib/fs-safe.js rejects ancestor symlinks, nested tree symlinks, oversized reads, symlink appends, and cleans .tmp on failure', () => {
  const sb = makeSandbox('hh-fssafe-');
  try {
    // 1. Bounded read enforces maxBytes and rejects symlinks
    const regularFile = path.join(sb.root, 'small.txt');
    fs.writeFileSync(regularFile, 'hello world', 'utf8');
    assert.equal(fsSafe.readRegularFileBounded(regularFile, 64, 'small.txt'), 'hello world');
    assert.throws(
      () => fsSafe.readRegularFileBounded(regularFile, 5, 'small.txt'),
      /exceeds 5 byte limit/
    );

    if (process.platform !== 'win32') {
      const symFile = path.join(sb.root, 'link.txt');
      fs.symlinkSync(regularFile, symFile);
      assert.throws(
        () => fsSafe.readRegularFileBounded(symFile, 64, 'link.txt'),
        /Refused symlink/
      );

      // 2. Ancestor symlink rejected (while os.tmpdir() macOS /var system ancestor is allowed)
      const realDir = path.join(sb.root, 'real-dir');
      fs.mkdirSync(realDir, { recursive: true });
      const symAncestor = path.join(sb.root, 'sym-dir');
      fs.symlinkSync(realDir, symAncestor);
      assert.throws(
        () => fsSafe.assertNoAncestorSymlinks(path.join(symAncestor, 'nested', 'file.json'), 'nested'),
        /Refused symlink/
      );
      assert.throws(
        () => fsSafe.writeAtomicNoFollow(path.join(symAncestor, 'out.json'), '{}', 'out.json'),
        /Refused symlink/
      );

      // 3. Nested destination symlink in copyTreeSafe and copyTreeFiltered fails closed
      const srcTree = path.join(sb.root, 'src-tree');
      fs.mkdirSync(path.join(srcTree, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(srcTree, 'sub', 'a.txt'), 'src\n', 'utf8');

      const outsideFile = path.join(sb.root, 'outside.txt');
      fs.writeFileSync(outsideFile, 'untouched\n', 'utf8');

      const destTree = path.join(sb.root, 'dest-tree');
      fs.mkdirSync(path.join(destTree, 'sub'), { recursive: true });
      fs.symlinkSync(outsideFile, path.join(destTree, 'sub', 'a.txt'));

      assert.throws(
        () => fsSafe.copyTreeSafe(srcTree, destTree, 'dest tree'),
        /Refused nested symlink/
      );
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'untouched\n');

      // copyTreeFiltered also rejects nested destination symlinks
      const filteredDest = path.join(sb.root, 'filtered-dest');
      fs.mkdirSync(path.join(filteredDest, 'hooks'), { recursive: true });
      fs.symlinkSync(outsideFile, path.join(filteredDest, 'hooks', 'evil.js'));
      assert.throws(
        () => installer.copyTreeFiltered(REPO_ROOT, filteredDest),
        /Refused nested symlink/
      );
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'untouched\n');

      // 4. writeAtomicNoFollow cleans up .tmp when destination is an existing symlink (or directory)
      const atomicDir = path.join(sb.root, 'atomic-test');
      fs.mkdirSync(atomicDir, { recursive: true });
      const targetLink = path.join(atomicDir, 'target.json');
      fs.symlinkSync(outsideFile, targetLink);
      assert.throws(
        () => fsSafe.writeAtomicNoFollow(targetLink, '{"x":1}\n', 'target.json'),
        /Refused symlink/
      );
      const leftovers1 = fs.readdirSync(atomicDir).filter((f) => f.endsWith('.tmp'));
      assert.deepEqual(leftovers1, [], 'writeAtomicNoFollow must leave zero .tmp files on symlink refusal');
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'untouched\n');

      // Rename failure (destination is a directory) also cleans up .tmp
      const targetDir = path.join(atomicDir, 'dir-as-file');
      fs.mkdirSync(targetDir, { recursive: true });
      assert.throws(
        () => fsSafe.writeAtomicNoFollow(targetDir, '{"x":1}\n', 'dir-as-file')
      );
      const leftovers2 = fs.readdirSync(atomicDir).filter((f) => f.endsWith('.tmp'));
      assert.deepEqual(leftovers2, [], 'writeAtomicNoFollow must leave zero .tmp files on rename error');

      // 5. appendFileNoFollow refuses symlinks and writes regular files cleanly
      const appendLink = path.join(atomicDir, 'append-link.jsonl');
      fs.symlinkSync(outsideFile, appendLink);
      assert.throws(
        () => fsSafe.appendFileNoFollow(appendLink, '{"a":1}\n', 'append-link'),
        /Refused symlink/
      );
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'untouched\n');

      const appendReal = path.join(atomicDir, 'append-real.jsonl');
      fsSafe.appendFileNoFollow(appendReal, '{"a":1}\n', 'append-real');
      fsSafe.appendFileNoFollow(appendReal, '{"b":2}\n', 'append-real');
      assert.equal(fs.readFileSync(appendReal, 'utf8'), '{"a":1}\n{"b":2}\n');

      // 6. copyFileSafe rejects symlinked destination and symlinked source
      const srcLink = path.join(atomicDir, 'src-link.txt');
      fs.symlinkSync(regularFile, srcLink);
      assert.throws(
        () => fsSafe.copyFileSafe(srcLink, path.join(atomicDir, 'copy-out.txt'), 'copy'),
        /Refused symlink/
      );
      assert.throws(
        () => fsSafe.copyFileSafe(regularFile, targetLink, 'copy'),
        /Refused symlink/
      );

      // 7. Symlinked ancestor root creates ZERO nested directories inside the symlink target
      const targetRoot = path.join(sb.root, 'symlink-target-root');
      fs.mkdirSync(targetRoot, { recursive: true });
      const symStateRoot = path.join(sb.root, 'sym-state-root');
      fs.symlinkSync(targetRoot, symStateRoot);

      assert.throws(
        () => hookLib.atomicWriteFile(path.join(symStateRoot, 'nested-a', 'sub', 'state.json'), '{}'),
        /Refused symlink/
      );
      assert.throws(
        () => fsSafe.writeAtomicNoFollow(path.join(symStateRoot, 'nested-b', 'sub', 'file.json'), '{}', 'nested-b'),
        /Refused symlink/
      );
      assert.throws(
        () => fsSafe.appendFileNoFollow(path.join(symStateRoot, 'nested-c', 'sub', 'log.jsonl'), '{}\n', 'nested-c'),
        /Refused symlink/
      );
      // Best-effort activation helpers must also create zero nested directories inside symlink target
      activation.markHydrated('headhoncho', 'sess-sym', path.join(symStateRoot, 'nested-d', 'sub'));
      activation.writeCrewSessionState('sess-sym', { enabled: true }, {
        CREW_SESSION_STATE_DIR: path.join(symStateRoot, 'nested-e', 'sub'),
      });
      assert.deepEqual(
        fs.readdirSync(targetRoot),
        [],
        'Writers must create ZERO nested directories inside a symlinked ancestor target'
      );

      // 8. writeAtomicNoFollow & appendFileNoFollow enforce 0o700 dir mode and 0o600 file mode via fchmodSync
      const privDir1 = path.join(sb.root, 'priv-write-dir');
      const privFile1 = path.join(privDir1, 'secret.json');
      fsSafe.writeAtomicNoFollow(privFile1, '{"ok":true}\n', 'secret.json', 0o600);
      assert.equal(fs.statSync(privDir1).mode & 0o777, 0o700);
      assert.equal(fs.statSync(privFile1).mode & 0o777, 0o600);

      const privDir2 = path.join(sb.root, 'priv-append-dir');
      const privFile2 = path.join(privDir2, 'log.jsonl');
      fsSafe.appendFileNoFollow(privFile2, '{"a":1}\n', 'log.jsonl', 0o600);
      assert.equal(fs.statSync(privDir2).mode & 0o777, 0o700);
      assert.equal(fs.statSync(privFile2).mode & 0o777, 0o600);
    }

    assert.equal(fsSafe.isPlainObject({ a: 1 }), true);
    assert.equal(fsSafe.isPlainObject([]), false);
    assert.equal(fsSafe.isPlainObject(null), false);
    assert.equal(fsSafe.isPlainObject('str'), false);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// Class 2: Hardened Grok & Codex TOML parsers
// ============================================================================

test('mergeGrokEnabledPluginsToml handles multiline arrays, escapes, # in strings, multiline string headers, and fails closed on malformed syntax', () => {
  // 1. Multiline array with enabled =\n[...], comments, escapes, # inside strings
  const multilineToml = [
    '[plugins]',
    'enabled =',
    '[',
    '  # leading comment',
    '  "neckbeard", # inline comment',
    '  "a#not-a-comment",',
    '  "quote\\"escaped",',
    '  \'rainmaker\',',
    '] # trailing comment',
    '',
  ].join('\n');
  const merged = installer.mergeGrokEnabledPluginsToml(multilineToml, 'headhoncho');
  assert.match(merged, /^\[plugins\]\nenabled = \["neckbeard", "rainmaker", "headhoncho"\]\n$/);

  // 2. [plugins] inside multiline strings (""" and ''') is ignored (not treated as table header)
  const mlStringToml = [
    '[general]',
    'banner = """',
    '[plugins]',
    'enabled = true',
    '"""',
    "note = '''",
    '[plugins]',
    'enabled = "bogus"',
    "'''",
    '',
  ].join('\n');
  const mlMerged = installer.mergeGrokEnabledPluginsToml(mlStringToml, 'headhoncho');
  assert.ok(mlMerged.includes('banner = """\n[plugins]\nenabled = true\n"""'));
  assert.match(mlMerged, /\n\[plugins\]\nenabled = \["headhoncho"\]\n$/);

  // 3. Fail-closed on unclosed [, non-array enabled, missing comma, non-string element, unclosed quote, trailing junk
  const malformedCases = [
    ['unclosed array at EOF', '[plugins]\nenabled = ["neckbeard",\n'],
    ['unclosed array before section', '[plugins]\nenabled = ["neckbeard"\n[other]\nx = 1\n'],
    ['boolean enabled', '[plugins]\nenabled = true\n'],
    ['string enabled', '[plugins]\nenabled = "neckbeard"\n'],
    ['missing comma', '[plugins]\nenabled = ["neckbeard" "rainmaker"]\n'],
    ['non-string element', '[plugins]\nenabled = ["neckbeard", 123]\n'],
    ['unclosed string quote', '[plugins]\nenabled = ["neckbeard]\n'],
    ['trailing junk after closing bracket', '[plugins]\nenabled = ["neckbeard"] ; other = 1\n'],
    ['unclosed multiline basic string """', '[general]\ndoc = """\nstill open\n[plugins]\nenabled = ["neckbeard"]\n'],
    ['unclosed multiline literal string \'\'\'', "[general]\ndoc = '''\nstill open\n"],
    ['out-of-range \\U Unicode escape', '[plugins]\nenabled = ["\\U00110000"]\n'],
    ['surrogate \\U Unicode escape', '[plugins]\nenabled = ["\\U0000D800"]\n'],
    ['surrogate \\u Unicode escape', '[plugins]\nenabled = ["\\uD800"]\n'],
  ];
  for (const [label, badToml] of malformedCases) {
    assert.throws(
      () => installer.mergeGrokEnabledPluginsToml(badToml, 'headhoncho'),
      /Invalid Grok config\.toml/,
      `Must fail closed on malformed TOML: ${label}`
    );
  }

  // 4. Array continuation line `other =\n["x", "y"]` inside [plugins] is NOT misclassified as a table header
  const continuationToml = [
    '[plugins]',
    'other =',
    '["x", "y"]',
    'enabled = ["neckbeard"]',
    '',
  ].join('\n');
  const contMerged = installer.mergeGrokEnabledPluginsToml(continuationToml, 'headhoncho');
  assert.ok(contMerged.includes('other =\n["x", "y"]\n'));
  assert.ok(contMerged.includes('enabled = ["neckbeard", "headhoncho"]\n'));
  assert.equal((contMerged.match(/^\[plugins\]$/gm) || []).length, 1);
});

test('mergeCodexConfigToml ignores commented/multiline-string headers, rejects unclosed multiline strings, handles array continuations, and flips enabled = false after comments or sibling keys', () => {
  // 1. Commented header & header inside multiline string are ignored -> real sections appended
  const commentedToml = [
    '# [marketplaces.headhoncho]',
    '# [plugins."headhoncho@headhoncho"]',
    'doc = """',
    '[plugins."headhoncho@headhoncho"]',
    'enabled = false',
    '"""',
    '',
  ].join('\n');
  const res1 = installer.mergeCodexConfigToml(commentedToml, 'headhoncho');
  assert.equal(res1.changed, true);
  assert.ok(res1.toml.includes('\n[marketplaces.headhoncho]\n'));
  assert.ok(res1.toml.includes('\n[plugins."headhoncho@headhoncho"]\nenabled = true\n'));
  assert.ok(res1.toml.includes('doc = """\n[plugins."headhoncho@headhoncho"]\nenabled = false\n"""'));

  // 2. Real section with comments, array continuation, and other keys before enabled = false -> flipped to true
  const disabledToml = [
    '[marketplaces.headhoncho]',
    'source_type = "git"',
    `source = "${installer.REPO_GIT_URL}"`,
    '',
    '[plugins."headhoncho@headhoncho"]',
    '# user note',
    'tags =',
    '["x", "y"]',
    'priority = 10',
    'enabled = false # disabled earlier',
    '',
    '[other]',
    'enabled = false',
    '',
  ].join('\n');
  const res2 = installer.mergeCodexConfigToml(disabledToml, 'headhoncho');
  assert.equal(res2.changed, true);
  assert.ok(res2.toml.includes('enabled = true # disabled earlier'));
  assert.ok(res2.toml.includes('[other]\nenabled = false'));

  // 3. Unclosed multiline strings (""" and ''') fail closed
  for (const [label, badToml] of [
    ['unclosed """', 'doc = """\nnever closed\n'],
    ["unclosed '''", "doc = '''\nnever closed\n"],
  ]) {
    assert.throws(
      () => installer.mergeCodexConfigToml(badToml, 'headhoncho'),
      /Invalid Codex config\.toml: unclosed multiline string literal/,
      `Must fail closed on ${label}`
    );
  }
});

test('standalone pruneSupersededCaches refuses symlinked cache parents without deleting symlink target contents', () => {
  if (process.platform === 'win32') return;
  const sb = makeSandbox('hh-prune-sym-');
  try {
    // 1. Symlinked Claude cache parent
    const claudeTarget = path.join(sb.root, 'claude-victim');
    fs.mkdirSync(path.join(claudeTarget, '0.1.0'), { recursive: true });
    fs.mkdirSync(path.join(claudeTarget, '0.0.9'), { recursive: true });
    const claudeParent = path.join(sb.home, '.claude', 'plugins', 'cache', 'headhoncho');
    fs.mkdirSync(claudeParent, { recursive: true });
    fs.symlinkSync(claudeTarget, path.join(claudeParent, 'headhoncho'));

    assert.throws(
      () => installer.pruneSupersededCaches({ home: sb.home, version: '0.1.0', env: sb.env, harnesses: ['claude'] }),
      /Refused symlink/
    );
    assert.equal(fs.existsSync(path.join(claudeTarget, '0.0.9')), true, 'Claude symlink target must remain untouched');

    // 2. Symlinked Codex cache parent
    const codexTarget = path.join(sb.root, 'codex-victim');
    fs.mkdirSync(path.join(codexTarget, '0.1.0'), { recursive: true });
    fs.mkdirSync(path.join(codexTarget, '0.0.9'), { recursive: true });
    const codexParent = path.join(sb.home, '.codex', 'plugins', 'cache', 'headhoncho');
    fs.mkdirSync(codexParent, { recursive: true });
    fs.symlinkSync(codexTarget, path.join(codexParent, 'headhoncho'));

    assert.throws(
      () => installer.pruneSupersededCaches({ home: sb.home, version: '0.1.0', env: sb.env, harnesses: ['codex'] }),
      /Refused symlink/
    );
    assert.equal(fs.existsSync(path.join(codexTarget, '0.0.9')), true, 'Codex symlink target must remain untouched');

    // 3. Symlinked Grok installed-plugins dir
    const grokTarget = path.join(sb.root, 'grok-victim');
    fs.mkdirSync(path.join(grokTarget, 'headhoncho'), { recursive: true });
    fs.mkdirSync(path.join(grokTarget, 'headhoncho-old'), { recursive: true });
    fs.mkdirSync(path.join(sb.home, '.grok'), { recursive: true });
    fs.symlinkSync(grokTarget, path.join(sb.home, '.grok', 'installed-plugins'));

    assert.throws(
      () => installer.pruneSupersededCaches({ home: sb.home, version: '0.1.0', env: sb.env, harnesses: ['grok'] }),
      /Refused symlink/
    );
    assert.equal(fs.existsSync(path.join(grokTarget, 'headhoncho-old')), true, 'Grok symlink target must remain untouched');
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// Class 4: Codex config shim / env scrubbing & resolveCmdShim defense-in-depth
// ============================================================================

test('codex-config and resolveCmdShim reject unsafe shim paths, symlinks, and dangerous env vars', () => {
  const sb = makeSandbox('hh-class4-');
  try {
    // assertSafeBinaryPath rejects control chars, trailing dot/space, shell metachars on .cmd/.bat
    assert.throws(() => codexConfig.assertSafeBinaryPath('/bin/codex\n'), /Control characters/);
    assert.throws(() => codexConfig.assertSafeBinaryPath('codex.cmd.'), /Trailing dot/);
    assert.throws(() => codexConfig.assertSafeBinaryPath('codex.bat '), /Trailing dot/);
    assert.throws(() => codexConfig.assertSafeBinaryPath('codex&calc.cmd'), /Shell metacharacters/);

    // scrubChildEnv removes injection env vars
    const scrubbed = codexConfig.scrubChildEnv({
      PATH: '/usr/bin',
      NODE_OPTIONS: '--require /evil.js',
      LD_PRELOAD: '/evil.so',
      DYLD_INSERT_LIBRARIES: '/evil.dylib',
    });
    assert.equal(scrubbed.NODE_OPTIONS, undefined);
    assert.equal(scrubbed.LD_PRELOAD, undefined);
    assert.equal(scrubbed.DYLD_INSERT_LIBRARIES, undefined);
    assert.equal(scrubbed.PATH, '/usr/bin');

    // resolveVerifiedCodexShimEntry rejects symlinked codex.js
    if (process.platform !== 'win32') {
      const outside = path.join(sb.root, 'outside.js');
      fs.writeFileSync(outside, 'console.log(1);\n', 'utf8');
      const fakeBinDir = path.join(sb.root, 'npm-bin');
      const codexEntryDir = path.join(fakeBinDir, 'node_modules', '@openai', 'codex', 'bin');
      fs.mkdirSync(codexEntryDir, { recursive: true });
      fs.symlinkSync(outside, path.join(codexEntryDir, 'codex.js'));
      assert.throws(
        () => codexConfig.resolveVerifiedCodexShimEntry(path.join(fakeBinDir, 'codex.cmd')),
        /regular non-symlink/
      );
    }

    // resolveCmdShim rejects ':' and '%' in relScript
    const colonCmd = path.join(sb.root, 'colon.cmd');
    fs.writeFileSync(colonCmd, '@ECHO off\r\n"%~dp0\\C:evil\\cli.js" %*\r\n', 'utf8');
    assert.equal(installer.resolveCmdShim(colonCmd), null);

    const pctCmd = path.join(sb.root, 'pct.cmd');
    fs.writeFileSync(pctCmd, '@ECHO off\r\n"%~dp0\\%TEMP%\\cli.js" %*\r\n', 'utf8');
    assert.equal(installer.resolveCmdShim(pctCmd), null);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// Class 5: Fresh-install activation, CLI failure reporting, & per-harness isolation
// ============================================================================

test('fresh install with fake binaries on PATH and empty HOME creates harness dirs, activates plugins, copies lib/fs-safe.js, and never claims CLI updated on exit 1', () => {
  const sb = makeSandbox('hh-fresh-');
  try {
    // Install failing fake CLIs (exit 1) for every harness with completely empty HOME
    for (const bin of ['claude', 'codex', 'grok', 'agy', 'gemini', 'copilot', 'pi', 'opencode', 'cursor']) {
      sb.installFakeBin(bin, 1);
    }

    const report = installer.syncAllHarnesses({
      env: sb.env,
      dryRun: false,
      autoPull: false,
      skipCli: false,
    });

    assert.equal(report.results.length, 9);
    for (const r of report.results) {
      assert.equal(r.detected, true, `Expected harness ${r.id} to be detected via fake binary`);
      assert.notEqual(r.status, 'error', `Unexpected error on fresh install for ${r.id}: ${r.error}`);
      assert.equal(
        r.action.includes('CLI updated'),
        false,
        `Harness ${r.id} must NOT claim 'CLI updated' when fake binary exited 1: ${r.action}`
      );
    }

    // Verify every harness created its root dir, synced lib/fs-safe.js, and wrote activation config
    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(sb.home, '.claude', 'settings.json'), 'utf8')
    );
    assert.equal(claudeSettings.enabledPlugins['headhoncho@headhoncho'], true);
    assert.equal(
      fs.existsSync(
        path.join(sb.home, '.claude', 'plugins', 'cache', 'headhoncho', 'headhoncho', report.version, 'lib', 'fs-safe.js')
      ),
      true,
      'Claude synced cache must include lib/fs-safe.js'
    );

    const codexToml = fs.readFileSync(path.join(sb.home, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('[marketplaces.headhoncho]'));
    assert.ok(codexToml.includes('[plugins."headhoncho@headhoncho"]\nenabled = true'));

    const grokToml = fs.readFileSync(path.join(sb.home, '.grok', 'config.toml'), 'utf8');
    assert.ok(grokToml.includes('enabled = ["headhoncho"]'));
    assert.equal(
      fs.existsSync(path.join(sb.home, '.grok', 'installed-plugins', 'registry.json')),
      true
    );

    // Antigravity fresh install creates plugin dir (skills mode) AND GEMINI.md
    const agyPluginDir = path.join(sb.home, '.gemini', 'config', 'plugins', 'headhoncho');
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'agents.disabled')), true);
    assert.equal(fs.existsSync(path.join(agyPluginDir, 'lib', 'fs-safe.js')), true);
    assert.equal(fs.existsSync(path.join(sb.home, '.gemini', 'GEMINI.md')), true);

    assert.equal(
      fs.existsSync(path.join(sb.home, '.gemini', 'extensions', 'headhoncho', 'gemini-extension.json')),
      true
    );
    assert.equal(
      fs.existsSync(path.join(sb.home, '.copilot', 'plugins', 'headhoncho', 'lib', 'fs-safe.js')),
      true
    );
    assert.equal(
      fs.existsSync(path.join(sb.home, '.pi', 'agent', 'extensions', 'headhoncho', 'pi-extension', 'index.js')),
      true
    );
    assert.equal(
      fs.existsSync(path.join(sb.home, '.config', 'opencode', 'plugins', 'headhoncho.mjs')),
      true
    );
    assert.equal(
      fs.existsSync(path.join(sb.home, '.cursor', 'plugins', 'headhoncho', 'lib', 'fs-safe.js')),
      true
    );
    assert.equal(fs.existsSync(path.join(sb.home, '.cursor', 'hooks.json')), true);

    // Also verify omp binary without pi creates ~/.omp/agent/extensions/headhoncho
    const ompSb = makeSandbox('hh-fresh-omp-');
    try {
      ompSb.installFakeBin('omp', 0);
      const ompReport = installer.syncAllHarnesses({
        env: ompSb.env,
        dryRun: false,
        autoPull: false,
        skipCli: true,
        harnesses: ['pi'],
      });
      const piRes = ompReport.results.find((r) => r.id === 'pi');
      assert.equal(piRes.detected, true);
      assert.equal(
        fs.existsSync(path.join(ompSb.home, '.omp', 'agent', 'extensions', 'headhoncho', 'package.json')),
        true
      );
    } finally {
      ompSb.cleanup();
    }
  } finally {
    sb.cleanup();
  }
});

test('corrupt or non-object JSON/TOML in one harness fails closed without overwriting user file, records error, and still syncs sibling harnesses and Crew registry', () => {
  const sb = makeSandbox('hh-isolate-');
  try {
    // 1. Corrupt Claude settings.json (non-object JSON array [])
    const claudeDir = path.join(sb.home, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeSettings = path.join(claudeDir, 'settings.json');
    const corruptClaude = '["not-an-object"]\n';
    fs.writeFileSync(claudeSettings, corruptClaude, 'utf8');

    // 2. Corrupt Cursor hooks.json (malformed JSON)
    const cursorDir = path.join(sb.home, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    const cursorHooks = path.join(cursorDir, 'hooks.json');
    const corruptCursor = '{bad json\n';
    fs.writeFileSync(cursorHooks, corruptCursor, 'utf8');

    // 3. Corrupt Grok registry.json (non-object array) + malformed config.toml
    const grokInstalled = path.join(sb.home, '.grok', 'installed-plugins');
    fs.mkdirSync(grokInstalled, { recursive: true });
    const grokReg = path.join(grokInstalled, 'registry.json');
    const corruptGrokReg = '[]\n';
    fs.writeFileSync(grokReg, corruptGrokReg, 'utf8');

    // 4. Healthy Codex & OpenCode harnesses should still sync cleanly!
    fs.mkdirSync(path.join(sb.home, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(sb.home, '.config', 'opencode'), { recursive: true });

    const report = installer.syncAllHarnesses({
      env: { ...sb.env, PATH: '' },
      dryRun: false,
      autoPull: false,
      skipCli: true,
    });

    const claudeRes = report.results.find((r) => r.id === 'claude');
    const cursorRes = report.results.find((r) => r.id === 'cursor');
    const grokRes = report.results.find((r) => r.id === 'grok');
    const codexRes = report.results.find((r) => r.id === 'codex');
    const ocRes = report.results.find((r) => r.id === 'opencode');

    assert.equal(claudeRes.status, 'error');
    assert.match(claudeRes.action, /^failed:/);
    assert.equal(fs.readFileSync(claudeSettings, 'utf8'), corruptClaude, 'Corrupt Claude settings.json must not be overwritten');

    assert.equal(cursorRes.status, 'error');
    assert.match(cursorRes.action, /^failed:/);
    assert.equal(fs.readFileSync(cursorHooks, 'utf8'), corruptCursor, 'Corrupt Cursor hooks.json must not be overwritten');

    assert.equal(grokRes.status, 'error');
    assert.match(grokRes.action, /^failed:/);
    assert.equal(fs.readFileSync(grokReg, 'utf8'), corruptGrokReg, 'Corrupt Grok registry.json must not be overwritten');

    // Sibling harnesses and Crew registry still succeeded
    assert.equal(codexRes.detected, true);
    assert.notEqual(codexRes.status, 'error');
    assert.equal(fs.existsSync(path.join(sb.home, '.codex', 'config.toml')), true);

    assert.equal(ocRes.detected, true);
    assert.notEqual(ocRes.status, 'error');
    assert.equal(fs.existsSync(path.join(sb.home, '.config', 'opencode', 'plugins', 'headhoncho.mjs')), true);

    assert.equal(report.registry.registered, true);
    assert.equal(fs.existsSync(report.registry.descriptorPath), true);
    assert.equal(report.tooling.persisted, true);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// Class 7: autoPull branch/remote/exit guards & POSIX X_OK PATH lookup
// ============================================================================

test('autoPull refuses non-main branch, missing origin, and dirty tree; reports pull exit failure; CLI defaults autoPull OFF and enables with --pull', () => {
  // 1. CLI flag parsing: default preserves exact shape without pull; --pull enables it
  const defaultCli = installer.parseInstallerCliArgs([]);
  assert.equal(Object.prototype.hasOwnProperty.call(defaultCli, 'pull'), false);
  assert.equal(installer.parseInstallerCliArgs(['--pull']).pull, true);
  assert.match(installer.formatCliHelp(), /--pull/);
  assert.match(installer.formatCliHelp(), /--no-pull/);

  const sb = makeSandbox('hh-autopull-');
  try {
    // Subprocess CLI without --pull must have gitPull.attempted === false
    const cliDry = spawnSync(
      process.execPath,
      [INSTALLER_SCRIPT, '--dry-run', '--json'],
      { env: sb.env, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(cliDry.status, 0, cliDry.stderr);
    const cliReport = JSON.parse(cliDry.stdout);
    assert.equal(cliReport.gitPull.attempted, false);
    assert.equal(cliReport.gitPull.skippedReason, 'disabled');

    const realGit = installer.findBinaryOnPath('git', process.env);
    if (!realGit) return;

    const gitEnv = {
      ...sb.env,
      PATH: process.env.PATH || '/usr/bin:/bin',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_TERMINAL_PROMPT: '0',
    };

    const tempRepo = path.join(sb.root, 'temp-repo');
    fs.mkdirSync(tempRepo, { recursive: true });
    const runGit = (args) =>
      spawnSync(
        realGit,
        ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
        { cwd: tempRepo, env: gitEnv, encoding: 'utf8' }
      );

    assert.equal(runGit(['init', '-b', 'feature/test']).status, 0);
    fs.writeFileSync(path.join(tempRepo, 'a.txt'), 'init\n', 'utf8');
    assert.equal(runGit(['add', 'a.txt']).status, 0);
    assert.equal(runGit(['commit', '-m', 'init']).status, 0);

    // Clean non-main branch -> MUST NOT attempt pull
    const nonMain = installer.syncAllHarnesses({
      env: gitEnv,
      dryRun: false,
      autoPull: true,
      skipCli: true,
      harnesses: ['cursor'],
      repoRoot: tempRepo,
    });
    assert.equal(nonMain.gitPull.attempted, false);
    assert.match(nonMain.gitPull.skippedReason, /not on main branch/);

    // Switch to clean `main`, but no `origin` remote -> MUST NOT attempt pull
    assert.equal(runGit(['checkout', '-b', 'main']).status, 0);
    const noOrigin = installer.syncAllHarnesses({
      env: gitEnv,
      dryRun: false,
      autoPull: true,
      skipCli: true,
      harnesses: ['cursor'],
      repoRoot: tempRepo,
    });
    assert.equal(noOrigin.gitPull.attempted, false);
    assert.match(noOrigin.gitPull.skippedReason, /origin remote not configured/);

    // Add origin, dirty tree -> MUST NOT attempt pull
    assert.equal(runGit(['remote', 'add', 'origin', 'https://invalid.local/does-not-exist.git']).status, 0);
    fs.writeFileSync(path.join(tempRepo, 'dirty.txt'), 'dirty\n', 'utf8');
    const dirtyMain = installer.syncAllHarnesses({
      env: gitEnv,
      dryRun: false,
      autoPull: true,
      skipCli: true,
      harnesses: ['cursor'],
      repoRoot: tempRepo,
    });
    assert.equal(dirtyMain.gitPull.attempted, false);
    assert.match(dirtyMain.gitPull.skippedReason, /dirty/);

    // Clean main with stubbed git binary where pull exits 1 -> attempted=true, ok=false, error set
    fs.unlinkSync(path.join(tempRepo, 'dirty.txt'));
    if (process.platform !== 'win32') {
      const stubBin = path.join(sb.root, 'stub-git-bin');
      fs.mkdirSync(stubBin, { recursive: true });
      const stubGit = path.join(stubBin, 'git');
      fs.writeFileSync(
        stubGit,
        [
          '#!/bin/sh',
          'case "$*" in',
          '  *"rev-parse --abbrev-ref HEAD"*) echo "main"; exit 0 ;;',
          '  *"remote get-url origin"*) echo "https://example.invalid/repo.git"; exit 0 ;;',
          '  *"status --porcelain"*) exit 0 ;;',
          '  *"pull --ff-only"*) echo "fatal: ff-only failed" >&2; exit 1 ;;',
          'esac',
          'exit 0',
          '',
        ].join('\n'),
        { encoding: 'utf8', mode: 0o755 }
      );
      fs.chmodSync(stubGit, 0o755);

      const failedPull = installer.syncAllHarnesses({
        env: { ...sb.env, PATH: stubBin },
        dryRun: false,
        autoPull: true,
        skipCli: true,
        harnesses: ['cursor'],
        repoRoot: tempRepo,
      });
      assert.equal(failedPull.gitPull.attempted, true);
      assert.equal(failedPull.gitPull.ok, false);
      assert.match(failedPull.gitPull.error, /ff-only failed/);
    }
  } finally {
    sb.cleanup();
  }
});

test('findBinaryOnPath and findCursorBinary enforce POSIX X_OK and skip 0o644 non-executable files', () => {
  if (process.platform === 'win32') return;
  const sb = makeSandbox('hh-xok-');
  try {
    const dir1 = path.join(sb.root, 'dir1');
    const dir2 = path.join(sb.root, 'dir2');
    fs.mkdirSync(dir1, { recursive: true });
    fs.mkdirSync(dir2, { recursive: true });

    const nonExecClaude = sb.installFakeBin('claude', 0, dir1, 0o644);
    const execClaude = sb.installFakeBin('claude', 0, dir2, 0o755);

    const nonExecCursor = sb.installFakeBin('cursor', 0, dir1, 0o644);
    const execCursor = sb.installFakeBin('cursor', 0, dir2, 0o755);

    const env = { ...sb.env, PATH: `${dir1}:${dir2}` };

    const foundClaude = installer.findBinaryOnPath('claude', env);
    assert.notEqual(foundClaude, nonExecClaude);
    assert.equal(foundClaude, execClaude);

    const foundCursor = cursorSync.findCursorBinary(env);
    assert.notEqual(foundCursor, nonExecCursor);
    assert.equal(foundCursor, execCursor);
  } finally {
    sb.cleanup();
  }
});

test('zero Math.random() calls remain in scripts/, hooks/, and lib/', () => {
  const dirs = ['scripts', 'hooks', 'lib'];
  for (const dir of dirs) {
    const fullDir = path.join(REPO_ROOT, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const f of fs.readdirSync(fullDir)) {
      if (!/\.(?:js|mjs)$/i.test(f)) continue;
      const content = fs.readFileSync(path.join(fullDir, f), 'utf8');
      assert.equal(
        /\bMath\.random\s*\(/.test(content),
        false,
        `Found forbidden Math.random() in ${dir}/${f}`
      );
    }
  }
});

test('ephemeral test git commits disable commit.gpgsign so host signing config never hangs or breaks tests', () => {
  // 1. Static guard: every test file that runs a git commit must explicitly disable commit.gpgsign
  const testDir = path.join(REPO_ROOT, 'test');
  for (const f of fs.readdirSync(testDir)) {
    if (!f.endsWith('.test.js')) continue;
    const content = fs.readFileSync(path.join(testDir, f), 'utf8');
    if (/\[\s*['"]commit['"]|(?:execFileSync|spawnSync|execSync)\s*\([^)]*['"]git['"][^)]*['"]commit['"]/.test(content)) {
      assert.match(
        content,
        /commit\.gpgsign=false|--no-gpg-sign/,
        `test/${f} runs an ephemeral git commit without disabling commit.gpgsign`
      );
    }
  }

  // 2. Live proof: isolated git commit succeeds even when a global gitconfig forces failing SSH signing
  const realGit = installer.findBinaryOnPath('git', process.env);
  if (!realGit) return;
  const sb = makeSandbox('hh-gpgsign-');
  try {
    const poisonedGlobalCfg = path.join(sb.root, 'poisoned-gitconfig');
    fs.writeFileSync(
      poisonedGlobalCfg,
      [
        '[commit]',
        '\tgpgsign = true',
        '[gpg]',
        '\tformat = ssh',
        '[gpg "ssh"]',
        '\tprogram = /nonexistent/ssh-signer-that-must-never-run',
        '',
      ].join('\n'),
      'utf8'
    );
    const repoDir = path.join(sb.root, 'repo');
    fs.mkdirSync(repoDir, { recursive: true });
    const envWithPoison = {
      ...sb.env,
      PATH: process.env.PATH || '/usr/bin:/bin',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
      GIT_CONFIG_GLOBAL: poisonedGlobalCfg,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
    const run = (args) =>
      spawnSync(
        realGit,
        ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
        { cwd: repoDir, env: envWithPoison, encoding: 'utf8', timeout: 10000 }
      );
    assert.equal(run(['init', '-q']).status, 0);
    fs.writeFileSync(path.join(repoDir, 'probe.txt'), 'ok\n', 'utf8');
    assert.equal(run(['add', 'probe.txt']).status, 0);
    const commitRes = run(['commit', '-q', '-m', 'probe']);
    assert.equal(commitRes.status, 0, commitRes.stderr);
  } finally {
    sb.cleanup();
  }
});
