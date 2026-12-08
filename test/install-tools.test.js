'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALL_TOOLS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'install-tools.js');

const installer = require('../scripts/install-tools');

function utf8Bytes(str) {
  return Buffer.byteLength(String(str || ''), 'utf8');
}

function makeSandbox(prefix = 'hh-install-tools-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = path.join(root, 'home');
  const binDir = path.join(root, 'bin');
  const markerFile = path.join(root, 'mutated.marker');

  const crewDir = path.join(root, 'crew-cfg');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(crewDir, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: crewDir,
    PATH: binDir,
  };

  function installSentinelBin(name, { isWin = false } = {}) {
    const ext = isWin ? '.cmd' : '';
    const filePath = path.join(binDir, `${name}${ext}`);
    const body = isWin
      ? `@echo off\r\necho ${name} >> "${markerFile}"\r\nexit /b 0\r\n`
      : `#!/bin/sh\necho "${name}" >> "${markerFile}"\nexit 0\n`;
    fs.writeFileSync(filePath, body, { encoding: 'utf8', mode: 0o755 });
    return filePath;
  }

  function runCli(args = [], envOverrides = {}) {
    return spawnSync(process.execPath, [INSTALL_TOOLS_SCRIPT, ...args], {
      cwd: root,
      env: { ...env, ...envOverrides },
      encoding: 'utf8',
      timeout: 15000,
      shell: false,
    });
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return { root, home, binDir, crewDir, markerFile, env, installSentinelBin, runCli, cleanup };
}

// ============================================================================
// 1. --check, --list, --dry-run across darwin / linux / win32 (<= 8192 B, non-mutating)
// ============================================================================

test('--check --json, --list --json, and --dry-run --json across darwin, linux, and win32 never invoke installers and stay <= 8192 B', () => {
  const sb = makeSandbox('hh-inst-modes-');
  try {
    // Place sentinel package manager binaries in sandbox PATH that write a marker file if executed
    for (const mgr of ['brew', 'apt-get', 'dnf', 'pacman', 'sudo']) {
      sb.installSentinelBin(mgr);
    }

    for (const plat of ['darwin', 'linux', 'win32']) {
      for (const flag of ['--check', '--list', '--dry-run']) {
        const res = sb.runCli([flag, '--platform', plat, '--json']);
        assert.equal(res.status, 0, `${flag} --platform ${plat} failed: ${res.stderr}`);
        assert.ok(
          utf8Bytes(res.stdout) <= 8192,
          `${flag} --platform ${plat} exceeded 8192 B: ${utf8Bytes(res.stdout)}`
        );
        const parsed = JSON.parse(res.stdout);
        assert.equal(parsed.platform, plat);
        assert.equal(parsed.dryRun, true);
        assert.equal(parsed.summary.total, 4);
        assert.equal(parsed.summary.installed, 0);
        assert.deepEqual(
          parsed.results.map((r) => r.id).sort(),
          ['crew-graph', 'gh', 'jq', 'sqlite3']
        );
      }
    }

    // Confirm ZERO mutating package managers were ever executed
    assert.equal(
      fs.existsSync(sb.markerFile),
      false,
      'Mutating package manager sentinel must NEVER execute under --check/--list/--dry-run'
    );

    // Also verify unit-level executeInstallPlan in dryRun never invokes spawnFn for installs
    let spawnCalls = 0;
    const plan = installer.buildInstallPlan({
      platform: 'darwin',
      arch: 'arm64',
      env: sb.env,
      managers: { brew: '/opt/homebrew/bin/brew' },
      skipDetectInstalled: true,
    });
    const report = installer.executeInstallPlan(plan, {
      dryRun: true,
      spawnFn: () => {
        spawnCalls += 1;
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(spawnCalls, 0);
    assert.equal(report.summary.wouldInstall, 4);
    assert.ok(utf8Bytes(installer.serializeBoundedJson(report)) <= 8192);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 2. scrubChildEnv Strips All 10 Dangerous Loader / Shell / Git Variables
// ============================================================================

test('scrubChildEnv strips all 10 dangerous loader, shell, and git env vars (case-insensitively)', () => {
  const dangerousKeys = [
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
  ];

  const dirtyEnv = {
    PATH: '/usr/bin:/bin',
    HOME: '/tmp/home',
    LANG: 'en_US.UTF-8',
    UNDEFINED_KEY: undefined,
  };
  for (const k of dangerousKeys) {
    dirtyEnv[k] = `/evil/${k}`;
  }
  // Mixed/lower case variants should also be stripped
  dirtyEnv.node_options = '--require /evil/preload.js';
  dirtyEnv.Ld_Preload = '/evil/lib.so';

  const clean = installer.scrubChildEnv(dirtyEnv);

  for (const k of dangerousKeys) {
    assert.equal(Object.prototype.hasOwnProperty.call(clean, k), false, `${k} must be stripped`);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'node_options'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'Ld_Preload'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'UNDEFINED_KEY'), false);

  assert.equal(clean.PATH, '/usr/bin:/bin');
  assert.equal(clean.HOME, '/tmp/home');
  assert.equal(clean.LANG, 'en_US.UTF-8');
});

// ============================================================================
// 3. Static Source & Mocked spawnFn Security Invariants (shell: false, zero curl|sh)
// ============================================================================

test('static source and mocked spawnFn verify unconditional shell: false and zero curl|sh / wget|sh patterns', () => {
  const src = fs.readFileSync(INSTALL_TOOLS_SCRIPT, 'utf8');

  // Static security invariants
  assert.equal(/\bshell\s*:\s*true\b/.test(src), false, 'shell: true is forbidden');
  assert.equal(/\bexecSync\b/.test(src), false, 'execSync is forbidden');
  assert.equal(/(?:child_process['"]\)[^;\n]*\bexec\b|\bchild_process\.exec\s*\()/.test(src), false, 'child_process.exec is forbidden');
  assert.equal(/\bcurl\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/i.test(src), false, 'curl | sh is forbidden');
  assert.equal(/\bwget\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/i.test(src), false, 'wget | sh is forbidden');
  assert.equal(/cmd\.exe['"]?\s*,\s*\[\s*['"]\/c['"]/i.test(src), false, 'cmd.exe /c is forbidden');
  assert.ok(src.includes('shell: false'), 'Explicit shell: false must be passed to spawnSync');

  // Verify scripts/install-tools.js is NEVER invoked by standby hooks or engine/rollup.js
  for (const rel of [
    'hooks/session-start.js',
    'hooks/prompt.js',
    'hooks/subagent-start.js',
    'hooks/guard.js',
    'engine/rollup.js',
  ]) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(
      content.includes('install-tools'),
      false,
      `${rel} must never invoke scripts/install-tools.js`
    );
  }

  // Mocked spawnFn during install execution verifies shell: false, argv array, and scrubbed env
  const calls = [];
  const plan = installer.buildInstallPlan({
    platform: 'darwin',
    managers: { brew: '/opt/homebrew/bin/brew' },
    tools: ['jq', 'sqlite3'],
    skipDetectInstalled: true,
  });

  const report = installer.executeInstallPlan(plan, {
    dryRun: false,
    env: {
      PATH: '/opt/homebrew/bin:/usr/bin',
      NODE_OPTIONS: '--require /evil.js',
      LD_PRELOAD: '/evil.so',
      DYLD_INSERT_LIBRARIES: '/evil.dylib',
      GIT_SSH_COMMAND: 'evil-ssh',
    },
    spawnFn: (binary, args, opts) => {
      calls.push({ binary, args, opts });
      return { status: 0, stdout: 'installed\n', stderr: '' };
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(report.summary.installed, 2);
  assert.equal(report.summary.failed, 0);
  for (const call of calls) {
    assert.equal(call.binary, '/opt/homebrew/bin/brew');
    assert.equal(Array.isArray(call.args), true);
    assert.equal(call.opts.shell, false, 'spawnFn must always receive shell: false');
    assert.equal(call.opts.env.NODE_OPTIONS, undefined);
    assert.equal(call.opts.env.LD_PRELOAD, undefined);
    assert.equal(call.opts.env.DYLD_INSERT_LIBRARIES, undefined);
    assert.equal(call.opts.env.GIT_SSH_COMMAND, undefined);
  }

  // --fail-fast stops after first failure
  let failCalls = 0;
  const failReport = installer.executeInstallPlan(plan, {
    dryRun: false,
    failFast: true,
    spawnFn: () => {
      failCalls += 1;
      return { status: 1, stdout: '', stderr: 'package not found' };
    },
  });
  assert.equal(failCalls, 1);
  assert.equal(failReport.summary.failed, 1);
});

test('Windows-safe .cmd/.bat shim resolution prefers regular sibling .ps1 and refuses symlinks and trailing dots/spaces', () => {
  const sb = makeSandbox('hh-inst-win-');
  try {
    const shimCmd = path.join(sb.binDir, 'scoop.cmd');
    const siblingPs1 = path.join(sb.binDir, 'scoop.ps1');
    fs.writeFileSync(shimCmd, '@echo off\r\n', 'utf8');
    fs.writeFileSync(siblingPs1, '# safe ps1\n', 'utf8');

    const resolved = installer.resolveWindowsSafeInvocation(shimCmd, ['install', 'jq'], sb.env, {
      platform: 'win32',
      includeDefaultDirs: false,
    });
    assert.equal(resolved.resolvedFromShim, true);
    assert.ok(resolved.args.includes('-NoProfile'));
    assert.ok(resolved.args.includes('-File'));
    assert.ok(resolved.args.includes(siblingPs1));
    assert.deepEqual(resolved.args.slice(-2), ['install', 'jq']);

    // Symlinked .ps1 must NOT be promoted
    const targetPs1 = path.join(sb.root, 'outside.ps1');
    fs.writeFileSync(targetPs1, '# external\n', 'utf8');
    const symCmd = path.join(sb.binDir, 'sym.cmd');
    const symPs1 = path.join(sb.binDir, 'sym.ps1');
    fs.writeFileSync(symCmd, '@echo off\r\n', 'utf8');
    fs.symlinkSync(targetPs1, symPs1);

    const symResolved = installer.resolveWindowsSafeInvocation(symCmd, ['install', 'jq'], sb.env, {
      platform: 'win32',
      includeDefaultDirs: false,
    });
    assert.equal(symResolved.resolvedFromShim, false);

    // Trailing dot/space bypass attempt must throw
    assert.throws(
      () =>
        installer.resolveWindowsSafeInvocation(`${shimCmd}.`, ['install', 'jq'], sb.env, {
          platform: 'win32',
          includeDefaultDirs: false,
        }),
      /trailing dots or spaces/i
    );
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 4. --no-sudo Skipping Root Managers & Fail-Closed Exit Code 2
// ============================================================================

test('--no-sudo skips needsRoot Linux package managers cleanly and unknown CLI options fail closed with exit code 2', () => {
  const linuxManagersWithBrew = {
    apt: '/usr/bin/apt-get',
    dnf: '/usr/bin/dnf',
    pacman: '/usr/bin/pacman',
    sudo: '/usr/bin/sudo',
    brew: '/usr/local/bin/brew',
  };

  // Without --no-sudo (non-root) selects sudo -- + apt-get
  const withSudo = installer.resolveInstallCommand('jq', {
    platform: 'linux',
    managers: linuxManagersWithBrew,
    noSudo: false,
    isRoot: false,
  });
  assert.equal(withSudo.manager, 'apt');
  assert.equal(withSudo.binary, '/usr/bin/sudo');
  assert.deepEqual(withSudo.args, ['--', '/usr/bin/apt-get', 'install', '-y', 'jq']);

  // With --no-sudo skips apt/dnf/pacman (needsRoot: true) and selects user-space brew
  const withoutSudo = installer.resolveInstallCommand('jq', {
    platform: 'linux',
    managers: linuxManagersWithBrew,
    noSudo: true,
    isRoot: false,
  });
  assert.equal(withoutSudo.manager, 'brew');
  assert.equal(withoutSudo.binary, '/usr/local/bin/brew');
  assert.deepEqual(withoutSudo.args, ['install', 'jq']);

  // When only root managers exist and --no-sudo is set, falls back cleanly to manual-required
  const onlyRoot = installer.resolveInstallCommand('sqlite3', {
    platform: 'linux',
    managers: { apt: '/usr/bin/apt-get', dnf: '/usr/bin/dnf', sudo: '/usr/bin/sudo' },
    noSudo: true,
    isRoot: false,
  });
  assert.equal(onlyRoot.manager, null);
  assert.equal(onlyRoot.binary, null);
  assert.match(onlyRoot.note, /No supported package manager/i);

  // CLI fail-closed exit code 2 for unknown --category, --tools, --platform, or unknown flag
  const sb = makeSandbox('hh-inst-failclosed-');
  try {
    const invalidCases = [
      ['--category', 'networking', '--json'],
      ['--category', 'all,bogus', '--dry-run', '--json'],
      ['--tools', 'jq', '--category', 'bogus', '--dry-run', '--json'],
      ['--tools', 'jq,unknown-tool', '--json'],
      ['--platform', 'solaris', '--json'],
      ['--bogus-flag', '--json'],
      ['--tools'],
    ];

    for (const args of invalidCases) {
      const res = sb.runCli(args);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status}`);
      if (args.includes('--json')) {
        const parsed = JSON.parse(res.stdout);
        assert.equal(parsed.code, 'INVALID_ARGS');
      }
    }
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 5. Hermetic Read-Only `gh` Readiness Check (Missing / Unauth / Auth, Zero Leak)
// ============================================================================

test('gh read-only readiness check handles missing, unauthenticated, and authenticated states via injected spawnFn without leaking tokens', () => {
  const fakeGhToken = 'ghp_SUPER_SECRET_GH_TOKEN_DO_NOT_LEAK_9999';
  const envWithToken = {
    PATH: '/usr/bin',
    GH_TOKEN: fakeGhToken,
    GITHUB_TOKEN: fakeGhToken,
    NODE_OPTIONS: '--require /evil.js',
  };

  // Case A: Missing gh binary (spawnFn must never be called)
  let missingCalls = 0;
  const missingRes = installer.checkGhReadiness({
    ghPath: null,
    env: envWithToken,
    platform: 'darwin',
    spawnFn: () => {
      missingCalls += 1;
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(missingCalls, 0);
  assert.equal(missingRes.installed, false);
  assert.equal(missingRes.authenticated, false);
  assert.equal(missingRes.status, 'missing');
  assert.ok(missingRes.warning);
  assert.equal(JSON.stringify(missingRes).includes(fakeGhToken), false);

  // Case B: Unauthenticated gh (token leaked into stderr by mock must NOT appear in output)
  const unauthCalls = [];
  const unauthRes = installer.checkGhReadiness({
    ghPath: '/usr/local/bin/gh',
    env: envWithToken,
    platform: 'darwin',
    spawnFn: (bin, args, opts) => {
      unauthCalls.push({ bin, args, opts });
      if (args[0] === '--version') {
        return { status: 0, stdout: 'gh version 2.65.0 (2026-01-15)\n', stderr: '' };
      }
      return {
        status: 1,
        stdout: '',
        stderr: `You are not logged into any GitHub hosts. Token ${fakeGhToken} invalid.`,
      };
    },
  });
  assert.equal(unauthCalls.length, 2);
  assert.deepEqual(unauthCalls[0].args, ['--version']);
  assert.deepEqual(unauthCalls[1].args, ['auth', 'status']);
  for (const call of unauthCalls) {
    assert.equal(call.opts.shell, false);
    assert.equal(call.opts.env.NODE_OPTIONS, undefined);
  }
  assert.equal(unauthRes.installed, true);
  assert.equal(unauthRes.version, '2.65.0');
  assert.equal(unauthRes.authenticated, false);
  assert.equal(unauthRes.status, 'unauthenticated');
  assert.match(unauthRes.warning, /missing or unverified/i);
  assert.equal(JSON.stringify(unauthRes).includes(fakeGhToken), false);

  // Case C: Authenticated gh (token printed in stdout by mock must NOT appear in readiness object)
  const authCalls = [];
  const authRes = installer.checkGhReadiness({
    ghPath: '/usr/local/bin/gh',
    env: envWithToken,
    platform: 'darwin',
    spawnFn: (bin, args, opts) => {
      authCalls.push({ bin, args, opts });
      if (args[0] === '--version') {
        return { status: 0, stdout: 'gh version 2.68.1 (2026-06-01)\n', stderr: '' };
      }
      return {
        status: 0,
        stdout: `github.com\n  ✓ Logged in to github.com account octocat\n  - Token: ${fakeGhToken}\n`,
        stderr: '',
      };
    },
  });
  assert.equal(authCalls.length, 2);
  assert.deepEqual(authCalls[0].args, ['--version']);
  assert.deepEqual(authCalls[1].args, ['auth', 'status']);
  assert.equal(authRes.installed, true);
  assert.equal(authRes.version, '2.68.1');
  assert.equal(authRes.authenticated, true);
  assert.equal(authRes.status, 'ready');
  assert.equal(authRes.warning, null);
  assert.equal(JSON.stringify(authRes).includes(fakeGhToken), false);

  // Also verify integration through executeInstallPlan with checkGh: true
  const plan = {
    schemaVersion: installer.SCHEMA_VERSION,
    platform: 'darwin',
    managers: ['brew'],
    totalSelected: 1,
    alreadyInstalled: 1,
    toInstall: 0,
    manualRequired: 0,
    items: [
      {
        id: 'gh',
        category: 'vcs',
        binaries: ['gh'],
        purpose: 'GitHub CLI',
        installed: true,
        installedPath: '/usr/local/bin/gh',
        action: 'already-installed',
        manager: 'brew',
        binary: '/opt/homebrew/bin/brew',
        args: ['install', 'gh'],
        command: 'brew install gh',
        note: null,
        homepage: 'https://cli.github.com/',
        suggestedManagers: [],
      },
    ],
  };
  const report = installer.executeInstallPlan(plan, {
    mode: 'check',
    dryRun: true,
    checkGh: true,
    env: envWithToken,
    spawnFn: (bin, args) => {
      if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.68.1\n', stderr: '' };
      return { status: 0, stdout: `Logged in to github.com (token ${fakeGhToken})\n`, stderr: '' };
    },
  });
  assert.equal(report.ghReadiness.status, 'ready');
  assert.equal(report.ghReadiness.authenticated, true);
  assert.equal(installer.serializeBoundedJson(report).includes(fakeGhToken), false);
});

test('Phase 3 checker remediations: prototype-key safety, scrubChildEnv proto filtering, Windows pwsh.exe-only lookup, and live manual-required exit 1', () => {
  // Prototype keys must never crash detectToolBinary or resolveInstallCommand
  assert.equal(installer.detectToolBinary('constructor', { PATH: '' }, { includeDefaultDirs: false }), null);
  assert.equal(installer.detectToolBinary('__proto__', { PATH: '' }, { includeDefaultDirs: false }), null);
  assert.equal(installer.resolveInstallCommand('constructor', { platform: 'darwin', managers: {} }), null);
  assert.equal(installer.resolveInstallCommand('__proto__', { platform: 'darwin', managers: {} }), null);

  // scrubChildEnv ignores prototype keys from JSON-parsed objects
  const parsedEnv = JSON.parse('{"PATH":"/usr/bin","__proto__":{"polluted":"yes"},"constructor":"bad"}');
  const scrubbed = installer.scrubChildEnv(parsedEnv);
  assert.equal(scrubbed.PATH, '/usr/bin');
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'constructor'), false);
  assert.equal(({}).polluted, undefined);

  // Windows pwsh.cmd decoy on PATH must NOT be chosen over pwsh.exe/powershell.exe
  const sb = makeSandbox('hh-inst-pwsh-');
  try {
    const decoyPwshCmd = path.join(sb.binDir, 'pwsh.cmd');
    const shimCmd = path.join(sb.binDir, 'scoop.cmd');
    const siblingPs1 = path.join(sb.binDir, 'scoop.ps1');
    fs.writeFileSync(decoyPwshCmd, '@echo off\r\n', 'utf8');
    fs.writeFileSync(shimCmd, '@echo off\r\n', 'utf8');
    fs.writeFileSync(siblingPs1, '# safe ps1\n', 'utf8');

    const resolved = installer.resolveWindowsSafeInvocation(shimCmd, ['install', 'jq'], sb.env, {
      platform: 'win32',
      includeDefaultDirs: false,
    });
    assert.equal(resolved.resolvedFromShim, true);
    assert.equal(resolved.binary.toLowerCase().endsWith('.cmd'), false, 'Must never resolve pwsh.cmd');

    // Live install mode with zero available managers (all manual-required) must exit 1
    // Use an empty PATH dir + --platform win32 so neither scoop.cmd nor macOS/Linux default bins match.
    const emptyBinDir = path.join(sb.root, 'empty-bin');
    fs.mkdirSync(emptyBinDir, { recursive: true });
    const liveManual = sb.runCli(['--platform', 'win32', '--tools', 'jq', '--json'], {
      PATH: emptyBinDir,
    });
    assert.equal(liveManual.status, 1, `Expected exit 1 when manual-required in live mode, got ${liveManual.status}`);
    const parsedLive = JSON.parse(liveManual.stdout);
    assert.equal(parsedLive.dryRun, false);
    assert.equal(parsedLive.summary.manualRequired, 1);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 6. Option A: crew-graph Prebuilt SHA-256 Release, Cargo Fallback & FlashMob Deferral
// ============================================================================

function buildSyntheticTarGz(entryName, payloadBuf, typeChar = '0') {
  const header = Buffer.alloc(512, 0);
  Buffer.from(entryName, 'utf8').copy(header, 0, 0, 100);
  Buffer.from('0000755\0', 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(payloadBuf.length.toString(8).padStart(11, '0') + '\0', 'ascii').copy(header, 124);
  Buffer.from('00000000000\0', 'ascii').copy(header, 136);
  header.fill(0x20, 148, 156);
  header[156] = typeChar.charCodeAt(0);
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  Buffer.from(checksum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(header, 148);

  const paddedLen = Math.ceil(payloadBuf.length / 512) * 512;
  const body = Buffer.alloc(paddedLen, 0);
  payloadBuf.copy(body, 0);
  const eof = Buffer.alloc(1024, 0);
  return zlib.gzipSync(Buffer.concat([header, body, eof]));
}

test('Option A solo crew-graph install prefers SHA-256-verified GitHub Release binary with cargo fallback and zero private URLs', async () => {
  const src = fs.readFileSync(INSTALL_TOOLS_SCRIPT, 'utf8');
  assert.equal(/openasocket\/rustygraphify/i.test(src), false, 'Must never reference private rustygraphify repo');
  assert.equal(/openasocket\/PropellerHead/i.test(src), false, 'Option A must point to standalone openasocket/crew-graph');

  // 1. All 5 official release targets map to openasocket/crew-graph/releases/latest/download
  const expectedAssets = [
    ['darwin', 'arm64', 'crew-graph-aarch64-apple-darwin.tar.gz', 'crew-graph'],
    ['darwin', 'x64', 'crew-graph-x86_64-apple-darwin.tar.gz', 'crew-graph'],
    ['linux', 'x64', 'crew-graph-x86_64-unknown-linux-gnu.tar.gz', 'crew-graph'],
    ['linux', 'arm64', 'crew-graph-aarch64-unknown-linux-gnu.tar.gz', 'crew-graph'],
    ['win32', 'x64', 'crew-graph-x86_64-pc-windows-msvc.zip', 'crew-graph.exe'],
  ];
  for (const [plat, arch, assetName, binaryName] of expectedAssets) {
    const asset = installer.getCrewGraphReleaseAsset(plat, arch);
    assert.ok(asset);
    assert.equal(asset.assetName, assetName);
    assert.equal(asset.binaryName, binaryName);
    assert.equal(
      asset.downloadUrl,
      `https://github.com/openasocket/crew-graph/releases/latest/download/${assetName}`
    );
    assert.equal(
      asset.checksumsUrl,
      'https://github.com/openasocket/crew-graph/releases/latest/download/SHA256SUMS.txt'
    );
  }

  // 2. HTTPS host & scheme guardrails fail closed
  assert.throws(() => installer.validateReleaseHttpsUrl('http://github.com/openasocket/crew-graph'), /non-HTTPS/i);
  assert.throws(() => installer.validateReleaseHttpsUrl('https://evil.example.com/crew-graph.tar.gz'), /untrusted release host/i);

  // 3. End-to-end hermetic SHA-256 verification + tar.gz extraction + atomic install
  const sb = makeSandbox('hh-cg-release-');
  try {
    const fakeBin = Buffer.from('#!/bin/sh\necho crew-graph-ok\n', 'utf8');
    const archiveBuf = buildSyntheticTarGz('crew-graph', fakeBin);
    const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');
    const asset = installer.getCrewGraphReleaseAsset('darwin', 'arm64');
    const checksumsText = `${sha256}  ${asset.assetName}\n`;

    // Tampered checksum must fail closed
    assert.throws(
      () => installer.verifyBinarySha256(archiveBuf, '0'.repeat(64), asset.assetName),
      /SHA-256 verification failed/
    );

    // Path traversal & symlink tar entries must fail closed
    const traversalTar = buildSyntheticTarGz('../crew-graph', fakeBin);
    assert.throws(() => installer.extractBinaryFromTarGz(traversalTar, 'crew-graph'), /path-traversal/i);
    const symlinkTar = buildSyntheticTarGz('crew-graph', fakeBin, '2');
    assert.throws(() => installer.extractBinaryFromTarGz(symlinkTar, 'crew-graph'), /non-regular tar entry/i);

    // Valid release install writes executable binary atomically
    const installDir = path.join(sb.home, '.local', 'bin');
    const installRes = await installer.installCrewGraphReleaseBinary({
      env: sb.env,
      platform: 'darwin',
      arch: 'arm64',
      installDir,
      fetchFn: async (url) => {
        if (url === asset.checksumsUrl) return Buffer.from(checksumsText, 'utf8');
        if (url === asset.downloadUrl) return archiveBuf;
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(installRes.ok, true);
    assert.equal(installRes.sha256, sha256);
    assert.equal(installRes.installedPath, path.join(installDir, 'crew-graph'));
    assert.equal(fs.readFileSync(installRes.installedPath, 'utf8'), fakeBin.toString('utf8'));

    // 4. When release download fails and cargo is available, falls back cleanly to cargo install openasocket/crew-graph.git
    const cargoCalls = [];
    const fallbackPlan = installer.buildInstallPlan({
      platform: 'darwin',
      arch: 'arm64',
      env: sb.env,
      tools: ['crew-graph'],
      managers: { cargo: '/usr/local/bin/cargo' },
      skipDetectInstalled: true,
    });
    const fallbackReport = await installer.executeInstallPlanAsync(fallbackPlan, {
      dryRun: false,
      env: sb.env,
      fetchFn: async () => {
        throw new Error('offline');
      },
      spawnFn: (bin, args, opts) => {
        cargoCalls.push({ bin, args, opts });
        return { status: 0, stdout: 'Installed crew-graph\n', stderr: '' };
      },
    });
    assert.equal(cargoCalls.length, 1);
    assert.equal(cargoCalls[0].bin, '/usr/local/bin/cargo');
    assert.deepEqual(cargoCalls[0].args, [
      'install',
      '--git',
      'https://github.com/openasocket/crew-graph.git',
      '--locked',
      'crew-graph',
    ]);
    assert.equal(cargoCalls[0].opts.shell, false);
    assert.equal(fallbackReport.summary.installed, 1);
  } finally {
    sb.cleanup();
  }
});

test('Option A CrewFlashMob ownership deferral reports crew-flashmob as graph owner without conflicting', () => {
  const sb = makeSandbox('hh-cg-owner-defer-');
  try {
    // Write $CREW_CONFIG_DIR/graph-owner.json claiming crew-flashmob ownership
    fs.writeFileSync(
      path.join(sb.crewDir, 'graph-owner.json'),
      JSON.stringify({ schemaVersion: 1, owner: 'crew-flashmob', binary: 'crew-graph', storePath: '.crew/graph.json' }) + '\n',
      'utf8'
    );

    // Both --check and live --tools crew-graph exit 0, report managed-by-owner, and never invoke installers
    const res = sb.runCli(['--tools', 'crew-graph', '--json']);
    assert.equal(res.status, 0, `Expected exit 0 when crew-flashmob owns graph, got ${res.status}: ${res.stderr}`);
    assert.ok(utf8Bytes(res.stdout) <= 8192);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.graphOwner.ownedByFlashmob, true);
    assert.equal(parsed.graphOwner.owner, 'crew-flashmob');
    assert.equal(parsed.summary.managedByOwner, 1);
    assert.equal(parsed.summary.failed, 0);
    assert.equal(parsed.summary.manualRequired, 0);
    assert.equal(parsed.results[0].id, 'crew-graph');
    assert.equal(parsed.results[0].status, 'managed-by-owner');
    assert.equal(parsed.results[0].managedBy, 'crew-flashmob');
    assert.equal(parsed.results[0].ok, true);
    assert.match(parsed.results[0].note, /crew-flashmob/i);
  } finally {
    sb.cleanup();
  }
});
