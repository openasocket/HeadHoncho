'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const {
  PERSONA_ID,
  DEFAULT_INTERVAL_HOURS,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  HARDENED_GIT_FLAGS,
  REPO_SLUG,
  REPO_GIT_URL,
  GITHUB_LATEST_RELEASE_URL,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  checkFlashMobDeferral,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  fetchJsonHttps,
  fetchLatestReleaseVersion,
  applyHeadHonchoUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  runCli,
} = require('../lib/auto-update');
const { triggerSoloAutoUpdate } = require('../hooks/session-start');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'hh-auto-upd-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createCleanEnv(cfgDir, extra = {}) {
  const base = { ...process.env };
  for (const key of [
    'CREW_HARNESS',
    'CREW_APP',
    'CREW_RUN_ID',
    'CREW_ACTIVE_PERSONA',
    'CREW_SOLO_PERSONA',
    'CREW_ENABLED',
    'CREW_EAGER_LOAD',
    'CREW_ENCLAVE',
    'CREW_NO_NETWORK',
    'CREW_AUTO_UPDATE',
    'CREW_AUTO_UPDATE_PERSONAS',
    'CREW_AUTO_UPDATE_ALLOW_IN_TEST',
    'HEADHONCHO_AUTO_UPDATE',
    'HEADHONCHO_LEVEL',
    'HEADHONCHO_AUTO_ACTIVATE',
    'HEADHONCHO_STATE_DIR',
    'CLAUDE_PLUGIN_ROOT',
    'CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT',
    'CODEX_THREAD_ID',
    'CODEX_SANDBOX',
    'CODEX_CI',
    'ANTIGRAVITY_CLI',
    'AGY_SESSION_ID',
    'ANTIGRAVITY_SESSION_ID',
    'ANTIGRAVITY_CONVERSATION_ID',
    'ANTIGRAVITY_AGENT',
    'AGY_CONFIG_DIR',
    'GROK_SESSION_ID',
    'GROK_HOOK_EVENT',
    'GROK_WORKSPACE_ROOT',
    'GROK_LEADER_SOCKET',
    'CURSOR_PLUGIN_ROOT',
    'CURSOR_AGENT',
    'CURSOR_TRACE_ID',
    'GEMINI_CLI',
    'GEMINI_EXTENSION_DIR',
    'GEMINI_EXTENSION_ROOT',
    'COPILOT_CLI',
    'GITHUB_COPILOT_CLI',
    'OPENCODE',
    'OPENCODE_SESSION_ID',
    'KILO_SESSION_ID',
    'PI_CODING_AGENT',
    'PI_CODING_AGENT_DIR',
    'OMP_SESSION_ID',
  ]) {
    delete base[key];
  }
  return { ...base, CREW_CONFIG_DIR: cfgDir, ...extra };
}

test('1. semver comparison, 24-hour default interval validation (1..168h), and due-time math', () => {
  assert.equal(PERSONA_ID, 'headhoncho');
  assert.equal(DEFAULT_INTERVAL_HOURS, 24);
  assert.equal(REPO_SLUG, 'openasocket/HeadHoncho');
  assert.equal(GITHUB_LATEST_RELEASE_URL, 'https://api.github.com/repos/openasocket/HeadHoncho/releases/latest');

  assert.equal(normalizeSemver('v0.2.4'), '0.2.4');
  assert.equal(normalizeSemver('0.2.3'), '0.2.3');
  assert.equal(normalizeSemver('not-a-version'), null);
  assert.equal(normalizeSemver('0.2.4; rm -rf /'), null);

  assert.equal(compareSemver('0.2.4', '0.2.3'), 1);
  assert.equal(compareSemver('0.2.3', '0.2.3'), 0);
  assert.equal(compareSemver('0.2.2', '0.2.3'), -1);
  assert.equal(compareSemver('1.0.0', '0.99.99'), 1);
  assert.equal(compareSemver('0.2.4', '0.2.4-rc.1'), 1);

  assert.equal(parseIntervalHours(undefined), 24);
  assert.equal(parseIntervalHours(1), 1);
  assert.equal(parseIntervalHours(24), 24);
  assert.equal(parseIntervalHours(168), 168);
  assert.throws(() => parseIntervalHours(0), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(169), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(12.5), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours('abc'), /Invalid auto-update interval/i);

  const baseMs = Date.parse('2026-12-12T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(isUpdateCheckDue({ enabled: true, intervalHours: 24, lastCheckedAt: null }, baseMs).due, true);
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs - 60_000
    ).due,
    false
  );
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs
    ).due,
    true
  );
  assert.equal(
    isUpdateCheckDue({ enabled: false, intervalHours: 24, lastCheckedAt: null }, baseMs).due,
    false
  );
});

test('2. defers to CrewFlashMob when installed and enabled (zero race/duplication), and resumes solo mode when FlashMob is absent or disabled', async () => {
  const tmp = makeTempDir('hh-auto-upd-defer-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'fake-pkg');
  fs.mkdirSync(fakeRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.3' }), 'utf8');

  try {
    const env = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
    const t0 = Date.parse('2026-12-12T08:00:00.000Z');

    // (a) No flashmob.json -> NOT deferred
    assert.equal(checkFlashMobDeferral(env).deferred, false);

    // (b) flashmob.json exists with default (absent) auto-update.json -> DEFERRED
    const regDir = path.join(cfgDir, 'registry', 'personas');
    fs.mkdirSync(regDir, { recursive: true });
    const fmRegPath = path.join(regDir, 'flashmob.json');
    fs.writeFileSync(fmRegPath, JSON.stringify({ schemaVersion: 1, id: 'flashmob', version: '0.8.9' }), 'utf8');

    assert.equal(checkFlashMobDeferral(env).deferred, true);

    const deferredRes = await checkAndMaybeAutoUpdate({
      env,
      rootDir: fakeRoot,
      nowMs: t0,
      force: true,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called when deferred to CrewFlashMob');
      },
    });
    assert.equal(deferredRes.ok, true);
    assert.equal(deferredRes.checked, false);
    assert.equal(deferredRes.updated, false);
    assert.equal(deferredRes.status, 'deferred_to_flashmob');

    const spawnDeferred = maybeSpawnBackgroundUpdateCheck({
      env,
      rootDir: fakeRoot,
      nowMs: t0,
      allowInTest: true,
      spawn: () => {
        throw new Error('spawn MUST NOT run when deferred to CrewFlashMob');
      },
    });
    assert.equal(spawnDeferred.spawned, false);
    assert.equal(spawnDeferred.reason, 'deferred_to_flashmob');

    const summary = getAutoUpdateStatusSummary({ env, rootDir: fakeRoot, nowMs: t0 });
    assert.equal(summary.deferredToFlashMob, true);
    assert.equal(summary.status, 'deferred_to_flashmob');
    assert.equal(summary.checkDue, false);

    // (c) CrewFlashMob auto-update.json disables updatePersonas -> HeadHoncho resumes solo mode
    const fmCfgPath = path.join(cfgDir, 'auto-update.json');
    fs.writeFileSync(fmCfgPath, JSON.stringify({ enabled: true, updatePersonas: false }), 'utf8');
    assert.equal(checkFlashMobDeferral(env).deferred, false);
    assert.equal(checkFlashMobDeferral(env).reason, 'flashmob_personas_disabled');

    // (d) CrewFlashMob auto-update.json disables enabled -> HeadHoncho resumes solo mode
    fs.writeFileSync(fmCfgPath, JSON.stringify({ enabled: false, updatePersonas: true }), 'utf8');
    assert.equal(checkFlashMobDeferral(env).deferred, false);
    assert.equal(checkFlashMobDeferral(env).reason, 'flashmob_disabled');

    // (e) CrewFlashMob re-enabled, but CREW_AUTO_UPDATE_PERSONAS=0 env override disables persona updates -> resumes solo mode
    fs.writeFileSync(fmCfgPath, JSON.stringify({ enabled: true, updatePersonas: true }), 'utf8');
    assert.equal(checkFlashMobDeferral(env).deferred, true);
    assert.equal(
      checkFlashMobDeferral({ ...env, CREW_AUTO_UPDATE_PERSONAS: '0' }).deferred,
      false
    );

    // (f) Symlinked flashmob.json is rejected fail-closed (never trusted)
    const decoy = path.join(tmp, 'decoy.json');
    fs.writeFileSync(decoy, JSON.stringify({ id: 'flashmob' }), 'utf8');
    fs.unlinkSync(fmRegPath);
    fs.symlinkSync(decoy, fmRegPath);
    assert.equal(checkFlashMobDeferral(env).deferred, false);
    assert.equal(checkFlashMobDeferral(env).reason, 'flashmob_registry_unsafe');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. daily 24h cadence, CLI-harness auto-update, Crew Desktop / enclave / kill-switch guards, and 0o600 atomic state', async () => {
  const tmp = makeTempDir('hh-auto-upd-guards-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'fake-pkg');
  fs.mkdirSync(fakeRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.3' }), 'utf8');

  try {
    const t0 = Date.parse('2026-12-12T10:00:00.000Z');
    const dayMs = 24 * 60 * 60 * 1000;

    // (a) Crew Desktop (CREW_APP=1, even when CLAUDECODE=1 is also present) -> never auto-applies
    let applyCalls = 0;
    const desktopEnv = createCleanEnv(cfgDir, { CREW_APP: '1', CLAUDECODE: '1' });
    assert.equal(isRunningInCliHarness(desktopEnv).isCliHarness, false);
    assert.equal(isRunningInCliHarness(desktopEnv).harness, 'crew');

    const desktopRes = await checkAndMaybeAutoUpdate({
      env: desktopEnv,
      rootDir: fakeRoot,
      nowMs: t0,
      fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
      applyUpdate: async () => {
        applyCalls += 1;
        return { ok: true, installedVersion: '0.2.4' };
      },
    });
    assert.equal(desktopRes.ok, true);
    assert.equal(desktopRes.checked, true);
    assert.equal(desktopRes.updated, false);
    assert.equal(desktopRes.updateAvailable, true);
    assert.equal(desktopRes.status, 'skipped_non_cli');
    assert.equal(applyCalls, 0);

    // State persisted atomically at $CREW_CONFIG_DIR/auto-update/headhoncho.json with 0o600
    const { statePath } = resolveAutoUpdatePaths(desktopEnv);
    assert.equal(statePath, path.join(cfgDir, 'auto-update', 'headhoncho.json'));
    const st = fs.lstatSync(statePath);
    assert.equal(st.isFile(), true);
    if (process.platform !== 'win32') {
      assert.equal(st.mode & 0o777, 0o600);
    }

    // (b) 12 hours later in Claude Code CLI -> throttled (< 24h)
    let fetchCalls = 0;
    const claudeEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
    assert.equal(isRunningInCliHarness(claudeEnv).isCliHarness, true);
    const throttled = await checkAndMaybeAutoUpdate({
      env: claudeEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 12 * 60 * 60 * 1000,
      fetchLatest: async () => {
        fetchCalls += 1;
        return { ok: true, version: '0.2.4', source: 'mock' };
      },
      applyUpdate: async () => {
        applyCalls += 1;
        return { ok: true, installedVersion: '0.2.4' };
      },
    });
    assert.equal(throttled.checked, false);
    assert.equal(throttled.reason, 'not_due');
    assert.equal(fetchCalls, 0);
    assert.equal(applyCalls, 0);

    // (c) 24 hours later in Claude Code CLI -> due -> applies update automatically
    const updatedRes = await checkAndMaybeAutoUpdate({
      env: claudeEnv,
      rootDir: fakeRoot,
      nowMs: t0 + dayMs,
      fetchLatest: async () => {
        fetchCalls += 1;
        return { ok: true, version: '0.2.4', source: 'mock' };
      },
      applyUpdate: async ({ latestVersion, harness }) => {
        applyCalls += 1;
        assert.equal(latestVersion, '0.2.4');
        assert.equal(harness, 'claude');
        return { ok: true, method: 'mock-install', installedVersion: '0.2.4' };
      },
    });
    assert.equal(updatedRes.ok, true);
    assert.equal(updatedRes.checked, true);
    assert.equal(updatedRes.updated, true);
    assert.equal(updatedRes.status, 'updated');
    assert.equal(updatedRes.previousVersion, '0.2.3');
    assert.equal(updatedRes.installedVersion, '0.2.4');
    assert.equal(fetchCalls, 1);
    assert.equal(applyCalls, 1);

    const persisted = readAutoUpdateState({ env: claudeEnv, rootDir: fakeRoot });
    assert.equal(persisted.lastCheckStatus, 'updated');
    assert.equal(persisted.latestVersion, '0.2.4');
    assert.equal(persisted.lastUpdatedFrom, '0.2.3');

    // (d) Enclave & CREW_NO_NETWORK hard-block all network checks even with force=true
    for (const blockFlag of [{ CREW_ENCLAVE: '1' }, { CREW_NO_NETWORK: '1' }]) {
      const blockedEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1', ...blockFlag });
      const blockedRes = await checkAndMaybeAutoUpdate({
        env: blockedEnv,
        rootDir: fakeRoot,
        nowMs: t0 + 2 * dayMs,
        force: true,
        fetchLatest: async () => {
          throw new Error('fetchLatest MUST NOT be called in enclave/no-network mode');
        },
      });
      assert.equal(blockedRes.checked, false);
      assert.equal(blockedRes.status, 'skipped_enclave');
    }

    // (e) CREW_AUTO_UPDATE=0 kill-switch overrides persisted enabled=true
    const killEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1', CREW_AUTO_UPDATE: '0' });
    const killedRes = await checkAndMaybeAutoUpdate({
      env: killEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 2 * dayMs,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called when CREW_AUTO_UPDATE=0');
      },
    });
    assert.equal(killedRes.checked, false);
    assert.equal(killedRes.status, 'skipped_disabled');

    // (f) Config disable persists and skips without network
    updateAutoUpdateConfig({ enabled: false }, { env: claudeEnv, rootDir: fakeRoot });
    const disabledRes = await checkAndMaybeAutoUpdate({
      env: claudeEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 2 * dayMs,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called when disabled in config');
      },
    });
    assert.equal(disabledRes.checked, false);
    assert.equal(disabledRes.status, 'skipped_disabled');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('4. symlink fail-closed state writes, exclusive wx lockfile with 5m stale guard, and dirty git worktree protection', async () => {
  const tmp = makeTempDir('hh-auto-upd-lock-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const repo = path.join(tmp, 'repo');
  const env = createCleanEnv(cfgDir, { CODEX_THREAD_ID: 'thr-1' });

  try {
    // (a) Real dirty local git checkout refuses overwrite and reports update_available
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', REPO_GIT_URL], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.3' }), 'utf8');
    execFileSync('git', ['add', 'package.json'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '--no-gpg-sign', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'uncommitted work\n', 'utf8');
    const dirtyApply = applyHeadHonchoUpdate({ latestVersion: '0.2.4', rootDir: repo, env });
    assert.equal(dirtyApply.ok, false);
    assert.equal(dirtyApply.skippedDirtyWorktree, true);
    assert.match(dirtyApply.error, /uncommitted changes/i);

    const dirtyCheck = await checkAndMaybeAutoUpdate({
      env,
      rootDir: repo,
      nowMs: Date.now() - 48 * 60 * 60 * 1000,
      fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
    });
    assert.equal(dirtyCheck.ok, true);
    assert.equal(dirtyCheck.updated, false);
    assert.equal(dirtyCheck.updateAvailable, true);
    assert.equal(dirtyCheck.status, 'update_available');

    // (b) Fresh wx lockfile blocks concurrent checks and background spawns
    const { autoUpdateDir, lockPath, statePath } = resolveAutoUpdatePaths(env);
    fs.mkdirSync(autoUpdateDir, { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999 }), { mode: 0o600 });

    const lockedRes = await checkAndMaybeAutoUpdate({
      env,
      rootDir: repo,
      force: true,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT run while locked');
      },
    });
    assert.equal(lockedRes.checked, false);
    assert.equal(lockedRes.status, 'locked');

    const spawnLocked = maybeSpawnBackgroundUpdateCheck({
      env,
      harness: 'codex',
      allowInTest: true,
      spawn: () => {
        throw new Error('spawn MUST NOT run while locked');
      },
    });
    assert.equal(spawnLocked.spawned, false);
    assert.equal(spawnLocked.reason, 'locked');

    // (c) Stale lockfile (> 5 minutes old) is reclaimed automatically and cleaned up
    const staleDate = new Date(Date.now() - LOCK_STALE_MS - 10_000);
    fs.utimesSync(lockPath, staleDate, staleDate);
    const reclaimedRes = await checkAndMaybeAutoUpdate({
      env,
      rootDir: repo,
      force: true,
      fetchLatest: async () => ({ ok: true, version: '0.2.3', source: 'mock' }),
    });
    assert.equal(reclaimedRes.ok, true);
    assert.equal(reclaimedRes.status, 'up_to_date');
    assert.equal(fs.existsSync(lockPath), false, 'lockfile must be released after check');

    // (d) Symlinked state target fails closed on writeAutoUpdateState
    const victim = path.join(tmp, 'victim.json');
    fs.writeFileSync(victim, 'untouched\n', 'utf8');
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    fs.symlinkSync(victim, statePath);
    assert.throws(
      () => writeAutoUpdateState({ enabled: true, intervalHours: 24 }, { env, rootDir: repo }),
      /Refused symlink/i
    );
    assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('5. HTTPS-only guard, strict semver tag check, and standalone shallow-clone manifest verification with hardened git flags', async () => {
  // (a) Non-HTTPS URL rejected immediately without network
  await assert.rejects(
    () => fetchJsonHttps('http://api.github.com/repos/openasocket/HeadHoncho/releases/latest'),
    /Refusing non-HTTPS/i
  );

  // (b) Prerelease / draft / invalid tag rejected by fetchLatestReleaseVersion
  const badTag = await fetchLatestReleaseVersion({
    fetchJson: async () => ({ tag_name: 'not-semver' }),
    noGitFallback: true,
  });
  assert.equal(badTag.ok, false);

  const prerelease = await fetchLatestReleaseVersion({
    fetchJson: async () => ({ tag_name: 'v0.2.4-rc.1', prerelease: true }),
    noGitFallback: true,
  });
  assert.equal(prerelease.ok, false);

  const validTag = await fetchLatestReleaseVersion({
    fetchJson: async (url) => {
      assert.equal(url, GITHUB_LATEST_RELEASE_URL);
      return { tag_name: 'v0.2.4', draft: false, prerelease: false };
    },
    noGitFallback: true,
  });
  assert.equal(validTag.ok, true);
  assert.equal(validTag.version, '0.2.4');

  // (c) Hardened git flags contract check
  assert.ok(HARDENED_GIT_FLAGS.includes('core.hooksPath=/dev/null'));
  assert.ok(HARDENED_GIT_FLAGS.includes('core.fsmonitor=false'));
  assert.ok(HARDENED_GIT_FLAGS.includes('core.symlinks=false'));
  assert.ok(HARDENED_GIT_FLAGS.includes('protocol.file.allow=never'));

  // (d) Standalone install shallow-clone: matching manifests succeed and run install-all.js; mismatched manifests fail closed
  const tmp = makeTempDir('hh-auto-upd-standalone-');
  const standaloneRoot = path.join(tmp, 'installed-copy');
  fs.mkdirSync(standaloneRoot, { recursive: true });
  fs.writeFileSync(path.join(standaloneRoot, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.3' }), 'utf8');

  try {
    const capturedGitCalls = [];
    const capturedInstallCalls = [];
    let observedCloneDir = null;

    const okApply = applyHeadHonchoUpdate({
      latestVersion: '0.2.4',
      rootDir: standaloneRoot,
      runGit: (args) => {
        capturedGitCalls.push(args);
        const cloneDir = args[args.length - 1];
        observedCloneDir = cloneDir;
        fs.mkdirSync(path.join(cloneDir, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(cloneDir, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.4' }), 'utf8');
        fs.writeFileSync(path.join(cloneDir, 'crew-persona.json'), JSON.stringify({ id: 'headhoncho', version: '0.2.4' }), 'utf8');
        fs.writeFileSync(path.join(cloneDir, 'scripts', 'install-all.js'), '// stub\n', 'utf8');
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
      runInstall: (scriptPath, opts) => {
        capturedInstallCalls.push({ scriptPath, cwd: opts.cwd });
        return { ok: true, status: 0, stdout: 'synced', stderr: '' };
      },
    });
    assert.equal(okApply.ok, true);
    assert.equal(okApply.method, 'release-clone-install');
    assert.equal(okApply.installedVersion, '0.2.4');
    assert.equal(capturedGitCalls.length, 1);
    assert.deepEqual(capturedGitCalls[0].slice(0, 5), ['clone', '--depth', '1', '--branch', 'v0.2.4']);
    assert.equal(capturedGitCalls[0][5], REPO_GIT_URL);
    assert.equal(capturedInstallCalls.length, 1);
    assert.equal(fs.existsSync(observedCloneDir), false, 'private temp dir must be cleaned up after sync');

    // Manifest version mismatch fails closed before running install-all.js
    let installRanOnMismatch = false;
    const mismatchApply = applyHeadHonchoUpdate({
      latestVersion: '0.2.4',
      rootDir: standaloneRoot,
      runGit: (args) => {
        const cloneDir = args[args.length - 1];
        fs.mkdirSync(cloneDir, { recursive: true });
        fs.writeFileSync(path.join(cloneDir, 'package.json'), JSON.stringify({ name: 'headhoncho', version: '0.2.3' }), 'utf8');
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
      runInstall: () => {
        installRanOnMismatch = true;
        return { ok: true, status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(mismatchApply.ok, false);
    assert.match(mismatchApply.error, /version mismatch/i);
    assert.equal(installRanOnMismatch, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('6. zero-token SessionStart hook trigger, test-context guard, and CLI status/config/background wiring', async () => {
  const tmp = makeTempDir('hh-auto-upd-cli-');
  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeHome = path.join(tmp, 'home');
  fs.mkdirSync(fakeHome, { recursive: true });

  try {
    const t0 = Date.parse('2026-12-12T00:00:00.000Z');
    const dayMs = 24 * 60 * 60 * 1000;
    const env = createCleanEnv(cfgDir, { HOME: fakeHome, USERPROFILE: fakeHome, ANTIGRAVITY_CLI: '1' });

    // (a) Default test context guard blocks spawning when NODE_TEST_CONTEXT is set
    const blockedTest = maybeSpawnBackgroundUpdateCheck({
      env: { ...env, NODE_TEST_CONTEXT: 'child-v8' },
      nowMs: t0,
      spawn: () => {
        throw new Error('must not spawn in NODE_TEST_CONTEXT');
      },
    });
    assert.equal(blockedTest.spawned, false);
    assert.equal(blockedTest.reason, 'test_context');

    // (b) triggerSoloAutoUpdate spawns detached unref'd background updater ONLY when >= 24h due in CLI harness
    const spawnedCalls = [];
    let unrefCalled = false;
    const mockSpawn = (cmd, args, opts) => {
      spawnedCalls.push({ cmd, args, opts });
      return {
        unref() {
          unrefCalled = true;
        },
      };
    };

    const first = triggerSoloAutoUpdate(
      { session_id: 's1', cwd: tmp },
      env,
      { nowMs: t0, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(first.spawned, true);
    assert.equal(first.harness, 'antigravity');
    assert.equal(unrefCalled, true);
    assert.equal(spawnedCalls.length, 1);
    assert.deepEqual(spawnedCalls[0].args.slice(-4), ['check', '--background', '--harness', 'antigravity']);
    assert.equal(spawnedCalls[0].opts.detached, true);
    assert.equal(spawnedCalls[0].opts.stdio, 'ignore');
    assert.equal(spawnedCalls[0].opts.shell, false);

    // After recording check at t0, 12h later MUST NOT spawn
    writeAutoUpdateState(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(t0).toISOString(), lastCheckStatus: 'up_to_date' },
      { env }
    );
    const tooSoon = triggerSoloAutoUpdate(
      { session_id: 's1', cwd: tmp },
      env,
      { nowMs: t0 + 12 * 60 * 60 * 1000, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(tooSoon.spawned, false);
    assert.equal(tooSoon.reason, 'not_due');
    assert.equal(spawnedCalls.length, 1);

    // 24h later in Crew Desktop MUST NOT spawn
    const desktop = triggerSoloAutoUpdate(
      { session_id: 's1', cwd: tmp },
      createCleanEnv(cfgDir, { CREW_APP: '1' }),
      { nowMs: t0 + dayMs, allowInTest: true, spawn: mockSpawn }
    );
    assert.equal(desktop.spawned, false);
    assert.equal(desktop.reason, 'non_cli_harness');

    // (c) Real SessionStart hook subprocess emits EXACT 0 stdout bytes in standalone standby mode
    const hookRes = spawnSync(process.execPath, [path.join(REPO_ROOT, 'hooks', 'session-start.js')], {
      input: JSON.stringify({ session_id: 'zero-stdout-sess', cwd: tmp, source: 'startup' }),
      encoding: 'utf8',
      env: { ...env, NODE_TEST_CONTEXT: 'child-v8' },
      timeout: 8000,
      shell: false,
    });
    assert.equal(hookRes.status, 0, hookRes.stderr);
    assert.equal(hookRes.stdout, '', 'SessionStart hook must emit 0 stdout bytes in standby');

    // (d) CLI status, config, and --background (0 stdout bytes)
    const stRes = await runCli(['status', '--json'], { env, rootDir: REPO_ROOT, nowMs: t0 });
    assert.equal(stRes.ok, true);
    assert.ok(Buffer.byteLength(stRes.stdout, 'utf8') <= MAX_AUTO_UPDATE_CLI_BYTES);
    const stData = JSON.parse(stRes.stdout);
    assert.equal(stData.persona, 'headhoncho');
    assert.equal(stData.intervalHours, 24);
    assert.equal(stData.deferredToFlashMob, false);

    const cfgOff = await runCli(['config', '--disable', '--json'], { env, rootDir: REPO_ROOT });
    assert.equal(JSON.parse(cfgOff.stdout).enabled, false);

    const cfg12 = await runCli(['config', '--enable', '--interval-hours', '12', '--json'], { env, rootDir: REPO_ROOT });
    assert.equal(JSON.parse(cfg12.stdout).enabled, true);
    assert.equal(JSON.parse(cfg12.stdout).intervalHours, 12);

    const bgCheck = await runCli(['check', '--background', '--force'], {
      env,
      rootDir: REPO_ROOT,
      nowMs: t0 + dayMs,
      fetchLatest: async () => ({ ok: true, version: stData.installedVersion, source: 'mock' }),
    });
    assert.equal(bgCheck.ok, true);
    assert.equal(bgCheck.stdout, '', '--background must emit 0 stdout bytes');

    await assert.rejects(
      () => runCli(['config', '--enable', '--disable'], { env, rootDir: REPO_ROOT }),
      /at most one/i
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
