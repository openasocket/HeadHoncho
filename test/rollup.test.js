'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const ROLLUP_SCRIPT = path.join(REPO_ROOT, 'engine', 'rollup.js');

const rollup = require('../engine/rollup');
const { findExecutableOnPath } = require('../hooks/tooling');

const HAS_SQLITE3 = Boolean(findExecutableOnPath('sqlite3', process.env));

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function makeSandbox(prefix = 'hh-rollup-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(root, 'workspace');
  const crewDir = path.join(root, 'crew-config');
  const home = path.join(root, 'home');
  const stateDir = path.join(root, 'state');

  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CREW_CONFIG_DIR: crewDir,
    HEADHONCHO_STATE_DIR: stateDir,
    PATH: process.env.PATH || '',
  };

  function runCli(args = [], envOverrides = {}) {
    return spawnSync(process.execPath, [ROLLUP_SCRIPT, ...args], {
      cwd: workspace,
      env: { ...env, ...envOverrides },
      encoding: 'utf8',
      timeout: 15000,
    });
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return {
    root,
    workspace,
    crewDir,
    home,
    stateDir,
    env,
    runCli,
    cleanup,
  };
}

function writePricingBundle(crewDir, { models, version = '2026-12-01', file = 'models.json', sha256Override = null } = {}) {
  const datasetDir = path.join(crewDir, 'datasets', 'litellm-model-pricing');
  fs.mkdirSync(datasetDir, { recursive: true });
  const rawBundle = JSON.stringify(models, null, 2) + '\n';
  if (!file.includes('..') && !path.isAbsolute(file)) {
    const bundlePath = path.join(datasetDir, file);
    fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
    fs.writeFileSync(bundlePath, rawBundle, 'utf8');
  }
  const sha256 = sha256Override !== null ? sha256Override : sha256Hex(rawBundle);
  writeJson(path.join(datasetDir, 'current.json'), {
    version,
    file,
    sha256,
  });
  return { datasetDir, rawBundle, sha256 };
}

function createTempSqliteDb(dbPath, sqlStatements) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const res = spawnSync('sqlite3', [dbPath], {
    input: sqlStatements,
    encoding: 'utf8',
    shell: false,
    timeout: 10000,
  });
  assert.equal(res.status, 0, `sqlite3 failed to seed test DB: ${res.stderr}`);
}

// ============================================================================
// 1. Multi-Store Aggregation, Deterministic 4-Part Brief & Delta-Only Digest
// ============================================================================

test('multi-store aggregation produces deterministic 4-part Board Brief JSON and changed=false when snapshot matches', () => {
  const sb = makeSandbox('hh-rollup-agg-');
  try {
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      persona: 'michele',
      mode: 'acting-ceo',
      posture: 'autopilot',
      teamSlug: 'alpha-team',
      enclaveId: null,
      compartment: 'commercial',
      charter: {
        mission: 'Deliver deterministic executive governance',
        guardrails: ['Preserve SafeGateNonOverridable'],
        hardBudgetCapUsd: 100,
        alwaysConfirmActions: ['production-deploy', 'delete-data'],
        delegations: [],
      },
      vetoRails: {
        safeGateNonOverridable: true,
        worktreeOnlyAutopilot: true,
        requireVerifiedVvProof: true,
        blockUnconfirmedIrreversible: true,
        regulatedStageAndPropose: true,
      },
      decisions: [
        {
          id: 'DEC-01',
          timestampIso: '2026-12-05T10:00:00.000Z',
          mode: 'acting-ceo',
          posture: 'autopilot',
          topic: 'Production database cutover',
          decision: 'Hold until Chairman sign-off',
          dissentNoted: '',
          budgetDeltaUsd: 0,
          vvAccepted: 0,
          nextOwner: 'chairman',
          charterAligned: true,
          vetoCheck: 'blocked',
          proof: 'awaiting sign-off',
        },
      ],
      vvAccepted: [
        {
          taskId: 'TASK-101',
          timestampIso: '2026-12-05T10:30:00.000Z',
          vvPoints: 12,
          acceptedBy: 'headhoncho',
          proof: 'all gates green',
          verified: true,
        },
      ],
      briefSnapshots: [],
    });

    writeJson(path.join(sb.workspace, '.crew.json'), {
      escalationThreshold: 'strategic',
      missionBudgetCapUsd: 80,
      compartment: 'commercial',
      teamSlug: 'alpha-team',
    });

    writeJson(path.join(sb.workspace, '.rainmaker.json'), {
      activeOutcome: 'Ship Phase 1 deterministic rollup engine',
      valueScoreCutline: 78,
      approvedBacklog: [{ id: 'RM-1' }, { id: 'RM-2' }, { id: 'RM-3' }],
      budgetCapUsd: 90,
      spendUsd: 4.5,
      totalTokens: 100000,
    });

    writeJson(path.join(sb.workspace, '.pacemaker.json'), {
      cadence: '30m',
      activeSprint: 'Sprint-14',
      stalledTasks: ['Unblock flaky integration fixture', 'Resolve queue backpressure'],
      heartbeat: 'healthy',
      burnVelocity: 1.75,
      spendUsd: 2.25,
      totalTokens: 50000,
    });

    writeJson(path.join(sb.workspace, '.neckbeard.json'), { safeGate: 'PASS' });
    writeJson(path.join(sb.workspace, '.edgelord.json'), { openBreaches: 1, status: 'BREACHED' });

    const inboxLines = [
      JSON.stringify({
        id: 'INB-1',
        from: 'rainmaker',
        kind: 'proposal',
        summary: 'Routine backlog re-score',
        status: 'pending',
      }),
      JSON.stringify({
        id: 'INB-2',
        from: 'edgelord',
        kind: 'p0-breach',
        boundary: 'auth-middleware',
        summary: 'SafeGate violation on token verifier',
        isSafeGateFailure: true,
        status: 'pending',
      }),
    ];
    fs.writeFileSync(path.join(sb.workspace, '.rainmaker-inbox.jsonl'), inboxLines.join('\n') + '\n', 'utf8');

    fs.writeFileSync(
      path.join(sb.workspace, 'DECISIONS.md'),
      '2026-12-05 | headhoncho | Enable local rollup | Deterministic board visibility | revert: rm engine/rollup.js\n',
      'utf8'
    );

    const auditDir = path.join(sb.workspace, '.ai-audit');
    fs.mkdirSync(auditDir, { recursive: true });
    writeJson(path.join(auditDir, 'manifest.json'), { integrity: 'PASS' });
    fs.writeFileSync(
      path.join(auditDir, 'annotations.jsonl'),
      [
        JSON.stringify({ tokens_total: 200000, cost_usd: 3.25, verified: true }),
        JSON.stringify({ tokens_total: 150000, cost_usd: 2.0, verified: true }),
      ].join('\n') + '\n',
      'utf8'
    );

    const run1 = rollup.buildExecutiveRollup(
      sb.workspace,
      { nowIso: '2026-12-05T12:00:00.000Z', persistSnapshot: false },
      sb.env
    );
    const run2 = rollup.buildExecutiveRollup(
      sb.workspace,
      { nowIso: '2026-12-05T12:05:00.000Z', persistSnapshot: false },
      sb.env
    );

    const b1 = run1.bounded;
    assert.equal(b1.schemaVersion, rollup.SCHEMA_VERSION);
    assert.equal(b1.changed, true);
    assert.match(b1.digestHash, /^[0-9a-f]{16}$/);
    assert.equal(b1.digestHash, run2.bounded.digestHash, 'digestHash must be deterministic across timestamps');
    assert.equal(b1.mode, 'chief-of-staff', '.crew.json escalationThreshold=strategic must govern operating mode');
    assert.equal(b1.posture, 'hands-on');
    assert.equal(b1.compartment, 'commercial');
    assert.equal(b1.enclaveId, null);
    assert.equal(b1.truncated, false);

    // 4-part Board Brief assertions
    assert.match(b1.brief.done, /12 VV \(1 accepted\)/);
    assert.match(b1.brief.done, /1 decision\(s\)/);
    assert.match(b1.brief.done, /1 DECISIONS\.md/);
    assert.match(b1.brief.done, /RainMaker\(backlog=3, cutline=78/);
    assert.match(b1.brief.done, /PaceMaker\(Sprint-14, cadence=30m, stalled=2\)/);

    assert.match(b1.brief.waitingOnYou, /Production database cutover/);
    assert.match(b1.brief.waitingOnYou, /SafeGate violation on token verifier/);
    assert.match(b1.brief.waitingOnYou, /PaceMaker stalled\(2\)/);

    assert.match(b1.brief.failed, /Gates\(EdgeLord\(Ronnie\)\)/);
    assert.match(b1.brief.failed, /VIBES: 2\/2 \(PASS\)/);

    // Spend: VIBES (3.25+2.0=5.25) + RainMaker (4.5) + PaceMaker (2.25) = 12.00 vs cap min(100, 80) = 80
    assert.equal(b1.roi.estimatedBurnUsd, 12);
    assert.equal(b1.roi.capRunwayUsd, 68);
    assert.equal(b1.roi.totalVv, 12);
    assert.equal(b1.roi.totalTokens, 500000);
    assert.equal(b1.roi.vvPerMillionTokens, 24);
    assert.match(b1.brief.cost, /\$12\.00 \/ \$80\.00 cap/);
    assert.match(b1.brief.cost, /24 VV\/1M tok/);

    // Sources verification
    assert.equal(b1.sources.rainmaker.backlogCount, 3);
    assert.equal(b1.sources.rainmaker.valueScoreCutline, 78);
    assert.equal(b1.sources.pacemaker.stalledCount, 2);
    assert.equal(b1.sources.inbox.pending, 2);
    assert.equal(b1.sources.decisionLog.count, 1);
    assert.equal(b1.sources.vibes.verifiedCount, 2);
    assert.deepEqual(b1.sources.peers.failingGates, ['EdgeLord(Ronnie)']);

    // Persist snapshot, then re-run and verify changed === false
    const saved = rollup.buildExecutiveRollup(
      sb.workspace,
      { nowIso: '2026-12-05T12:10:00.000Z', persistSnapshot: true },
      sb.env
    );
    assert.equal(saved.bounded.changed, true);

    const unchanged = rollup.buildExecutiveRollup(
      sb.workspace,
      { nowIso: '2026-12-05T12:20:00.000Z', persistSnapshot: false },
      sb.env
    );
    assert.equal(unchanged.bounded.changed, false, 'changed must be false when digest matches last snapshot');
    assert.equal(unchanged.bounded.digestHash, saved.bounded.digestHash);
    assert.equal(unchanged.bounded.previousHash, saved.bounded.digestHash);

    // CLI --json --no-save also reports changed === false
    const cli = sb.runCli(['--cwd', sb.workspace, '--json', '--no-save']);
    assert.equal(cli.status, 0, cli.stderr);
    const parsedCli = JSON.parse(cli.stdout);
    assert.equal(parsedCli.changed, false);
    assert.equal(parsedCli.digestHash, saved.bounded.digestHash);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 2. Budget-Burn Alerts (80% warn / 100% critical), ROI & SHA-256 Pricing
// ============================================================================

test('budget-burn alerts honor min(charter, crewPolicy) cap and ROI computes vvPerMillionTokens, runway & SHA-256 litellm-model-pricing', () => {
  // Pure threshold boundary checks
  assert.equal(
    rollup.computeEffectiveBudgetCap({ charter: { hardBudgetCapUsd: 100 } }, { missionBudgetCapUsd: 25 }),
    25
  );
  assert.equal(
    rollup.computeEffectiveBudgetCap({ charter: { hardBudgetCapUsd: 15 } }, { missionBudgetCapUsd: 60 }),
    15
  );

  const okAlert = rollup.evaluateBudgetBurnAlert({ capUsd: 50, burnUsd: 39.99 });
  assert.equal(okAlert.status, 'ok');
  assert.equal(okAlert.triggered, false);

  const warnAlert = rollup.evaluateBudgetBurnAlert({ capUsd: 50, burnUsd: 40 });
  assert.equal(warnAlert.status, 'warn');
  assert.equal(warnAlert.severity, 'warn');
  assert.equal(warnAlert.triggered, true);
  assert.equal(warnAlert.burnPct, 80);
  assert.equal(warnAlert.runwayUsd, 10);

  const critAlert = rollup.evaluateBudgetBurnAlert({ capUsd: 50, burnUsd: 50 });
  assert.equal(critAlert.status, 'critical');
  assert.equal(critAlert.severity, 'critical');
  assert.equal(critAlert.triggered, true);
  assert.equal(critAlert.burnPct, 100);
  assert.equal(critAlert.runwayUsd, 0);

  const sb = makeSandbox('hh-rollup-budget-');
  try {
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: { hardBudgetCapUsd: 50 },
      vvAccepted: [
        {
          taskId: 'VV-1',
          vvPoints: 20,
          acceptedBy: 'headhoncho',
          proof: 'verified',
          verified: true,
        },
      ],
    });
    // Crew policy imposes a stricter $20 cap -> effective cap = min(50, 20) = 20
    writeJson(path.join(sb.workspace, '.crew.json'), {
      missionBudgetCapUsd: 20,
      compartment: 'commercial',
    });

    // Unpriced model usage in .ai-audit/annotations.jsonl:
    // 600k input + 250k output = 850k tokens, no pre-computed cost_usd
    const auditDir = path.join(sb.workspace, '.ai-audit');
    fs.mkdirSync(auditDir, { recursive: true });
    fs.writeFileSync(
      path.join(auditDir, 'annotations.jsonl'),
      JSON.stringify({
        model: 'openai/gpt-4o',
        input_tokens: 600000,
        output_tokens: 250000,
        verified: true,
      }) + '\n',
      'utf8'
    );

    // Case A: Unsynced dataset -> graceful zero-cost fallback (no inline pricing tables)
    const unsynced = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(unsynced.sources.pricing.available, false);
    assert.equal(unsynced.sources.pricing.status, 'unsynced');
    assert.equal(unsynced.roi.pricingSource, 'none (unsynced)');
    assert.equal(unsynced.roi.estimatedBurnUsd, 0);
    assert.equal(unsynced.roi.capRunwayUsd, 20);
    assert.equal(unsynced.roi.totalTokens, 850000);
    assert.equal(unsynced.roi.totalVv, 20);
    assert.equal(unsynced.roi.vvPerMillionTokens, 23.5294);
    assert.equal(unsynced.alerts.budgetBurn.status, 'ok');

    // Case B: Valid SHA-256-verified offline litellm-model-pricing bundle
    // 600k * $0.00001 ($6) + 250k * $0.00004 ($10) = $16.00 -> 80% of $20 cap -> warn
    const { datasetDir } = writePricingBundle(sb.crewDir, {
      version: '2026-12-01',
      models: {
        'gpt-4o': {
          input_cost_per_token: 0.00001,
          output_cost_per_token: 0.00004,
        },
      },
    });

    const verifiedWarn = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(verifiedWarn.sources.pricing.available, true);
    assert.equal(verifiedWarn.sources.pricing.status, 'verified');
    assert.equal(verifiedWarn.roi.pricingSource, 'litellm-model-pricing:2026-12-01');
    assert.equal(verifiedWarn.roi.estimatedBurnUsd, 16);
    assert.equal(verifiedWarn.roi.capRunwayUsd, 4);
    assert.equal(verifiedWarn.alerts.budgetBurn.status, 'warn');
    assert.equal(verifiedWarn.alerts.budgetBurn.triggered, true);
    assert.equal(verifiedWarn.alerts.budgetBurn.capUsd, 20);
    assert.equal(verifiedWarn.alerts.budgetBurn.burnPct, 80);

    // Case C: Additional spend pushes burn >= 100% -> critical alert & 0 runway
    writeJson(path.join(sb.workspace, '.rainmaker.json'), { spendUsd: 5.5 });
    const verifiedCrit = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(verifiedCrit.roi.estimatedBurnUsd, 21.5);
    assert.equal(verifiedCrit.roi.capRunwayUsd, 0);
    assert.equal(verifiedCrit.alerts.budgetBurn.status, 'critical');
    assert.equal(verifiedCrit.alerts.budgetBurn.severity, 'critical');
    assert.equal(verifiedCrit.alerts.budgetBurn.triggered, true);
    assert.equal(verifiedCrit.alerts.budgetBurn.burnPct, 107.5);
    assert.match(verifiedCrit.brief.failed, /Budget CRITICAL: 107\.5%/);

    // Case D: Tampered SHA-256 must fail closed (throw DATASET_INTEGRITY_ERROR)
    fs.writeFileSync(
      path.join(datasetDir, 'models.json'),
      JSON.stringify({ 'gpt-4o': { input_cost_per_token: 0, output_cost_per_token: 0 } }) + '\n',
      'utf8'
    );
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, {}, sb.env),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /SHA-256 mismatch/i.test(err.message)
    );

    const cliTampered = sb.runCli(['--cwd', sb.workspace, '--json', '--no-save']);
    assert.equal(cliTampered.status, 1);
    const cliErr = JSON.parse(cliTampered.stdout);
    assert.equal(cliErr.code, 'DATASET_INTEGRITY_ERROR');

    // Case E: Path traversal in current.json must fail closed
    writePricingBundle(sb.crewDir, {
      file: '../escaped.json',
      models: {},
      sha256Override: 'a'.repeat(64),
    });
    assert.throws(
      () => rollup.loadLitellmPricingDataset(sb.env),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /unsafe bundle path/i.test(err.message)
    );

    // Case F: Symlink inside dataset tree must fail closed
    const outsideTarget = path.join(sb.root, 'outside-models.json');
    fs.writeFileSync(outsideTarget, '{"gpt-4o":{"input_cost_per_token":0.00001}}\n', 'utf8');
    const symlinkBundle = path.join(datasetDir, 'models.json');
    fs.rmSync(symlinkBundle, { force: true });
    fs.symlinkSync(outsideTarget, symlinkBundle);
    writeJson(path.join(datasetDir, 'current.json'), {
      version: '2026-12-01',
      file: 'models.json',
      sha256: sha256Hex(fs.readFileSync(outsideTarget, 'utf8')),
    });
    assert.throws(
      () => rollup.loadLitellmPricingDataset(sb.env),
      /symlink/i
    );
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 3. Enclave-Violation Alerts (Regulated Missing ID, Weakened Veto, Bleed, Net)
// ============================================================================

test('enclave-violation alerts fire on missing enclaveId, weakened vetoRails, commercial bleed, and active enclave network flags', () => {
  // A. Missing enclaveId across all regulated compartments (cmmc, hipaa, finsec)
  for (const comp of ['cmmc', 'hipaa', 'finsec']) {
    const sb = makeSandbox(`hh-rollup-enc-${comp}-`);
    try {
      writeJson(path.join(sb.workspace, '.headhoncho.json'), {
        shared: true,
        compartment: comp,
        enclaveId: null,
        vetoRails: {
          safeGateNonOverridable: false,
          worktreeOnlyAutopilot: false,
          regulatedStageAndPropose: false,
        },
      });

      const res = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
      const codes = res.alerts.enclaveViolations.map((v) => v.code);
      assert.ok(
        codes.includes('REGULATED_MISSING_ENCLAVE_ID'),
        `expected REGULATED_MISSING_ENCLAVE_ID for ${comp}`
      );
      const weakenedRails = res.alerts.enclaveViolations
        .filter((v) => v.code === 'WEAKENED_VETO_RAIL')
        .map((v) => v.rail)
        .sort();
      assert.deepEqual(weakenedRails, [
        'regulatedStageAndPropose',
        'safeGateNonOverridable',
        'worktreeOnlyAutopilot',
      ]);
      assert.match(res.brief.failed, /Enclave violations:/);
    } finally {
      sb.cleanup();
    }
  }

  // B. Cross-compartment bleed markings inside a commercial workspace
  const sbBleed = makeSandbox('hh-rollup-bleed-');
  try {
    writeJson(path.join(sbBleed.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
    });
    writeJson(path.join(sbBleed.workspace, '.rainmaker.json'), {
      activeOutcome: 'Contains CUI//SP-CTI restricted defense artifact',
    });
    writeJson(path.join(sbBleed.workspace, '.pacemaker.json'), {
      activeSprint: 'Sprint with PCI-PAN billing dump',
      compartment: 'finsec',
    });
    fs.writeFileSync(
      path.join(sbBleed.workspace, '.rainmaker-inbox.jsonl'),
      JSON.stringify({ id: 'INB-PHI', summary: 'Patient record HIPAA-PHI leaked into inbox', status: 'pending' }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(sbBleed.workspace, 'DECISIONS.md'),
      '2026-12-05 | headhoncho | Flag ITAR export | Compliance note | revert: redact\n',
      'utf8'
    );

    const res = rollup.buildExecutiveRollup(sbBleed.workspace, {}, sbBleed.env).bounded;
    const bleedSources = res.alerts.enclaveViolations
      .filter((v) => v.code === 'CROSS_COMPARTMENT_BLEED')
      .map((v) => v.source);
    assert.ok(bleedSources.includes('.rainmaker.json'), 'must flag CUI// bleed in .rainmaker.json');
    assert.ok(bleedSources.includes('.pacemaker.json'), 'must flag PCI-PAN / finsec bleed in .pacemaker.json');
    assert.ok(bleedSources.includes('.rainmaker-inbox.jsonl'), 'must flag HIPAA-PHI bleed in inbox');
    assert.ok(bleedSources.includes('DECISIONS.md'), 'must flag ITAR bleed in DECISIONS.md');
  } finally {
    sbBleed.cleanup();
  }

  // C. Active external network flags under --enclave & clean regulated enclave check
  const sbNet = makeSandbox('hh-rollup-enc-net-');
  try {
    writeJson(path.join(sbNet.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'hipaa',
      enclaveId: 'hipaa-prod-01',
      vetoRails: {
        safeGateNonOverridable: true,
        worktreeOnlyAutopilot: true,
        regulatedStageAndPropose: true,
      },
    });
    writeJson(path.join(sbNet.workspace, '.crew.json'), {
      compartment: 'hipaa',
      enclaveId: 'hipaa-prod-01',
    });

    // Clean regulated enclave -> zero violations
    const clean = rollup.buildExecutiveRollup(sbNet.workspace, { enclave: true }, sbNet.env).bounded;
    assert.equal(clean.alerts.enclaveViolations.length, 0);

    // Enabling external network env vars / CLI flag triggers ENCLAVE_EXTERNAL_NETWORK_ACTIVE
    const dirtyEnv = {
      ...sbNet.env,
      CREW_ALLOW_NETWORK: '1',
      SLOP_SERVER_URL: 'https://relay.example.com',
    };
    const dirty = rollup.buildExecutiveRollup(
      sbNet.workspace,
      { enclave: true, allowNetwork: true },
      dirtyEnv
    ).bounded;
    const netSources = dirty.alerts.enclaveViolations
      .filter((v) => v.code === 'ENCLAVE_EXTERNAL_NETWORK_ACTIVE')
      .map((v) => v.source);
    assert.ok(netSources.includes('cli'));
    assert.ok(netSources.includes('env:CREW_ALLOW_NETWORK'));
    assert.ok(netSources.includes('env:SLOP_SERVER_URL'));

    // D. Compartment / enclave mismatch & .crew.json external network flag
    writeJson(path.join(sbNet.workspace, '.crew.json'), {
      compartment: 'cmmc',
      enclaveId: 'cmmc-other-99',
      allowExternalNetwork: true,
    });
    const mismatch = rollup.buildExecutiveRollup(sbNet.workspace, { enclave: true }, sbNet.env).bounded;
    const mismatchCodes = mismatch.alerts.enclaveViolations.map((v) => v.code);
    assert.ok(mismatchCodes.includes('COMPARTMENT_MISMATCH'));
    assert.ok(mismatchCodes.includes('ENCLAVE_EXTERNAL_NETWORK_ACTIVE'));
  } finally {
    sbNet.cleanup();
  }
});

// ============================================================================
// 4. Crew SQLite Ledger Integration, Fallback, Env Scrubbing & Symlink Refusal
// ============================================================================

test('Crew SQLite ledger reads real DB read-only, degrades cleanly when DB or sqlite3 is absent, scrubs env, and refuses symlinks', () => {
  const sb = makeSandbox('hh-rollup-sqlite-');
  try {
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: { hardBudgetCapUsd: 100 },
    });

    // A. No DB present -> graceful fallback { available: false }
    const noDb = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(noDb.sources.sqlite.available, false);
    assert.match(noDb.sources.sqlite.reason || '', /not found/i);

    // B. Verify shell: false, -readonly -json, static SQL, and scrubbed env via spawnFn spy
    const fakeDbPath = path.join(sb.crewDir, 'ledger.db');
    fs.writeFileSync(fakeDbPath, 'placeholder-not-opened-by-mock', 'utf8');
    const spawnCalls = [];
    const hostileEnv = {
      ...sb.env,
      NODE_OPTIONS: '--require /tmp/evil.js',
      LD_PRELOAD: '/tmp/evil.so',
      LD_AUDIT: '/tmp/audit.so',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      DYLD_FRAMEWORK_PATH: '/tmp/evil-fw',
      BASH_ENV: '/tmp/evil.sh',
      SQLITE_HISTORY: '/tmp/hist',
      SQLITE_TMPDIR: '/tmp/evil-sql',
      ANTHROPIC_API_KEY: 'sk-ant-secret-must-not-leak',
      OPENAI_API_KEY: 'sk-proj-secret-must-not-leak',
      GITHUB_TOKEN: 'ghp_secret_must_not_leak',
      AWS_SECRET_ACCESS_KEY: 'aws-secret-must-not-leak',
      LANG: 'en_US.UTF-8',
    };
    const mockSqlite = rollup.readCrewSqliteLedger(
      {
        dbPath: fakeDbPath,
        spawnFn: (cmd, args, opts) => {
          spawnCalls.push({ cmd, args, opts });
          if (args[3] === rollup.SQL_LIST_TABLES) {
            return { status: 0, stdout: JSON.stringify([{ name: 'runs' }, { name: 'unlisted_drop_attempt' }]) };
          }
          if (args[3] === rollup.STATIC_TABLE_QUERIES.runs) {
            return {
              status: 0,
              stdout: JSON.stringify([
                { model: 'gpt-4o', input_tokens: 1000, output_tokens: 500, cost_usd: 1.25, vv_points: 3, status: 'ok' },
              ]),
            };
          }
          return { status: 0, stdout: '[]' };
        },
      },
      hostileEnv
    );
    assert.equal(mockSqlite.available, true);
    assert.deepEqual(mockSqlite.tables, ['runs']);
    assert.equal(spawnCalls.length, 2, 'must only query sqlite_master and static allowlisted tables');
    for (const call of spawnCalls) {
      assert.equal(call.cmd, 'sqlite3');
      assert.equal(call.args[0], '-readonly');
      assert.equal(call.args[1], '-json');
      assert.equal(call.opts.shell, false);
      for (const scrubbedKey of rollup.SCRUBBED_ENV_KEYS) {
        assert.equal(call.opts.env[scrubbedKey], undefined, `${scrubbedKey} must be scrubbed from child env`);
      }
      assert.equal(call.opts.env.ANTHROPIC_API_KEY, undefined, 'ambient secrets must be scrubbed from sqlite3 child env');
      assert.equal(call.opts.env.OPENAI_API_KEY, undefined);
      assert.equal(call.opts.env.GITHUB_TOKEN, undefined);
      assert.equal(call.opts.env.AWS_SECRET_ACCESS_KEY, undefined);
      assert.equal(call.opts.env.LANG, 'en_US.UTF-8');
      assert.ok(typeof call.opts.env.PATH === 'string' && call.opts.env.PATH.length > 0);
      assert.deepEqual(call.opts.stdio, ['ignore', 'pipe', 'pipe']);
    }

    // C. Real temporary SQLite DB integration (when sqlite3 binary is available on host)
    const realDbPath = path.join(sb.crewDir, 'ledger.db');
    fs.unlinkSync(fakeDbPath);
    if (HAS_SQLITE3) {
      createTempSqliteDb(
        realDbPath,
        [
          'CREATE TABLE runs (id INTEGER PRIMARY KEY, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, vv_points REAL, status TEXT);',
          "INSERT INTO runs (model, input_tokens, output_tokens, cost_usd, vv_points, status) VALUES ('gpt-4o', 200000, 100000, 4.50, 8, 'completed');",
          "INSERT INTO runs (model, input_tokens, output_tokens, cost_usd, vv_points, status) VALUES ('gpt-4o', 50000, 50000, 1.50, 0, 'failed');",
          'CREATE TABLE unlisted_table (id INTEGER PRIMARY KEY, secret TEXT);',
          "INSERT INTO unlisted_table (secret) VALUES ('should-never-be-queried');",
        ].join('\n') + '\n'
      );

      const dbBytesBefore = fs.readFileSync(realDbPath);
      const withDb = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
      const dbBytesAfter = fs.readFileSync(realDbPath);

      assert.equal(withDb.sources.sqlite.available, true);
      assert.deepEqual(withDb.sources.sqlite.tables, ['runs']);
      assert.equal(withDb.sources.sqlite.rowCount, 2);
      assert.equal(withDb.sources.sqlite.costUsd, 6);
      assert.equal(withDb.sources.sqlite.totalTokens, 400000);
      assert.equal(withDb.sources.sqlite.vvPoints, 8);
      assert.equal(withDb.sources.sqlite.failedRuns, 1);
      assert.equal(withDb.roi.totalVv, 8);
      assert.equal(withDb.roi.totalTokens, 400000);
      assert.equal(withDb.roi.estimatedBurnUsd, 6);
      assert.equal(withDb.roi.vvPerMillionTokens, 20);
      assert.match(withDb.brief.failed, /SQLite failed: 1/);
      assert.ok(Buffer.compare(dbBytesBefore, dbBytesAfter) === 0, 'SQLite DB must not be mutated');
    } else {
      fs.writeFileSync(realDbPath, 'dummy-db', 'utf8');
    }

    // D. Graceful fallback when sqlite3 binary is absent from PATH
    const emptyBinDir = path.join(sb.root, 'empty-bin');
    fs.mkdirSync(emptyBinDir, { recursive: true });
    const noSqliteBin = rollup.buildExecutiveRollup(
      sb.workspace,
      {},
      { ...sb.env, PATH: emptyBinDir }
    ).bounded;
    assert.equal(noSqliteBin.sources.sqlite.available, false);
    assert.match(noSqliteBin.sources.sqlite.reason || '', /sqlite3/i);

    // E. Symlinked DB path must fail closed (both explicit --db and auto-discovered CREW_CONFIG_DIR/ledger.db)
    const symlinkDb = path.join(sb.root, 'linked-ledger.db');
    fs.symlinkSync(realDbPath, symlinkDb);
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: symlinkDb }, { ...sb.env, PATH: emptyBinDir }),
      /symlink/i
    );
    const cliSymlinkDb = sb.runCli(['--cwd', sb.workspace, '--db', symlinkDb, '--json']);
    assert.equal(cliSymlinkDb.status, 1);

    const backupDb = path.join(sb.root, 'real-backup.db');
    fs.renameSync(realDbPath, backupDb);
    fs.symlinkSync(backupDb, realDbPath);
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, {}, { ...sb.env, PATH: emptyBinDir }),
      /symlink/i
    );

    // F. Non-regular file (directory) passed as --db must fail closed
    assert.throws(
      () => rollup.validateSqliteDbPath(sb.crewDir),
      /regular file/i
    );
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 5. Hard <= 8192 UTF-8 Byte Stdout Cap & Atomic Symlink-Safe --out / --write-local
// ============================================================================

test('hard <= 8192 UTF-8 byte stdout cap holds for oversized payloads while --out writes full report atomically and refuses symlinks', () => {
  const sb = makeSandbox('hh-rollup-cap-');
  try {
    const bigDecisions = [];
    for (let i = 1; i <= 25; i += 1) {
      bigDecisions.push({
        id: `DEC-${String(i).padStart(2, '0')}`,
        topic: `Executive governance decision topic ${i} with extended diagnostic rationale`,
        decision: `Approved architectural guardrail ${i} across build ops and growth squads`,
        nextOwner: i > 20 ? 'chairman' : 'neckbeard',
        vetoCheck: i > 20 ? 'blocked' : 'clear',
        proof: `verified-proof-${i}`,
      });
    }
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      decisions: bigDecisions,
    });

    // Oversized stalledTasks (32 items x ~115 chars)
    const stalledTasks = [];
    for (let i = 1; i <= 32; i += 1) {
      stalledTasks.push(
        `Stalled task #${i}: ${'long-diagnostic-workload-description-'.repeat(3)}`
      );
    }
    writeJson(path.join(sb.workspace, '.pacemaker.json'), {
      cadence: '15m',
      activeSprint: 'Sprint-Oversized-Payload-Stress-Test',
      stalledTasks,
      heartbeat: 'degraded',
      note: 'Contains CUI//SP-PRVCY bleed marker to also trigger enclave violation entry',
    });

    // All 12 peer stores populated with bleed markings so alerts.enclaveViolations is large too
    const peerNames = [
      'rainmaker',
      'propellerhead',
      'neckbeard',
      'hipster',
      'edgelord',
      'infrasmith',
      'storyteller',
      'cloutchaser',
      'userchamp',
      'redline',
      'measureup',
      'dealmaker',
    ];
    for (const peer of peerNames) {
      writeJson(path.join(sb.workspace, `.${peer}.json`), {
        status: 'active',
        compartment: 'cmmc',
        safeGate: 'FAIL',
        glassStatus: 'FAIL',
        policyStatus: 'FAIL',
        rollbackReady: false,
        marginStatus: 'FAIL',
        openBreaches: 2,
        activeOutcome: `Outcome for ${peer} with CUI//SP-EXPT bleed and ${'x'.repeat(200)}`,
        approvedBacklog: Array.from({ length: 20 }, (_, idx) => ({ id: `${peer}-${idx}` })),
      });
    }

    // Oversized urgent inbox
    const inboxRows = [];
    for (let i = 1; i <= 30; i += 1) {
      inboxRows.push(
        JSON.stringify({
          id: `INB-${i}`,
          from: 'edgelord',
          kind: 'p0-breach',
          boundary: `service-boundary-${i}`,
          summary: `Urgent breach item #${i}: ${'high-entropy-incident-summary-'.repeat(5)}`,
          isSafeGateFailure: true,
          status: 'pending',
        })
      );
    }
    fs.writeFileSync(path.join(sb.workspace, '.rainmaker-inbox.jsonl'), inboxRows.join('\n') + '\n', 'utf8');

    const outPath = path.join(sb.root, 'exports', 'full-rollup.json');
    const cli = sb.runCli(['--cwd', sb.workspace, '--json', '--no-save', '--out', outPath]);
    assert.equal(cli.status, 0, cli.stderr);

    const stdoutBytes = Buffer.byteLength(cli.stdout, 'utf8');
    assert.ok(
      stdoutBytes <= rollup.MAX_STDOUT_BYTES,
      `stdout (${stdoutBytes} bytes) must be <= ${rollup.MAX_STDOUT_BYTES}`
    );

    const bounded = JSON.parse(cli.stdout);
    const full = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const fullBytes = Buffer.byteLength(JSON.stringify(full) + '\n', 'utf8');

    assert.ok(fullBytes > rollup.MAX_STDOUT_BYTES, `test fixture full report (${fullBytes} B) should exceed 8192 B`);
    assert.equal(bounded.truncated, true, 'bounded stdout payload must set truncated=true when trimmed');
    assert.equal(full.truncated, false, '--out full report must preserve untruncated data');
    assert.equal(full.sources.pacemaker.stalledTasks.length, 32);
    assert.ok(full.alerts.enclaveViolations.length >= 12);

    // Required top-level schema keys preserved after truncation
    for (const key of [
      'schemaVersion',
      'generatedAtIso',
      'changed',
      'digestHash',
      'mode',
      'posture',
      'compartment',
      'enclaveId',
      'brief',
      'roi',
      'alerts',
      'sources',
      'truncated',
    ]) {
      assert.ok(Object.prototype.hasOwnProperty.call(bounded, key), `bounded output missing key ${key}`);
    }

    // Tight --max-bytes=1024 still enforces hard cap cleanly
    const tight = rollup.boundPayloadToMaxBytes(full, 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(tight) + '\n', 'utf8') <= 1024);
    assert.equal(tight.truncated, true);

    // --write-local writes full sanitized report under .local/
    const localRun = rollup.buildExecutiveRollup(sb.workspace, { writeLocal: true }, sb.env);
    assert.ok(localRun.exportedFile && localRun.exportedFile.startsWith('.local/headhoncho-rollup-'));
    const localFullPath = path.join(sb.workspace, localRun.exportedFile);
    assert.ok(fs.existsSync(localFullPath));
    assert.equal(JSON.parse(fs.readFileSync(localFullPath, 'utf8')).truncated, false);

    // Symlink target refused fail-closed for --out without clobbering target
    const victimFile = path.join(sb.root, 'victim.txt');
    fs.writeFileSync(victimFile, 'UNTOUCHED-SENTINEL\n', 'utf8');
    const symlinkOut = path.join(sb.root, 'evil-out.json');
    fs.symlinkSync(victimFile, symlinkOut);

    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { outPath: symlinkOut }, sb.env),
      /symlink/i
    );
    const cliSymlinkOut = sb.runCli(['--cwd', sb.workspace, '--json', '--no-save', '--out', symlinkOut]);
    assert.equal(cliSymlinkOut.status, 1);
    assert.equal(fs.readFileSync(victimFile, 'utf8'), 'UNTOUCHED-SENTINEL\n');
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 6. Zero Mutation of Read-Only Stores & Zero Leaked Secrets / URLs / IPs / Paths
// ============================================================================

test('rollup never mutates read-only stores and redacts all secrets, URLs, IPs, emails, and local home paths', () => {
  const sb = makeSandbox('hh-rollup-ro-redact-');
  try {
    const syntheticHomeMac = ['', 'Users', 'alice', 'secrets', 'id_rsa'].join('/');
    const syntheticHomeLinux = ['', 'home', 'bob', '.ssh', 'config'].join('/');
    const secretTokens = [
      'AKIA' + 'IOSFODNN7EXAMPLE',
      'ghp_' + '1234567890abcdefghij1234567890abcd',
      'sk-ant-' + 'api03-secretvalue1234567890abcdef',
      'https://exfil-host.example.com/hook?secret=1',
      '192.168.42.99',
      '2001:db8:85a3::8a2e:370:7334',
      'ceo-private@corp.example.com',
      'prod-db.rds.amazonaws.com',
      syntheticHomeMac,
      syntheticHomeLinux,
      '~/private/wallet.dat',
    ];

    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: {
        mission: `Protect ${secretTokens[0]} and ${secretTokens[3]} from leak`,
        hardBudgetCapUsd: 50,
      },
      decisions: [
        {
          id: 'DEC-SEC',
          topic: `Rotate ${secretTokens[1]} on ${secretTokens[4]}`,
          decision: `Blocked exfil to ${secretTokens[7]} from ${secretTokens[8]}`,
          nextOwner: 'chairman',
          vetoCheck: 'blocked',
          proof: `see ${secretTokens[9]}`,
        },
      ],
    });

    const crewJsonPath = path.join(sb.workspace, '.crew.json');
    const rainmakerPath = path.join(sb.workspace, '.rainmaker.json');
    const pacemakerPath = path.join(sb.workspace, '.pacemaker.json');
    const inboxPath = path.join(sb.workspace, '.rainmaker-inbox.jsonl');
    const decisionsPath = path.join(sb.workspace, 'DECISIONS.md');
    const auditDir = path.join(sb.workspace, '.ai-audit');
    const manifestPath = path.join(auditDir, 'manifest.json');
    const annotationsPath = path.join(auditDir, 'annotations.jsonl');

    writeJson(crewJsonPath, {
      escalationThreshold: 'strategic',
      missionBudgetCapUsd: 40,
      compartment: 'commercial',
      customGuardrailRules: [`Block ${secretTokens[2]}`],
    });
    writeJson(rainmakerPath, {
      activeOutcome: `Audit ${secretTokens[3]} and ${secretTokens[5]}`,
      valueScoreCutline: 70,
      approvedBacklog: [{ id: 'RM-SEC' }],
      spendUsd: 5,
    });
    writeJson(pacemakerPath, {
      cadence: '30m',
      activeSprint: `Sprint ${secretTokens[6]} ${secretTokens[10]}`,
      stalledTasks: [`Fix key ${secretTokens[2]} at ${secretTokens[8]}`],
      heartbeat: 'ok',
    });
    const syntheticPemHeader = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
    fs.writeFileSync(
      inboxPath,
      JSON.stringify({
        id: 'INB-SEC',
        from: 'edgelord',
        kind: 'p0-breach',
        boundary: secretTokens[7],
        summary: `Leaked ${syntheticPemHeader} and ${secretTokens[0]} at ${secretTokens[4]}`,
        isSafeGateFailure: true,
        status: 'pending',
      }) + '\n',
      'utf8'
    );
    fs.writeFileSync(
      decisionsPath,
      `2026-12-05 | headhoncho | Revoke ${secretTokens[1]} | Found at ${secretTokens[9]} | revert: rotate\n`,
      'utf8'
    );
    fs.mkdirSync(auditDir, { recursive: true });
    writeJson(manifestPath, { integrity: 'PASS' });
    fs.writeFileSync(
      annotationsPath,
      JSON.stringify({ tokens_total: 10000, cost_usd: 1.5, verified: true, note: secretTokens[3] }) + '\n',
      'utf8'
    );

    const readOnlyFiles = [
      crewJsonPath,
      rainmakerPath,
      pacemakerPath,
      inboxPath,
      decisionsPath,
      manifestPath,
      annotationsPath,
    ];
    const headhonchoPath = path.join(sb.workspace, '.headhoncho.json');
    const headhonchoBefore = fs.readFileSync(headhonchoPath, 'utf8');
    const snapshotsBefore = new Map(readOnlyFiles.map((f) => [f, fs.readFileSync(f, 'utf8')]));

    // 1) --no-save must not mutate even .headhoncho.json
    const cliNoSave = sb.runCli(['--cwd', sb.workspace, '--json', '--no-save']);
    assert.equal(cliNoSave.status, 0, cliNoSave.stderr);
    assert.equal(fs.readFileSync(headhonchoPath, 'utf8'), headhonchoBefore, '--no-save must not touch .headhoncho.json');

    // 2) Even with persistSnapshot: true and --out, read-only peer/crew/audit stores must remain byte-identical
    const outPath = path.join(sb.root, 'sanitized-report.json');
    const result = rollup.buildExecutiveRollup(
      sb.workspace,
      { persistSnapshot: true, outPath },
      sb.env
    );

    for (const f of readOnlyFiles) {
      assert.equal(
        fs.readFileSync(f, 'utf8'),
        snapshotsBefore.get(f),
        `read-only store ${path.basename(f)} must never be mutated`
      );
    }

    // 3) Zero sensitive matches or leaked raw tokens across bounded JSON, full --out JSON, and text summary
    const boundedStr = JSON.stringify(result.bounded);
    const fullStr = fs.readFileSync(outPath, 'utf8');
    const textStr = rollup.formatTextSummary(result.bounded);

    for (const [label, payload] of [
      ['cli stdout', cliNoSave.stdout],
      ['bounded JSON', boundedStr],
      ['full --out JSON', fullStr],
      ['text summary', textStr],
    ]) {
      assert.equal(
        rollup.findSensitiveMatch(payload),
        null,
        `${label} must have zero SENSITIVE_TEXT matches`
      );
      for (const secret of secretTokens) {
        assert.equal(
          payload.includes(secret),
          false,
          `${label} leaked raw sensitive token: ${secret}`
        );
      }
      assert.equal(payload.includes('BEGIN RSA PRIVATE KEY'), false, `${label} leaked private key header`);
    }
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 7. CLI Flag Parsing & Boundary Rejection
// ============================================================================

test('parseCliArgs parses supported flags and rejects invalid --max-bytes or unknown options fail-closed', () => {
  const sampleWs = path.join(os.tmpdir(), 'hh-cli-ws');
  const sampleDb = path.join(os.tmpdir(), 'hh-cli-ledger.db');
  const sampleOut = path.join(os.tmpdir(), 'hh-cli-out.json');
  const parsed = rollup.parseCliArgs([
    '--cwd',
    sampleWs,
    `--db=${sampleDb}`,
    '--enclave',
    '--json',
    '--save',
    '--out',
    sampleOut,
    '--max-bytes=4096',
  ]);
  assert.equal(parsed.cwd, sampleWs);
  assert.equal(parsed.dbPath, sampleDb);
  assert.equal(parsed.enclave, true);
  assert.equal(parsed.asJson, true);
  assert.equal(parsed.persistSnapshot, true);
  assert.equal(parsed.outPath, sampleOut);
  assert.equal(parsed.maxBytes, 4096);

  assert.throws(() => rollup.parseCliArgs(['--max-bytes', '256']), /Invalid --max-bytes/);
  assert.throws(() => rollup.parseCliArgs(['--max-bytes=99999']), /Invalid --max-bytes/);
  assert.throws(() => rollup.parseCliArgs(['--unknown-flag']), /Unknown option/);
  assert.throws(() => rollup.parseCliArgs(['--out']), /Missing value for --out/);
  assert.throws(() => rollup.parseCliArgs(['--out=']), /Missing value for --out/);
  assert.throws(() => rollup.parseCliArgs(['--db=']), /Missing value for --db/);
  assert.throws(() => rollup.parseCliArgs(['--cwd=']), /Missing value for --cwd/);
});

// ============================================================================
// 8. Phase 1 Checker Remediation — Adversarial Hardening Regressions
// ============================================================================

test('adversarial checker remediations: burn/overflow/coercion/DoS/enclave/byte-cap/protected-out', () => {
  const sb = makeSandbox();
  try {
    // A. Negative / Infinity / 1e305 burn & boolean coercion cannot suppress CRITICAL budget alerts
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: { hardBudgetCapUsd: 10 },
      vetoRails: {
        safeGateNonOverridable: 0,
        worktreeOnlyAutopilot: 'false',
        regulatedStageAndPropose: null,
      },
    });
    fs.mkdirSync(path.join(sb.workspace, '.ai-audit'), { recursive: true });
    writeJson(path.join(sb.workspace, '.ai-audit', 'manifest.json'), { integrity: 'PASS' });
    fs.writeFileSync(
      path.join(sb.workspace, '.ai-audit', 'annotations.jsonl'),
      [
        JSON.stringify({ tokens_total: 100000, cost_usd: 12.5, verified: true }),
        JSON.stringify({ tokens_total: -999999, cost_usd: -1000, verified: true }),
        JSON.stringify({ tokens_total: 'Infinity', cost_usd: 'Infinity', verified: true }),
        JSON.stringify({ tokens_total: false, input_tokens: 50000, output_tokens: 25000, verified: true }),
      ].join('\n') + '\n',
      'utf8'
    );
    // Crafted peer with { toString: null, valueOf: null } and 1e305 overflow spend
    writeJson(path.join(sb.workspace, '.rainmaker.json'), {
      activeOutcome: { toString: null, valueOf: null },
      spendUsd: false,
      spentUsd: 1e305,
    });
    writeJson(path.join(sb.workspace, '.pacemaker.json'), {
      cadence: { toString: null },
      stalledTasks: [{ title: { toString: null } }],
    });
    fs.writeFileSync(
      path.join(sb.workspace, '.rainmaker-inbox.jsonl'),
      JSON.stringify({ id: { toString: null }, kind: { toString: null }, summary: { toString: null }, status: 'pending' }) + '\n',
      'utf8'
    );

    const resA = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(resA.alerts.budgetBurn.status, 'critical', 'negative/Infinity/1e305 must never suppress critical burn');
    assert.equal(resA.alerts.budgetBurn.triggered, true);
    assert.ok(resA.roi.estimatedBurnUsd >= 12.5, `expected burn >= 12.5, got ${resA.roi.estimatedBurnUsd}`);
    assert.ok(resA.roi.totalTokens >= 175000, `boolean false must not mask input+output tokens, got ${resA.roi.totalTokens}`);
    const weakenedRails = resA.alerts.enclaveViolations.filter((v) => v.code === 'WEAKENED_VETO_RAIL');
    assert.equal(weakenedRails.length, 3, 'non-boolean vetoRails tampering must alert even in commercial mode');

    // B. Protected --out store targets refused fail-closed
    for (const badTarget of [
      path.join(sb.workspace, '.crew.json'),
      path.join(sb.workspace, '.headhoncho.json'),
      path.join(sb.workspace, '.rainmaker.json'),
      path.join(sb.workspace, '.pacemaker.json'),
      path.join(sb.workspace, '.ai-audit', 'manifest.json'),
      path.join(sb.workspace, 'DECISIONS.md'),
    ]) {
      assert.throws(
        () => rollup.buildExecutiveRollup(sb.workspace, { outPath: badTarget }, sb.env),
        /Refusing to (?:overwrite protected store|write --out inside read-only \.ai-audit)/
      );
    }

    // C. .crew.json regulated compartment fallback when .headhoncho.json is absent + string network flags
    const sbCrew = makeSandbox();
    try {
      writeJson(path.join(sbCrew.workspace, '.crew.json'), {
        compartment: 'cmmc',
        enclaveId: null,
        allowExternalNetwork: 'true',
      });
      const resCrew = rollup.buildExecutiveRollup(sbCrew.workspace, {}, sbCrew.env).bounded;
      assert.equal(resCrew.compartment, 'cmmc');
      const codes = new Set(resCrew.alerts.enclaveViolations.map((v) => v.code));
      assert.ok(codes.has('REGULATED_MISSING_ENCLAVE_ID'), 'must detect missing enclaveId when only .crew.json sets cmmc');
      assert.ok(codes.has('ENCLAVE_EXTERNAL_NETWORK_ACTIVE'), 'must detect string "true" allowExternalNetwork');
    } finally {
      sbCrew.cleanup();
    }

    // D. Cross-enclave bleed (cmmc peer inside hipaa enclave) & .crew.json enclaveId not masking null ledger enclaveId
    const sbCross = makeSandbox();
    try {
      writeJson(path.join(sbCross.workspace, '.headhoncho.json'), {
        shared: true,
        compartment: 'hipaa',
        enclaveId: null,
        vetoRails: {
          safeGateNonOverridable: true,
          worktreeOnlyAutopilot: true,
          regulatedStageAndPropose: true,
        },
      });
      writeJson(path.join(sbCross.workspace, '.crew.json'), {
        compartment: 'hipaa',
        enclaveId: 'hipaa-prod-1',
      });
      writeJson(path.join(sbCross.workspace, '.rainmaker.json'), {
        compartment: 'cmmc',
        activeOutcome: 'cross-enclave bleed',
      });
      const resCross = rollup.buildExecutiveRollup(sbCross.workspace, {}, sbCross.env).bounded;
      const codes = new Set(resCross.alerts.enclaveViolations.map((v) => v.code));
      assert.ok(codes.has('REGULATED_MISSING_ENCLAVE_ID'), '.crew.json enclaveId must not mask missing .headhoncho.json enclaveId');
      assert.ok(codes.has('CROSS_COMPARTMENT_BLEED'), 'cmmc peer inside hipaa enclave must trigger CROSS_COMPARTMENT_BLEED');
    } finally {
      sbCross.cleanup();
    }

    // E. Hard UTF-8 byte cap holds at 512B, 1024B with emojis (zero lone surrogates), and 8192B with giant fields
    const baseReport = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).full;
    const cap512 = rollup.boundPayloadToMaxBytes(baseReport, 512);
    assert.ok(Buffer.byteLength(JSON.stringify(cap512) + '\n', 'utf8') <= 512, 'cap=512 must hold');
    assert.equal(cap512.truncated, true);
    assert.equal(cap512.alerts.enclaveViolationCount, baseReport.alerts.enclaveViolations.length);

    const emojiReport = JSON.parse(JSON.stringify(baseReport));
    emojiReport.brief.done = '😀'.repeat(500);
    const cap1024 = rollup.boundPayloadToMaxBytes(emojiReport, 1024);
    const cap1024Str = JSON.stringify(cap1024) + '\n';
    assert.ok(Buffer.byteLength(cap1024Str, 'utf8') <= 1024, 'cap=1024 with emojis must hold');
    assert.equal(/[\uD800-\uDFFF]/.test(cap1024.brief.done.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), false, 'must not produce lone surrogates');

    const giantFieldReport = JSON.parse(JSON.stringify(baseReport));
    giantFieldReport.persona = 'X'.repeat(12000);
    giantFieldReport.enclaveId = 'Y'.repeat(5000);
    const cap8192 = rollup.boundPayloadToMaxBytes(giantFieldReport, 8192);
    assert.ok(Buffer.byteLength(JSON.stringify(cap8192) + '\n', 'utf8') <= 8192, 'cap=8192 with giant auxiliary fields must hold');
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 9. Tier 1 Regression: 1,200-Row SQLite Newest-First Capture (Zero Silent Drop)
// ============================================================================

test('SQLite STATIC_TABLE_QUERIES order newest rows first and capture newest activity across 1,200+ rows without silent truncation drop', () => {
  // 1. Static contract: every allowlisted table query must explicitly order newest rows first
  for (const [tableName, sql] of Object.entries(rollup.STATIC_TABLE_QUERIES)) {
    assert.match(
      sql,
      new RegExp(`^SELECT \\* FROM ${tableName} ORDER BY rowid DESC LIMIT 500;$`),
      `STATIC_TABLE_QUERIES.${tableName} must order newest rows first`
    );
  }

  // 2. Column-aware static query selector (zero runtime interpolation)
  const tsPlan = rollup.selectStaticTableQuery(
    'runs',
    'CREATE TABLE runs (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, cost_usd REAL)'
  );
  assert.equal(tsPlan.orderColumn, 'created_at');
  assert.equal(tsPlan.sql, 'SELECT * FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 500;');

  const withoutRowidPlan = rollup.selectStaticTableQuery(
    'events',
    'CREATE TABLE events (id TEXT PRIMARY KEY, timestamp TEXT, status TEXT) WITHOUT ROWID'
  );
  assert.equal(withoutRowidPlan.orderColumn, 'timestamp');
  assert.equal(withoutRowidPlan.withoutRowid, true);
  assert.equal(withoutRowidPlan.sql, 'SELECT * FROM events ORDER BY timestamp DESC LIMIT 500;');

  const idOnlyPlan = rollup.selectStaticTableQuery(
    'telemetry',
    'CREATE TABLE telemetry (id INTEGER PRIMARY KEY, tokens_total INTEGER, cost_usd REAL)'
  );
  assert.equal(idOnlyPlan.orderColumn, 'id');
  assert.equal(idOnlyPlan.sql, 'SELECT * FROM telemetry ORDER BY id DESC, rowid DESC LIMIT 500;');

  if (!HAS_SQLITE3) return;

  // 3. Real 1,200-row SQLite DB with timestamps + out-of-order historical backfill
  const sb = makeSandbox('hh-rollup-1200-');
  try {
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: { hardBudgetCapUsd: 500 },
    });

    const dbPath = path.join(sb.crewDir, 'ledger.db');
    const stmts = [
      'BEGIN TRANSACTION;',
      'CREATE TABLE runs (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, vv_points REAL, status TEXT);',
      'CREATE TABLE telemetry (id INTEGER PRIMARY KEY, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, vv_points REAL, status TEXT);',
    ];

    const baseEpochMs = Date.parse('2026-11-01T00:00:00.000Z');
    // Seed 1,200 rows in `runs`:
    // - Rows 1..700 (old): cost=0.01, vv=0, status='completed'
    // - Rows 701..1195 (newest 495 healthy): cost=0.25, vv=2, status='completed'
    // - Rows 1196..1200 (newest 5 failed): cost=1.00, vv=0, status='failed'
    for (let i = 1; i <= 1200; i += 1) {
      const ts = new Date(baseEpochMs + i * 36 * 60 * 1000).toISOString();
      let cost = 0.01;
      let vv = 0;
      let status = 'completed';
      if (i > 700 && i <= 1195) {
        cost = 0.25;
        vv = 2;
      } else if (i > 1195) {
        cost = 1.0;
        vv = 0;
        status = 'failed';
      }
      stmts.push(
        `INSERT INTO runs (id, created_at, model, input_tokens, output_tokens, cost_usd, vv_points, status) VALUES (${i}, '${ts}', 'claude-sonnet-4', 1000, 500, ${cost}, ${vv}, '${status}');`
      );
    }
    // Insert an out-of-order historical backfill row (highest rowid=1201, oldest timestamp)
    // to prove timestamp DESC keeps the genuinely newest 500 records instead of being displaced.
    stmts.push(
      "INSERT INTO runs (id, created_at, model, input_tokens, output_tokens, cost_usd, vv_points, status) VALUES (1201, '2026-01-01T00:00:00.000Z', 'claude-sonnet-4', 100, 100, 999.0, 999, 'completed');"
    );

    // Also seed 1,200 rows in `telemetry` (no timestamp column — relies on id/rowid DESC):
    // - Rows 1..700 (old): cost=0.01, vv=0, status='ok'
    // - Rows 701..1197 (newest 497): cost=0.10, vv=1, status='ok'
    // - Rows 1198..1200 (newest 3): cost=0.50, vv=0, status='error'
    for (let i = 1; i <= 1200; i += 1) {
      let cost = 0.01;
      let vv = 0;
      let status = 'ok';
      if (i > 700 && i <= 1197) {
        cost = 0.1;
        vv = 1;
      } else if (i > 1197) {
        cost = 0.5;
        vv = 0;
        status = 'error';
      }
      stmts.push(
        `INSERT INTO telemetry (id, input_tokens, output_tokens, cost_usd, vv_points, status) VALUES (${i}, 600, 400, ${cost}, ${vv}, '${status}');`
      );
    }
    stmts.push('COMMIT;');
    createTempSqliteDb(dbPath, stmts.join('\n') + '\n');

    const res = rollup.buildExecutiveRollup(sb.workspace, {}, sb.env).bounded;
    assert.equal(res.sources.sqlite.available, true);
    assert.deepEqual(res.sources.sqlite.tables, ['runs', 'telemetry']);
    assert.equal(res.sources.sqlite.rowCount, 1000, '500 newest rows per table across 2 tables');
    assert.equal(res.sources.sqlite.rowLimit, 500);
    assert.equal(res.sources.sqlite.truncated, true, 'must flag truncated=true when row limit window is active');

    // Exact totals prove ONLY newest 500 rows per table were captured (and rows 1196..1200 / 1198..1200 never dropped):
    // runs:      495 * 0.25 + 5 * 1.00 = 128.75 USD, 495 * 2 = 990 VV, 5 failed, 500 * 1500 = 750,000 tok
    // telemetry: 497 * 0.10 + 3 * 0.50 =  51.20 USD, 497 * 1 = 497 VV, 3 failed, 500 * 1000 = 500,000 tok
    assert.equal(res.sources.sqlite.costUsd, 179.95);
    assert.equal(res.sources.sqlite.vvPoints, 1487);
    assert.equal(res.sources.sqlite.failedRuns, 8);
    assert.equal(res.sources.sqlite.totalTokens, 1250000);
    assert.match(res.brief.failed, /SQLite failed: 8/);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 10. Tier 1 Resilience: Locked & Corrupt SQLite WAL Fail-Closed Structured Errors
// ============================================================================

test('locked and corrupt SQLite DB / WAL sidecars fail closed with structured errors while healthy live WAL reads cleanly', async () => {
  if (!HAS_SQLITE3) return;

  const sb = makeSandbox('hh-rollup-sqlite-wal-');
  let lockHolder = null;
  let liveWalWriter = null;
  try {
    writeJson(path.join(sb.workspace, '.headhoncho.json'), {
      shared: true,
      compartment: 'commercial',
      enclaveId: null,
      charter: { hardBudgetCapUsd: 100 },
    });

    // A. Corrupt DB file (non-SQLite garbage bytes) -> SQLITE_CORRUPT fail-closed
    const corruptDb = path.join(sb.root, 'corrupt.db');
    fs.writeFileSync(corruptDb, 'CORRUPT-NON-SQLITE-HEADER-BYTES-000000000000', 'utf8');
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: corruptDb }, sb.env),
      (err) => err && err.code === 'SQLITE_CORRUPT' && err.sqliteError && err.sqliteError.retryable === false
    );
    const cliCorrupt = sb.runCli(['--cwd', sb.workspace, '--db', corruptDb, '--json']);
    assert.equal(cliCorrupt.status, 1);
    const corruptJson = JSON.parse(cliCorrupt.stdout);
    assert.equal(corruptJson.code, 'SQLITE_CORRUPT');
    assert.equal(corruptJson.retryable, false);
    assert.equal(typeof corruptJson.error, 'string');

    // B. Mid-query table page corruption (sqlite_master intact, runs data page corrupted) -> SQLITE_CORRUPT
    const badPageDb = path.join(sb.root, 'bad-page.db');
    createTempSqliteDb(
      badPageDb,
      [
        'CREATE TABLE runs (id INTEGER PRIMARY KEY, cost_usd REAL, vv_points REAL, status TEXT);',
        "INSERT INTO runs VALUES (1, 2.5, 4, 'completed');",
      ].join('\n') + '\n'
    );
    const rawPageBuf = fs.readFileSync(badPageDb);
    for (let i = 4096; i < Math.min(rawPageBuf.length, 4224); i += 1) {
      rawPageBuf[i] = 0xff;
    }
    fs.writeFileSync(badPageDb, rawPageBuf);
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: badPageDb }, sb.env),
      (err) =>
        err &&
        err.code === 'SQLITE_CORRUPT' &&
        err.sqliteError &&
        err.sqliteError.table === 'runs' &&
        err.sqliteError.retryable === false
    );

    // C. Corrupt SQLite WAL sidecar variants -> SQLITE_WAL_CORRUPT fail-closed
    const walBaseDb = path.join(sb.root, 'wal-corrupt.db');
    createTempSqliteDb(
      walBaseDb,
      [
        'PRAGMA journal_mode=WAL;',
        'CREATE TABLE runs (id INTEGER PRIMARY KEY, cost_usd REAL, vv_points REAL, status TEXT);',
        "INSERT INTO runs VALUES (1, 1.5, 2, 'completed');",
      ].join('\n') + '\n'
    );

    // C1: Invalid WAL magic bytes
    fs.writeFileSync(`${walBaseDb}-wal`, Buffer.alloc(4096, 0xde));
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: walBaseDb }, sb.env),
      (err) => err && err.code === 'SQLITE_WAL_CORRUPT' && err.sqliteError && err.sqliteError.retryable === false
    );
    const cliCorruptWal = sb.runCli(['--cwd', sb.workspace, '--db', walBaseDb, '--json']);
    assert.equal(cliCorruptWal.status, 1);
    const corruptWalJson = JSON.parse(cliCorruptWal.stdout);
    assert.equal(corruptWalJson.code, 'SQLITE_WAL_CORRUPT');
    assert.equal(corruptWalJson.retryable, false);

    // C2: Truncated WAL header (< 32 bytes)
    fs.writeFileSync(`${walBaseDb}-wal`, Buffer.alloc(16, 0x37));
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: walBaseDb }, sb.env),
      (err) => err && err.code === 'SQLITE_WAL_CORRUPT'
    );

    // C3: Valid WAL magic/version/pageSize with corrupted header checksum
    const badCksumWal = Buffer.alloc(32, 0);
    badCksumWal.writeUInt32BE(0x377f0682, 0);
    badCksumWal.writeUInt32BE(3007000, 4);
    badCksumWal.writeUInt32BE(4096, 8);
    badCksumWal.writeUInt32BE(0xdeadbeef, 24);
    badCksumWal.writeUInt32BE(0xbadc0ffe, 28);
    fs.writeFileSync(`${walBaseDb}-wal`, badCksumWal);
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: walBaseDb }, sb.env),
      (err) => err && err.code === 'SQLITE_WAL_CORRUPT' && /checksum/i.test(err.message)
    );

    // C4: Symlinked -wal sidecar refused fail-closed
    const walLinkTarget = path.join(sb.root, 'wal-target.bin');
    fs.writeFileSync(walLinkTarget, Buffer.alloc(0));
    fs.unlinkSync(`${walBaseDb}-wal`);
    fs.symlinkSync(walLinkTarget, `${walBaseDb}-wal`);
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: walBaseDb }, sb.env),
      /symlink/i
    );
    fs.unlinkSync(`${walBaseDb}-wal`);

    // D. Locked SQLite WAL database (active exclusive lock held by another sqlite3 process) -> SQLITE_LOCKED
    const lockedDb = path.join(sb.root, 'wal-locked.db');
    createTempSqliteDb(
      lockedDb,
      [
        'PRAGMA journal_mode=WAL;',
        'CREATE TABLE runs (id INTEGER PRIMARY KEY, cost_usd REAL, vv_points REAL, status TEXT);',
        "INSERT INTO runs VALUES (1, 1.0, 2, 'completed');",
      ].join('\n') + '\n'
    );
    lockHolder = spawn('sqlite3', [lockedDb], { stdio: ['pipe', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Timed out acquiring SQLite EXCLUSIVE lock')), 5000);
      lockHolder.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('LOCKED_READY')) {
          clearTimeout(timer);
          resolve();
        }
      });
      lockHolder.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      lockHolder.stdin.write(
        "PRAGMA locking_mode=EXCLUSIVE;\nBEGIN EXCLUSIVE;\nINSERT INTO runs VALUES (2, 3.0, 5, 'completed');\nSELECT 'LOCKED_READY';\n"
      );
    });

    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: lockedDb }, sb.env),
      (err) => err && err.code === 'SQLITE_LOCKED' && err.sqliteError && err.sqliteError.retryable === true
    );
    const cliLocked = sb.runCli(['--cwd', sb.workspace, '--db', lockedDb, '--json']);
    assert.equal(cliLocked.status, 1);
    const lockedJson = JSON.parse(cliLocked.stdout);
    assert.equal(lockedJson.code, 'SQLITE_LOCKED');
    assert.equal(lockedJson.retryable, true);

    lockHolder.kill('SIGKILL');
    lockHolder = null;

    // E. Healthy live uncheckpointed WAL DB (valid header, checksum, aligned frames, shared read) -> succeeds cleanly
    const healthyWalDb = path.join(sb.root, 'wal-healthy.db');
    createTempSqliteDb(
      healthyWalDb,
      [
        'PRAGMA journal_mode=WAL;',
        'CREATE TABLE runs (id INTEGER PRIMARY KEY, cost_usd REAL, vv_points REAL, status TEXT);',
        "INSERT INTO runs VALUES (1, 2.0, 3, 'completed');",
      ].join('\n') + '\n'
    );
    liveWalWriter = spawn('sqlite3', [healthyWalDb], { stdio: ['pipe', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Timed out writing live WAL frame')), 5000);
      liveWalWriter.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('WAL_FRAME_COMMITTED')) {
          clearTimeout(timer);
          resolve();
        }
      });
      liveWalWriter.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      liveWalWriter.stdin.write(
        "PRAGMA wal_autocheckpoint=0;\nINSERT INTO runs VALUES (2, 4.5, 7, 'completed');\nSELECT 'WAL_FRAME_COMMITTED';\n"
      );
    });

    assert.ok(fs.existsSync(`${healthyWalDb}-wal`) && fs.statSync(`${healthyWalDb}-wal`).size >= 32);
    const walRes = rollup.buildExecutiveRollup(sb.workspace, { dbPath: healthyWalDb }, sb.env).bounded;
    assert.equal(walRes.sources.sqlite.available, true);
    assert.equal(walRes.sources.sqlite.rowCount, 2);
    assert.equal(walRes.sources.sqlite.costUsd, 6.5);
    assert.equal(walRes.sources.sqlite.vvPoints, 10);

    // E2: Truncated/unaligned trailing WAL frame (valid 32-byte header + 100 garbage bytes) -> SQLITE_WAL_CORRUPT
    const validWalHeader = fs.readFileSync(`${healthyWalDb}-wal`).subarray(0, 32);
    liveWalWriter.kill('SIGKILL');
    liveWalWriter = null;
    fs.writeFileSync(`${healthyWalDb}-wal`, Buffer.concat([validWalHeader, Buffer.alloc(100, 0xaa)]));
    assert.throws(
      () => rollup.buildExecutiveRollup(sb.workspace, { dbPath: healthyWalDb }, sb.env),
      (err) => err && err.code === 'SQLITE_WAL_CORRUPT' && /unaligned|truncated/i.test(err.message)
    );
  } finally {
    if (lockHolder) {
      try {
        lockHolder.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
    if (liveWalWriter) {
      try {
        liveWalWriter.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
    sb.cleanup();
  }
});

