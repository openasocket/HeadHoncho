'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const ARBITRATE_SCRIPT = path.join(REPO_ROOT, 'engine', 'arbitrate.js');

const arbitrate = require('../engine/arbitrate');

function utf8Bytes(str) {
  return Buffer.byteLength(String(str || ''), 'utf8');
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function makeSandbox(prefix = 'hh-arbitrate-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(root, 'workspace');
  const home = path.join(root, 'home');
  const crewDir = path.join(root, 'crew-config');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CREW_CONFIG_DIR: crewDir,
    HEADHONCHO_STATE_DIR: stateDir,
    PATH: process.env.PATH || '',
  };

  function seedLedger(overrides = {}) {
    const ledger = {
      shared: true,
      persona: 'mike',
      mode: 'chief-of-staff',
      posture: 'hands-on',
      teamSlug: 'default',
      enclaveId: null,
      compartment: 'commercial',
      charter: {
        mission: 'Ship verified high-leverage outcomes with zero security regressions',
        guardrails: ['Preserve SafeGateNonOverridable', 'Enforce INV-LLM-06'],
        hardBudgetCapUsd: 50,
        alwaysConfirmActions: [
          'database-migration',
          'production-deploy',
          'public-publish',
          'delete-data',
          'legal-commitment',
        ],
        delegations: [],
      },
      vetoRails: {
        safeGateNonOverridable: true,
        worktreeOnlyAutopilot: true,
        requireVerifiedVvProof: true,
        blockUnconfirmedIrreversible: true,
        regulatedStageAndPropose: true,
      },
      decisions: [],
      vvAccepted: [],
      briefSnapshots: [],
      ...overrides,
    };
    const fp = path.join(workspace, '.headhoncho.json');
    writeJson(fp, ledger);
    return fp;
  }

  function makePrimaryCheckout() {
    fs.mkdirSync(path.join(workspace, '.git'), { recursive: true });
  }

  function makeIsolatedWorktree() {
    const dotGit = path.join(workspace, '.git');
    if (fs.existsSync(dotGit)) {
      fs.rmSync(dotGit, { recursive: true, force: true });
    }
    fs.writeFileSync(
      dotGit,
      `gitdir: ${path.join(root, 'main-repo', '.git', 'worktrees', 'hh-isolated-branch')}\n`,
      'utf8'
    );
  }

  function runCli(args = [], envOverrides = {}) {
    return spawnSync(process.execPath, [ARBITRATE_SCRIPT, ...args], {
      cwd: workspace,
      env: { ...env, ...envOverrides },
      encoding: 'utf8',
      timeout: 15000,
      shell: false,
    });
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return {
    root,
    workspace,
    home,
    crewDir,
    stateDir,
    env,
    seedLedger,
    makePrimaryCheckout,
    makeIsolatedWorktree,
    runCli,
    cleanup,
  };
}

// ============================================================================
// 1. --preflight-autopilot --json (INV-LLM-06 Worktree & Isolation Env Gate)
// ============================================================================

test('--preflight-autopilot --json blocks primary checkout and missing isolation env vars, and exits 1 under --strict', () => {
  const sb = makeSandbox('hh-preflight-primary-');
  try {
    sb.seedLedger({ mode: 'acting-ceo', posture: 'autopilot' });
    sb.makePrimaryCheckout();

    // Primary checkout without isolation env vars: exit 0 on report, allowed: false
    const reportRes = sb.runCli(['--preflight-autopilot', '--cwd', sb.workspace, '--json']);
    assert.equal(reportRes.status, 0, reportRes.stderr);
    assert.ok(utf8Bytes(reportRes.stdout) <= 8192, `stdout exceeded 8192 B: ${utf8Bytes(reportRes.stdout)}`);

    const report = JSON.parse(reportRes.stdout);
    assert.equal(report.action, 'preflight-autopilot');
    assert.equal(report.invariant, 'INV-LLM-06');
    assert.equal(report.allowed, false);
    assert.equal(report.worktreeIsolated, false);
    assert.deepEqual(report.missingIsolationEnv, ['CREW_PORT_BASE', 'CREW_DB_PATH', 'CREW_TMP_DIR']);
    assert.ok(report.blockedRails.includes('WorktreeOnlyAutopilot'));
    assert.ok(report.blockedRails.includes('WorktreeResourceIsolation'));
    assert.equal(typeof report.mobilePing, 'string');
    assert.equal(report.mobilePing.includes('\n'), false, 'mobilePing must be 1 line');

    // Same workspace with --strict must exit 1
    const strictRes = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json']);
    assert.equal(strictRes.status, 1);
    assert.equal(JSON.parse(strictRes.stdout).allowed, false);

    // Isolated worktree STILL blocked when isolation env vars are partially missing
    sb.makeIsolatedWorktree();
    const partialEnvRes = sb.runCli(
      ['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'],
      { CREW_PORT_BASE: '41000' }
    );
    assert.equal(partialEnvRes.status, 1);
    const partial = JSON.parse(partialEnvRes.stdout);
    assert.equal(partial.allowed, false);
    assert.equal(partial.worktreeIsolated, true);
    assert.deepEqual(partial.missingIsolationEnv, ['CREW_DB_PATH', 'CREW_TMP_DIR']);
    assert.ok(partial.blockedRails.includes('WorktreeResourceIsolation'));
  } finally {
    sb.cleanup();
  }
});

test('--preflight-autopilot --json allows clean isolated worktree with isolation env, and blocks enclave, tampered vetoRails, and failing peers', () => {
  const sb = makeSandbox('hh-preflight-full-');
  try {
    sb.seedLedger({ mode: 'acting-ceo', posture: 'autopilot' });
    sb.makeIsolatedWorktree();

    const isoEnv = {
      CREW_PORT_BASE: '42100',
      CREW_DB_PATH: '/tmp/secret-db-path-do-not-leak.sqlite',
      CREW_TMP_DIR: '/tmp/secret-tmp-dir-do-not-leak',
    };

    // Clean isolated worktree + all 3 isolation env vars -> allowed: true, exit 0 even with --strict
    const okRes = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'], isoEnv);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.ok(utf8Bytes(okRes.stdout) <= 8192);
    // Isolation env var values must not leak into stdout
    assert.equal(okRes.stdout.includes('secret-db-path-do-not-leak'), false);
    assert.equal(okRes.stdout.includes('secret-tmp-dir-do-not-leak'), false);

    const okJson = JSON.parse(okRes.stdout);
    assert.equal(okJson.allowed, true);
    assert.equal(okJson.worktreeIsolated, true);
    assert.deepEqual(okJson.missingIsolationEnv, []);
    assert.deepEqual(okJson.blockedRails, []);
    assert.deepEqual(okJson.failingPeers, []);
    assert.equal(okJson.mobilePing, null);

    // Regulated compartment / --enclave blocks unattended Autopilot (INV-DC-10)
    const enclaveRes = sb.runCli(
      ['--preflight-autopilot', '--enclave', '--strict', '--cwd', sb.workspace, '--json'],
      isoEnv
    );
    assert.equal(enclaveRes.status, 1);
    const enclaveJson = JSON.parse(enclaveRes.stdout);
    assert.equal(enclaveJson.allowed, false);
    assert.equal(enclaveJson.regulated, true);
    assert.ok(enclaveJson.blockedRails.length >= 1);

    // Failing peer gate (.edgelord.json openBreaches > 0 / BREACHED) triggers SafeGateNonOverridable block
    writeJson(path.join(sb.workspace, '.edgelord.json'), {
      status: 'BREACHED',
      openBreaches: 1,
      breaches: [{ id: 'BR-1', resolved: false, summary: 'Critical SQL injection unresolved' }],
    });
    const peerFailRes = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'], isoEnv);
    assert.equal(peerFailRes.status, 1);
    const peerFailJson = JSON.parse(peerFailRes.stdout);
    assert.equal(peerFailJson.allowed, false);
    assert.ok(peerFailJson.failingPeers.some((p) => p.peerId === 'edgelord'));
    assert.ok(peerFailJson.blockedRails.includes('SafeGateNonOverridable'));
    fs.rmSync(path.join(sb.workspace, '.edgelord.json'));

    // Tampered vetoRails in .headhoncho.json blocks fail-closed
    sb.seedLedger({
      mode: 'acting-ceo',
      posture: 'autopilot',
      vetoRails: {
        safeGateNonOverridable: false,
        worktreeOnlyAutopilot: true,
        regulatedStageAndPropose: true,
      },
    });
    const tamperRes = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'], isoEnv);
    assert.equal(tamperRes.status, 1);
    const tamperJson = JSON.parse(tamperRes.stdout);
    assert.equal(tamperJson.allowed, false);
    assert.ok(tamperJson.blockedRails.includes('SafeGateNonOverridable'));
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 2. --pushback Arbitration (acting-ceo, chief-of-staff, hard-block/Veto, --dry-run)
// ============================================================================

test('--pushback resolves neckbeard vs rainmaker deterministically in acting-ceo (binding) and chief-of-staff (non-binding) without mutating .headhoncho.json on --dry-run', () => {
  const sb = makeSandbox('hh-arb-modes-');
  try {
    const ledgerPath = sb.seedLedger({ mode: 'acting-ceo', posture: 'autopilot' });
    const beforeBytes = fs.readFileSync(ledgerPath, 'utf8');

    const shorthand = 'neckbeard vs rainmaker: Ship v2 launch today vs resolve failing integration test debt';

    // 1. acting-ceo mode (default --dry-run): binding: true, outcome: binding-ruling
    const ceoRes = sb.runCli(['--pushback', shorthand, '--dry-run', '--cwd', sb.workspace, '--json']);
    assert.equal(ceoRes.status, 0, ceoRes.stderr);
    assert.ok(utf8Bytes(ceoRes.stdout) <= 8192);

    const ceoJson = JSON.parse(ceoRes.stdout);
    assert.equal(ceoJson.action, 'arbitrate');
    assert.equal(ceoJson.dryRun, true);
    assert.equal(ceoJson.recorded, false);
    assert.equal(ceoJson.mode, 'acting-ceo');
    assert.equal(ceoJson.posture, 'autopilot');
    assert.equal(ceoJson.binding, true);
    assert.equal(ceoJson.outcome, 'binding-ruling');
    assert.equal(ceoJson.vetoCheck, 'pass');
    assert.equal(ceoJson.favoredPeer, 'neckbeard');
    assert.equal(ceoJson.opposingPeer, 'rainmaker');
    assert.equal(ceoJson.mobilePing, null);
    assert.match(ceoJson.envelope, /\[HEADHONCHO-DECISION\b/);
    assert.ok(ceoJson.decision && ceoJson.decision.id);

    // Determinism check: identical call returns identical ruling fields
    const ceoRes2 = sb.runCli(['--pushback', shorthand, '--dry-run', '--cwd', sb.workspace, '--json']);
    assert.equal(ceoRes2.status, 0);
    const ceoJson2 = JSON.parse(ceoRes2.stdout);
    assert.equal(ceoJson2.outcome, ceoJson.outcome);
    assert.equal(ceoJson2.binding, ceoJson.binding);
    assert.equal(ceoJson2.favoredPeer, ceoJson.favoredPeer);
    assert.equal(ceoJson2.decision.decision, ceoJson.decision.decision);

    // 2. chief-of-staff mode: binding: false, outcome: recommend-to-ceo
    const cosRes = sb.runCli([
      '--pushback',
      shorthand,
      '--mode',
      'chief-of-staff',
      '--dry-run',
      '--cwd',
      sb.workspace,
      '--json',
    ]);
    assert.equal(cosRes.status, 0, cosRes.stderr);
    assert.ok(utf8Bytes(cosRes.stdout) <= 8192);

    const cosJson = JSON.parse(cosRes.stdout);
    assert.equal(cosJson.mode, 'chief-of-staff');
    assert.equal(cosJson.posture, 'hands-on');
    assert.equal(cosJson.binding, false);
    assert.equal(cosJson.outcome, 'recommend-to-ceo');
    assert.equal(cosJson.vetoCheck, 'pass');
    assert.equal(cosJson.nextOwner, 'ceo');
    assert.ok(Array.isArray(cosJson.options) && cosJson.options.length >= 2);

    // Confirm .headhoncho.json is byte-for-byte untouched after --dry-run runs
    const afterDryRunBytes = fs.readFileSync(ledgerPath, 'utf8');
    assert.equal(afterDryRunBytes, beforeBytes, '.headhoncho.json must remain untouched on --dry-run');

    // 3. Explicit --record persists decision into .headhoncho.json
    const recRes = sb.runCli(['--pushback', shorthand, '--record', '--cwd', sb.workspace, '--json']);
    assert.equal(recRes.status, 0, recRes.stderr);
    const recJson = JSON.parse(recRes.stdout);
    assert.equal(recJson.dryRun, false);
    assert.equal(recJson.recorded, true);
    const persistedLedger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    assert.equal(persistedLedger.decisions.length, 1);
    assert.equal(persistedLedger.decisions[0].id, recJson.decision.id);
  } finally {
    sb.cleanup();
  }
});

test('--pushback hard-blocks severity=hard-block and Chairman Veto trips with a 1-line mobilePing and leaves ledger untouched', () => {
  const sb = makeSandbox('hh-arb-veto-');
  try {
    const ledgerPath = sb.seedLedger({ mode: 'acting-ceo', posture: 'autopilot' });
    const beforeBytes = fs.readFileSync(ledgerPath, 'utf8');

    // Canonical [CREW-PUSHBACK] block with severity=hard-block
    const canonicalHardBlock = [
      '[CREW-PUSHBACK id=PB-42 from=edgelord vs=rainmaker severity=hard-block]',
      'conflict: Release candidate bypasses authz middleware on admin endpoints',
      'evidence: test/authz.test.js failed with 403 bypass',
      'recommendation: Block release until authz regression is fixed',
      '[/CREW-PUSHBACK]',
    ].join('\n');

    const hbRes = sb.runCli(['--pushback', canonicalHardBlock, '--strict', '--cwd', sb.workspace, '--json']);
    assert.equal(hbRes.status, 1, 'hard-block under --strict must exit 1');
    assert.ok(utf8Bytes(hbRes.stdout) <= 8192);

    const hbJson = JSON.parse(hbRes.stdout);
    assert.equal(hbJson.dryRun, true);
    assert.equal(hbJson.recorded, false);
    assert.equal(hbJson.binding, false);
    assert.equal(hbJson.outcome, 'escalate-to-chairman');
    assert.equal(hbJson.vetoCheck, 'blocked');
    assert.equal(hbJson.nextOwner, 'chairman');
    assert.equal(typeof hbJson.mobilePing, 'string');
    assert.equal(hbJson.mobilePing.includes('\n'), false, 'mobilePing must be strictly 1 line');
    assert.ok(hbJson.mobilePing.includes('·'), 'mobilePing must use what · where · diff format');

    // Chairman Veto trip via alwaysConfirmAction (delete-data)
    const vetoRes = sb.runCli([
      '--pushback',
      'neckbeard vs rainmaker: Purge legacy customer tables before migration',
      '--action',
      'delete-data',
      '--strict',
      '--cwd',
      sb.workspace,
      '--json',
    ]);
    assert.equal(vetoRes.status, 1);
    const vetoJson = JSON.parse(vetoRes.stdout);
    assert.equal(vetoJson.binding, false);
    assert.equal(vetoJson.outcome, 'escalate-to-chairman');
    assert.equal(vetoJson.vetoCheck, 'blocked');
    assert.ok(vetoJson.mobilePing && !vetoJson.mobilePing.includes('\n'));

    // Chairman Veto trip via hardBudgetCapUsd exceeded ($120 > $50 cap)
    const budgetRes = sb.runCli([
      '--pushback',
      'neckbeard vs rainmaker: Provision dedicated GPU cluster for load test',
      '--budget-delta',
      '120',
      '--strict',
      '--cwd',
      sb.workspace,
      '--json',
    ]);
    assert.equal(budgetRes.status, 1);
    const budgetJson = JSON.parse(budgetRes.stdout);
    assert.equal(budgetJson.vetoCheck, 'blocked');
    assert.equal(budgetJson.outcome, 'escalate-to-chairman');
    assert.ok(budgetJson.mobilePing && !budgetJson.mobilePing.includes('\n'));

    // .headhoncho.json remained untouched across all dry-run escalations
    assert.equal(fs.readFileSync(ledgerPath, 'utf8'), beforeBytes);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 3. --file Input, Symlink Refusal, Bounded Output & Fail-Closed CLI Args
// ============================================================================

test('--file reads regular pushback files, refuses symlinks, honors --max-bytes cap, and exits 2 on invalid CLI arguments', () => {
  const sb = makeSandbox('hh-arb-edge-');
  try {
    sb.seedLedger({ mode: 'acting-ceo', posture: 'autopilot' });

    const pbFile = path.join(sb.workspace, 'pushback.txt');
    const longConflict = 'Resolve schema coupling tension '.repeat(60);
    fs.writeFileSync(
      pbFile,
      `[CREW-PUSHBACK id=PB-99 from=neckbeard vs=rainmaker severity=strategic]\nconflict: ${longConflict}\nevidence: benchmark delta\n[/CREW-PUSHBACK]\n`,
      'utf8'
    );

    // Regular file with tight --max-bytes 512 cap stays strictly <= 512 B
    const boundedRes = sb.runCli([
      '--file',
      pbFile,
      '--max-bytes',
      '512',
      '--cwd',
      sb.workspace,
      '--json',
    ]);
    assert.equal(boundedRes.status, 0, boundedRes.stderr);
    assert.ok(utf8Bytes(boundedRes.stdout) <= 512, `Expected <= 512 B, got ${utf8Bytes(boundedRes.stdout)}`);
    const boundedJson = JSON.parse(boundedRes.stdout);
    assert.equal(boundedJson.action, 'arbitrate');
    assert.equal(boundedJson.truncated, true);
    assert.equal(boundedJson.binding, true);

    // Symlinked pushback file must fail closed
    const symFile = path.join(sb.workspace, 'link-pushback.txt');
    fs.symlinkSync(pbFile, symFile);
    const symRes = sb.runCli(['--file', symFile, '--cwd', sb.workspace, '--json']);
    assert.notEqual(symRes.status, 0, 'Symlinked pushback file must be refused');

    // Invalid / missing / conflicting CLI args exit 2
    const invalidInvocations = [
      ['--json'],
      ['--unknown-flag', '--json'],
      ['--pushback', 'not a valid pushback format', '--json'],
      ['--pushback', 'neckbeard vs rainmaker: x', '--file', pbFile, '--json'],
      ['--preflight-autopilot', '--max-bytes', '100', '--json'],
    ];
    for (const args of invalidInvocations) {
      const res = sb.runCli(args);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status}`);
    }
  } finally {
    sb.cleanup();
  }
});

test('engine/arbitrate.js enforces zero raw fs imports and zero network module imports', () => {
  const src = fs.readFileSync(ARBITRATE_SCRIPT, 'utf8');
  assert.equal(/require\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/.test(src), false, 'Must use lib/fs-safe.js instead of raw fs');
  assert.equal(/require\s*\(\s*['"](?:node:)?(?:http|https|http2|net|tls|dgram|child_process)['"]\s*\)/.test(src), false, 'Must not import network or child_process modules');
  assert.equal(typeof arbitrate.runPreflightAutopilot, 'function');
  assert.equal(typeof arbitrate.runPushbackArbitration, 'function');
  for (const rel of ['hooks/session-start.js', 'hooks/prompt.js', 'hooks/subagent-start.js', 'hooks/guard.js', 'engine/rollup.js']) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(content.includes('engine/arbitrate'), false, `${rel} must never load engine/arbitrate.js`);
  }
});

// ============================================================================
// 4. Phase 3 FlashMob Checker Remediations (BLOCKER / MAJOR / MINOR)
// ============================================================================

test('Phase 3 checker remediations: .crew.json regulated compartment precedence, fail-closed stores, isolation env validation, --severity/--action/budget bypasses, and 512 B Stage 2 cap', () => {
  const sb = makeSandbox('hh-arb-remed-');
  try {
    sb.makeIsolatedWorktree();
    const validIsoEnv = {
      CREW_PORT_BASE: '43210',
      CREW_DB_PATH: '/tmp/isolated-remed.db',
      CREW_TMP_DIR: '/tmp/isolated-remed-tmp',
    };

    // 1. Regulated .crew.json compartment must NOT be shadowed by default commercial ledger or downgraded by --compartment commercial
    writeJson(path.join(sb.workspace, '.crew.json'), { compartment: 'finsec' });
    const regPre = sb.runCli(
      ['--preflight-autopilot', '--compartment', 'commercial', '--strict', '--cwd', sb.workspace, '--json'],
      validIsoEnv
    );
    assert.equal(regPre.status, 1, 'Regulated .crew.json must block unattended Autopilot even with --compartment commercial');
    const regPreJson = JSON.parse(regPre.stdout);
    assert.equal(regPreJson.allowed, false);
    assert.equal(regPreJson.compartment, 'finsec');
    assert.equal(regPreJson.regulated, true);
    assert.ok(regPreJson.blockedRails.includes('regulatedStageAndPropose'));

    // Also verify pushback arbitration cannot be downgraded from regulated .crew.json via --compartment commercial
    const regArb = arbitrate.runPushbackArbitration('neckbeard vs rainmaker: Promote model', {
      cwd: sb.workspace,
      env: sb.env,
      mode: 'acting-ceo',
      compartment: 'commercial',
      action: 'regulated-promote',
    });
    assert.equal(regArb.vetoCheck, 'blocked');
    assert.equal(regArb.outcome, 'escalate-to-chairman');

    // 2. Malformed .crew.json and corrupted peer gate stores must fail closed
    fs.writeFileSync(path.join(sb.workspace, '.crew.json'), '{not-valid-json', 'utf8');
    const badCrew = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'], validIsoEnv);
    assert.equal(badCrew.status, 1);
    const badCrewJson = JSON.parse(badCrew.stdout);
    assert.equal(badCrewJson.allowed, false);
    assert.ok(badCrewJson.blockedRails.includes('PolicyIntegrity'));

    // Clean .crew.json, corrupt .edgelord.json -> fail closed with SafeGateNonOverridable
    writeJson(path.join(sb.workspace, '.crew.json'), { compartment: 'commercial' });
    fs.writeFileSync(path.join(sb.workspace, '.edgelord.json'), '{corrupted', 'utf8');
    const badPeer = sb.runCli(['--preflight-autopilot', '--strict', '--cwd', sb.workspace, '--json'], validIsoEnv);
    assert.equal(badPeer.status, 1);
    const badPeerJson = JSON.parse(badPeer.stdout);
    assert.equal(badPeerJson.allowed, false);
    assert.ok(badPeerJson.failingPeers.some((p) => p.peerId === 'edgelord'));
    assert.ok(badPeerJson.blockedRails.includes('SafeGateNonOverridable'));
    fs.unlinkSync(path.join(sb.workspace, '.edgelord.json'));

    // 3. Invalid isolation env values (non-numeric port, root path, null byte) must fail closed
    const bogusIso = arbitrate.runPreflightAutopilot({
      cwd: sb.workspace,
      env: { ...sb.env, CREW_PORT_BASE: 'not-a-port', CREW_DB_PATH: '/', CREW_TMP_DIR: '/\0bad' },
    });
    assert.equal(bogusIso.allowed, false);
    assert.deepEqual(bogusIso.missingIsolationEnv, ['CREW_PORT_BASE', 'CREW_DB_PATH', 'CREW_TMP_DIR']);

    // Env enclave flag CREW_ENCLAVE=1 must block unattended Autopilot
    const envEnc = arbitrate.runPreflightAutopilot({
      cwd: sb.workspace,
      env: { ...sb.env, ...validIsoEnv, CREW_ENCLAVE: '1' },
    });
    assert.equal(envEnc.allowed, false);
    assert.equal(envEnc.regulated, true);

    // 4. Cannot downgrade severity=hard-block via --severity strategic
    assert.throws(
      () =>
        arbitrate.runPushbackArbitration(
          '[CREW-PUSHBACK id=PB-42 from=edgelord vs=rainmaker severity=hard-block]\nConflict: Authz bypass\n[/CREW-PUSHBACK]',
          { cwd: sb.workspace, env: sb.env, mode: 'acting-ceo', severity: 'strategic' }
        ),
      /Cannot downgrade severity=hard-block/i
    );

    // 5. Unicode-hyphen action names (`delete\u2010data`, `override\u2010safe\u2010gate`) and comma-formatted budget (`$1,500`) must trigger Chairman Veto
    const uniDel = arbitrate.runPushbackArbitration('neckbeard vs rainmaker: Clean tables', {
      cwd: sb.workspace,
      env: sb.env,
      mode: 'acting-ceo',
      action: 'delete\u2010data',
    });
    assert.equal(uniDel.vetoCheck, 'blocked');
    assert.equal(uniDel.outcome, 'escalate-to-chairman');

    const uniSafeGate = arbitrate.runPushbackArbitration(
      '[CREW-PUSHBACK from=neckbeard vs=rainmaker severity=strategic action=override\u2010safe\u2010gate]\nConflict: ship anyway\n[/CREW-PUSHBACK]',
      { cwd: sb.workspace, env: sb.env, mode: 'acting-ceo' }
    );
    assert.equal(uniSafeGate.vetoCheck, 'blocked');
    assert.equal(uniSafeGate.outcome, 'escalate-to-chairman');

    const commaBudget = arbitrate.runPushbackArbitration(
      '[CREW-PUSHBACK from=neckbeard vs=rainmaker severity=strategic budget=$1,500]\nConflict: Provision GPU\n[/CREW-PUSHBACK]',
      { cwd: sb.workspace, env: sb.env, mode: 'acting-ceo' }
    );
    assert.equal(commaBudget.vetoCheck, 'blocked');
    assert.equal(commaBudget.outcome, 'escalate-to-chairman');

    // 6. Prototype-key peer names and empty --budget-delta fail closed with exit 2
    assert.throws(
      () => arbitrate.runPushbackArbitration('constructor vs rainmaker: test', { cwd: sb.workspace, env: sb.env }),
      /Invalid peer identifier/i
    );
    const emptyBudgetCli = sb.runCli(['--preflight-autopilot', '--budget-delta', '', '--json']);
    assert.equal(emptyBudgetCli.status, 2);

    // 7. Worst-case Stage 2 boundJsonPayload stays strictly <= 512 B for both preflight and arbitrate
    const bigPre = arbitrate.boundJsonPayload(
      {
        action: 'preflight-autopilot',
        allowed: false,
        mode: 'chief-of-staff',
        posture: 'hands-on',
        compartment: 'commercial',
        worktreeIsolated: false,
        missingIsolationEnv: ['CREW_PORT_BASE', 'CREW_DB_PATH', 'CREW_TMP_DIR'],
        blockedRails: ['WorktreeOnlyAutopilot', 'WorktreeResourceIsolation', 'SafeGateNonOverridable', 'regulatedStageAndPropose'],
        failingPeers: [
          { peerId: 'edgelord', reason: 'x'.repeat(100) },
          { peerId: 'neckbeard', reason: 'y'.repeat(100) },
          { peerId: 'redline', reason: 'z'.repeat(100) },
        ],
        mobilePing: 'A'.repeat(150),
      },
      512
    );
    assert.ok(utf8Bytes(JSON.stringify(bigPre) + '\n') <= 512);
    assert.equal(arbitrate.formatTextOutput(bigPre).includes('undefined'), false);

    const bigArb = arbitrate.boundJsonPayload(
      {
        action: 'arbitrate',
        dryRun: true,
        recorded: false,
        outcome: 'escalate-to-chairman',
        binding: false,
        vetoCheck: 'blocked',
        decision: {
          id: 'HH-DECISION-VERY-LONG-IDENTIFIER-999999',
          mode: 'acting-ceo',
          vetoCheck: 'blocked',
          nextOwner: 'chairman-approval-board-escalation-owner',
        },
        envelope: '[HEADHONCHO-DECISION] ' + '"quoted" '.repeat(40),
        mobilePing: 'B'.repeat(150),
      },
      512
    );
    assert.ok(utf8Bytes(JSON.stringify(bigArb) + '\n') <= 512);
  } finally {
    sb.cleanup();
  }
});
