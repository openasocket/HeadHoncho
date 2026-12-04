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
const agyMode = require('../scripts/antigravity-mode');

function makeSandbox(prefix = 'hh-agy-mode-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = path.join(root, 'home');
  const crewDir = path.join(root, 'crew-cfg');
  fs.mkdirSync(home, { recursive: true });
  return {
    root,
    home,
    crewDir,
    env: {
      PATH: '',
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      CREW_CONFIG_DIR: crewDir,
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('CLI flags, aliases, default skills mode, and CREW_ANTIGRAVITY_MODE env override parse and fail closed', () => {
  assert.equal(agyMode.normalizeAntigravityMode(undefined), 'skills');
  assert.equal(agyMode.normalizeAntigravityMode(''), 'skills');
  for (const alias of ['skills', 'skill', '1x', 'off', 'disabled', 'false', '0', 'SKILLS']) {
    assert.equal(agyMode.normalizeAntigravityMode(alias), 'skills');
  }
  for (const alias of ['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1', 'AGENTS']) {
    assert.equal(agyMode.normalizeAntigravityMode(alias), 'agents');
  }

  assert.throws(
    () => agyMode.normalizeAntigravityMode('', '--antigravity-mode', { requireValue: true }),
    /Invalid --antigravity-mode: expected skills or agents/
  );
  assert.throws(
    () => agyMode.normalizeAntigravityMode('turbo', '--antigravity-mode', { requireValue: true }),
    /Invalid --antigravity-mode: expected skills or agents/
  );

  // Precedence: CLI > CREW_ANTIGRAVITY_MODE > 'skills'
  assert.equal(agyMode.resolveAntigravityMode({}, {}), 'skills');
  assert.equal(
    agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'agents' }),
    'agents'
  );
  assert.equal(
    agyMode.resolveAntigravityMode(
      { antigravityMode: 'skills' },
      { CREW_ANTIGRAVITY_MODE: 'agents' }
    ),
    'skills'
  );
  assert.throws(
    () => agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'invalid' }),
    /Invalid CREW_ANTIGRAVITY_MODE: expected skills or agents/
  );

  // Installer CLI parsing
  assert.equal(installer.parseInstallerCliArgs(['--antigravity-skills']).antigravityMode, 'skills');
  assert.equal(installer.parseInstallerCliArgs(['--antigravity-agents']).antigravityMode, 'agents');
  assert.equal(installer.parseInstallerCliArgs(['--antigravity-mode=agents']).antigravityMode, 'agents');
  assert.equal(installer.parseInstallerCliArgs(['--antigravity-mode=1x']).antigravityMode, 'skills');
  assert.equal(installer.parseInstallerCliArgs(['--antigravity-mode=4x']).antigravityMode, 'agents');

  assert.throws(
    () => installer.parseInstallerCliArgs(['--antigravity-mode=bogus']),
    /Invalid --antigravity-mode: expected skills or agents/
  );
  assert.throws(
    () => installer.parseInstallerCliArgs(['--antigravity-mode=']),
    /Invalid --antigravity-mode: expected skills or agents/
  );
  assert.throws(
    () => installer.parseInstallerCliArgs(['--antigravity-mode']),
    /Invalid --antigravity-mode: expected skills or agents/
  );

  // Subprocess CLI invalid value fails closed and --help documents flags
  const sb = makeSandbox('hh-agy-cli-');
  try {
    const badRes = spawnSync(
      process.execPath,
      [INSTALLER_SCRIPT, '--antigravity-mode=invalid', '--dry-run'],
      { env: sb.env, encoding: 'utf8', timeout: 15000 }
    );
    assert.notEqual(badRes.status, 0);
    assert.match(badRes.stderr, /Invalid --antigravity-mode: expected skills or agents/);
    assert.equal(fs.existsSync(sb.crewDir), false);

    const helpRes = spawnSync(process.execPath, [INSTALLER_SCRIPT, '--help'], {
      env: sb.env,
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /--antigravity-mode=<skills\|agents>/);
    assert.match(helpRes.stdout, /--antigravity-skills/);
    assert.match(helpRes.stdout, /--antigravity-agents/);
  } finally {
    sb.cleanup();
  }
});

test('syncAllHarnesses end-to-end toggles Antigravity skills (1x) <-> agents (4x) and preserves existing GEMINI.md', () => {
  const sb = makeSandbox('hh-agy-e2e-');
  try {
    const geminiDir = path.join(sb.home, '.gemini');
    const pluginsRoot = path.join(geminiDir, 'config', 'plugins');
    const pluginDir = path.join(pluginsRoot, 'headhoncho');
    const geminiMd = path.join(geminiDir, 'GEMINI.md');

    fs.mkdirSync(pluginsRoot, { recursive: true });
    const preexistingRule = '# User Global Gemini Rules\n\nAlways keep diffs minimal.\n';
    fs.writeFileSync(geminiMd, preexistingRule, 'utf8');

    // Dry run must leave disk untouched and report mode=skills
    const dryReport = installer.syncAllHarnesses({
      env: sb.env,
      dryRun: true,
      autoPull: false,
      skipDashboard: true,
    });
    assert.equal(dryReport.antigravityMode, 'skills');
    const dryAgy = dryReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.equal(dryAgy.detected, true);
    assert.match(dryAgy.action, /mode=skills/);
    assert.match(installer.formatSyncReport(dryReport), /Antigravity Mode\s+:\s+skills/);
    assert.equal(fs.existsSync(pluginDir), false);
    assert.equal(fs.readFileSync(geminiMd, 'utf8'), preexistingRule);

    // 1. Default live sync -> skills (1x) mode
    const skillsReport = installer.syncAllHarnesses({
      env: sb.env,
      dryRun: false,
      autoPull: false,
      skipDashboard: true,
    });
    assert.equal(skillsReport.antigravityMode, 'skills');
    const skillsAgy = skillsReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.equal(skillsAgy.detected, true);
    assert.match(skillsAgy.action, /mode=skills/);

    const agentsDir = path.join(pluginDir, 'agents');
    const agentsDisabledDir = path.join(pluginDir, 'agents.disabled');
    const skillsDir = path.join(pluginDir, 'skills');

    assert.equal(fs.existsSync(agentsDir), false, 'agents/ must be removed in skills mode');
    assert.equal(fs.existsSync(agentsDisabledDir), true, 'agents.disabled/ must exist in skills mode');
    assert.ok(
      fs.readdirSync(agentsDisabledDir).some((f) => f.endsWith('.md')),
      'agents.disabled/ must contain relocated agent markdown files'
    );
    assert.equal(fs.existsSync(path.join(skillsDir, 'headhoncho', 'SKILL.md')), true, 'skills/ must remain intact');

    // Both plugin.json and .cursor-plugin/plugin.json must drop dangling "agents" pointer in skills mode
    const rootPluginSkills = JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'));
    const cursorPluginSkills = JSON.parse(
      fs.readFileSync(path.join(pluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(rootPluginSkills, 'agents'),
      false,
      'plugin.json must omit "agents" in skills mode'
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(cursorPluginSkills, 'agents'),
      false,
      '.cursor-plugin/plugin.json must omit "agents" in skills mode'
    );

    // Self-heal check: if plugin.json still had "agents" while agents/ was already moved, skills mode removes it idempotently
    rootPluginSkills.agents = './agents';
    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify(rootPluginSkills, null, 2) + '\n', 'utf8');
    const healRes = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
    assert.equal(healRes.changed, true);
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8')),
        'agents'
      ),
      false,
      'skills mode must self-heal dangling "agents" in plugin.json even when agents/ was already relocated'
    );

    const mdAfterSkills = fs.readFileSync(geminiMd, 'utf8');
    assert.ok(mdAfterSkills.includes('# User Global Gemini Rules'), 'Existing GEMINI.md heading preserved');
    assert.ok(mdAfterSkills.includes('Always keep diffs minimal.'), 'Existing GEMINI.md rule preserved');
    assert.ok(mdAfterSkills.includes(agyMode.RULE_START_MARKER), 'Fenced 1x rule start marker added');
    assert.ok(mdAfterSkills.includes(agyMode.RULE_END_MARKER), 'Fenced 1x rule end marker added');
    assert.match(mdAfterSkills, /define_subagent/);
    assert.match(mdAfterSkills, /--antigravity-mode=agents/);

    // 2. Flip to agents (4x) mode via CREW_ANTIGRAVITY_MODE or explicit option
    const agentsReport = installer.syncAllHarnesses({
      env: sb.env,
      dryRun: false,
      autoPull: false,
      skipDashboard: true,
      antigravityMode: 'agents',
    });
    assert.equal(agentsReport.antigravityMode, 'agents');
    const agentsAgy = agentsReport.results.find((r) => r.harness === 'Antigravity CLI');
    assert.match(agentsAgy.action, /mode=agents/);

    assert.equal(fs.existsSync(agentsDir), true, 'agents/ must be restored in agents mode');
    assert.equal(fs.existsSync(agentsDisabledDir), false, 'agents.disabled/ must be removed in agents mode');
    assert.ok(
      fs.readdirSync(agentsDir).some((f) => f.endsWith('.md')),
      'restored agents/ must contain agent markdown files'
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8')).agents,
      './agents',
      'plugin.json must restore "agents": "./agents" in agents mode'
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(pluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')).agents,
      './agents',
      '.cursor-plugin/plugin.json must restore "agents": "./agents" in agents mode'
    );

    const mdAfterAgents = fs.readFileSync(geminiMd, 'utf8');
    assert.equal(mdAfterAgents.includes(agyMode.RULE_START_MARKER), false, 'Fenced block removed in agents mode');
    assert.equal(mdAfterAgents.includes(agyMode.RULE_END_MARKER), false, 'Fenced end marker removed in agents mode');
    assert.equal(mdAfterAgents, preexistingRule, 'Pre-existing GEMINI.md content preserved identically');
  } finally {
    sb.cleanup();
  }
});

test('syncAllHarnesses does not create or mutate .gemini/GEMINI.md when Antigravity is not installed', () => {
  const sb = makeSandbox('hh-agy-absent-');
  try {
    const geminiMd = path.join(sb.home, '.gemini', 'GEMINI.md');
    const report = installer.syncAllHarnesses({
      env: sb.env,
      dryRun: false,
      autoPull: false,
      skipDashboard: true,
    });
    const agy = report.results.find((r) => r.harness === 'Antigravity CLI');
    assert.equal(agy.detected, false);
    assert.equal(fs.existsSync(geminiMd), false, 'GEMINI.md must not be created when Antigravity is not installed');
  } finally {
    sb.cleanup();
  }
});

test('symlink rejection fails closed on both agents and GEMINI.md', () => {
  const sb = makeSandbox('hh-agy-symlink-');
  try {
    const outsideTarget = path.join(sb.root, 'outside-target');
    fs.mkdirSync(outsideTarget, { recursive: true });
    fs.writeFileSync(path.join(outsideTarget, 'secret.txt'), 'nope\n', 'utf8');

    // 1. Direct symlink rejection on agents/
    const pluginDir = path.join(sb.root, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.symlinkSync(outsideTarget, path.join(pluginDir, 'agents'));

    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginDir, 'skills'),
      /Refused symlink Antigravity agents directory/
    );
    assert.equal(fs.existsSync(path.join(outsideTarget, 'secret.txt')), true);

    // 2. Direct symlink rejection on agents.disabled/
    const pluginDir2 = path.join(sb.root, 'plugin2');
    fs.mkdirSync(pluginDir2, { recursive: true });
    fs.symlinkSync(outsideTarget, path.join(pluginDir2, 'agents.disabled'));
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginDir2, 'agents'),
      /Refused symlink Antigravity agents\.disabled directory/
    );

    // 2b. Nested symlink inside agents.disabled/ fails closed
    const pluginDirNested = path.join(sb.root, 'plugin-nested');
    fs.mkdirSync(path.join(pluginDirNested, 'agents.disabled'), { recursive: true });
    fs.symlinkSync(
      path.join(outsideTarget, 'secret.txt'),
      path.join(pluginDirNested, 'agents.disabled', 'sneaky.md')
    );
    assert.throws(
      () => agyMode.applyAntigravityPluginMode(pluginDirNested, 'agents'),
      /Refused nested symlink/
    );

    // 3. Direct symlink rejection on GEMINI.md
    const geminiDir = path.join(sb.home, '.gemini');
    fs.mkdirSync(geminiDir, { recursive: true });
    const outsideFile = path.join(sb.root, 'outside-gemini.md');
    fs.writeFileSync(outsideFile, '# Outside\n', 'utf8');
    fs.symlinkSync(outsideFile, path.join(geminiDir, 'GEMINI.md'));

    assert.throws(
      () => agyMode.syncAntigravityGlobalRule(sb.home, 'skills'),
      /Refused symlink GEMINI\.md/
    );
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), '# Outside\n');

    // 4. End-to-end syncAllHarnesses also fails closed when agents or GEMINI.md is a symlink
    const pluginsRoot = path.join(geminiDir, 'config', 'plugins');
    const agyPluginDir = path.join(pluginsRoot, 'headhoncho');
    fs.mkdirSync(agyPluginDir, { recursive: true });
    fs.symlinkSync(outsideTarget, path.join(agyPluginDir, 'agents'));

    assert.throws(
      () =>
        installer.syncAllHarnesses({
          env: sb.env,
          dryRun: false,
          autoPull: false,
          skipDashboard: true,
        }),
      /Refused symlink/
    );
  } finally {
    sb.cleanup();
  }
});
