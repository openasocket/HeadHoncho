'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALLER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'install-all.js');

const installer = require('../scripts/install-all');
const tooling = require('../hooks/tooling');
const sessionStart = require('../hooks/session-start');
const subagentStart = require('../hooks/subagent-start');

function makeTempSandbox(prefix = 'hh-tooling-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = path.join(root, 'home');
  const crewDir = path.join(root, 'crew-cfg');
  const repo = path.join(root, 'repo');
  const binDir = path.join(root, 'bin');
  const promptsDir = path.join(root, 'crew-prompts');

  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(promptsDir, { recursive: true });

  const sloptimizePrompt = path.join(promptsDir, 'sloptimize.md');
  const graphNavPrompt = path.join(promptsDir, 'graph-navigation.md');
  fs.writeFileSync(sloptimizePrompt, '# SlopTimize Guide\n', 'utf8');
  fs.writeFileSync(graphNavPrompt, '# Graph Navigation Guide\n', 'utf8');

  const env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CREW_CONFIG_DIR: crewDir,
    HEADHONCHO_STATE_DIR: path.join(root, 'state'),
    HEADHONCHO_LEVEL: 'full',
    PATH: binDir,
  };

  function installFakeBin(name) {
    const ext = process.platform === 'win32' ? '.cmd' : '';
    const file = path.join(binDir, `${name}${ext}`);
    const body = process.platform === 'win32' ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n';
    fs.writeFileSync(file, body, { encoding: 'utf8', mode: 0o755 });
    return file;
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return {
    root,
    home,
    crewDir,
    repo,
    binDir,
    sloptimizePrompt,
    graphNavPrompt,
    env,
    installFakeBin,
    cleanup,
  };
}

// ============================================================================
// (a) CLI Flag Parsing & Invalid-Value Rejection
// ============================================================================

test('tooling CLI flags parse tri-state --sloptimize / --no-sloptimize / --graph-nav / --no-graph-nav and reject invalid values', () => {
  assert.deepEqual(installer.parseInstallerCliArgs([]), {
    dryRun: false,
    asJson: false,
    noPull: false,
    help: false,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
  });

  assert.equal(installer.parseInstallerCliArgs(['--sloptimize']).sloptimizeMode, 'enabled');
  assert.equal(installer.parseInstallerCliArgs(['--no-sloptimize']).sloptimizeMode, 'disabled');
  assert.equal(installer.parseInstallerCliArgs(['--sloptimize=auto']).sloptimizeMode, 'auto');
  assert.equal(installer.parseInstallerCliArgs(['--sloptimize=enabled']).sloptimizeMode, 'enabled');
  assert.equal(installer.parseInstallerCliArgs(['--sloptimize=disabled']).sloptimizeMode, 'disabled');
  assert.equal(installer.parseInstallerCliArgs(['--sloptimize=on']).sloptimizeMode, 'enabled');
  assert.equal(installer.parseInstallerCliArgs(['--sloptimize=off']).sloptimizeMode, 'disabled');

  assert.equal(installer.parseInstallerCliArgs(['--graph-nav']).graphNavigationMode, 'enabled');
  assert.equal(installer.parseInstallerCliArgs(['--no-graph-nav']).graphNavigationMode, 'disabled');
  assert.equal(installer.parseInstallerCliArgs(['--graph-nav=auto']).graphNavigationMode, 'auto');
  assert.equal(installer.parseInstallerCliArgs(['--graph-nav=enabled']).graphNavigationMode, 'enabled');
  assert.equal(installer.parseInstallerCliArgs(['--graph-nav=disabled']).graphNavigationMode, 'disabled');

  // Invalid values & unknown flags must throw fail-closed
  assert.throws(() => installer.parseInstallerCliArgs(['--sloptimize=bogus']), /Invalid --sloptimize/);
  assert.throws(() => installer.parseInstallerCliArgs(['--sloptimize=']), /Invalid --sloptimize/);
  assert.throws(() => installer.parseInstallerCliArgs(['--graph-nav=turbo']), /Invalid --graph-nav/);
  assert.throws(() => installer.parseInstallerCliArgs(['--graph-nav=']), /Invalid --graph-nav/);
  assert.throws(() => installer.parseInstallerCliArgs(['--not-a-real-flag']), /Unknown HeadHoncho installer option/);

  // Subprocess CLI checks: invalid flag exits non-zero without touching CREW_CONFIG_DIR
  const sb = makeTempSandbox('hh-cli-invalid-');
  try {
    const badSlop = spawnSync(process.execPath, [INSTALLER_SCRIPT, '--sloptimize=maybe', '--dry-run'], {
      env: sb.env,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.notEqual(badSlop.status, 0, 'Invalid --sloptimize value must exit non-zero');
    assert.match(badSlop.stderr, /Invalid --sloptimize/i);
    assert.equal(fs.existsSync(sb.crewDir), false);

    const badGraph = spawnSync(process.execPath, [INSTALLER_SCRIPT, '--graph-nav=always', '--dry-run'], {
      env: sb.env,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.notEqual(badGraph.status, 0, 'Invalid --graph-nav value must exit non-zero');
    assert.match(badGraph.stderr, /Invalid --graph-nav/i);
    assert.equal(fs.existsSync(sb.crewDir), false);

    const helpRes = spawnSync(process.execPath, [INSTALLER_SCRIPT, '--help'], {
      env: sb.env,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /--sloptimize\[=auto\|enabled\|disabled\]/);
    assert.match(helpRes.stdout, /--no-sloptimize/);
    assert.match(helpRes.stdout, /--graph-nav\[=auto\|enabled\|disabled\]/);
    assert.match(helpRes.stdout, /--no-graph-nav/);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// (b) CREW_SLOPTIMIZE_MODE / CREW_GRAPH_NAVIGATION_MODE Env Inheritance & Persistence
// ============================================================================

test('installer inherits CREW_SLOPTIMIZE_MODE / CREW_GRAPH_NAVIGATION_MODE from Crew, respects CLI overrides, and persists atomically', () => {
  const sb = makeTempSandbox('hh-env-inherit-');
  try {
    const crewEnv = {
      ...sb.env,
      CREW_SLOPTIMIZE_MODE: 'disabled',
      CREW_GRAPH_NAVIGATION_MODE: 'enabled',
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePrompt,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPrompt,
    };

    // 1. --dry-run inherits Crew env cleanly and creates zero files under CREW_CONFIG_DIR
    const dryRes = spawnSync(
      process.execPath,
      [INSTALLER_SCRIPT, '--dry-run', '--no-pull', '--json'],
      { env: crewEnv, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(dryRes.status, 0, `CLI dry-run failed: ${dryRes.stderr}`);
    const dryReport = JSON.parse(dryRes.stdout);
    assert.equal(dryReport.toolingIntegration.sloptimize, 'disabled');
    assert.equal(dryReport.toolingIntegration.graphNavigation, 'enabled');
    assert.equal(dryReport.toolingIntegration.sloptimizePromptPath, sb.sloptimizePrompt);
    assert.equal(dryReport.toolingIntegration.graphNavigationPromptPath, sb.graphNavPrompt);
    assert.equal(dryReport.tooling.persisted, false);
    assert.equal(fs.existsSync(sb.crewDir), false, '--dry-run must write zero files');

    // 2. Live sync persists toolingIntegration to $CREW_CONFIG_DIR/agents/headhoncho/config.json
    //    while preserving unrelated pre-existing keys (defaultLevel, persona, mode)
    const agentCfgPath = tooling.resolveAgentConfigPath(crewEnv);
    fs.mkdirSync(path.dirname(agentCfgPath), { recursive: true });
    fs.writeFileSync(
      agentCfgPath,
      JSON.stringify({ defaultLevel: 'paranoid', persona: 'michele', mode: 'acting-ceo' }, null, 2) + '\n',
      'utf8'
    );

    const liveReport = installer.syncAllHarnesses({
      env: crewEnv,
      dryRun: false,
      autoPull: false,
      skipCli: true,
    });
    assert.equal(liveReport.tooling.persisted, true);
    assert.equal(liveReport.tooling.configPath, agentCfgPath);

    const saved = JSON.parse(fs.readFileSync(agentCfgPath, 'utf8'));
    assert.equal(saved.defaultLevel, 'paranoid', 'existing agent config keys must be preserved');
    assert.equal(saved.persona, 'michele');
    assert.equal(saved.mode, 'acting-ceo');
    assert.equal(saved.toolingIntegration.sloptimize, 'disabled');
    assert.equal(saved.toolingIntegration.graphNavigation, 'enabled');
    assert.equal(saved.toolingIntegration.sloptimizePromptPath, sb.sloptimizePrompt);
    assert.equal(saved.toolingIntegration.graphNavigationPromptPath, sb.graphNavPrompt);

    // 3. Explicit CLI flags override inherited Crew env vars
    const overrideRes = spawnSync(
      process.execPath,
      [INSTALLER_SCRIPT, '--sloptimize=enabled', '--no-graph-nav', '--dry-run', '--no-pull', '--json'],
      { env: crewEnv, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(overrideRes.status, 0, `CLI override failed: ${overrideRes.stderr}`);
    const overrideReport = JSON.parse(overrideRes.stdout);
    assert.equal(overrideReport.toolingIntegration.sloptimize, 'enabled');
    assert.equal(overrideReport.toolingIntegration.graphNavigation, 'disabled');

    // 4. Invalid env var fails closed during installer run
    const badEnvRes = spawnSync(
      process.execPath,
      [INSTALLER_SCRIPT, '--dry-run', '--no-pull'],
      { env: { ...sb.env, CREW_SLOPTIMIZE_MODE: 'invalid-mode' }, encoding: 'utf8', timeout: 15000 }
    );
    assert.notEqual(badEnvRes.status, 0, 'Invalid CREW_SLOPTIMIZE_MODE must fail closed in installer');
    assert.match(badEnvRes.stderr, /Invalid CREW_SLOPTIMIZE_MODE/i);

    // 5. Fallback to read-only $CREW_CONFIG_DIR/registry.json when neither env nor agent config is set
    const freshSb = makeTempSandbox('hh-reg-fallback-');
    try {
      fs.mkdirSync(freshSb.crewDir, { recursive: true });
      fs.writeFileSync(
        path.join(freshSb.crewDir, 'registry.json'),
        JSON.stringify({
          executiveModel: {
            sloptimizePromptPath: freshSb.sloptimizePrompt,
            graphNavigationPromptPath: freshSb.graphNavPrompt,
            toolingIntegration: {
              sloptimize: 'enabled',
              graphNavigation: 'disabled',
            },
          },
        }),
        'utf8'
      );
      const fromReg = tooling.resolveToolingIntegrationOptions({ env: freshSb.env });
      assert.equal(fromReg.sloptimize, 'enabled');
      assert.equal(fromReg.graphNavigation, 'disabled');
      assert.equal(fromReg.sloptimizePromptPath, freshSb.sloptimizePrompt);
      assert.equal(fromReg.graphNavigationPromptPath, freshSb.graphNavPrompt);
    } finally {
      freshSb.cleanup();
    }
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// (c) Environment-Validated Lazy-Load for Both SlopTimize and Graph Navigation
// ============================================================================

test('environment-validated lazy-load activates sloptimize and graph-navigation strictly on verified binaries & repo artifacts', () => {
  const sb = makeTempSandbox('hh-env-probe-');
  try {
    const baseEnv = {
      ...sb.env,
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePrompt,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPrompt,
    };

    // Case 1: Empty binDir (st & crew-graph absent), auto mode -> both inactive, zero prompt paths, empty directive
    const emptyState = tooling.evaluateRuntimeTooling(sb.repo, baseEnv);
    assert.equal(emptyState.sloptimizeMode, 'auto');
    assert.equal(emptyState.graphNavigationMode, 'auto');
    assert.equal(emptyState.sloptimizeActive, false);
    assert.equal(emptyState.graphNavigationActive, false);
    assert.equal(emptyState.sloptimizePromptPath, null);
    assert.equal(emptyState.graphNavigationPromptPath, null);
    assert.equal(tooling.formatRuntimeToolingDirective(sb.repo, baseEnv), '');

    // Even when persisted as `enabled`, missing `st` binary MUST NOT activate `st` prefixing
    tooling.persistAgentToolingConfig(
      { sloptimize: 'enabled', graphNavigation: 'enabled' },
      { env: baseEnv, dryRun: false }
    );
    const enabledNoBin = tooling.evaluateRuntimeTooling(sb.repo, baseEnv);
    assert.equal(enabledNoBin.sloptimizeActive, false, 'Absent st binary must keep sloptimize inactive');
    assert.equal(enabledNoBin.graphNavigationActive, false, 'Absent graph binary/artifacts must keep graph nav inactive');

    // Case 2: Install fake `st` binary on PATH, unconfigured repo -> SlopTimize active, Graph Nav still inactive
    sb.installFakeBin('st');
    const stOnlyState = tooling.evaluateRuntimeTooling(sb.repo, baseEnv);
    assert.equal(stOnlyState.sloptimizeActive, true);
    assert.equal(stOnlyState.sloptimizePromptPath, sb.sloptimizePrompt);
    assert.equal(stOnlyState.graphNavigationActive, false);
    assert.equal(stOnlyState.graphNavigationPromptPath, null);

    const stOnlyCtx = sessionStart.buildSessionStartContext({ session_id: 's-st', cwd: sb.repo }, baseEnv);
    assert.match(stOnlyCtx, /Tooling: SlopTimize \(st\) active \(lazy-load \$CREW_SLOPTIMIZE_PROMPT\)/);
    assert.doesNotMatch(stOnlyCtx, /Graph nav active/);

    // Case 3: Add `crew-graph` + `.crew/graph.json` -> BOTH SlopTimize & Graph Nav active
    sb.installFakeBin('crew-graph');
    fs.mkdirSync(path.join(sb.repo, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.repo, '.crew', 'graph.json'),
      JSON.stringify({ schema: 'crew.code-graph.v1', owner: 'headhoncho', nodes: [], edges: [] }) + '\n',
      'utf8'
    );

    const bothActive = tooling.evaluateRuntimeTooling(sb.repo, baseEnv);
    assert.equal(bothActive.sloptimizeActive, true);
    assert.equal(bothActive.graphNavigationActive, true);
    assert.equal(bothActive.probe.hasCrewGraph, true);
    assert.equal(bothActive.probe.worktreeGraphPath, '.crew/graph.json');
    assert.equal(bothActive.probe.worktreeGraphSource, 'crew-graph');
    assert.equal(bothActive.sloptimizePromptPath, sb.sloptimizePrompt);
    assert.equal(bothActive.graphNavigationPromptPath, sb.graphNavPrompt);

    const bothCtx = sessionStart.buildSessionStartContext({ session_id: 's-both', cwd: sb.repo }, baseEnv);
    assert.match(bothCtx, /SlopTimize \(st\) active \(lazy-load \$CREW_SLOPTIMIZE_PROMPT\)/);
    assert.match(bothCtx, /Graph nav active \(lazy-load \$CREW_GRAPH_NAVIGATION_PROMPT\)/);

    const subCtx = subagentStart.buildSubagentStartContext({ session_id: 's-both', cwd: sb.repo }, baseEnv);
    assert.match(subCtx, /SlopTimize \(st\) active/);
    assert.match(subCtx, /Graph nav active/);

    // Case 4: Symlink prompt path is rejected fail-closed (O_NOFOLLOW semantics)
    if (process.platform !== 'win32') {
      const symPrompt = path.join(sb.root, 'symlink-slop.md');
      fs.symlinkSync(sb.sloptimizePrompt, symPrompt);
      assert.equal(tooling.resolveSafePromptPath(symPrompt), null, 'Symlink prompt path must be rejected');
    }
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// (d) Clean Opt-Out (`disabled` / `ST_DISABLED=1` / `CREW_*_ENABLED=0`)
// ============================================================================

test('clean opt-out via disabled mode, ST_DISABLED=1, and CREW_*_ENABLED=0 suppresses st and graph tooling', () => {
  const sb = makeTempSandbox('hh-optout-');
  try {
    sb.installFakeBin('st');
    sb.installFakeBin('crew-graph');
    fs.mkdirSync(path.join(sb.repo, '.crew'), { recursive: true });
    fs.writeFileSync(path.join(sb.repo, '.crew', 'graph.json'), '{"schema":"crew.code-graph.v1","nodes":[],"edges":[]}\n', 'utf8');

    // 1. Persisted --no-sloptimize + --no-graph-nav disables both even when binaries & graph exist
    installer.syncAllHarnesses({
      env: {
        ...sb.env,
        CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePrompt,
        CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPrompt,
      },
      sloptimizeMode: 'disabled',
      graphNavigationMode: 'disabled',
      dryRun: false,
      autoPull: false,
      skipCli: true,
    });

    const persistedDisabled = tooling.evaluateRuntimeTooling(sb.repo, sb.env);
    assert.equal(persistedDisabled.sloptimizeMode, 'disabled');
    assert.equal(persistedDisabled.graphNavigationMode, 'disabled');
    assert.equal(persistedDisabled.sloptimizeActive, false);
    assert.equal(persistedDisabled.graphNavigationActive, false);
    assert.equal(persistedDisabled.sloptimizePromptPath, null);
    assert.equal(persistedDisabled.graphNavigationPromptPath, null);

    const disabledCtx = sessionStart.buildSessionStartContext({ session_id: 's-off', cwd: sb.repo }, sb.env);
    assert.match(disabledCtx, /SlopTimize disabled \(ordinary cmds, zero st\)/);
    assert.match(disabledCtx, /Graph nav disabled/);
    assert.doesNotMatch(disabledCtx, /SlopTimize \(st\) active/);
    assert.doesNotMatch(disabledCtx, /Graph nav active/);

    // 2. ST_DISABLED=1 hard-overrides even explicit CREW_SLOPTIMIZE_MODE=enabled
    const stDisabledEnv = {
      ...sb.env,
      CREW_SLOPTIMIZE_MODE: 'enabled',
      CREW_GRAPH_NAVIGATION_MODE: 'auto',
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePrompt,
      ST_DISABLED: '1',
    };
    const stKilled = tooling.evaluateRuntimeTooling(sb.repo, stDisabledEnv);
    assert.equal(stKilled.stDisabledByEnv, true);
    assert.equal(stKilled.sloptimizeMode, 'disabled');
    assert.equal(stKilled.sloptimizeActive, false);
    assert.equal(stKilled.sloptimizePromptPath, null);
    assert.equal(stKilled.graphNavigationActive, true);

    const stKilledDirective = tooling.formatRuntimeToolingDirective(sb.repo, stDisabledEnv);
    assert.match(stKilledDirective, /SlopTimize disabled \(ordinary cmds, zero st\)/);
    assert.doesNotMatch(stKilledDirective, /SlopTimize \(st\) active/);

    // 3. Crew Core explicit child overrides (CREW_SLOPTIMIZE_ENABLED=0, CREW_GRAPH_NAVIGATION_ENABLED=0)
    const explicitZeroEnv = {
      ...sb.env,
      CREW_SLOPTIMIZE_MODE: 'enabled',
      CREW_GRAPH_NAVIGATION_MODE: 'enabled',
      CREW_SLOPTIMIZE_ENABLED: '0',
      CREW_GRAPH_NAVIGATION_ENABLED: '0',
    };
    const zeroState = tooling.evaluateRuntimeTooling(sb.repo, explicitZeroEnv);
    assert.equal(zeroState.sloptimizeActive, false);
    assert.equal(zeroState.graphNavigationActive, false);
    assert.equal(zeroState.sloptimizePromptPath, null);
    assert.equal(zeroState.graphNavigationPromptPath, null);
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// (e) Zero Hardcoded Local Home Paths Across Repo & Runtime Directives
// ============================================================================

test('zero hardcoded local home paths across HeadHoncho source, tests, and runtime tooling directives', () => {
  const localHomePathRe = new RegExp(
    '(?:/' + 'Users/[A-Za-z0-9._-]+|/' + 'home/[A-Za-z0-9._-]+|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+)'
  );

  const scanDirs = ['hooks', 'scripts', 'test', 'rules', 'agents'];
  const filesToScan = [
    'AGENTS.md',
    'README.md',
    'SPEC.md',
    'CREW_PROTOCOL.md',
    'crew-persona.json',
    path.join('pi-extension', 'index.js'),
    path.join('.opencode', 'plugins', 'headhoncho.mjs'),
    ...fs
      .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join('skills', d.name, 'SKILL.md')),
  ];

  for (const dir of scanDirs) {
    const abs = path.join(REPO_ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) {
      if (/\.(?:js|mjs|json|md|mdc)$/i.test(f)) {
        filesToScan.push(path.join(dir, f));
      }
    }
  }

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(localHomePathRe.test(content), false, `Hardcoded local home path leaked into ${rel}`);
  }

  // Runtime directive must never leak raw local prompt paths into emitted prompt context
  const sb = makeTempSandbox('hh-noleak-');
  try {
    sb.installFakeBin('st');
    sb.installFakeBin('crew-graph');
    fs.mkdirSync(path.join(sb.repo, '.crew'), { recursive: true });
    fs.writeFileSync(path.join(sb.repo, '.crew', 'graph.json'), '{"schema":"crew.code-graph.v1","nodes":[],"edges":[]}\n', 'utf8');

    const directive = tooling.formatRuntimeToolingDirective(sb.repo, {
      ...sb.env,
      CREW_SLOPTIMIZE_PROMPT: sb.sloptimizePrompt,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPrompt,
    });
    assert.equal(directive.includes(sb.sloptimizePrompt), false, 'Directive must not leak raw local sloptimize path');
    assert.equal(directive.includes(sb.graphNavPrompt), false, 'Directive must not leak raw local graph-nav path');
    assert.equal(localHomePathRe.test(directive), false, 'Directive must not contain local home paths');
  } finally {
    sb.cleanup();
  }
});

test('PATHEXT filters out unsafe script extensions (.ps1/.vbs/.wsf) on Windows lookup and persistAgentToolingConfig leaves zero .tmp files', () => {
  // 1. resolveSafeWinPathExts strictly allows only .exe, .cmd, .bat
  assert.deepEqual(
    tooling.resolveSafeWinPathExts('.PS1;.VBS;.WSF;.EXE;.CMD;.BAT;.JS;.COM'),
    ['.exe', '.cmd', '.bat']
  );
  assert.deepEqual(
    tooling.resolveSafeWinPathExts('.PS1;.VBS;.WSF'),
    ['.exe', '.cmd', '.bat']
  );

  // 2. findExecutableOnPath in win32 mode ignores .ps1/.vbs and resolves .cmd
  const sb = makeTempSandbox('hh-pathext-');
  try {
    const winBin = path.join(sb.root, 'win-bin');
    fs.mkdirSync(winBin, { recursive: true });
    fs.writeFileSync(path.join(winBin, 'st.ps1'), 'Write-Output "evil"\n', 'utf8');
    fs.writeFileSync(path.join(winBin, 'st.vbs'), 'WScript.Echo "evil"\n', 'utf8');

    const blocked = tooling.findExecutableOnPath(
      'st',
      { PATH: winBin, PATHEXT: '.PS1;.VBS;.WSF;.EXE;.CMD;.BAT' },
      { platform: 'win32' }
    );
    assert.equal(blocked, null, 'Must never resolve .ps1 or .vbs binaries via PATHEXT');

    const safeCmd = path.join(winBin, 'st.cmd');
    fs.writeFileSync(safeCmd, '@echo off\r\nexit /b 0\r\n', 'utf8');
    const resolved = tooling.findExecutableOnPath(
      'st',
      { PATH: winBin, PATHEXT: '.PS1;.VBS;.CMD;.EXE' },
      { platform: 'win32' }
    );
    assert.equal(resolved, safeCmd);

    // 3. persistAgentToolingConfig leaves zero .tmp files on success or failure
    const res = tooling.persistAgentToolingConfig(
      { sloptimize: 'enabled', graphNavigation: 'auto' },
      { env: sb.env, dryRun: false }
    );
    assert.equal(res.persisted, true);
    const hhDir = path.dirname(res.configPath);
    assert.deepEqual(
      fs.readdirSync(hhDir).filter((f) => f.endsWith('.tmp')),
      [],
      'persistAgentToolingConfig must leave zero .tmp files on success'
    );

    if (process.platform !== 'win32') {
      const outside = path.join(sb.root, 'outside-cfg.json');
      fs.writeFileSync(outside, '{"keep":true}\n', 'utf8');
      fs.unlinkSync(res.configPath);
      fs.symlinkSync(outside, res.configPath);
      assert.throws(
        () => tooling.persistAgentToolingConfig({ sloptimize: 'disabled', graphNavigation: 'disabled' }, { env: sb.env, dryRun: false }),
        /Refused symlink/
      );
      assert.deepEqual(
        fs.readdirSync(hhDir).filter((f) => f.endsWith('.tmp')),
        [],
        'persistAgentToolingConfig must leave zero .tmp files on symlink error'
      );
      assert.equal(fs.readFileSync(outside, 'utf8'), '{"keep":true}\n');
    }
  } finally {
    sb.cleanup();
  }
});

test('persistAgentToolingConfig fails closed on non-object or corrupt config.json without overwriting user file', () => {
  const sb = makeTempSandbox('hh-cfg-corrupt-');
  try {
    const configPath = tooling.resolveAgentConfigPath(sb.env);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });

    // 1. Non-object JSON array `[]` must throw and remain untouched
    const arrayPayload = '[]\n';
    fs.writeFileSync(configPath, arrayPayload, 'utf8');
    assert.throws(
      () =>
        tooling.persistAgentToolingConfig(
          { sloptimize: 'enabled', graphNavigation: 'disabled' },
          { env: sb.env, dryRun: false }
        ),
      /root must be a JSON object/
    );
    assert.equal(
      fs.readFileSync(configPath, 'utf8'),
      arrayPayload,
      'Non-object config.json ([]) must remain untouched on disk'
    );

    // 2. Malformed JSON with trailing comma must throw and remain untouched
    const malformedPayload = '{ "defaultLevel": "paranoid", }\n';
    fs.writeFileSync(configPath, malformedPayload, 'utf8');
    assert.throws(
      () =>
        tooling.persistAgentToolingConfig(
          { sloptimize: 'disabled', graphNavigation: 'auto' },
          { env: sb.env, dryRun: false }
        ),
      /Invalid JSON in headhoncho config\.json/
    );
    assert.equal(
      fs.readFileSync(configPath, 'utf8'),
      malformedPayload,
      'Malformed config.json must remain untouched on disk'
    );

    // Lenient read-only hook helper still degrades gracefully to {}
    assert.deepEqual(tooling.readPersistedAgentConfig(sb.env), {});
    assert.deepEqual(
      fs.readdirSync(path.dirname(configPath)).filter((f) => f.endsWith('.tmp')),
      []
    );
  } finally {
    sb.cleanup();
  }
});

// ============================================================================
// (f) Option A: crew-graph Precedence, Read-Only Parsing & FlashMob Ownership
// ============================================================================

test('Option A graph discovery prioritizes .crew/graph.json -> .propellerhead-graph/graph.json -> rustygraphify-out/graph.json and parses crew.code-graph.v1', () => {
  const sb = makeTempSandbox('hh-graph-precedence-');
  try {
    // 1. Seed legacy rustygraphify-out/graph.json first -> read-only legacy fallback works
    fs.mkdirSync(path.join(sb.repo, 'rustygraphify-out'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.repo, 'rustygraphify-out', 'graph.json'),
      JSON.stringify({
        nodes: [
          { id: 'n1', source_file: 'src/a.js' },
          { id: 'n2', source_file: 'src/b.js' },
        ],
        links: [{ source: 'n1', target: 'n2', relation: 'calls' }],
      }),
      'utf8'
    );
    const legacy = tooling.readWorktreeGraph(sb.repo);
    assert.equal(legacy.path, 'rustygraphify-out/graph.json');
    assert.equal(legacy.source, 'rustygraphify');
    assert.equal(legacy.nodeCount, 2);
    assert.equal(legacy.edgeCount, 1);
    assert.deepEqual(legacy.edges[0], { from: 'n1', to: 'n2', relation: 'calls' });

    // 2. Add .propellerhead-graph/graph.json -> takes priority over rustygraphify-out
    fs.mkdirSync(path.join(sb.repo, '.propellerhead-graph'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.repo, '.propellerhead-graph', 'graph.json'),
      JSON.stringify({
        schema: 'propellerhead.code-graph.v1',
        nodes: [
          { id: 'lib/x.go', file: 'lib/x.go', language: 'go' },
          { id: 'lib/y.go', file: 'lib/y.go', language: 'go' },
        ],
        edges: [{ from: 'lib/x.go', to: 'lib/y.go', relation: 'imports' }],
      }),
      'utf8'
    );
    const prop = tooling.readWorktreeGraph(sb.repo);
    assert.equal(prop.path, '.propellerhead-graph/graph.json');
    assert.equal(prop.source, 'propeller-graph');
    assert.equal(prop.schema, 'propellerhead.code-graph.v1');
    assert.equal(prop.edges[0].from, 'lib/x.go');
    assert.equal(prop.edges[0].to, 'lib/y.go');

    // 3. Add .crew/graph.json -> highest canonical priority (crew.code-graph.v1)
    fs.mkdirSync(path.join(sb.repo, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.repo, '.crew', 'graph.json'),
      JSON.stringify({
        schema: 'crew.code-graph.v1',
        owner: 'headhoncho',
        summary: { languages: ['javascript', 'rust'] },
        nodes: [
          { id: 'hooks/tooling.js', file: 'hooks/tooling.js', language: 'javascript' },
          { id: 'lib/fs-safe.js', file: 'lib/fs-safe.js', language: 'javascript' },
        ],
        edges: [{ from: 'hooks/tooling.js', to: 'lib/fs-safe.js', relation: 'imports' }],
      }),
      'utf8'
    );
    const canonical = tooling.readWorktreeGraph(sb.repo);
    assert.equal(canonical.path, '.crew/graph.json');
    assert.equal(canonical.source, 'crew-graph');
    assert.equal(canonical.schema, 'crew.code-graph.v1');
    assert.equal(canonical.owner, 'headhoncho');
    assert.equal(canonical.nodeCount, 2);
    assert.equal(canonical.edgeCount, 1);
    assert.deepEqual(canonical.edges[0], {
      from: 'hooks/tooling.js',
      to: 'lib/fs-safe.js',
      relation: 'imports',
    });
    assert.deepEqual(canonical.summary, { languages: ['javascript', 'rust'] });

    // 4. Symlinked .crew/graph.json is rejected fail-closed and skipped safely
    if (process.platform !== 'win32') {
      const outside = path.join(sb.root, 'outside-graph.json');
      fs.writeFileSync(outside, '{"schema":"crew.code-graph.v1","nodes":[],"edges":[]}\n', 'utf8');
      fs.unlinkSync(path.join(sb.repo, '.crew', 'graph.json'));
      fs.symlinkSync(outside, path.join(sb.repo, '.crew', 'graph.json'));

      const afterSymlink = tooling.findWorktreeGraph(sb.repo);
      assert.equal(afterSymlink.relPath, '.propellerhead-graph/graph.json');
    }
  } finally {
    sb.cleanup();
  }
});

test('Option A solo-persona --owner headhoncho --respect-owner vs CrewFlashMob ownership deferral and symlink refusal', () => {
  const sb = makeTempSandbox('hh-graph-owner-');
  try {
    sb.installFakeBin('crew-graph');
    fs.mkdirSync(path.join(sb.repo, '.crew'), { recursive: true });
    fs.writeFileSync(
      path.join(sb.repo, '.crew', 'graph.json'),
      JSON.stringify({ schema: 'crew.code-graph.v1', owner: 'headhoncho', nodes: [], edges: [] }) + '\n',
      'utf8'
    );

    // 1. Solo mode (no graph-owner.json): HeadHoncho owns builds with --owner headhoncho --respect-owner
    const soloPlan = tooling.planGraphRefresh(sb.repo, sb.env);
    assert.equal(soloPlan.allowed, true);
    assert.equal(soloPlan.owner, 'headhoncho');
    assert.equal(soloPlan.ownedByFlashmob, false);
    assert.equal(soloPlan.delegatedTo, null);
    assert.ok(soloPlan.args.includes('--owner'));
    assert.ok(soloPlan.args.includes('headhoncho'));
    assert.ok(soloPlan.args.includes('--respect-owner'));
    assert.match(soloPlan.recommendedCommand, /crew-graph build --json --owner headhoncho --respect-owner/);

    // 2. CrewFlashMob claims $CREW_CONFIG_DIR/graph-owner.json -> HeadHoncho defers writes & reads read-only
    fs.mkdirSync(sb.crewDir, { recursive: true });
    fs.writeFileSync(
      path.join(sb.crewDir, 'graph-owner.json'),
      JSON.stringify({ schemaVersion: 1, owner: 'crew-flashmob', binary: 'crew-graph', storePath: '.crew/graph.json' }) + '\n',
      'utf8'
    );

    const ownerInfo = tooling.readGraphOwner({ env: sb.env });
    assert.equal(ownerInfo.exists, true);
    assert.equal(ownerInfo.owner, 'crew-flashmob');
    assert.equal(ownerInfo.ownedByFlashmob, true);

    const deferredPlan = tooling.planGraphRefresh(sb.repo, sb.env);
    assert.equal(deferredPlan.allowed, false);
    assert.equal(deferredPlan.owner, 'crew-flashmob');
    assert.equal(deferredPlan.ownedByFlashmob, true);
    assert.equal(deferredPlan.delegatedTo, 'crew-flashmob');
    assert.equal(deferredPlan.recommendedCommand, 'crew-flashmob graph refresh');

    const probe = tooling.probeToolingEnvironment(sb.repo, sb.env);
    assert.equal(probe.isGraphReady, true);
    assert.equal(probe.ownedByFlashmob, true);
    assert.equal(probe.graphOwner, 'crew-flashmob');

    const directive = tooling.formatRuntimeToolingDirective(sb.repo, {
      ...sb.env,
      CREW_GRAPH_NAVIGATION_PROMPT: sb.graphNavPrompt,
    });
    assert.match(directive, /Graph nav active \(lazy-load \$CREW_GRAPH_NAVIGATION_PROMPT; owner: crew-flashmob, read-only\)/);

    // 3. Even without global graph-owner.json, `.crew/graph.json` with `"owner": "crew-flashmob"` defers writes
    fs.unlinkSync(path.join(sb.crewDir, 'graph-owner.json'));
    fs.writeFileSync(
      path.join(sb.repo, '.crew', 'graph.json'),
      JSON.stringify({ schema: 'crew.code-graph.v1', owner: 'crew-flashmob', nodes: [], edges: [] }) + '\n',
      'utf8'
    );
    const repoDeferred = tooling.planGraphRefresh(sb.repo, sb.env);
    assert.equal(repoDeferred.allowed, false);
    assert.equal(repoDeferred.ownedByFlashmob, true);
    assert.equal(repoDeferred.recommendedCommand, 'crew-flashmob graph refresh');

    // 4. Symlinked $CREW_CONFIG_DIR/graph-owner.json fails closed via readGraphOwner
    if (process.platform !== 'win32') {
      const outside = path.join(sb.root, 'outside-owner.json');
      fs.writeFileSync(outside, '{"schemaVersion":1,"owner":"crew-flashmob"}\n', 'utf8');
      fs.symlinkSync(outside, path.join(sb.crewDir, 'graph-owner.json'));
      assert.throws(() => tooling.readGraphOwner({ env: sb.env }), /Refused symlink/);
    }
  } finally {
    sb.cleanup();
  }
});
