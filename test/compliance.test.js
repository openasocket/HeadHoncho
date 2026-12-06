'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const dns = require('node:dns');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const COMPLIANCE_SCRIPT = path.join(REPO_ROOT, 'engine', 'compliance.js');

const compliance = require('../engine/compliance');
const { findSensitiveMatch } = require('../hooks/ledger');
const { resolveMemoryPaths } = require('../hooks/memory');

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function makeSandbox(prefix = 'hh-compliance-test-') {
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

  function runCli(args = [], envOverrides = {}, nodeArgs = []) {
    return spawnSync(process.execPath, [...nodeArgs, COMPLIANCE_SCRIPT, ...args], {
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
    crewDir,
    home,
    stateDir,
    env,
    runCli,
    cleanup,
  };
}

function seedCompliantWorkspace(
  workspace,
  {
    compartment = 'commercial',
    enclaveId = null,
    vibesIntegrity = 'PASS',
    ledgerOverrides = {},
    crewOverrides = {},
  } = {}
) {
  const baseLedger = {
    shared: true,
    persona: 'mike',
    mode: 'chief-of-staff',
    posture: 'hands-on',
    teamSlug: 'core-team',
    enclaveId,
    compartment,
    charter: {
      mission: 'Ship verified high-leverage outcomes with zero security regressions',
      guardrails: [
        'Preserve SafeGateNonOverridable across all squads',
        'Enforce Worktree-Only Autopilot (INV-LLM-06)',
      ],
      hardBudgetCapUsd: 75,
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
    vvAccepted: [
      {
        taskId: 'TASK-201',
        timestampIso: '2026-12-05T12:00:00.000Z',
        vvPoints: 10,
        acceptedBy: 'acting-ceo',
        proof: 'All unit, security, and live-glass gates passed',
        verified: true,
      },
    ],
    briefSnapshots: [],
  };

  const mergedLedger = {
    ...baseLedger,
    ...ledgerOverrides,
    charter: {
      ...baseLedger.charter,
      ...(ledgerOverrides.charter || {}),
    },
    vetoRails:
      ledgerOverrides.vetoRails === null || typeof ledgerOverrides.vetoRails === 'string'
        ? ledgerOverrides.vetoRails
        : {
            ...baseLedger.vetoRails,
            ...(ledgerOverrides.vetoRails || {}),
          },
  };

  writeJson(path.join(workspace, '.headhoncho.json'), mergedLedger);
  writeJson(path.join(workspace, '.crew.json'), {
    escalationThreshold: 'strategic',
    missionBudgetCapUsd: 75,
    compartment,
    enclaveId,
    teamSlug: 'core-team',
    ...crewOverrides,
  });

  fs.writeFileSync(
    path.join(workspace, 'DECISIONS.md'),
    '2026-12-05 | headhoncho | Enable offline compliance rubrics | Deterministic Charter auditing | revert: git revert HEAD\n',
    'utf8'
  );

  const auditDir = path.join(workspace, '.ai-audit');
  fs.mkdirSync(auditDir, { recursive: true });
  writeJson(path.join(auditDir, 'manifest.json'), { integrity: vibesIntegrity });
  fs.writeFileSync(
    path.join(auditDir, 'annotations.jsonl'),
    JSON.stringify({ tokens_total: 12000, cost_usd: 0.42, verified: vibesIntegrity === 'PASS' }) + '\n',
    'utf8'
  );
}

function buildSyntheticRubricsPayload() {
  return {
    frameworks: {
      'nist-ai-rmf': {
        version: '1.0',
        functions: {
          GOVERN: [
            {
              id: 'GOVERN-1.1',
              title: 'Legal and regulatory compartment boundary',
              severity: 'critical',
              checkKey: 'enclave.compartmentConfig',
              requiredIn: 'all',
            },
            {
              id: 'GOVERN-1.2',
              title: 'Non-overridable SafeGate veto rail',
              severity: 'critical',
              checkKey: 'vetoRails.safeGateNonOverridable',
              requiredIn: 'all',
            },
            {
              id: 'GOVERN-1.4',
              title: 'Reversible governance decision logging',
              severity: 'medium',
              checkKey: 'decisions.logFormat',
              requiredIn: 'all',
            },
          ],
          MAP: [
            {
              id: 'MAP-2.3',
              title: 'Worktree-Only Autopilot boundary (INV-LLM-06)',
              severity: 'critical',
              checkKey: 'vetoRails.worktreeOnlyAutopilot',
              requiredIn: 'all',
            },
          ],
          MEASURE: [
            {
              id: 'MEASURE-2.5',
              title: 'VIBES .ai-audit provenance integrity',
              severity: 'high',
              checkKey: 'vibes.integrity',
              requiredIn: 'all',
            },
          ],
          MANAGE: [
            {
              id: 'MANAGE-2.4',
              title: 'Regulated Stage & Propose lock (INV-DC-10)',
              severity: 'critical',
              checkKey: 'vetoRails.regulatedStageAndPropose',
              requiredIn: 'regulated',
            },
          ],
        },
      },
      soc2: {
        version: '2017-2022',
        criteria: [
          {
            id: 'CC1.1',
            domain: 'CC1',
            title: 'Control environment and Charter guardrails',
            severity: 'medium',
            checkKey: 'charter.missionAndGuardrails',
            requiredIn: 'all',
          },
          {
            id: 'CC3.2',
            domain: 'CC3',
            title: 'Risk thresholds and hard budget cap',
            severity: 'high',
            checkKey: 'charter.hardBudgetCap',
            requiredIn: 'all',
          },
          {
            id: 'CC5.2',
            domain: 'CC5',
            title: 'Automated non-overridable safety controls',
            severity: 'critical',
            checkKey: 'vetoRails.safeGateNonOverridable',
            requiredIn: 'all',
          },
          {
            id: 'CC6.1',
            domain: 'CC6',
            title: 'Logical enclave and compartment wall isolation',
            severity: 'critical',
            checkKey: 'enclave.isolation',
            requiredIn: 'all',
          },
          {
            id: 'CC7.2',
            domain: 'CC7',
            title: 'Audit trail and VIBES .ai-audit monitoring',
            severity: 'high',
            checkKey: 'vibes.integrity',
            requiredIn: 'all',
          },
          {
            id: 'CC9.2',
            domain: 'CC9',
            title: 'Irreversible action confirmation gate',
            severity: 'high',
            checkKey: 'vetoRails.blockUnconfirmedIrreversible',
            requiredIn: 'all',
          },
        ],
      },
      'iso-42001': {
        version: '2023',
        clauses: [
          {
            id: '4.1',
            domain: 'Clause-4',
            title: 'Organizational context and Charter scope',
            severity: 'medium',
            checkKey: 'charter.missionAndGuardrails',
            requiredIn: 'all',
          },
          {
            id: '6.1',
            domain: 'Clause-6',
            title: 'AI risk treatment and non-overridable rails',
            severity: 'critical',
            checkKey: 'vetoRails.safeGateNonOverridable',
            requiredIn: 'all',
          },
          {
            id: '8.1',
            domain: 'Clause-8',
            title: 'Operational worktree-only autopilot (INV-LLM-06)',
            severity: 'critical',
            checkKey: 'vetoRails.worktreeOnlyAutopilot',
            requiredIn: 'all',
          },
          {
            id: '9.1',
            domain: 'Clause-9',
            title: 'Monitoring and VIBES provenance verification',
            severity: 'high',
            checkKey: 'vibes.integrity',
            requiredIn: 'all',
          },
        ],
        annexA: [
          {
            id: 'A.2.2',
            title: 'AI policy alignment and enclave boundary',
            severity: 'critical',
            checkKey: 'enclave.isolation',
            requiredIn: 'all',
          },
          {
            id: 'A.6.2',
            title: 'Regulated lifecycle Stage & Propose (INV-DC-10)',
            severity: 'critical',
            checkKey: 'vetoRails.regulatedStageAndPropose',
            requiredIn: 'regulated',
          },
          {
            id: 'A.9.3',
            title: 'Human oversight for irreversible actions',
            severity: 'high',
            checkKey: 'charter.alwaysConfirmActions',
            requiredIn: 'all',
          },
        ],
      },
    },
  };
}

function writeSingleFileRubricsBundle(
  crewDir,
  {
    payload = buildSyntheticRubricsPayload(),
    version = '2026.12.05',
    file = '2026.12.05/rubrics.json',
    sha256Override = null,
    writeBundleFile = true,
  } = {}
) {
  const datasetDir = path.join(crewDir, 'datasets', 'compliance-rubrics');
  fs.mkdirSync(datasetDir, { recursive: true });
  const rawBundle = JSON.stringify(payload, null, 2) + '\n';
  let bundlePath = null;
  if (writeBundleFile && !file.includes('..') && !path.isAbsolute(file)) {
    bundlePath = path.join(datasetDir, file);
    fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
    fs.writeFileSync(bundlePath, rawBundle, 'utf8');
  }
  const sha256 = sha256Override !== null ? sha256Override : sha256Hex(rawBundle);
  writeJson(path.join(datasetDir, 'current.json'), {
    version,
    file,
    sha256,
  });
  return { datasetDir, bundlePath, rawBundle, sha256 };
}

function writeMultiFileRubricsBundle(crewDir, { version = '2026.12.05' } = {}) {
  const datasetDir = path.join(crewDir, 'datasets', 'compliance-rubrics');
  const versionDir = path.join(datasetDir, version);
  fs.mkdirSync(versionDir, { recursive: true });
  const payload = buildSyntheticRubricsPayload().frameworks;

  const files = [];
  for (const [fwId, fwNode] of Object.entries(payload)) {
    const relName = `${fwId}.json`;
    const raw = JSON.stringify(fwNode, null, 2) + '\n';
    fs.writeFileSync(path.join(versionDir, relName), raw, 'utf8');
    files.push({
      framework: fwId,
      path: `${version}/${relName}`,
      sha256: sha256Hex(raw),
    });
  }
  writeJson(path.join(datasetDir, 'current.json'), { version, files });
  return { datasetDir, versionDir, files };
}

// ============================================================================
// 1. Valid Synthetic SHA-256-Verified Bundle & Compliant Workspace PASS
// ============================================================================

test('valid SHA-256-verified compliance-rubrics bundle (single & multi-file) loads cleanly and scores PASS on compliant Charter/Enclave workspace', () => {
  const sb = makeSandbox('hh-comp-valid-');
  try {
    seedCompliantWorkspace(sb.workspace, { compartment: 'commercial', enclaveId: null });
    const { sha256 } = writeSingleFileRubricsBundle(sb.crewDir);

    const ds = compliance.loadComplianceRubricsDataset(sb.env);
    assert.equal(ds.available, true);
    assert.equal(ds.datasetStatus, 'verified');
    assert.equal(ds.source, 'local-dataset');
    assert.equal(ds.version, '2026.12.05');
    assert.equal(ds.sha256, sha256);
    assert.equal(ds.controlCount, 19);
    assert.equal(ds.frameworks['nist-ai-rmf'].controls.length, 6);
    assert.equal(ds.frameworks.soc2.controls.length, 6);
    assert.equal(ds.frameworks['iso-42001'].controls.length, 7);

    const res1 = compliance.runComplianceAudit(
      sb.workspace,
      { nowIso: '2026-12-05T18:00:00.000Z' },
      sb.env
    );
    const res2 = compliance.runComplianceAudit(
      sb.workspace,
      { nowIso: '2026-12-05T18:10:00.000Z' },
      sb.env
    );

    assert.equal(res1.bounded.verdict, 'PASS');
    assert.equal(res1.bounded.summary.fail, 0);
    assert.equal(res1.bounded.summary.warn, 0);
    assert.ok(res1.bounded.summary.pass >= 17);
    assert.equal(res1.bounded.dataset.datasetStatus, 'verified');
    assert.equal(res1.bounded.digestHash, res2.bounded.digestHash, 'digestHash must be deterministic across timestamps');
    assert.equal(res1.bounded.summary.byFramework['nist-ai-rmf'].verdict, 'PASS');
    assert.equal(res1.bounded.summary.byFramework.soc2.verdict, 'PASS');
    assert.equal(res1.bounded.summary.byFramework['iso-42001'].verdict, 'PASS');

    // Framework-filtered CLI check
    const cli = sb.runCli(['--cwd', sb.workspace, '--framework', 'soc2', '--json', '--strict']);
    assert.equal(cli.status, 0, cli.stderr);
    assert.ok(Buffer.byteLength(cli.stdout, 'utf8') <= 8192);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.verdict, 'PASS');
    assert.equal(parsed.frameworkFilter, 'soc2');
    assert.deepEqual(Object.keys(parsed.summary.byFramework), ['soc2']);

    // Multi-file manifest + compliant regulated enclave workspace (--enclave)
    const sbReg = makeSandbox('hh-comp-valid-reg-');
    try {
      seedCompliantWorkspace(sbReg.workspace, {
        compartment: 'cmmc',
        enclaveId: 'cmmc-enclave-1',
      });
      writeMultiFileRubricsBundle(sbReg.crewDir);

      const regRes = compliance.runComplianceAudit(
        sbReg.workspace,
        { enclave: true },
        sbReg.env
      );
      assert.equal(regRes.bounded.verdict, 'PASS');
      assert.equal(regRes.bounded.enclaveMode, true);
      assert.equal(regRes.bounded.dataset.datasetStatus, 'verified');
      assert.equal(regRes.bounded.dataset.filesVerified.length, 3);
      assert.equal(regRes.bounded.summary.fail, 0);
      assert.equal(regRes.bounded.summary.warn, 0);
      // Regulated Stage & Propose controls must actively PASS (not NA) in regulated enclave
      const manage24 = regRes.full.controls.find((c) => c.id === 'MANAGE-2.4');
      const annexA62 = regRes.full.controls.find((c) => c.id === 'A.6.2');
      assert.equal(manage24 && manage24.verdict, 'PASS');
      assert.equal(annexA62 && annexA62.verdict, 'PASS');
    } finally {
      sbReg.cleanup();
    }
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 2. Tampered Bundle (SHA-256 Mismatch) Fails Closed — NEVER Falls Back to PASS
// ============================================================================

test('tampered compliance-rubrics bundle (SHA-256 mismatch) fails closed and never falls back to PASS', () => {
  const sb = makeSandbox('hh-comp-tamper-');
  try {
    seedCompliantWorkspace(sb.workspace);
    const { bundlePath } = writeSingleFileRubricsBundle(sb.crewDir);

    // Tamper with a single byte after current.json was written
    const original = fs.readFileSync(bundlePath, 'utf8');
    fs.writeFileSync(bundlePath, original.replace('SafeGate veto rail', 'SafeGate veto fail'), 'utf8');

    assert.throws(
      () => compliance.loadComplianceRubricsDataset(sb.env),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /SHA-256 mismatch/i.test(err.message)
    );

    assert.throws(
      () => compliance.runComplianceAudit(sb.workspace, {}, sb.env),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /SHA-256 mismatch/i.test(err.message)
    );

    const cli = sb.runCli(['--cwd', sb.workspace, '--json']);
    assert.equal(cli.status, 1, 'CLI must exit 1 on SHA-256 integrity failure');
    const out = JSON.parse(cli.stdout);
    assert.equal(out.code, 'DATASET_INTEGRITY_ERROR');
    assert.match(out.error, /SHA-256 mismatch/i);
    assert.notEqual(out.verdict, 'PASS');

    // Also test invalid non-64-hex sha256 digest in current.json
    writeSingleFileRubricsBundle(sb.crewDir, { sha256Override: 'not-a-valid-sha256' });
    assert.throws(
      () => compliance.loadComplianceRubricsDataset(sb.env),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR'
    );
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 3. Symlink & Path Traversal Rejection (Fail-Closed)
// ============================================================================

test('symlinked datasets dir, current.json, rubric file, and .. path traversal in current.json are rejected fail-closed', () => {
  // A. Symlinked datasets/ directory
  {
    const sb = makeSandbox('hh-comp-sym-ds-');
    try {
      seedCompliantWorkspace(sb.workspace);
      const externalDatasets = path.join(sb.root, 'external-datasets');
      fs.mkdirSync(externalDatasets, { recursive: true });
      fs.symlinkSync(externalDatasets, path.join(sb.crewDir, 'datasets'));

      assert.throws(
        () => compliance.loadComplianceRubricsDataset(sb.env),
        (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /symlink/i.test(err.message)
      );
      const cli = sb.runCli(['--cwd', sb.workspace, '--json']);
      assert.equal(cli.status, 1);
      assert.equal(JSON.parse(cli.stdout).code, 'DATASET_INTEGRITY_ERROR');
    } finally {
      sb.cleanup();
    }
  }

  // B. Symlinked current.json
  {
    const sb = makeSandbox('hh-comp-sym-cur-');
    try {
      seedCompliantWorkspace(sb.workspace);
      const { datasetDir } = writeSingleFileRubricsBundle(sb.crewDir);
      const outsideCurrent = path.join(sb.root, 'outside-current.json');
      fs.renameSync(path.join(datasetDir, 'current.json'), outsideCurrent);
      fs.symlinkSync(outsideCurrent, path.join(datasetDir, 'current.json'));

      assert.throws(
        () => compliance.loadComplianceRubricsDataset(sb.env),
        (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /symlink/i.test(err.message)
      );
    } finally {
      sb.cleanup();
    }
  }

  // C. Symlinked rubric JSON bundle file
  {
    const sb = makeSandbox('hh-comp-sym-rubric-');
    try {
      seedCompliantWorkspace(sb.workspace);
      const { bundlePath } = writeSingleFileRubricsBundle(sb.crewDir);
      const outsideRubric = path.join(sb.root, 'outside-rubrics.json');
      fs.renameSync(bundlePath, outsideRubric);
      fs.symlinkSync(outsideRubric, bundlePath);

      assert.throws(
        () => compliance.loadComplianceRubricsDataset(sb.env),
        (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /symlink/i.test(err.message)
      );
    } finally {
      sb.cleanup();
    }
  }

  // D. Path traversal (`..`) and absolute path in current.json bundle pointer
  {
    const sb = makeSandbox('hh-comp-traversal-');
    try {
      seedCompliantWorkspace(sb.workspace);
      const escapeTarget = path.join(sb.crewDir, 'datasets', 'escape.json');
      const rawEscape = JSON.stringify(buildSyntheticRubricsPayload()) + '\n';
      fs.mkdirSync(path.dirname(escapeTarget), { recursive: true });
      fs.writeFileSync(escapeTarget, rawEscape, 'utf8');
      const escapeSha = sha256Hex(rawEscape);

      for (const badFile of ['../escape.json', '2026.12.05/../../escape.json', escapeTarget]) {
        writeSingleFileRubricsBundle(sb.crewDir, {
          file: badFile,
          sha256Override: escapeSha,
          writeBundleFile: false,
        });
        assert.throws(
          () => compliance.loadComplianceRubricsDataset(sb.env),
          (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /unsafe bundle path/i.test(err.message),
          `Expected traversal path "${badFile}" to fail closed`
        );
      }

      // Unsafe version pointer with `..`
      const datasetDir = path.join(sb.crewDir, 'datasets', 'compliance-rubrics');
      writeJson(path.join(datasetDir, 'current.json'), {
        version: '../evil',
        file: 'rubrics.json',
        sha256: escapeSha,
      });
      assert.throws(
        () => compliance.loadComplianceRubricsDataset(sb.env),
        (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /version pointer/i.test(err.message)
      );
    } finally {
      sb.cleanup();
    }
  }
});

// ============================================================================
// 4. Missing Dataset Graceful Fallback (`fallback-minimal`) & `--use-crew-cli`
// ============================================================================

test('missing compliance-rubrics dataset degrades gracefully to fallback-minimal with sync guidance and deterministic structural scoring', () => {
  const sb = makeSandbox('hh-comp-fallback-');
  try {
    seedCompliantWorkspace(sb.workspace);

    // Compact fallback checklist invariants (<= 30 controls, < 4 KiB)
    assert.ok(compliance.getFallbackRubricsByteSize() < 4096, 'fallback checklist must be < 4 KiB');

    const ds = compliance.loadComplianceRubricsDataset(sb.env);
    assert.equal(ds.available, false);
    assert.equal(ds.datasetStatus, 'fallback-minimal');
    assert.equal(ds.source, 'fallback-minimal');
    assert.match(ds.hint, /crew datasets sync --dataset compliance-rubrics/i);
    assert.ok(ds.controlCount > 0 && ds.controlCount <= 30);

    const res = compliance.runComplianceAudit(sb.workspace, {}, sb.env);
    assert.equal(res.bounded.dataset.datasetStatus, 'fallback-minimal');
    assert.equal(res.bounded.dataset.hint, compliance.SYNC_HINT);
    assert.equal(res.bounded.verdict, 'PASS');
    assert.equal(res.bounded.summary.fail, 0);

    // CLI output works with exit 0 and <= 8192 bytes
    const cli = sb.runCli(['--cwd', sb.workspace, '--json']);
    assert.equal(cli.status, 0, cli.stderr);
    assert.ok(Buffer.byteLength(cli.stdout, 'utf8') <= 8192);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.dataset.datasetStatus, 'fallback-minimal');
    assert.equal(parsed.verdict, 'PASS');

    // Opt-in --use-crew-cli bridge uses shell: false, --enclave, and scrubbed env
    let capturedCall = null;
    const cliDs = compliance.loadComplianceRubricsDataset(
      {
        ...sb.env,
        NODE_OPTIONS: '--require /tmp/evil.js',
        LD_PRELOAD: '/tmp/evil.so',
        DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
        SECRET_API_KEY: 'should-not-pass',
      },
      {
        useCrewCli: true,
        spawnFn(bin, args, opts) {
          capturedCall = { bin, args, opts };
          return {
            status: 0,
            stdout: JSON.stringify({
              version: '2026.12.cli',
              data: buildSyntheticRubricsPayload(),
            }),
            stderr: '',
          };
        },
      }
    );
    assert.ok(capturedCall, 'mock spawnFn should have been invoked');
    assert.equal(capturedCall.opts.shell, false);
    assert.deepEqual(capturedCall.args, ['datasets', 'query', 'compliance-rubrics', '--json', '--enclave']);
    assert.equal(capturedCall.opts.env.NODE_OPTIONS, undefined);
    assert.equal(capturedCall.opts.env.LD_PRELOAD, undefined);
    assert.equal(capturedCall.opts.env.DYLD_INSERT_LIBRARIES, undefined);
    assert.equal(capturedCall.opts.env.SECRET_API_KEY, undefined);
    assert.equal(capturedCall.opts.env.CREW_CONFIG_DIR, sb.crewDir);
    assert.equal(cliDs.datasetStatus, 'crew-cli');
    assert.equal(cliDs.available, true);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// 5. Weakened Charter / Enclave Fixtures Produce Explicit FAIL Findings
// ============================================================================

test('weakened Charter/Enclave fixtures (missing cmmc enclaveId, .ai-audit integrity failure, weakened vetoRails, commercial bleed) produce explicit FAIL findings across NIST/SOC2/ISO', () => {
  // A. cmmc compartment missing enclaveId
  {
    const sb = makeSandbox('hh-comp-weak-cmmc-');
    try {
      seedCompliantWorkspace(sb.workspace, { compartment: 'cmmc', enclaveId: null });
      writeSingleFileRubricsBundle(sb.crewDir);

      const res = compliance.runComplianceAudit(sb.workspace, { enclave: true }, sb.env);
      assert.equal(res.bounded.verdict, 'FAIL');
      const failIds = new Set(
        res.full.controls.filter((c) => c.verdict === 'FAIL').map((c) => `${c.framework}:${c.id}`)
      );
      assert.ok(failIds.has('nist-ai-rmf:GOVERN-1.1'), 'expected NIST GOVERN-1.1 FAIL');
      assert.ok(failIds.has('nist-ai-rmf:MANAGE-2.4'), 'expected NIST MANAGE-2.4 FAIL');
      assert.ok(failIds.has('soc2:CC6.1'), 'expected SOC 2 CC6.1 FAIL');
      assert.ok(failIds.has('iso-42001:A.2.2'), 'expected ISO 42001 A.2.2 FAIL');
      assert.ok(failIds.has('iso-42001:A.6.2'), 'expected ISO 42001 A.6.2 FAIL');

      const strictCli = sb.runCli(['--cwd', sb.workspace, '--enclave', '--json', '--strict']);
      assert.equal(strictCli.status, 1, '--strict must exit 1 on FAIL verdict');
      assert.equal(JSON.parse(strictCli.stdout).verdict, 'FAIL');
    } finally {
      sb.cleanup();
    }
  }

  // B. .ai-audit/ VIBES integrity failure
  {
    const sb = makeSandbox('hh-comp-weak-vibes-');
    try {
      seedCompliantWorkspace(sb.workspace, { vibesIntegrity: 'FAIL' });
      writeSingleFileRubricsBundle(sb.crewDir);

      const res = compliance.runComplianceAudit(sb.workspace, {}, sb.env);
      assert.equal(res.bounded.verdict, 'FAIL');
      assert.equal(res.bounded.workspace.vibesIntegrityOk, false);
      const failIds = new Set(
        res.full.controls.filter((c) => c.verdict === 'FAIL').map((c) => `${c.framework}:${c.id}`)
      );
      assert.ok(failIds.has('nist-ai-rmf:MEASURE-2.5'), 'expected NIST MEASURE-2.5 FAIL');
      assert.ok(failIds.has('soc2:CC7.2'), 'expected SOC 2 CC7.2 FAIL');
      assert.ok(failIds.has('iso-42001:9.1'), 'expected ISO 42001 9.1 FAIL');
    } finally {
      sb.cleanup();
    }
  }

  // C. Weakened vetoRails + negative budget cap + commercial regulated marking bleed in $CREW_CONFIG_DIR
  {
    const sb = makeSandbox('hh-comp-weak-rails-');
    try {
      seedCompliantWorkspace(sb.workspace, {
        ledgerOverrides: {
          charter: { hardBudgetCapUsd: -5, alwaysConfirmActions: [] },
          vetoRails: {
            safeGateNonOverridable: false,
            worktreeOnlyAutopilot: false,
            regulatedStageAndPropose: false,
          },
        },
      });
      writeSingleFileRubricsBundle(sb.crewDir);

      const memPaths = resolveMemoryPaths({
        root: sb.workspace,
        env: sb.env,
        compartment: 'commercial',
        enclaveId: null,
      });
      fs.mkdirSync(path.dirname(memPaths.insightsFile), { recursive: true });
      fs.writeFileSync(
        memPaths.insightsFile,
        JSON.stringify({ id: 'ins-bleed', summary: 'Contains CUI//SP-CTI restricted defense artifact' }) + '\n',
        'utf8'
      );

      const res = compliance.runComplianceAudit(sb.workspace, {}, sb.env);
      assert.equal(res.bounded.verdict, 'FAIL');
      assert.equal(res.bounded.summary.byFramework['nist-ai-rmf'].verdict, 'FAIL');
      assert.equal(res.bounded.summary.byFramework.soc2.verdict, 'FAIL');
      assert.equal(res.bounded.summary.byFramework['iso-42001'].verdict, 'FAIL');
      assert.ok(res.bounded.remediations.length >= 3);
    } finally {
      sb.cleanup();
    }
  }
});

// ============================================================================
// 6. <= 8192B Stdout Cap, Atomic `--out` (Refusing Symlinks), Scrubbing & Zero Network
// ============================================================================

test('oversized rubric bundle stays <= 8192 UTF-8 bytes on stdout, --out writes atomically and refuses symlinks, and zero network sockets open under --enclave', () => {
  const sb = makeSandbox('hh-comp-cap-net-');
  try {
    // Seed a failing workspace with secrets embedded in DECISIONS.md to verify scrubbing too
    const secretToken = 'ghp_' + '1234567890abcdefghij1234567890abcd';
    seedCompliantWorkspace(sb.workspace, {
      compartment: 'cmmc',
      enclaveId: null,
      vibesIntegrity: 'FAIL',
      ledgerOverrides: {
        charter: {
          mission: `Guard ${secretToken} and https://exfil.example.com/leak`,
          hardBudgetCapUsd: 0,
        },
        vetoRails: {
          safeGateNonOverridable: false,
          worktreeOnlyAutopilot: false,
          regulatedStageAndPropose: false,
        },
      },
    });

    // Generate an oversized verified rubric bundle (150 controls across all 3 frameworks)
    const bigFrameworks = { 'nist-ai-rmf': [], soc2: [], 'iso-42001': [] };
    const checkKeys = [
      'enclave.compartmentConfig',
      'enclave.isolation',
      'vetoRails.safeGateNonOverridable',
      'vetoRails.worktreeOnlyAutopilot',
      'vibes.integrity',
      'charter.hardBudgetCap',
    ];
    for (let i = 0; i < 50; i += 1) {
      const ck = checkKeys[i % checkKeys.length];
      bigFrameworks['nist-ai-rmf'].push({
        id: `GOVERN-BIG-${String(i + 1).padStart(3, '0')}`,
        domain: 'GOVERN',
        title: `Extended NIST AI RMF governance control ${i + 1} with comprehensive verification detail and audit obligations`,
        severity: i % 2 === 0 ? 'critical' : 'high',
        checkKey: ck,
        remediation: `Execute remediation plan #${i + 1} across Charter rails, enclave boundary, and VIBES audit trail.`,
      });
      bigFrameworks.soc2.push({
        id: `CC-BIG-${String(i + 1).padStart(3, '0')}`,
        domain: 'CC6',
        title: `Extended SOC 2 Trust Services Criteria control ${i + 1} with detailed boundary and monitoring requirements`,
        severity: 'high',
        checkKey: ck,
        remediation: `Remediate SOC 2 criteria #${i + 1} before production promotion.`,
      });
      bigFrameworks['iso-42001'].push({
        id: `A.BIG.${i + 1}`,
        domain: 'Annex-A',
        title: `Extended ISO/IEC 42001 AI management system control ${i + 1} requiring verifiable human oversight and logging`,
        severity: 'high',
        checkKey: ck,
        remediation: `Restore ISO/IEC 42001 annex compliance for control #${i + 1}.`,
      });
    }
    writeSingleFileRubricsBundle(sb.crewDir, { payload: { frameworks: bigFrameworks } });

    const outPath = path.join(sb.root, 'full-compliance-matrix.json');
    const cli = sb.runCli(['--cwd', sb.workspace, '--enclave', '--json', '--out', outPath]);
    assert.equal(cli.status, 0, cli.stderr);
    const stdoutBytes = Buffer.byteLength(cli.stdout, 'utf8');
    assert.ok(stdoutBytes <= 8192, `stdout must be <= 8192 UTF-8 bytes, got ${stdoutBytes}`);
    const bounded = JSON.parse(cli.stdout);
    assert.equal(bounded.truncated, true);
    assert.equal(bounded.summary.total, 150);
    assert.equal(bounded.findingCount, 150);
    assert.equal(bounded.exportedFile, 'full-compliance-matrix.json');

    // Full --out matrix is written atomically and contains all 150 controls untruncated
    const fullRaw = fs.readFileSync(outPath, 'utf8');
    const fullParsed = JSON.parse(fullRaw);
    assert.equal(fullParsed.truncated, false);
    assert.equal(fullParsed.controls.length, 150);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(outPath).mode & 0o777, 0o600);
    }

    // Zero sensitive text or raw secret leaked in stdout or --out file
    assert.equal(findSensitiveMatch(cli.stdout), null);
    assert.equal(findSensitiveMatch(fullRaw), null);
    assert.equal(cli.stdout.includes(secretToken), false);
    assert.equal(fullRaw.includes(secretToken), false);

    // 512-byte minimum cap and multibyte emoji truncation safety
    const cap512 = compliance.boundCompliancePayload(bounded, 512);
    assert.ok(Buffer.byteLength(JSON.stringify(cap512) + '\n', 'utf8') <= 512);
    assert.equal(cap512.truncated, true);

    const emojiCandidate = JSON.parse(JSON.stringify(bounded));
    emojiCandidate.findings = [
      {
        framework: 'soc2',
        id: 'CC6.1',
        domain: 'CC6',
        title: '🔒'.repeat(400),
        severity: 'critical',
        verdict: 'FAIL',
        checkKey: 'enclave.isolation',
        evidence: '🚨'.repeat(400),
        remediation: '🛡️'.repeat(400),
      },
    ];
    const cap1024 = compliance.boundCompliancePayload(emojiCandidate, 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(cap1024) + '\n', 'utf8') <= 1024);
    const strippedPairs = JSON.stringify(cap1024).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
    assert.equal(/[\uD800-\uDFFF]/.test(strippedPairs), false, 'must not leave lone UTF-16 surrogates');

    // --write-local exports into .local/headhoncho-compliance-<hash>.json
    const localCli = sb.runCli(['--cwd', sb.workspace, '--enclave', '--json', '--write-local']);
    assert.equal(localCli.status, 0, localCli.stderr);
    const localParsed = JSON.parse(localCli.stdout);
    assert.match(localParsed.exportedFile, /^\.local\/headhoncho-compliance-[0-9a-f]{16}\.json$/);
    assert.equal(fs.existsSync(path.join(sb.workspace, localParsed.exportedFile)), true);

    // --out refuses symlink target without mutating victim file
    const victimFile = path.join(sb.root, 'victim.txt');
    fs.writeFileSync(victimFile, 'DO-NOT-CLOBBER\n', 'utf8');
    const symlinkOut = path.join(sb.root, 'symlink-out.json');
    fs.symlinkSync(victimFile, symlinkOut);
    assert.throws(
      () => compliance.runComplianceAudit(sb.workspace, { outPath: symlinkOut }, sb.env),
      /symlink/i
    );
    const symCli = sb.runCli(['--cwd', sb.workspace, '--json', '--out', symlinkOut]);
    assert.equal(symCli.status, 1);
    assert.equal(fs.readFileSync(victimFile, 'utf8'), 'DO-NOT-CLOBBER\n');

    // --out refuses protected stores
    for (const protectedTarget of [
      path.join(sb.workspace, '.headhoncho.json'),
      path.join(sb.workspace, '.crew.json'),
      path.join(sb.workspace, '.ai-audit', 'manifest.json'),
    ]) {
      assert.throws(
        () => compliance.runComplianceAudit(sb.workspace, { outPath: protectedTarget }, sb.env),
        /Refusing to (?:overwrite protected store|write --out inside read-only \.ai-audit)/
      );
    }

    // Zero network sockets opened under --enclave (in-process spy + CLI preload guard + static check)
    const srcText = fs.readFileSync(COMPLIANCE_SCRIPT, 'utf8');
    assert.equal(
      /require\(\s*['"](?:node:)?(?:http|https|http2|net|tls|dgram|dns)['"]\s*\)/.test(srcText),
      false,
      'engine/compliance.js must not import network modules'
    );

    const netAttempts = [];
    const origSocketConnect = net.Socket.prototype.connect;
    const origNetConnect = net.connect;
    const origNetCreate = net.createConnection;
    const origTlsConnect = tls.connect;
    const origHttpReq = http.request;
    const origHttpsReq = https.request;
    const origDgramCreate = dgram.createSocket;
    const origDnsLookup = dns.lookup;
    const origFetch = globalThis.fetch;

    const recordAttempt = (name) => (...args) => {
      netAttempts.push({ name, args: args.length });
      throw new Error(`Forbidden outbound network call: ${name}`);
    };

    net.Socket.prototype.connect = recordAttempt('net.Socket.connect');
    net.connect = recordAttempt('net.connect');
    net.createConnection = recordAttempt('net.createConnection');
    tls.connect = recordAttempt('tls.connect');
    http.request = recordAttempt('http.request');
    https.request = recordAttempt('https.request');
    dgram.createSocket = recordAttempt('dgram.createSocket');
    dns.lookup = recordAttempt('dns.lookup');
    globalThis.fetch = recordAttempt('fetch');

    try {
      const offlineRes = compliance.runComplianceAudit(sb.workspace, { enclave: true }, sb.env);
      assert.equal(offlineRes.bounded.enclaveMode, true);
      assert.equal(netAttempts.length, 0, 'in-process --enclave run must open zero network sockets');
    } finally {
      net.Socket.prototype.connect = origSocketConnect;
      net.connect = origNetConnect;
      net.createConnection = origNetCreate;
      tls.connect = origTlsConnect;
      http.request = origHttpReq;
      https.request = origHttpsReq;
      dgram.createSocket = origDgramCreate;
      dns.lookup = origDnsLookup;
      globalThis.fetch = origFetch;
    }

    // Subprocess CLI preload guard enforcing zero sockets under --enclave
    const guardScript = path.join(sb.root, 'no-network-preload.js');
    fs.writeFileSync(
      guardScript,
      [
        "'use strict';",
        "const net = require('net');",
        "const tls = require('tls');",
        "const http = require('http');",
        "const https = require('https');",
        "const dgram = require('dgram');",
        "const dns = require('dns');",
        "const block = (name) => () => { throw new Error('FORBIDDEN_NET:' + name); };",
        "net.Socket.prototype.connect = block('net.Socket.connect');",
        "net.connect = block('net.connect');",
        "net.createConnection = block('net.createConnection');",
        "tls.connect = block('tls.connect');",
        "http.request = block('http.request');",
        "http.get = block('http.get');",
        "https.request = block('https.request');",
        "https.get = block('https.get');",
        "dgram.createSocket = block('dgram.createSocket');",
        "dns.lookup = block('dns.lookup');",
        "globalThis.fetch = block('fetch');",
      ].join('\n') + '\n',
      'utf8'
    );
    const guardedCli = sb.runCli(['--cwd', sb.workspace, '--enclave', '--json'], {}, ['-r', guardScript]);
    assert.equal(guardedCli.status, 0, `enclave CLI must succeed with zero network calls: ${guardedCli.stderr}`);
    assert.ok(Buffer.byteLength(guardedCli.stdout, 'utf8') <= 8192);
  } finally {
    sb.cleanup();
  }
});

test('Phase 2 FlashMob checker remediations: fail-closed stores, --out guards, VIBES symlinks/empty, commercial memory buckets, raw-buffer SHA-256', () => {
  const sb = makeSandbox('hh-compliance-remed-');
  try {
    // 1. --out refuses $CREW_CONFIG_DIR, localLedgerFile, and case-varied protected stores on darwin/win32
    seedCompliantWorkspace(sb.workspace);
    assert.throws(
      () =>
        compliance.runComplianceAudit(
          sb.workspace,
          { outPath: path.join(sb.crewDir, 'datasets', 'compliance-rubrics', 'current.json') },
          sb.env
        ),
      /Refusing to (?:overwrite|write --out)/
    );
    if (process.platform === 'darwin' || process.platform === 'win32') {
      assert.throws(
        () =>
          compliance.runComplianceAudit(
            sb.workspace,
            { outPath: path.join(sb.workspace, '.HEADHONCHO.JSON') },
            sb.env
          ),
        /Refusing to (?:overwrite|write --out)/
      );
    }

    // 2. Symlinked .headhoncho.json must FAIL enclave.isolation (CC6.1 / A.2.2) and charter.baselineGovernance
    const symWs = path.join(sb.root, 'ws-sym-ledger');
    fs.mkdirSync(symWs, { recursive: true });
    const realTarget = path.join(sb.root, 'external-ledger.json');
    writeJson(realTarget, { shared: true, compartment: 'commercial' });
    fs.symlinkSync(realTarget, path.join(symWs, '.headhoncho.json'));
    const symRes = compliance.runComplianceAudit(symWs, {}, sb.env);
    assert.equal(symRes.full.verdict, 'FAIL');
    const cc61 = symRes.full.controls.find((c) => c.framework === 'soc2' && c.id === 'CC6.1');
    const a22 = symRes.full.controls.find((c) => c.framework === 'iso-42001' && c.id === 'A.2.2');
    assert.equal(cc61 && cc61.verdict, 'FAIL', 'symlinked .headhoncho.json must FAIL SOC 2 CC6.1');
    assert.equal(a22 && a22.verdict, 'FAIL', 'symlinked .headhoncho.json must FAIL ISO 42001 A.2.2');

    // 3. Dangling .ai-audit/manifest.json symlink and empty .ai-audit/ dir must FAIL vibes.integrity
    const dangWs = path.join(sb.root, 'ws-dangling-vibes');
    seedCompliantWorkspace(dangWs);
    fs.unlinkSync(path.join(dangWs, '.ai-audit', 'manifest.json'));
    fs.symlinkSync(path.join(sb.root, 'does-not-exist.json'), path.join(dangWs, '.ai-audit', 'manifest.json'));
    const dangRes = compliance.runComplianceAudit(dangWs, {}, sb.env);
    const dangVibes = dangRes.full.controls.find((c) => c.checkKey === 'vibes.integrity');
    assert.equal(dangVibes && dangVibes.verdict, 'FAIL', 'dangling .ai-audit/manifest.json symlink must FAIL');

    const emptyVibesWs = path.join(sb.root, 'ws-empty-vibes');
    seedCompliantWorkspace(emptyVibesWs);
    fs.unlinkSync(path.join(emptyVibesWs, '.ai-audit', 'manifest.json'));
    fs.unlinkSync(path.join(emptyVibesWs, '.ai-audit', 'annotations.jsonl'));
    const emptyVibesRes = compliance.runComplianceAudit(emptyVibesWs, {}, sb.env);
    const emptyVibesCtrl = emptyVibesRes.full.controls.find((c) => c.checkKey === 'vibes.integrity');
    assert.equal(emptyVibesCtrl && emptyVibesCtrl.verdict, 'FAIL', 'empty .ai-audit/ directory must FAIL');

    // 4. Commercial bleed in .pacemaker.json and learned-skills/ + asymmetric compartment mismatch + unrecognized compartment
    const bleedWs = path.join(sb.root, 'ws-pacemaker-bleed');
    seedCompliantWorkspace(bleedWs, {
      ledgerOverrides: {
        decisions: [{ id: 'HH-BYP', vetoCheck: 'bypassed', overrideSafeGate: true }],
        vvAccepted: 'corrupted-non-array',
      },
    });
    writeJson(path.join(bleedWs, '.pacemaker.json'), { notes: 'CUI//SP-CTI leaked into pacemaker' });
    const bleedRes = compliance.runComplianceAudit(bleedWs, {}, sb.env);
    assert.equal(bleedRes.full.verdict, 'FAIL');
    assert.equal(
      bleedRes.full.controls.find((c) => c.checkKey === 'enclave.isolation').verdict,
      'FAIL',
      '.pacemaker.json CUI// bleed must FAIL enclave.isolation'
    );
    assert.equal(
      bleedRes.full.controls.find((c) => c.checkKey === 'policy.alignment').verdict,
      'FAIL',
      'vetoCheck=bypassed must FAIL policy.alignment'
    );
    const bleedEv = compliance.collectWorkspaceEvidence(bleedWs, {}, sb.env);
    const vvCtrl = compliance.evaluateControl(
      { framework: 'nist-ai-rmf', id: 'MEASURE-2.6', domain: 'MEASURE', title: 'VV proof', severity: 'high', checkKey: 'vetoRails.requireVerifiedVvProof' },
      bleedEv
    );
    assert.equal(vvCtrl.verdict, 'FAIL', 'non-array vvAccepted must FAIL vetoRails.requireVerifiedVvProof');

    const asymWs = path.join(sb.root, 'ws-asym');
    seedCompliantWorkspace(asymWs, {
      compartment: 'cmmc',
      enclaveId: 'cmmc-enclave-1',
      crewOverrides: { compartment: 'commercial', enclaveId: null },
    });
    const asymRes = compliance.runComplianceAudit(asymWs, {}, sb.env);
    assert.equal(
      asymRes.full.controls.find((c) => c.checkKey === 'enclave.compartmentConfig').verdict,
      'FAIL',
      'regulated .headhoncho.json vs commercial .crew.json must FAIL enclave.compartmentConfig'
    );

    // 5. Invalid UTF-8 bytes in a SHA-256-matched rubric bundle fail closed via fatal UTF-8 decoder
    const badUtf8Crew = path.join(sb.root, 'crew-bad-utf8');
    const dsDir = path.join(badUtf8Crew, 'datasets', 'compliance-rubrics');
    const verDir = path.join(dsDir, '2026.12.05');
    fs.mkdirSync(verDir, { recursive: true });
    const badBytes = Buffer.from([0x7b, 0x22, 0x80, 0x22, 0x7d]); // invalid UTF-8 0x80
    const badHash = crypto.createHash('sha256').update(badBytes).digest('hex');
    fs.writeFileSync(path.join(verDir, 'bad.json'), badBytes);
    writeJson(path.join(dsDir, 'current.json'), {
      version: '2026.12.05',
      file: '2026.12.05/bad.json',
      sha256: badHash,
    });
    assert.throws(
      () => compliance.loadComplianceRubricsDataset({ ...sb.env, CREW_CONFIG_DIR: badUtf8Crew }),
      (err) => err && err.code === 'DATASET_INTEGRITY_ERROR' && /UTF-8/i.test(err.message)
    );
  } finally {
    sb.cleanup();
  }
});
