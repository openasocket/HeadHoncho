'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const STANDALONE_TARGETS = ['AGENTS.md', path.join('skills', 'headhoncho', 'SKILL.md')];

function readRepoFile(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

function extractToolingSection(raw, rel) {
  const match = raw.match(/## Tooling & Graph Navigation\r?\n([\s\S]*?)(?=\r?\n## |\s*$)/);
  assert.ok(match, `${rel} missing ## Tooling & Graph Navigation section`);
  const body = match[1].trim();
  const lines = body.split(/\r?\n/);
  const microSparkLine = lines.find((line) => /^- \*\*Micro-Spark:\*\*/.test(line));
  assert.ok(microSparkLine, `${rel} missing standalone Micro-Spark bullet in ## Tooling & Graph Navigation`);
  return {
    sectionBlock: `## Tooling & Graph Navigation\n${match[1].trimEnd()}`,
    body,
    lines,
    microSparkLine,
  };
}

test('Micro-Spark (a): gate & zero-bloat skip conditions, validate-env-first ordering, parity, and non-collision', () => {
  const extractedBullets = [];

  for (const rel of STANDALONE_TARGETS) {
    const raw = readRepoFile(rel);
    const { microSparkLine } = extractToolingSection(raw, rel);
    extractedBullets.push(microSparkLine);

    // Zero-token skip + trivial edit exclusion
    assert.match(microSparkLine, /\b0t skip\b/i, `${rel} Micro-Spark must state 0t skip`);
    assert.match(microSparkLine, /\btrivial\b/i, `${rel} Micro-Spark must skip trivial edits`);

    // Explicit env + config file gates
    assert.ok(
      microSparkLine.includes('CREW_MICROSPARK=off/0'),
      `${rel} Micro-Spark must gate on CREW_MICROSPARK=off/0`
    );
    assert.ok(
      microSparkLine.includes('CREW_MICROSPARK_STANDALONE=0'),
      `${rel} Micro-Spark must gate on CREW_MICROSPARK_STANDALONE=0`
    );
    assert.ok(
      microSparkLine.includes('$CREW_CONFIG_DIR/microspark.json'),
      `${rel} Micro-Spark must gate on $CREW_CONFIG_DIR/microspark.json`
    );
    assert.match(
      microSparkLine,
      /\$CREW_CONFIG_DIR\/microspark\.json`?\s+off\b/,
      `${rel} Micro-Spark must skip when $CREW_CONFIG_DIR/microspark.json is off`
    );

    // Validate crew-flashmob binary before invoking microspark subcommands
    assert.ok(
      microSparkLine.includes('command -v crew-flashmob'),
      `${rel} Micro-Spark must check command -v crew-flashmob`
    );
    const cmdIdx = microSparkLine.indexOf('command -v crew-flashmob');
    const subcmdIdx = microSparkLine.indexOf('microspark persona-contract');
    assert.ok(cmdIdx !== -1 && subcmdIdx !== -1 && cmdIdx < subcmdIdx, `${rel} must verify crew-flashmob before microspark subcommands`);

    // Non-collision with .crew/sparks.yaml automation engine (which lives in ## Before Deciding)
    assert.equal(
      microSparkLine.includes('sparks.yaml'),
      false,
      `${rel} Micro-Spark bullet must not collide with .crew/sparks.yaml`
    );
    assert.ok(
      raw.includes('.crew/sparks.yaml'),
      `${rel} must retain .crew/sparks.yaml reference in ## Before Deciding`
    );

    // Zero local user home path leakage
    assert.equal(
      /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)/.test(microSparkLine),
      false,
      `${rel} Micro-Spark bullet must not contain hardcoded local paths`
    );
  }

  // Exact parity between AGENTS.md and skills/headhoncho/SKILL.md
  assert.equal(
    extractedBullets[0],
    extractedBullets[1],
    'AGENTS.md and skills/headhoncho/SKILL.md must have byte-identical Micro-Spark bullets'
  );

  // Zero duplication into sub-skills (zero prompt bloat)
  const subSkills = ['headhoncho-arbitrate', 'headhoncho-brief', 'headhoncho-charter', 'headhoncho-memory'];
  for (const sub of subSkills) {
    const content = readRepoFile(path.join('skills', sub, 'SKILL.md'));
    assert.equal(
      /Micro-Spark|CREW_MICROSPARK|SPARK_HYPOTHESIS/.test(content),
      false,
      `skills/${sub}/SKILL.md must not duplicate standalone Micro-Spark hook`
    );
  }
});

test('Micro-Spark (b): HeadHoncho standalone triggers (WHEN to use)', () => {
  for (const rel of STANDALONE_TARGETS) {
    const { microSparkLine } = extractToolingSection(readRepoFile(rel), rel);
    const whenMatch = microSparkLine.match(/When:\s*([^.]+)\./);
    assert.ok(whenMatch, `${rel} Micro-Spark must declare an explicit "When: ... ." clause`);

    const whenClause = whenMatch[1];
    assert.match(whenClause, /ambiguous multi-goal/i, `${rel} When clause must include ambiguous multi-goal trigger`);
    assert.match(whenClause, /trade-offs/i, `${rel} When clause must include trade-offs trigger`);
    assert.match(whenClause, /stalled plan/i, `${rel} When clause must include stalled plan trigger`);
  }
});

test('Micro-Spark (c): SPARK_HYPOTHESIS pipe format, pre-final 0-tool check, and toggle command (HOW to use)', () => {
  const canonicalTemplate = 'SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check=';

  for (const rel of STANDALONE_TARGETS) {
    const { microSparkLine } = extractToolingSection(readRepoFile(rel), rel);

    // Exact persona-contract & toggle command for HeadHoncho
    assert.ok(
      microSparkLine.includes('microspark persona-contract|toggle --persona headhoncho'),
      `${rel} Micro-Spark must document exact "microspark persona-contract|toggle --persona headhoncho" command`
    );

    // Explicit How clause with pre-final 0-tool check and HeadHoncho first-principles lens
    const howMatch = microSparkLine.match(/How:\s*(.+)$/);
    assert.ok(howMatch, `${rel} Micro-Spark must declare an explicit "How: ..." clause`);
    const howClause = howMatch[1];

    assert.match(howClause, /pre-final/i, `${rel} How clause must specify pre-final timing`);
    assert.match(howClause, /0-tool/i, `${rel} How clause must enforce 0-tool check`);
    assert.match(
      howClause,
      /irreducible outcome sans process\?/i,
      `${rel} How clause must state HeadHoncho first-principles lens ("irreducible outcome sans process?")`
    );
    assert.match(howClause, /\b1-3\b/, `${rel} How clause must cap output to 1-3 hypotheses`);
    assert.ok(
      howClause.includes(canonicalTemplate),
      `${rel} How clause must include canonical pipe template: ${canonicalTemplate}`
    );
    assert.match(howClause, /if gap\/test\/cut\b/i, `${rel} How clause must emit hypotheses only on gap/test/cut`);
  }
});

test('Micro-Spark (d): Wave 1 divergence exclusion (Wave 2 sharpen / standalone only)', () => {
  for (const rel of STANDALONE_TARGETS) {
    const { microSparkLine } = extractToolingSection(readRepoFile(rel), rel);

    assert.match(
      microSparkLine,
      /Wave 2\/standalone;\s*no Wave 1/i,
      `${rel} Micro-Spark must explicitly scope to "Wave 2/standalone; no Wave 1"`
    );

    // Every mention of Wave 1 in the bullet must be strictly negated
    const wave1Matches = [...microSparkLine.matchAll(/(?:^|[^a-z])([a-z]+\s+)?Wave\s*1\b/gi)];
    assert.ok(wave1Matches.length >= 1, `${rel} Micro-Spark must explicitly mention and forbid Wave 1`);
    for (const m of wave1Matches) {
      assert.match(
        m[0],
        /\b(?:no|never|not|exclude)\s+Wave\s*1\b/i,
        `${rel} Micro-Spark must only mention Wave 1 as explicitly excluded, got: "${m[0]}"`
      );
    }
  }
});

test('Micro-Spark (e): SKILL.md byte budget, disable-model-invocation: true, and description <= 140 UTF-8 bytes', () => {
  const skillPath = path.join('skills', 'headhoncho', 'SKILL.md');
  const skillRaw = readRepoFile(skillPath);
  const agentsRaw = readRepoFile('AGENTS.md');

  // Micro-Spark bullet byte budget (<= 480 UTF-8 bytes including trailing newline)
  for (const [rel, raw] of [
    ['AGENTS.md', agentsRaw],
    [skillPath, skillRaw],
  ]) {
    const { sectionBlock, body, microSparkLine } = extractToolingSection(raw, rel);
    const bulletBytes = Buffer.byteLength(`${microSparkLine}\n`, 'utf8');
    assert.ok(bulletBytes <= 480, `${rel} Micro-Spark bullet exceeds 480 UTF-8 B budget (${bulletBytes} B)`);
    assert.ok(
      sectionBlock.split(/\r?\n/).length <= 5,
      `${rel} ## Tooling & Graph Navigation exceeds 5-line zero-bloat ceiling`
    );
    assert.ok(body.length <= 1130, `${rel} ## Tooling & Graph Navigation exceeds 1130-char budget (${body.length})`);
  }

  // Whole SKILL.md and AGENTS.md compact budgets
  const skillBytes = Buffer.byteLength(skillRaw, 'utf8');
  const agentsBytes = Buffer.byteLength(agentsRaw, 'utf8');
  const agentsLines = agentsRaw.trimEnd().split(/\r?\n/).length;
  assert.ok(skillBytes <= 4800, `${skillPath} exceeds 4800 UTF-8 B compact budget (${skillBytes} B)`);
  assert.ok(agentsBytes <= 4500, `AGENTS.md exceeds 4500 UTF-8 B compact budget (${agentsBytes} B)`);
  assert.ok(agentsLines <= 110, `AGENTS.md exceeds 110-line cap (${agentsLines} lines)`);

  // Frontmatter invariants on skills/headhoncho/SKILL.md and every sibling skill
  const skillDirs = fs
    .readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.ok(skillDirs.includes('headhoncho'), 'skills/headhoncho directory must exist');

  for (const dir of skillDirs) {
    const rel = path.join('skills', dir, 'SKILL.md');
    const raw = readRepoFile(rel);
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(fmMatch, `${rel} missing YAML frontmatter`);

    assert.match(
      fmMatch[1],
      /^disable-model-invocation:\s*true$/m,
      `${rel} must declare disable-model-invocation: true`
    );

    const descMatch = fmMatch[1].match(/^description:\s*"([^"]+)"$/m);
    assert.ok(descMatch, `${rel} missing quoted description in frontmatter`);
    const descBytes = Buffer.byteLength(descMatch[1], 'utf8');
    assert.ok(
      descBytes > 0 && descBytes <= 140,
      `${rel} frontmatter description must be 1..140 UTF-8 bytes, got ${descBytes} B`
    );
  }
});
