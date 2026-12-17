'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const installer = require('../scripts/install-all');

const REPO_ROOT = path.resolve(__dirname, '..');

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function listTreeRecursive(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = path.relative(base, full);
    if (ent.isDirectory()) {
      out.push(`D:${rel}`);
      out.push(...listTreeRecursive(full, base));
    } else {
      const st = fs.statSync(full);
      out.push(`F:${rel}:${st.size}:${st.mtimeMs}`);
    }
  }
  return out.sort();
}

// ============================================================================
// 1. 8-Harness Manifests & Layout + Dynamic ESM Adapter Imports
// ============================================================================

test('8-harness plugin manifests, hooks layout, and ESM host adapters satisfy contract', async () => {
  // hooks/hooks.json must NOT exist; hooks/claude-hooks.json MUST exist
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'hooks', 'hooks.json')),
    false,
    'hooks/hooks.json must NOT exist (causes duplicate hook registration)'
  );
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'hooks', 'claude-hooks.json')),
    true,
    'hooks/claude-hooks.json MUST exist'
  );

  const claudeHooks = readJson('hooks/claude-hooks.json');
  assert.ok(claudeHooks.hooks && typeof claudeHooks.hooks === 'object');
  for (const eventName of ['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'PreToolUse']) {
    assert.ok(Array.isArray(claudeHooks.hooks[eventName]), `Missing hook event ${eventName} in claude-hooks.json`);
  }

  // plugin.json and .github/plugin/plugin.json must have NO hooks key; stray skills/plugin.json must NOT exist
  const rootPlugin = readJson('plugin.json');
  const pkgJson = readJson('package.json');
  const githubPlugin = readJson('.github/plugin/plugin.json');

  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'skills', 'plugin.json')),
    false,
    'stray skills/plugin.json must be deleted (use root plugin.json)'
  );
  assert.equal(Object.prototype.hasOwnProperty.call(rootPlugin, 'hooks'), false, 'plugin.json must not define hooks');
  assert.equal(Object.prototype.hasOwnProperty.call(githubPlugin, 'hooks'), false, '.github/plugin/plugin.json must not define hooks');
  assert.equal(rootPlugin.version, pkgJson.version, 'root plugin.json version must match package.json');
  assert.equal(rootPlugin.skills, './skills');
  assert.equal(rootPlugin.agents, './agents');
  assert.equal(githubPlugin.skills, 'skills/');

  // .claude-plugin/plugin.json references hooks/claude-hooks.json; .codex-plugin/plugin.json omits removed hooks field
  const claudePlugin = readJson('.claude-plugin/plugin.json');
  const claudeMarketplace = readJson('.claude-plugin/marketplace.json');
  const codexPlugin = readJson('.codex-plugin/plugin.json');

  assert.ok(
    Array.isArray(claudePlugin.hooks) && claudePlugin.hooks.some((h) => h.includes('hooks/claude-hooks.json')),
    '.claude-plugin/plugin.json must reference hooks/claude-hooks.json'
  );
  assert.ok(Array.isArray(claudeMarketplace.plugins) && claudeMarketplace.plugins.length >= 1);
  assert.equal(
    Object.prototype.hasOwnProperty.call(codexPlugin, 'hooks'),
    false,
    '.codex-plugin/plugin.json must not declare dead hooks field (Codex plugin_hooks removed)'
  );

  // .grok-plugin/marketplace.json points to ./ (root plugin.json)
  const grokMarketplace = readJson('.grok-plugin/marketplace.json');
  assert.ok(Array.isArray(grokMarketplace.plugins) && grokMarketplace.plugins.length >= 1);
  assert.equal(grokMarketplace.plugins[0].source, './');

  // gemini-extension.json sets contextFileName: 'AGENTS.md'
  const geminiExt = readJson('gemini-extension.json');
  assert.equal(geminiExt.name, 'headhoncho');
  assert.equal(geminiExt.contextFileName, 'AGENTS.md');

  // .github/copilot-instructions.md, .opencode/plugins/headhoncho.mjs, pi-extension/{package.json,index.js}
  assert.equal(fs.existsSync(path.join(REPO_ROOT, '.github', 'copilot-instructions.md')), true);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, '.opencode', 'plugins', 'headhoncho.mjs')), true);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'pi-extension', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'pi-extension', 'index.js')), true);
  assert.equal(readJson('pi-extension/package.json').type, 'module');

  // Dynamic ESM import() of OpenCode plugin
  const openCodeMod = await import(pathToFileURL(path.join(REPO_ROOT, '.opencode', 'plugins', 'headhoncho.mjs')).href);
  assert.equal(openCodeMod.default.id, 'headhoncho');
  assert.equal(typeof openCodeMod.default.setup, 'function');
  assert.equal(typeof openCodeMod.default.server, 'function');
  const bundledSkills = openCodeMod.loadBundledSkills();
  assert.equal(bundledSkills.length, 5, 'OpenCode adapter must load all 5 bundled HeadHoncho skills');

  const registeredSkills = [];
  const registeredCommands = [];
  const registeredHooks = [];
  await openCodeMod.default.setup({
    skill: { transform: async (fn) => fn({ add: (s) => registeredSkills.push(s) }) },
    command: { transform: async (fn) => fn({ add: (c) => registeredCommands.push(c) }) },
    session: { hook: async (name, fn) => registeredHooks.push({ name, fn }) },
  });
  assert.equal(registeredSkills.length, 5);
  assert.ok(registeredCommands.some((c) => c.name === 'headhoncho'));
  assert.ok(registeredCommands.some((c) => c.name === 'headhoncho-memory'));
  assert.deepEqual(registeredHooks.map((h) => h.name), ['context', 'compaction']);

  // Dynamic ESM import() of Pi / Oh My Pi extension
  const piMod = await import(pathToFileURL(path.join(REPO_ROOT, 'pi-extension', 'index.js')).href);
  assert.equal(typeof piMod.default, 'function');
  const badge = piMod.formatStatusBadge({ level: 'full', persona: 'mike', mode: 'chief-of-staff', busy: true });
  assert.equal(badge, '● 🏛️ headhoncho(mike|CoS): FULL');
  assert.equal(piMod.modeShortTag('acting-ceo'), 'CEO');
  assert.equal(piMod.modeShortTag('chief-of-staff'), 'CoS');

  const piCommands = [];
  const piEvents = [];
  piMod.default({
    registerCommand(name, spec) {
      piCommands.push({ name, spec });
    },
    on(event, handler) {
      piEvents.push({ event, handler });
    },
    appendEntry() {},
    sendUserMessage() {},
  });
  for (const expectedCmd of [
    'headhoncho',
    'mandate',
    'headhoncho-brief',
    'headhoncho-arbitrate',
    'headhoncho-charter',
    'headhoncho-memory',
  ]) {
    assert.ok(piCommands.some((c) => c.name === expectedCmd), `Pi extension missing command ${expectedCmd}`);
  }
  assert.ok(piEvents.some((e) => e.event === 'before_agent_start'));
});

// ============================================================================
// 2. Ruleset Parity, Shared Pitch & Zero-Local-Path / Config Hygiene
// ============================================================================

test('AGENTS.md ruleset parity, Shared Pitch verbatim match, and zero local path or legacy config hygiene', () => {
  const agentsMd = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');
  const agentsLines = agentsMd.trimEnd().split('\n');
  assert.ok(agentsLines.length <= 110, `AGENTS.md must be <= 110 lines, got ${agentsLines.length}`);

  const skillRaw = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'headhoncho', 'SKILL.md'), 'utf8');
  const skillBody = skillRaw.replace(/^---[\s\S]*?---\r?\n\r?\n?/, '');
  assert.equal(
    agentsMd,
    skillBody,
    'AGENTS.md must be byte-for-byte identical to skills/headhoncho/SKILL.md after frontmatter'
  );

  // Operational Upgrade canon coverage across AGENTS.md, skills/headhoncho, and skills/headhoncho-brief
  assert.match(agentsMd, /DECISIONS\.md/);
  assert.match(agentsMd, /YYYY-MM-DD \| headhoncho \| <call> \| <why> \| revert: <how>/);
  assert.match(agentsMd, /INV-LLM-06/);
  assert.match(agentsMd, /Done · Waiting on You · Failed · Cost/);
  assert.match(agentsMd, /what · where · diff link/);

  // Anti-Sycophancy & Grounded Candor Contract (executive-overlay.md §1.1 / Spec §4.4)
  assert.match(agentsMd, /Grounded Candor \(Anti-Sycophancy\)/);
  assert.match(agentsMd, /No filler praise/i);
  assert.match(agentsMd, /verifiable evidence/i);
  assert.match(agentsMd, /compliment sandwiches/i);
  assert.match(agentsMd, /social pressure/i);

  const briefSkill = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'headhoncho-brief', 'SKILL.md'), 'utf8');
  assert.match(briefSkill, /DECISIONS\.md/);
  assert.match(briefSkill, /Done · Waiting on You · Failed · Cost/);
  assert.match(briefSkill, /what · where · diff link/);
  assert.match(briefSkill, /INV-LLM-06/);

  // Zero harness-specific CLAUDE_PLUGIN_ROOT or hookSpecificOutput terms across AGENTS.md and all skills/*/SKILL.md
  const skillDirs = fs
    .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.deepEqual(skillDirs, [
    'headhoncho',
    'headhoncho-arbitrate',
    'headhoncho-brief',
    'headhoncho-charter',
    'headhoncho-memory',
  ]);

  const rulesetFiles = [
    path.join(REPO_ROOT, 'AGENTS.md'),
    ...skillDirs.map((d) => path.join(REPO_ROOT, 'skills', d, 'SKILL.md')),
  ];
  for (const fp of rulesetFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(/CLAUDE_PLUGIN_ROOT|hookSpecificOutput/.test(content), false, `Harness-specific term leaked into ${fp}`);
  }

  // Shared Pitch matches verbatim across package.json, all harness manifests, and README.md
  const pkg = readJson('package.json');
  const sharedPitch = pkg.description;
  assert.ok(typeof sharedPitch === 'string' && sharedPitch.length > 40);

  const manifestDescriptions = [
    ['plugin.json', readJson('plugin.json').description],
    ['.claude-plugin/plugin.json', readJson('.claude-plugin/plugin.json').description],
    ['.claude-plugin/marketplace.json (root)', readJson('.claude-plugin/marketplace.json').description],
    ['.claude-plugin/marketplace.json (plugin[0])', readJson('.claude-plugin/marketplace.json').plugins[0].description],
    ['.codex-plugin/plugin.json', readJson('.codex-plugin/plugin.json').description],
    ['.github/plugin/plugin.json', readJson('.github/plugin/plugin.json').description],
    ['.grok-plugin/marketplace.json (plugin[0])', readJson('.grok-plugin/marketplace.json').plugins[0].description],
    ['gemini-extension.json', readJson('gemini-extension.json').description],
  ];
  for (const [label, desc] of manifestDescriptions) {
    assert.equal(desc, sharedPitch, `Shared Pitch mismatch in ${label}`);
  }

  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes(sharedPitch), 'README.md must include verbatim Shared Pitch');

  // Zero local user home paths and zero divergent per-persona ~/.config/headhoncho references across all committed docs, specs, agents, skills, and hooks
  const committedFiles = [
    'AGENTS.md',
    'README.md',
    'SPEC.md',
    'CREW_PROTOCOL.md',
    '.github/copilot-instructions.md',
    ...fs.readdirSync(path.join(REPO_ROOT, 'agents')).map((f) => path.join('agents', f)),
    ...skillDirs.map((d) => path.join('skills', d, 'SKILL.md')),
    ...fs
      .readdirSync(path.join(REPO_ROOT, 'hooks'))
      .filter((f) => f.endsWith('.js') || f.endsWith('.json'))
      .map((f) => path.join('hooks', f)),
  ];

  const localHomePathRe = new RegExp(
    '(?:/' + 'Users/[A-Za-z0-9._-]+|/' + 'home/[A-Za-z0-9._-]+|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+)'
  );
  const divergentConfigRe = new RegExp('\\.config[/\\\\]' + 'headhoncho', 'i');

  for (const rel of committedFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(localHomePathRe.test(content), false, `Local user home path leaked into ${rel}`);
    assert.equal(divergentConfigRe.test(content), false, `Divergent per-persona config path leaked into ${rel}`);
  }
});

test('Graph navigation & SlopTimize standalone lazy-load contract: validate-env-first, clean opt-out, skip-when-unconfigured, zero prompt bloat/local paths, and .gitignore protection', () => {
  // (a) Standalone instructions include compact (<= 5 lines) validate-environment-first lazy-load contract for BOTH SlopTimize & Graph Nav
  const standaloneFiles = ['AGENTS.md', path.join('skills', 'headhoncho', 'SKILL.md')];
  for (const rel of standaloneFiles) {
    const raw = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    const secMatch = raw.match(/## Tooling & Graph Navigation\r?\n([\s\S]*?)(?=\r?\n## |\s*$)/);
    assert.ok(secMatch, `${rel} missing ## Tooling & Graph Navigation section`);

    const sectionBlock = `## Tooling & Graph Navigation\n${secMatch[1].trimEnd()}`;
    const sectionLines = sectionBlock.split(/\r?\n/);
    assert.ok(
      sectionLines.length <= 5,
      `${rel} ## Tooling & Graph Navigation section must be <= 5 lines (zero prompt bloat), got ${sectionLines.length}`
    );

    const body = secMatch[1].trim();
    const bulletLines = body.split(/\r?\n/);
    const toolingBullets = bulletLines.filter((l) => !/^- \*\*Micro-Spark:\*\*/.test(l)).join('\n');
    assert.ok(
      toolingBullets.length <= 650,
      `${rel} SlopTimize + Graph Nav bullets too verbose (${toolingBullets.length} chars)`
    );
    assert.ok(
      body.length <= 1130,
      `${rel} ## Tooling & Graph Navigation body too verbose (${body.length} chars)`
    );

    // Micro-Spark standalone zero-bloat hook (<= 480 UTF-8 bytes including newline)
    const microSparkLine = bulletLines.find((l) => /^- \*\*Micro-Spark:\*\*/.test(l));
    assert.ok(microSparkLine, `${rel} missing standalone Micro-Spark bullet in ## Tooling & Graph Navigation`);
    const microSparkBytes = Buffer.byteLength(`${microSparkLine}\n`, 'utf8');
    assert.ok(
      microSparkBytes <= 480,
      `${rel} Micro-Spark bullet exceeds 480 UTF-8 byte budget (${microSparkBytes} B)`
    );
    assert.ok(microSparkLine.includes('CREW_MICROSPARK=off/0'), `${rel} Micro-Spark must gate on CREW_MICROSPARK`);
    assert.ok(
      microSparkLine.includes('CREW_MICROSPARK_STANDALONE=0'),
      `${rel} Micro-Spark must gate on CREW_MICROSPARK_STANDALONE`
    );
    assert.ok(
      microSparkLine.includes('$CREW_CONFIG_DIR/microspark.json'),
      `${rel} Micro-Spark must gate on $CREW_CONFIG_DIR/microspark.json`
    );
    assert.ok(
      microSparkLine.includes('command -v crew-flashmob'),
      `${rel} Micro-Spark must verify crew-flashmob via command -v crew-flashmob`
    );
    assert.ok(
      microSparkLine.includes('persona-contract') && microSparkLine.includes('toggle') && microSparkLine.includes('--persona headhoncho'),
      `${rel} Micro-Spark must document persona-contract and toggle for --persona headhoncho`
    );
    assert.ok(
      microSparkLine.indexOf('command -v crew-flashmob') < microSparkLine.indexOf('persona-contract'),
      `${rel} Micro-Spark must verify crew-flashmob BEFORE referencing persona-contract`
    );
    assert.match(microSparkLine, /0t skip/i, `${rel} Micro-Spark must state 0-token skip`);
    assert.match(microSparkLine, /trivial/i, `${rel} Micro-Spark must skip trivial edits`);
    assert.match(microSparkLine, /When:/, `${rel} Micro-Spark must specify WHEN to use`);
    assert.match(microSparkLine, /ambiguous multi-goal/i, `${rel} Micro-Spark must list ambiguous multi-goal trigger`);
    assert.match(microSparkLine, /trade-offs/i, `${rel} Micro-Spark must list conflicting trade-offs trigger`);
    assert.match(microSparkLine, /stalled plan/i, `${rel} Micro-Spark must list stalled plan trigger`);
    assert.match(microSparkLine, /Wave 2\/standalone; no Wave 1/i, `${rel} Micro-Spark must forbid Wave 1 divergence`);
    assert.match(microSparkLine, /How:/, `${rel} Micro-Spark must specify HOW to use`);
    assert.match(microSparkLine, /0-tool/i, `${rel} Micro-Spark must require a zero-tool check`);
    assert.match(microSparkLine, /irreducible outcome/i, `${rel} Micro-Spark must include HeadHoncho first-principles lens`);
    assert.ok(
      microSparkLine.includes('SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check='),
      `${rel} Micro-Spark must include canonical SPARK_HYPOTHESIS pipe template`
    );
    assert.equal(
      microSparkLine.includes('sparks.yaml'),
      false,
      `${rel} Micro-Spark bullet must not collide with .crew/sparks.yaml automation engine`
    );

    // SlopTimize opt-out + validate-env-first + lazy-load contract
    assert.ok(body.includes('CREW_SLOPTIMIZE_MODE=disabled'), `${rel} must honor CREW_SLOPTIMIZE_MODE=disabled`);
    assert.ok(body.includes('ST_DISABLED=1'), `${rel} must honor ST_DISABLED=1`);
    assert.ok(body.includes('command -v st'), `${rel} must validate st binary via command -v st`);
    assert.ok(body.includes('sloptimize.md'), `${rel} must reference sloptimize.md`);
    assert.ok(body.includes('$CREW_SLOPTIMIZE_PROMPT'), `${rel} must support $CREW_SLOPTIMIZE_PROMPT`);
    assert.ok(
      body.includes('executiveModel.sloptimizePromptPath'),
      `${rel} must support executiveModel.sloptimizePromptPath`
    );
    assert.match(body, /zero `st`/i, `${rel} must state zero st prefixing when disabled/absent`);
    assert.ok(
      body.indexOf('command -v st') < body.indexOf('sloptimize.md'),
      `${rel} must validate st BEFORE referencing lazy-load of sloptimize.md`
    );

    // Explicit skip-on-non-code / single-file / unconfigured-repo wording
    assert.match(body, /skip\b[^.\n]*non-code/i, `${rel} must explicitly skip non-code governance/brief turns`);
    assert.match(body, /unconfigured/i, `${rel} must explicitly skip unconfigured repos`);
    assert.match(body, /skip cleanly/i, `${rel} must skip cleanly when graph tooling is inactive`);

    // Validate-environment-first before lazy-loading graph-navigation.md
    assert.ok(body.includes('CREW_GRAPH_NAVIGATION_MODE!=disabled'), `${rel} must honor CREW_GRAPH_NAVIGATION_MODE`);
    assert.ok(body.includes('command -v st crew-graph'), `${rel} must validate binaries via command -v st crew-graph`);
    assert.ok(body.includes('test -f .crew/graph.json'), `${rel} must validate canonical graph via test -f .crew/graph.json`);
    assert.ok(body.includes('--owner headhoncho --respect-owner'), `${rel} must tag solo builds with --owner headhoncho --respect-owner`);
    assert.ok(body.includes('crew-flashmob'), `${rel} must yield graph writes to crew-flashmob when owned`);
    assert.ok(body.includes('st graph stats'), `${rel} must validate server graph via st graph stats`);
    assert.ok(body.includes('graph-navigation.md'), `${rel} must reference graph-navigation.md`);
    assert.ok(body.includes('$CREW_GRAPH_NAVIGATION_PROMPT'), `${rel} must support $CREW_GRAPH_NAVIGATION_PROMPT`);
    assert.ok(
      body.includes('executiveModel.graphNavigationPromptPath'),
      `${rel} must support executiveModel.graphNavigationPromptPath`
    );
    assert.ok(body.includes('$CREW_CONFIG_DIR/registry.json'), `${rel} must reference $CREW_CONFIG_DIR/registry.json`);
    assert.match(body, /ONLY when active/i, `${rel} must gate lazy-load strictly on active validated tooling`);

    // Ordering: environment validation MUST precede lazy-load pointer
    assert.ok(
      body.indexOf('command -v st crew-graph') < body.indexOf('graph-navigation.md'),
      `${rel} must validate environment BEFORE referencing lazy-load of graph-navigation.md`
    );
  }

  // (b) Zero eager full-guide prompt bloat and zero hardcoded local home paths across committed files
  const eagerFullGuidePatterns = [
    /Crew Graph Navigation \(On-Demand Tool Guide\)/i,
    /SlopTimize \(`st`\) — On-Demand Token-Savings Tool Guide/i,
    /\bst\s+rustygraphify\s+(?:query|explain|path|stats|scan)\b/,
    /\bst\s+graph\s+(?:query|path)\b/,
    /\bst\s+search\s+--no-graph\b/,
    /\bst\s+tee\s+--key\b/,
    /\bst\s+gain\s+--history\b/,
    /--budget\s+600\b/,
    /--update\s+--no-llm\b/,
  ];
  const promptSurfaceFiles = [
    'AGENTS.md',
    '.github/copilot-instructions.md',
    ...fs.readdirSync(path.join(REPO_ROOT, 'rules')).filter((f) => f.endsWith('.mdc')).map((f) => path.join('rules', f)),
    ...fs.readdirSync(path.join(REPO_ROOT, 'agents')).filter((f) => f.endsWith('.md')).map((f) => path.join('agents', f)),
    ...fs
      .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join('skills', d.name, 'SKILL.md')),
  ];
  for (const rel of promptSurfaceFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    for (const pat of eagerFullGuidePatterns) {
      assert.equal(pat.test(content), false, `Eager full-guide graph prompt bloat (${pat}) found in ${rel}`);
    }
  }

  const allCommittedTextFiles = [
    ...promptSurfaceFiles,
    'README.md',
    'SPEC.md',
    'CREW_PROTOCOL.md',
    '.gitignore',
    ...fs.readdirSync(path.join(REPO_ROOT, 'hooks')).filter((f) => f.endsWith('.js') || f.endsWith('.json')).map((f) => path.join('hooks', f)),
    ...fs.readdirSync(path.join(REPO_ROOT, 'scripts')).filter((f) => f.endsWith('.js')).map((f) => path.join('scripts', f)),
    path.join('pi-extension', 'index.js'),
    path.join('.opencode', 'plugins', 'headhoncho.mjs'),
  ];
  const localHomePathRe = new RegExp(
    '(?:/' + 'Users/[A-Za-z0-9._-]+|/' + 'home/[A-Za-z0-9._-]+|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+)'
  );
  const privateGraphRepoRe = /github\.com\/openasocket\/rustygraphify|openasocket\/rustygraphify/i;
  for (const rel of allCommittedTextFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(localHomePathRe.test(content), false, `Hardcoded local home path leaked into ${rel}`);
    assert.equal(privateGraphRepoRe.test(content), false, `Private rustygraphify repo URL leaked into ${rel}`);
  }

  // (c) .gitignore protects /.crew/graph.json, /.propellerhead-graph/, /rustygraphify-out/, and .sloptimize/ with no negation override
  const gitignoreLines = fs
    .readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());
  assert.ok(gitignoreLines.includes('/.crew/graph.json'), '.gitignore must include /.crew/graph.json');
  assert.ok(gitignoreLines.includes('/.propellerhead-graph/'), '.gitignore must include /.propellerhead-graph/');
  assert.ok(gitignoreLines.includes('/rustygraphify-out/'), '.gitignore must include /rustygraphify-out/');
  assert.ok(gitignoreLines.includes('.sloptimize/'), '.gitignore must include .sloptimize/');
  assert.equal(
    gitignoreLines.some((l) => l.startsWith('!') && (l.includes('rustygraphify-out') || l.includes('.crew/graph.json'))),
    false,
    '.gitignore must not negate graph output paths'
  );
});

// ============================================================================
// 3. Vendored Visual Assets Verification
// ============================================================================

test('Vendored Dual Adaptive visual assets exist with valid PNG/SVG/ICO signatures and README links resolve', () => {
  const bases = [
    'logo',
    'badge',
    'badge-mike',
    'badge-michele',
    'seal',
    'seal-mike',
    'seal-michele',
    'mike',
    'michele',
  ];

  const expectedSvgs = [];
  const expectedPngs = [
    'assets/icons/favicon-16x16.png',
    'assets/icons/favicon-32x32.png',
    'assets/icons/favicon-48x48.png',
    'assets/icons/apple-touch-icon.png',
    'assets/icons/icon-192.png',
    'assets/icons/icon-512.png',
    'assets/icons/icon-1024.png',
  ];

  for (const base of bases) {
    expectedSvgs.push(`assets/${base}.svg`, `assets/${base}-dark.svg`);
    expectedPngs.push(`assets/${base}.png`, `assets/${base}-dark.png`);
  }
  for (const sealBase of ['seal', 'seal-mike', 'seal-michele']) {
    expectedSvgs.push(`assets/${sealBase}-light.svg`);
    expectedPngs.push(`assets/${sealBase}-light.png`);
  }

  for (const rel of expectedSvgs) {
    const fp = path.join(REPO_ROOT, rel);
    assert.equal(fs.existsSync(fp), true, `Missing vendored SVG: ${rel}`);
    const content = fs.readFileSync(fp, 'utf8');
    assert.match(content, /<svg\b[^>]*>/, `Invalid SVG opening tag in ${rel}`);
    assert.match(content, /<\/svg>\s*$/, `Invalid SVG closing tag in ${rel}`);
  }

  for (const rel of expectedPngs) {
    const fp = path.join(REPO_ROOT, rel);
    assert.equal(fs.existsSync(fp), true, `Missing vendored PNG: ${rel}`);
    const buf = fs.readFileSync(fp);
    assert.ok(buf.length > 64, `PNG too small: ${rel}`);
    assert.deepEqual(
      [buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7]],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      `Invalid PNG signature in ${rel}`
    );
  }

  for (const rel of ['favicon.ico', 'assets/favicon.ico']) {
    const fp = path.join(REPO_ROOT, rel);
    assert.equal(fs.existsSync(fp), true, `Missing ICO: ${rel}`);
    const buf = fs.readFileSync(fp);
    assert.equal(buf.readUInt16LE(0), 0, `Invalid ICO reserved header in ${rel}`);
    assert.equal(buf.readUInt16LE(2), 1, `Invalid ICO type header in ${rel}`);
    assert.ok(buf.readUInt16LE(4) >= 3, `Expected multi-resolution ICO (>=3 images) in ${rel}`);
  }

  // SYNC_ITEMS must include 'assets', 'favicon.ico', and '.crew'
  assert.ok(installer.SYNC_ITEMS.includes('assets'), 'SYNC_ITEMS must include assets');
  assert.ok(installer.SYNC_ITEMS.includes('favicon.ico'), 'SYNC_ITEMS must include favicon.ico');
  assert.ok(installer.SYNC_ITEMS.includes('.crew'), 'SYNC_ITEMS must include .crew');

  // .crew/sparks.example.yaml exists, contains >= 2 Crew Spark recipes, and passes censorship hygiene
  const sparksExamplePath = path.join(REPO_ROOT, '.crew', 'sparks.example.yaml');
  assert.equal(fs.existsSync(sparksExamplePath), true, 'Missing .crew/sparks.example.yaml');
  const sparksExampleText = fs.readFileSync(sparksExamplePath, 'utf8');
  assert.equal(sparksExampleText.includes('\r'), false, '.crew/sparks.example.yaml must be LF-only');
  assert.match(sparksExampleText, /\{\{SPARK_/);
  const sparkNameMatches = sparksExampleText.match(/^\s*-\s+name:\s*\S+/gm) || [];
  assert.ok(
    sparkNameMatches.length >= 2 && sparkNameMatches.length <= 5,
    `Expected 2-5 sample sparks in .crew/sparks.example.yaml, found ${sparkNameMatches.length}`
  );
  const { findSensitiveMatch } = require('../hooks/ledger');
  assert.equal(
    findSensitiveMatch(sparksExampleText),
    null,
    '.crew/sparks.example.yaml must not contain raw URLs, IPs, emails, secrets, or local paths'
  );

  // Every local assets/... image referenced in README.md exists on disk
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  const refs = new Set();
  const attrRe = /(?:src|srcset)=["'](assets\/[^"']+)["']/g;
  let m;
  while ((m = attrRe.exec(readme)) !== null) {
    refs.add(m[1]);
  }
  assert.ok(refs.size >= 4, `Expected README.md to embed >= 4 local asset references, found ${refs.size}`);
  for (const rel of refs) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), true, `README.md references missing asset: ${rel}`);
  }
});

// ============================================================================
// 4. Hermetic Installer Security (scripts/install-all.js)
// ============================================================================

test('resolveCmdShim & buildSafeSpawnSpec resolve contained npm .cmd shims safely and reject hostile inputs fail-closed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-shim-'));
  try {
    // Valid npm .cmd shim pointing to a contained .js file
    const pkgDir = path.join(tmp, 'node_modules', 'demo-cli');
    fs.mkdirSync(pkgDir, { recursive: true });
    const cliJs = path.join(pkgDir, 'cli.js');
    fs.writeFileSync(cliJs, '#!/usr/bin/env node\nconsole.log("ok");\n');

    const validCmd = path.join(tmp, 'demo.cmd');
    fs.writeFileSync(
      validCmd,
      '@ECHO off\r\n"%~dp0\\node_modules\\demo-cli\\cli.js" %*\r\n'
    );

    const resolved = installer.resolveCmdShim(validCmd);
    assert.ok(resolved);
    assert.equal(resolved.command, process.execPath);
    assert.equal(resolved.scriptPath, fs.realpathSync(cliJs));

    const spec = installer.buildSafeSpawnSpec(validCmd, ['--version']);
    assert.equal(spec.ok, true);
    assert.equal(spec.command, process.execPath);
    assert.equal(spec.shell, false);
    assert.equal(spec.resolvedFromShim, true);
    assert.deepEqual(spec.args, [fs.realpathSync(cliJs), '--version']);

    // Path-traversal .cmd shim rejected
    const outsideJs = path.join(os.tmpdir(), `outside-${Date.now()}.js`);
    fs.writeFileSync(outsideJs, 'console.log("escape");\n');
    try {
      const traversalCmd = path.join(tmp, 'escape.cmd');
      fs.writeFileSync(traversalCmd, `@ECHO off\r\n"%dp0%\\..\\${path.basename(outsideJs)}" %*\r\n`);
      assert.equal(installer.resolveCmdShim(traversalCmd), null);
      const travSpec = installer.buildSafeSpawnSpec(traversalCmd, []);
      assert.equal(travSpec.ok, false);
    } finally {
      fs.rmSync(outsideJs, { force: true });
    }

    // Unresolvable .cmd/.bat shim rejected fail-closed (never falls back to cmd.exe)
    const rawBat = path.join(tmp, 'raw.bat');
    fs.writeFileSync(rawBat, '@echo off\r\ncalc.exe\r\n');
    assert.equal(installer.resolveCmdShim(rawBat), null);
    const rawSpec = installer.buildSafeSpawnSpec(rawBat, ['--help']);
    assert.equal(rawSpec.ok, false);

    // Trailing dots / spaces rejected on .cmd/.bat
    assert.equal(installer.buildSafeSpawnSpec(`${validCmd}.`, []).ok, false);
    assert.equal(installer.buildSafeSpawnSpec(`${validCmd} `, []).ok, false);

    // Shell metacharacters rejected in .cmd args and path
    for (const badArg of ['foo&calc', 'a|b', 'a;b', '$(whoami)', '`id`', 'x>y', 'a%PATH%']) {
      const bad = installer.buildSafeSpawnSpec(validCmd, [badArg]);
      assert.equal(bad.ok, false, `Must reject shell metacharacter arg: ${badArg}`);
    }

    // NUL / CR / LF rejected in any executable or arg
    assert.equal(installer.buildSafeSpawnSpec('/usr/bin/git\n', ['status']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec('/usr/bin/git', ['status\r']).ok, false);
    assert.equal(installer.buildSafeSpawnSpec('/usr/bin/git', ['status\0']).ok, false);

    // Normal native executable returns shell: false
    const nativeSpec = installer.buildSafeSpawnSpec('/usr/bin/git', ['status']);
    assert.equal(nativeSpec.ok, true);
    assert.equal(nativeSpec.shell, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('mergeGrokEnabledPluginsToml enforces ^[a-z0-9-]+$, preserves sibling Crew plugins across comments/multi-line arrays, and collapses duplicates', () => {
  // Reject invalid / TOML-injection plugin IDs
  for (const badId of ['bad"\n[evil]', 'BadUpper', '../escape', '-leading', 'trailing-', 'a b', '']) {
    assert.throws(
      () => installer.mergeGrokEnabledPluginsToml('', badId),
      /Invalid pluginId/i,
      `Must reject invalid pluginId: ${JSON.stringify(badId)}`
    );
  }

  // Preserves sibling Crew plugins across single-line & multi-line arrays with # comments and collapses duplicates
  const inputToml = [
    '[general]',
    'theme = "dark"',
    '',
    '[plugins] # crew plugins',
    '# enabled = ["should-be-ignored-in-comment"]',
    'enabled = [',
    '  "neckbeard", # core security',
    '  "rainmaker",',
    '  "invalid_id_filtered",',
    ']',
    'enabled = ["neckbeard", "hipster"] # duplicate key to collapse',
    '',
    '[other]',
    'flag = true',
    '',
  ].join('\n');

  const merged = installer.mergeGrokEnabledPluginsToml(inputToml, 'headhoncho');
  const enabledLines = merged.split('\n').filter((l) => /^enabled\s*=/.test(l.trim()));
  assert.equal(enabledLines.length, 1, `Expected duplicate enabled arrays to collapse into 1 line, got:\n${merged}`);
  assert.equal(
    enabledLines[0],
    'enabled = ["neckbeard", "rainmaker", "hipster", "headhoncho"]'
  );
  assert.match(merged, /\[general\]\ntheme = "dark"/);
  assert.match(merged, /\[other\]\nflag = true/);
  assert.equal(merged.includes('should-be-ignored-in-comment'), true); // comment preserved untouched
  assert.equal(enabledLines[0].includes('should-be-ignored-in-comment'), false);
  assert.equal(enabledLines[0].includes('invalid_id_filtered'), false);

  // Creates [plugins] section cleanly when absent
  const fresh = installer.mergeGrokEnabledPluginsToml('theme = "ivory"\n', 'headhoncho');
  assert.match(fresh, /\[plugins\]\nenabled = \["headhoncho"\]\n$/);
});

test('syncAllHarnesses prunes superseded Claude/Codex/Grok caches in isolated temp HOME and leaves disk untouched under dryRun: true', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-install-'));
  try {
    // Seed all 8 harness dirs + stale superseded caches in isolated temp HOME
    const claudeStale = path.join(tmpHome, '.claude', 'plugins', 'cache', 'headhoncho', 'headhoncho', '0.0.1');
    const codexStale = path.join(tmpHome, '.codex', 'plugins', 'cache', 'headhoncho', 'headhoncho', '0.0.1');
    const codexTemp = path.join(tmpHome, '.codex', 'plugins', 'cache', 'headhoncho', 'plugin-install-stale');
    const grokStale = path.join(tmpHome, '.grok', 'installed-plugins', 'headhoncho-old');

    fs.mkdirSync(claudeStale, { recursive: true });
    fs.writeFileSync(path.join(claudeStale, 'stale.txt'), 'old\n');

    fs.mkdirSync(codexStale, { recursive: true });
    fs.writeFileSync(path.join(codexStale, 'stale.txt'), 'old\n');
    fs.mkdirSync(codexTemp, { recursive: true });
    fs.writeFileSync(path.join(codexTemp, 'tmp.txt'), 'tmp\n');

    fs.mkdirSync(grokStale, { recursive: true });
    fs.writeFileSync(path.join(grokStale, 'package.json'), JSON.stringify({ version: '0.0.1' }));
    fs.writeFileSync(
      path.join(tmpHome, '.grok', 'installed-plugins', 'registry.json'),
      JSON.stringify({
        version: 1,
        repos: {
          'headhoncho-old': { path: grokStale, plugins: { headhoncho: {} } },
          'neckbeard-local': { path: '/keep', plugins: { neckbeard: {} } },
        },
      })
    );
    fs.writeFileSync(path.join(tmpHome, '.grok', 'config.toml'), '[plugins]\nenabled = ["neckbeard"]\n');

    // Also seed the remaining harnesses so all 8 are detected in tempHome
    fs.mkdirSync(path.join(tmpHome, '.gemini', 'config', 'plugins'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.gemini', 'extensions'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.copilot', 'plugins'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.pi', 'agent', 'extensions'), { recursive: true });
    fs.mkdirSync(path.join(tmpHome, '.config', 'opencode', 'plugins'), { recursive: true });

    const tempEnv = {
      PATH: '',
      HOME: tmpHome,
      USERPROFILE: tmpHome,
      XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
    };

    // 1. dryRun: true MUST NOT mutate the filesystem at all
    const beforeDryTree = listTreeRecursive(tmpHome);
    const dryReport = installer.syncAllHarnesses({ env: tempEnv, dryRun: true });
    const afterDryTree = listTreeRecursive(tmpHome);
    assert.equal(dryReport.dryRun, true);
    assert.equal(dryReport.results.length, 9);
    assert.deepEqual(afterDryTree, beforeDryTree, 'syncAllHarnesses({ dryRun: true }) must not mutate filesystem');

    // Also verify dryRun: true with default host env completes cleanly
    const hostDryReport = installer.syncAllHarnesses({ dryRun: true });
    assert.equal(hostDryReport.dryRun, true);
    assert.equal(hostDryReport.results.length, 9);
    assert.match(installer.formatSyncReport(hostDryReport), /DRY RUN/);

    // 2. Real sync against isolated temp HOME prunes superseded caches & keeps only current version
    const liveReport = installer.syncAllHarnesses({ env: tempEnv, dryRun: false, autoPull: false, skipCli: true });
    assert.equal(liveReport.dryRun, false);
    assert.equal(liveReport.version, '0.2.5');
    assert.equal(liveReport.results.filter((r) => r.detected).length, 8);

    // Claude Code: ONLY 0.2.5 remains under cache/headhoncho/headhoncho/
    const claudeVersions = fs.readdirSync(path.join(tmpHome, '.claude', 'plugins', 'cache', 'headhoncho', 'headhoncho'));
    assert.deepEqual(claudeVersions, ['0.2.5']);
    assert.equal(
      fs.existsSync(path.join(tmpHome, '.claude', 'plugins', 'cache', 'headhoncho', 'headhoncho', '0.2.5', 'assets', 'logo.svg')),
      true
    );

    // OpenAI Codex: ONLY 0.2.5 remains AND plugin-install-stale is pruned
    const codexVersions = fs.readdirSync(path.join(tmpHome, '.codex', 'plugins', 'cache', 'headhoncho', 'headhoncho'));
    assert.deepEqual(codexVersions, ['0.2.5']);
    assert.equal(fs.existsSync(codexTemp), false, 'Leftover plugin-install-stale must be pruned');

    // Grok CLI: headhoncho-old pruned, ONLY canonical headhoncho-local remains, neckbeard preserved in config.toml & registry.json
    const grokDirs = fs
      .readdirSync(path.join(tmpHome, '.grok', 'installed-plugins'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    assert.deepEqual(grokDirs, ['headhoncho-local']);

    const grokReg = JSON.parse(fs.readFileSync(path.join(tmpHome, '.grok', 'installed-plugins', 'registry.json'), 'utf8'));
    assert.equal(Object.prototype.hasOwnProperty.call(grokReg.repos, 'headhoncho-old'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(grokReg.repos, 'headhoncho-local'), true);
    assert.equal(Object.prototype.hasOwnProperty.call(grokReg.repos, 'neckbeard-local'), true);

    const grokToml = fs.readFileSync(path.join(tmpHome, '.grok', 'config.toml'), 'utf8');
    assert.match(grokToml, /enabled = \["neckbeard", "headhoncho"\]/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. Canon §4.5 Self-Describing Manifest & Atomic Drop-In Presence Registry
// ============================================================================

test('crew-persona.json matches locked Canon §4.5 schema, package.json version, and actual skills/ directories', () => {
  const pkg = readJson('package.json');
  const manifestPath = path.join(REPO_ROOT, 'crew-persona.json');
  assert.equal(fs.existsSync(manifestPath), true, 'Missing repo-root crew-persona.json');

  const manifest = installer.loadAndValidatePersonaManifest(manifestPath);
  const actualSkills = fs
    .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.id, 'headhoncho');
  assert.equal(manifest.handle, 'HeadHoncho');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.kind, 'universal');
  assert.equal(manifest.squad, 'governance');
  assert.equal(manifest.pipelinePriority, 10);
  assert.equal(manifest.storeFile, '.headhoncho.json');
  assert.equal(manifest.wireEnvelope, '[HEADHONCHO-DECISION]');
  assert.deepEqual(manifest.alterEgos, [
    { id: 'mike', name: 'Mandate Mike' },
    { id: 'michele', name: 'Mandate Michele' },
  ]);
  assert.equal(manifest.themePosture, 'dual-adaptive');
  assert.deepEqual(manifest.gates, ['Charter-Aligned', 'Decisive', 'Accountable']);
  assert.equal(
    manifest.pushbackDomain,
    'Charter drift, unresolved cross-VP stalemates, Chairman Veto boundaries, portfolio budget overrun'
  );
  assert.deepEqual([...manifest.skills].sort(), actualSkills);
  assert.equal(manifest.memoryNamespace, 'memory/agents/headhoncho');
  assert.equal(manifest.enclaveAware, true);
  assert.equal(manifest.installerScript, 'scripts/install-all.js');
  assert.deepEqual(manifest.installerTargets, {
    schemaVersion: 1,
    flag: '--harness',
    format: 'csv',
    harnesses: ['claude', 'codex', 'copilot', 'grok', 'antigravity', 'gemini', 'pi', 'opencode', 'cursor'],
  });
  assert.ok(installer.SYNC_ITEMS.includes('crew-persona.json'), 'SYNC_ITEMS must include crew-persona.json');
});

test('scripts/install-all.js atomically writes $CREW_CONFIG_DIR/registry/personas/headhoncho.json + presence.jsonl and writes nothing on --dry-run', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-reg-'));
  const tmpHome = path.join(tmpRoot, 'home');
  const crewDir = path.join(tmpRoot, 'crew-cfg');
  fs.mkdirSync(tmpHome, { recursive: true });

  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: tmpHome,
    USERPROFILE: tmpHome,
    XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
    CREW_CONFIG_DIR: crewDir,
  };

  try {
    const expectedDescriptor = path.join(crewDir, 'registry', 'personas', 'headhoncho.json');
    const expectedPresence = path.join(crewDir, 'registry', 'presence.jsonl');

    // 1. CLI --dry-run logs target path cleanly and creates ZERO files/dirs under CREW_CONFIG_DIR
    const dryCli = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'install-all.js'), '--dry-run', '--no-pull'],
      { env, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(dryCli.status, 0, `install-all.js --dry-run failed: ${dryCli.stderr}`);
    assert.match(dryCli.stdout, /DRY RUN/);
    assert.ok(
      dryCli.stdout.includes(expectedDescriptor),
      `--dry-run output must log target descriptor path ${expectedDescriptor}, got:\n${dryCli.stdout}`
    );
    assert.equal(fs.existsSync(crewDir), false, '--dry-run must NOT create CREW_CONFIG_DIR');
    assert.equal(fs.existsSync(expectedDescriptor), false, '--dry-run must NOT write headhoncho.json');
    assert.equal(fs.existsSync(expectedPresence), false, '--dry-run must NOT write presence.jsonl');

    // 2. Live sync writes ONLY headhoncho.json (atomic tmp+rename) and appends one <4096B LF-only JSONL presence event
    // Pre-seed a sibling persona descriptor to prove HeadHoncho never overwrites sibling descriptors
    const personasDir = path.join(crewDir, 'registry', 'personas');
    fs.mkdirSync(personasDir, { recursive: true });
    const siblingPath = path.join(personasDir, 'neckbeard.json');
    const siblingPayload = JSON.stringify({ id: 'neckbeard', storeFile: '.neckbeard.json' }) + '\n';
    fs.writeFileSync(siblingPath, siblingPayload, 'utf8');

    const liveReport = installer.syncAllHarnesses({
      env: { ...env, PATH: '' },
      dryRun: false,
      autoPull: false,
      skipCli: true,
    });
    assert.equal(liveReport.registry.registered, true);
    assert.equal(liveReport.registry.descriptorPath, expectedDescriptor);
    assert.equal(liveReport.registry.presenceLogPath, expectedPresence);

    // Descriptor written cleanly with zero leftover .tmp files and sibling untouched
    const personaFiles = fs.readdirSync(personasDir).sort();
    assert.deepEqual(personaFiles, ['headhoncho.json', 'neckbeard.json']);
    assert.equal(fs.readFileSync(siblingPath, 'utf8'), siblingPayload);

    const writtenDesc = JSON.parse(fs.readFileSync(expectedDescriptor, 'utf8'));
    assert.equal(writtenDesc.id, 'headhoncho');
    assert.equal(writtenDesc.pipelinePriority, 10);
    assert.equal(writtenDesc.storeFile, '.headhoncho.json');
    assert.equal(writtenDesc.wireEnvelope, '[HEADHONCHO-DECISION]');
    assert.equal(
      Object.prototype.hasOwnProperty.call(writtenDesc, 'installerTargets'),
      false,
      'Drop-in registry descriptor must strip installerTargets for Rust #[serde(deny_unknown_fields)] compatibility'
    );

    // Presence JSONL event strictly < 4096B, LF-only, required fields present
    const presenceRaw = fs.readFileSync(expectedPresence, 'utf8');
    assert.equal(presenceRaw.includes('\r'), false, 'presence.jsonl must be LF-only');
    assert.equal(presenceRaw.endsWith('\n'), true, 'presence.jsonl must end with LF');
    const lines = presenceRaw.trim().split('\n');
    assert.equal(lines.length, 1);
    assert.ok(Buffer.byteLength(lines[0] + '\n', 'utf8') < 4096);
    const ev = JSON.parse(lines[0]);
    assert.equal(ev.event, 'installed');
    assert.equal(ev.id, 'headhoncho');
    assert.equal(ev.handle, 'HeadHoncho');
    assert.equal(ev.version, '0.2.5');
    assert.equal(ev.pipelinePriority, 10);
    assert.equal(ev.storeFile, '.headhoncho.json');
    assert.ok(!Number.isNaN(Date.parse(ev.tsIso)), 'presence event tsIso must be valid ISO timestamp');

    // Second registration appends a second LF-only event line cleanly
    installer.registerCrewPresence({ env, dryRun: false });
    const linesAfterSecond = fs.readFileSync(expectedPresence, 'utf8').trim().split('\n');
    assert.equal(linesAfterSecond.length, 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('scripts/install-all.js --harness / --harnesses selectively targets only selected harnesses, rejects invalid IDs fail-closed, preserves labels, and strips installerTargets from drop-in descriptor', () => {
  // 1. CLI argument parsing: repeatable, CSV, = form, --harnesses alias, cursor, and fail-closed rejections
  assert.deepEqual(installer.parseInstallerCliArgs(['--harness', 'claude']).harnesses, ['claude']);
  assert.deepEqual(installer.parseInstallerCliArgs(['--harness=claude,codex']).harnesses, ['claude', 'codex']);
  assert.deepEqual(installer.parseInstallerCliArgs(['--harnesses', 'copilot,grok']).harnesses, ['copilot', 'grok']);
  assert.deepEqual(installer.parseInstallerCliArgs(['--harnesses=antigravity,gemini']).harnesses, ['antigravity', 'gemini']);
  assert.deepEqual(
    installer.parseInstallerCliArgs(['--harness', 'pi', '--harness=opencode,cursor', '--harnesses', 'pi']).harnesses,
    ['pi', 'opencode', 'cursor']
  );

  for (const badArgs of [
    ['--harness', 'bogus'],
    ['--harness=bogus'],
    ['--harnesses', 'claude,bogus'],
    ['--harnesses=bogus'],
    ['--harness='],
    ['--harnesses='],
    ['--harness'],
    ['--harnesses'],
    ['--harness', '--dry-run'],
    ['--harness', 'claude,'],
    ['--harness=,claude'],
  ]) {
    assert.throws(
      () => installer.parseInstallerCliArgs(badArgs),
      /Invalid --harness/i,
      `Must reject invalid harness args: ${JSON.stringify(badArgs)}`
    );
  }

  // Help text documents --harness <id[,id...]>
  const helpText = installer.formatCliHelp();
  assert.match(helpText, /--harness <id\[,id\.\.\.\]>/);

  // 2. End-to-end CLI execution in isolated HOME with all 9 harness dirs seeded
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-harness-select-'));
  const tmpHome = path.join(tmpRoot, 'home');
  const crewDir = path.join(tmpRoot, 'crew-cfg');
  fs.mkdirSync(tmpHome, { recursive: true });

  try {
    const claudeDir = path.join(tmpHome, '.claude');
    const codexStale = path.join(tmpHome, '.codex', 'plugins', 'cache', 'headhoncho', 'headhoncho', '0.0.1');
    const grokStale = path.join(tmpHome, '.grok', 'installed-plugins', 'headhoncho-old');
    const geminiDir = path.join(tmpHome, '.gemini');
    const copilotDir = path.join(tmpHome, '.copilot', 'plugins');
    const piDir = path.join(tmpHome, '.pi', 'agent', 'extensions');
    const opencodeDir = path.join(tmpHome, '.config', 'opencode', 'plugins');
    const cursorDir = path.join(tmpHome, '.cursor');

    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(codexStale, { recursive: true });
    fs.writeFileSync(path.join(codexStale, 'keep.txt'), 'untouched-codex\n');
    fs.mkdirSync(grokStale, { recursive: true });
    fs.writeFileSync(path.join(grokStale, 'package.json'), JSON.stringify({ version: '0.0.1' }));
    fs.writeFileSync(path.join(tmpHome, '.grok', 'config.toml'), '[plugins]\nenabled = ["neckbeard"]\n');
    fs.mkdirSync(path.join(geminiDir, 'config', 'plugins'), { recursive: true });
    fs.mkdirSync(path.join(geminiDir, 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(geminiDir, 'GEMINI.md'), '# Original Gemini\n');
    fs.mkdirSync(copilotDir, { recursive: true });
    fs.mkdirSync(piDir, { recursive: true });
    fs.mkdirSync(opencodeDir, { recursive: true });
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(path.join(cursorDir, 'hooks.json'), JSON.stringify({ version: 1, hooks: {} }) + '\n');

    const env = {
      PATH: '',
      HOME: tmpHome,
      USERPROFILE: tmpHome,
      XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
      CREW_CONFIG_DIR: crewDir,
    };

    const unselectedDirs = [
      path.join(tmpHome, '.codex'),
      path.join(tmpHome, '.grok'),
      geminiDir,
      path.join(tmpHome, '.copilot'),
      path.join(tmpHome, '.pi'),
      path.join(tmpHome, '.config', 'opencode'),
      cursorDir,
    ];
    const beforeSnapshots = unselectedDirs.map((dir) => [dir, listTreeRecursive(dir)]);

    // Invalid CLI flag exits 1 and mutates nothing
    const badCli = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'install-all.js'), '--no-pull', '--harness', 'bogus'],
      { env, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(badCli.status, 1, 'Unknown --harness bogus must exit 1');
    assert.match(badCli.stderr, /Invalid --harness.*bogus/i);
    assert.equal(fs.existsSync(crewDir), false, 'Invalid --harness must not create CREW_CONFIG_DIR');

    // Targeted CLI run with --harness claude
    const claudeCli = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'install-all.js'), '--no-pull', '--harness', 'claude'],
      { env, encoding: 'utf8', timeout: 15000 }
    );
    assert.equal(claudeCli.status, 0, `--harness claude failed: ${claudeCli.stderr}`);
    assert.equal(claudeCli.stdout.includes('undefined'), false, `Output must never print undefined:\n${claudeCli.stdout}`);
    assert.match(claudeCli.stdout, /Claude Code/);
    assert.match(claudeCli.stdout, /Cursor/);
    assert.match(claudeCli.stdout, /Target Harnesses\s*:\s*claude/);

    // Claude was synced
    assert.equal(
      fs.existsSync(path.join(claudeDir, 'plugins', 'cache', 'headhoncho', 'headhoncho', '0.2.5', 'crew-persona.json')),
      true,
      'Selected claude harness must be synced'
    );
    assert.equal(fs.existsSync(path.join(claudeDir, 'settings.json')), true);

    // Every unselected harness directory is completely untouched (including stale Codex/Grok caches!)
    for (const [dir, before] of beforeSnapshots) {
      assert.deepEqual(
        listTreeRecursive(dir),
        before,
        `Unselected harness directory must remain untouched: ${dir}`
      );
    }

    // Drop-in registry descriptor strips installerTargets while repo crew-persona.json keeps it
    const descriptorPath = path.join(crewDir, 'registry', 'personas', 'headhoncho.json');
    const writtenDesc = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    assert.equal(Object.prototype.hasOwnProperty.call(writtenDesc, 'installerTargets'), false);
    const repoManifest = readJson('crew-persona.json');
    assert.deepEqual(repoManifest.installerTargets, {
      schemaVersion: 1,
      flag: '--harness',
      format: 'csv',
      harnesses: ['claude', 'codex', 'copilot', 'grok', 'antigravity', 'gemini', 'pi', 'opencode', 'cursor'],
    });

    // Verify all 9 harness labels exist and dry-run JSON report includes clean labels for every harness
    const dryAll = installer.syncAllHarnesses({ env, dryRun: true, autoPull: false, skipCli: true });
    assert.equal(dryAll.results.length, 9);
    const reportText = installer.formatSyncReport(dryAll);
    assert.equal(reportText.includes('undefined'), false);
    for (const id of installer.ALLOWED_HARNESS_IDS) {
      const entry = dryAll.results.find((r) => r.id === id);
      assert.ok(entry, `Missing result entry for harness ${id}`);
      assert.equal(entry.harness, installer.HARNESS_LABELS[id]);
      assert.equal(entry.detected, true, `Expected seeded harness ${id} to be detected cleanly`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Packaging Allowlist, INSTALL.md, CI Workflow & .gitignore Hygiene
// ============================================================================

test('INSTALL.md, .github/workflows/ci.yml, package.json files allowlist, and .gitignore satisfy release hygiene contract', () => {
  // 1. INSTALL.md exists, has zero local paths, and documents all 9 harnesses + Crew Registry
  const installMdPath = path.join(REPO_ROOT, 'INSTALL.md');
  assert.equal(fs.existsSync(installMdPath), true, 'INSTALL.md must exist');
  const installMd = fs.readFileSync(installMdPath, 'utf8');
  const localHomePathRe = new RegExp(
    '(?:/' + 'Users/[A-Za-z0-9._-]+|/' + 'home/[A-Za-z0-9._-]+|[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+)'
  );
  assert.equal(localHomePathRe.test(installMd), false, 'INSTALL.md must not leak local user home paths');
  for (const harnessId of [
    'claude',
    'codex',
    'copilot',
    'grok',
    'antigravity',
    'gemini',
    'pi',
    'opencode',
    'cursor',
  ]) {
    assert.match(installMd, new RegExp(`\\b${harnessId}\\b`, 'i'), `INSTALL.md must document harness ${harnessId}`);
  }
  assert.match(installMd, /Crew Registry/i, 'INSTALL.md must document Crew Registry');
  assert.match(installMd, /registry\/personas\/headhoncho\.json/, 'INSTALL.md must document persona descriptor path');
  assert.match(installMd, /presence\.jsonl/, 'INSTALL.md must document presence.jsonl path');

  // 2. .github/workflows/ci.yml exists, enforces read-only contents: read, and runs npm test
  const ciPath = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
  assert.equal(fs.existsSync(ciPath), true, '.github/workflows/ci.yml must exist');
  const ciYml = fs.readFileSync(ciPath, 'utf8');
  assert.match(ciYml, /permissions:\s*\n\s*contents:\s*read/, 'ci.yml must enforce read-only contents: read');
  assert.equal(/write-all|contents:\s*write/i.test(ciYml), false, 'ci.yml must not request write permissions');
  assert.match(ciYml, /\bnpm test\b/, 'ci.yml must run npm test');
  assert.match(ciYml, /xml\.etree\.ElementTree/, 'ci.yml must validate SVG XML well-formedness');
  assert.match(ciYml, /npm pack --dry-run/, 'ci.yml must verify npm pack --dry-run');

  // 3. package.json defines tight "files" allowlist
  const pkg = readJson('package.json');
  assert.ok(Array.isArray(pkg.files) && pkg.files.length > 0, 'package.json must define a non-empty files allowlist');
  for (const requiredEntry of ['lib/', 'INSTALL.md', 'assets/*.svg']) {
    assert.ok(pkg.files.includes(requiredEntry), `package.json files allowlist must include ${requiredEntry}`);
  }
  const forbiddenAllowlistPatterns = [
    /^test\/?$/i,
    /\.png$/i,
    /\.ico$/i,
    /^scripts\/build-assets\.js$/,
    /^\.headhoncho\.json$/,
    /^\.neckbeard\.json$/,
    /^\.maestro\/?$/,
    /^\.crew\/flashmob\/?$/,
    /^CLAUDE\.md$/,
    /^rustygraphify-out\/?$/,
    /^assets\/?$/,
    /^scripts\/?$/,
    /^\.crew\/?$/,
    /^\.github\/?$/,
  ];
  for (const entry of pkg.files) {
    for (const pat of forbiddenAllowlistPatterns) {
      assert.equal(
        pat.test(entry),
        false,
        `package.json files allowlist must not include broad/forbidden entry: ${entry}`
      );
    }
  }

  // 4. .gitignore hygiene: keeps /rustygraphify-out/, removes duplicate rustygraphify-out/, ignores flashmob & neckbeard
  const gitignoreLines = fs
    .readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  assert.ok(gitignoreLines.includes('/rustygraphify-out/'), '.gitignore must keep /rustygraphify-out/');
  assert.equal(gitignoreLines.includes('rustygraphify-out/'), false, '.gitignore must not duplicate bare rustygraphify-out/');
  assert.ok(gitignoreLines.includes('.maestro/'), '.gitignore must keep .maestro/');
  assert.ok(gitignoreLines.includes('.crew/flashmob/'), '.gitignore must ignore .crew/flashmob/');
  assert.ok(gitignoreLines.includes('.neckbeard.json'), '.gitignore must ignore .neckbeard.json');
  assert.ok(gitignoreLines.includes('CLAUDE.md'), '.gitignore must ignore local tool-generated CLAUDE.md');

  // Ensure zero ignored .maestro/ files remain tracked in git
  if (fs.existsSync(path.join(REPO_ROOT, '.git'))) {
    const trackedMaestro = spawnSync('git', ['ls-files', '.maestro/'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (trackedMaestro.status === 0) {
      assert.equal(
        (trackedMaestro.stdout || '').trim(),
        '',
        '.maestro/ must have zero tracked files in git'
      );
    }
  }
});

test('Fleet-wide Git commit trailer, bulleted commit notes, explicit release notes, and skill frontmatter description <= 140B guardrails', () => {
  const policyFiles = [
    'AGENTS.md',
    path.join('skills', 'headhoncho', 'SKILL.md'),
    path.join('agents', 'headhoncho.md'),
    path.join('rules', 'headhoncho.mdc'),
    path.join('.github', 'copilot-instructions.md'),
    'CREW_PROTOCOL.md',
    'SPEC.md',
  ];

  for (const rel of policyFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(content, /Crew:\s*HeadHoncho/, `${rel} must enforce Crew: HeadHoncho git commit trailer`);
    assert.ok(content.includes('CREW_GIT_TRAILERS=0'), `${rel} must document CREW_GIT_TRAILERS=0 opt-out`);
    assert.ok(content.includes('"gitTrailers": false'), `${rel} must document "gitTrailers": false opt-out`);
    assert.match(content, /bulleted body/i, `${rel} must require a bulleted commit body`);
    assert.match(content, /never bare 1-line commits/i, `${rel} must forbid bare 1-line commits`);
    assert.ok(content.includes('--notes'), `${rel} must require explicit --notes release notes`);
    assert.ok(content.includes("What's Changed"), `${rel} must require What's Changed release section`);
    assert.ok(content.includes('Full Changelog'), `${rel} must require Full Changelog compare link`);
    assert.match(content, /never\b[^\n]*--generate-notes/i, `${rel} must forbid bare --generate-notes`);
  }

  const skillDirs = fs
    .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  for (const dir of skillDirs) {
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'skills', dir, 'SKILL.md'), 'utf8');
    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(fm, `skills/${dir}/SKILL.md missing frontmatter`);
    assert.match(fm[1], /^disable-model-invocation:\s*true$/m, `skills/${dir}/SKILL.md must set disable-model-invocation: true`);
    const descMatch = fm[1].match(/^description:\s*"([^"]+)"$/m);
    assert.ok(descMatch, `skills/${dir}/SKILL.md missing quoted description`);
    const descBytes = Buffer.byteLength(descMatch[1], 'utf8');
    assert.ok(descBytes <= 140, `skills/${dir}/SKILL.md description exceeds 140 UTF-8 bytes (${descBytes})`);
  }
});

test('Mandate Mike (mike) is the default persona, logo, badge, seal, and icon while Mandate Michele (michele) stays fully switchable', () => {
  const {
    PERSONAS,
    DEFAULT_PERSONA,
    defaultPersona,
    normalizePersona,
    personaLabel,
  } = require('../hooks/lib');
  const { sanitizeLedger } = require('../hooks/ledger');

  // 1. Runtime defaults & switchable Michele alter-ego
  assert.deepEqual(PERSONAS, ['mike', 'michele']);
  assert.equal(DEFAULT_PERSONA, 'mike');
  const cleanEnv = { HOME: os.tmpdir(), XDG_CONFIG_HOME: path.join(os.tmpdir(), 'hh-nonexistent-cfg') };
  assert.equal(defaultPersona(cleanEnv), 'mike');
  assert.equal(defaultPersona({ ...cleanEnv, HEADHONCHO_PERSONA: 'michele' }), 'michele');
  assert.equal(sanitizeLedger({}).persona, 'mike');
  assert.equal(sanitizeLedger({ persona: 'michele' }).persona, 'michele');
  assert.equal(normalizePersona('mandate-mike'), 'mike');
  assert.equal(normalizePersona('mandate-michele'), 'michele');
  assert.match(personaLabel('mike'), /Mandate Mike/);
  assert.equal(personaLabel('michele'), 'Mandate Michele');

  // 2. Committed default state & Canon §4.5 manifest
  const ledger = readJson('.headhoncho.json');
  assert.equal(ledger.persona, 'mike');
  const manifest = readJson('crew-persona.json');
  assert.deepEqual(manifest.alterEgos[0], { id: 'mike', name: 'Mandate Mike' });
  assert.deepEqual(manifest.alterEgos[1], { id: 'michele', name: 'Mandate Michele' });

  // 3. README primary heading & alter-ego table
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.match(readme, /<h1>HeadHoncho — Mandate Mike<\/h1>/);
  assert.match(readme, /Default Persona: \*\*Mandate Mike\*\*/);
  assert.match(readme, /Companion Persona: \*\*Mandate Michele\*\*/);

  // 4. Default raster assets align byte-for-byte with Mandate Mike while Michele assets remain bundled
  for (const [defRel, mikeRel] of [
    ['assets/logo.png', 'assets/mike.png'],
    ['assets/logo-dark.png', 'assets/mike-dark.png'],
    ['assets/badge.png', 'assets/badge-mike.png'],
    ['assets/badge-dark.png', 'assets/badge-mike-dark.png'],
    ['assets/seal.png', 'assets/seal-light.png'],
    ['assets/seal.png', 'assets/seal-mike.png'],
    ['assets/seal.png', 'assets/seal-mike-light.png'],
    ['assets/seal-dark.png', 'assets/seal-mike-dark.png'],
    ['assets/seal-michele.png', 'assets/seal-michele-light.png'],
    ['assets/icons/icon-512.png', 'assets/icons/icon-mike-512.png'],
  ]) {
    assert.deepEqual(
      fs.readFileSync(path.join(REPO_ROOT, defRel)),
      fs.readFileSync(path.join(REPO_ROOT, mikeRel)),
      `${defRel} must match Mandate Mike asset ${mikeRel}`
    );
  }
  for (const micheleRel of [
    'assets/michele.png',
    'assets/michele-dark.png',
    'assets/michele-sticker.png',
    'assets/badge-michele.png',
    'assets/badge-michele-dark.png',
    'assets/seal-michele.png',
    'assets/seal-michele-light.png',
    'assets/seal-michele-dark.png',
    'assets/icons/icon-michele-512.png',
  ]) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, micheleRel)), true, `Missing switchable Michele asset: ${micheleRel}`);
  }
});

// ============================================================================
// 7. Fleet Turn-Cap Alignment (CrewFlashMob v0.8.8 Turn-Budget Floors)
// ============================================================================

test('Fleet Turn-Cap Alignment (CrewFlashMob v0.8.8): agents/*.md maxTurns >= CrewFlashMob ceiling, README parity, and zero soft tool-call caps', () => {
  const CREW_FLASHMOB_HARD_MAX = 500;
  const CREW_FLASHMOB_READONLY_FLOOR = 350;

  const agentsDir = path.join(REPO_ROOT, 'agents');
  const agentFiles = fs
    .readdirSync(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .sort();
  assert.ok(agentFiles.includes('headhoncho.md'), 'Missing agents/headhoncho.md');
  assert.ok(agentFiles.includes('headhoncho-auditor.md'), 'Missing agents/headhoncho-auditor.md');

  const observedCaps = new Map();
  for (const file of agentFiles) {
    const relPosix = `agents/${file}`;
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'agents', file), 'utf8');
    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(fm, `${relPosix} missing YAML frontmatter`);

    const turnMatch = fm[1].match(/^(?:maxTurns|max_turns):\s*(\d+)\s*$/m);
    assert.ok(turnMatch, `${relPosix} must declare numeric maxTurns in frontmatter`);
    const cap = Number.parseInt(turnMatch[1], 10);

    const isReadOnly = /^permissionMode:\s*plan\s*$/m.test(fm[1]);
    const minRequired = isReadOnly ? CREW_FLASHMOB_READONLY_FLOOR : CREW_FLASHMOB_HARD_MAX;

    assert.ok(
      cap >= minRequired,
      `${relPosix} maxTurns=${cap} is below CrewFlashMob v0.8.8 floor (${minRequired})`
    );
    observedCaps.set(relPosix, cap);
  }

  // Explicitly verify primary and auditor agents stay >= CrewFlashMob v0.8.8 hardMax (500)
  assert.ok(observedCaps.get('agents/headhoncho.md') >= CREW_FLASHMOB_HARD_MAX);
  assert.ok(observedCaps.get('agents/headhoncho-auditor.md') >= CREW_FLASHMOB_HARD_MAX);

  // README.md agent table stays aligned with frontmatter maxTurns
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  for (const [relPosix, cap] of observedCaps.entries()) {
    const escaped = relPosix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rowRe = new RegExp(`\\[\`?${escaped}\`?\\][^\\n]*maxTurns:\\s*${cap}\\b`);
    assert.match(readme, rowRe, `README.md must document ${relPosix} with maxTurns: ${cap}`);
  }

  // Zero low maxTurns/max_turns (< 350) and zero soft tool-call caps across agents, skills, rules, docs, hooks, and engine
  const skillDirs = fs
    .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const scanFiles = [
    'AGENTS.md',
    'README.md',
    'SPEC.md',
    'CREW_PROTOCOL.md',
    '.github/copilot-instructions.md',
    ...agentFiles.map((f) => path.join('agents', f)),
    ...skillDirs.map((d) => path.join('skills', d, 'SKILL.md')),
    ...fs.readdirSync(path.join(REPO_ROOT, 'rules')).filter((f) => f.endsWith('.mdc')).map((f) => path.join('rules', f)),
    ...fs.readdirSync(path.join(REPO_ROOT, 'hooks')).filter((f) => f.endsWith('.js')).map((f) => path.join('hooks', f)),
    ...fs.readdirSync(path.join(REPO_ROOT, 'engine')).filter((f) => f.endsWith('.js')).map((f) => path.join('engine', f)),
  ];

  const lowTurnCapRe = /\b(?:maxTurns|max_turns)\s*[:=]\s*(\d+)\b/g;
  const softToolCallCapPatterns = [
    /\bat\s+most\s+\d+\s+tool\s+calls?\b/i,
    /\bmax(?:imum)?\s+(?:of\s+)?\d+\s+tool\s+calls?\b/i,
    /\btool\s+calls?\s*(?:<=|cap|limit)\s*\d+\b/i,
  ];

  for (const rel of scanFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    let m;
    while ((m = lowTurnCapRe.exec(content)) !== null) {
      const value = Number.parseInt(m[1], 10);
      assert.ok(
        value >= CREW_FLASHMOB_READONLY_FLOOR,
        `${rel} contains low turn cap "${m[0]}" (< ${CREW_FLASHMOB_READONLY_FLOOR})`
      );
    }
    for (const pat of softToolCallCapPatterns) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden soft tool-call cap matching ${pat}`);
    }
  }
});
