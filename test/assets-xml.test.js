'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  PALETTES,
  FONT_SERIF,
  FONT_SANS,
  FONT_MONO,
  escapeXmlText,
  escapeXmlAttr,
  assertSafeXmlComment,
  escapeXmlComment,
  formatXmlComment,
  buildLogoSvg,
  buildBadgeSvg,
  buildSealSvg,
  buildAlterEgoEmblemSvg,
  decodePng,
  isProtectedRasterPath,
  buildSvgAssets,
  buildAllAssets,
} = require('../scripts/build-assets');

const REPO_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(REPO_ROOT, 'assets');

const EXPECTED_SVGS = [
  'logo.svg',
  'logo-dark.svg',
  'badge.svg',
  'badge-dark.svg',
  'badge-mike.svg',
  'badge-mike-dark.svg',
  'badge-michele.svg',
  'badge-michele-dark.svg',
  'seal.svg',
  'seal-light.svg',
  'seal-dark.svg',
  'seal-mike.svg',
  'seal-mike-light.svg',
  'seal-mike-dark.svg',
  'seal-michele.svg',
  'seal-michele-light.svg',
  'seal-michele-dark.svg',
  'mike.svg',
  'mike-dark.svg',
  'michele.svg',
  'michele-dark.svg',
];

const UNESCAPED_AMP_RE = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/;

/**
 * Pure-JS strict XML well-formedness validator for SVG documents.
 * Validates:
 *  - Starts with `<svg ...>` and ends with `</svg>`
 *  - Zero unescaped `&` outside standard XML entities / numeric character refs
 *  - Zero `--` inside XML comments and zero trailing `-` before `-->`
 *  - Valid XML attribute quoting with no unescaped `<` or raw `&`
 *  - Balanced open/close tag hierarchy with single root `<svg>` element
 */
function assertStrictXmlSvg(xml, label = 'svg') {
  assert.equal(typeof xml, 'string', `${label}: expected string`);
  const trimmed = xml.trim();
  assert.match(trimmed, /^<svg\b/, `${label}: must start with <svg`);
  assert.match(trimmed, /<\/svg>$/, `${label}: must end with </svg>`);

  // Check comments and strip them while scanning
  let i = 0;
  const len = trimmed.length;
  const stack = [];
  let rootCount = 0;

  while (i < len) {
    if (trimmed.startsWith('<!--', i)) {
      const end = trimmed.indexOf('-->', i + 4);
      assert.notEqual(end, -1, `${label}: unterminated XML comment at offset ${i}`);
      const body = trimmed.slice(i + 4, end);
      assert.equal(
        body.includes('--'),
        false,
        `${label}: forbidden "--" inside XML comment: ${body}`
      );
      assert.equal(
        body.endsWith('-'),
        false,
        `${label}: forbidden trailing "-" before "-->" in XML comment: ${body}`
      );
      i = end + 3;
      continue;
    }

    if (trimmed[i] === '<') {
      // Closing tag
      if (trimmed[i + 1] === '/') {
        const closeEnd = trimmed.indexOf('>', i + 2);
        assert.notEqual(closeEnd, -1, `${label}: unterminated closing tag at offset ${i}`);
        const closeName = trimmed.slice(i + 2, closeEnd).trim();
        assert.match(closeName, /^[A-Za-z_][\w:.-]*$/, `${label}: invalid closing tag name "${closeName}"`);
        assert.ok(stack.length > 0, `${label}: unexpected closing tag </${closeName}>`);
        const expected = stack.pop();
        assert.equal(
          closeName,
          expected,
          `${label}: mismatched closing tag </${closeName}>, expected </${expected}>`
        );
        i = closeEnd + 1;
        continue;
      }

      // Opening or self-closing tag
      let j = i + 1;
      while (j < len && !/[\s/>]/.test(trimmed[j])) j++;
      const tagName = trimmed.slice(i + 1, j);
      assert.match(tagName, /^[A-Za-z_][\w:.-]*$/, `${label}: invalid tag name "${tagName}" at offset ${i}`);
      if (stack.length === 0) {
        rootCount++;
        assert.equal(rootCount, 1, `${label}: multiple root elements detected`);
        assert.equal(tagName, 'svg', `${label}: root element must be <svg>, got <${tagName}>`);
      }

      // Parse attributes strictly
      const seenAttrs = new Set();
      let selfClosing = false;
      while (j < len) {
        while (j < len && /\s/.test(trimmed[j])) j++;
        assert.ok(j < len, `${label}: unterminated start tag <${tagName}>`);
        if (trimmed[j] === '>') {
          j++;
          break;
        }
        if (trimmed[j] === '/' && trimmed[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          break;
        }
        const attrStart = j;
        while (j < len && !/[\s=/>]/.test(trimmed[j])) j++;
        const attrName = trimmed.slice(attrStart, j);
        assert.match(
          attrName,
          /^[A-Za-z_][\w:.-]*$/,
          `${label}: invalid attribute name "${attrName}" on <${tagName}>`
        );
        assert.equal(
          seenAttrs.has(attrName),
          false,
          `${label}: duplicate attribute "${attrName}" on <${tagName}>`
        );
        seenAttrs.add(attrName);

        while (j < len && /\s/.test(trimmed[j])) j++;
        assert.equal(trimmed[j], '=', `${label}: expected "=" after attribute "${attrName}" on <${tagName}>`);
        j++;
        while (j < len && /\s/.test(trimmed[j])) j++;
        const quote = trimmed[j];
        assert.ok(
          quote === '"' || quote === "'",
          `${label}: attribute "${attrName}" on <${tagName}> must be quoted`
        );
        j++;
        const valStart = j;
        while (j < len && trimmed[j] !== quote) {
          assert.notEqual(
            trimmed[j],
            '<',
            `${label}: unescaped "<" inside attribute "${attrName}" on <${tagName}>`
          );
          j++;
        }
        assert.equal(trimmed[j], quote, `${label}: unterminated attribute "${attrName}" on <${tagName}>`);
        const attrVal = trimmed.slice(valStart, j);
        assert.equal(
          UNESCAPED_AMP_RE.test(attrVal),
          false,
          `${label}: unescaped "&" in attribute ${attrName}="${attrVal}"`
        );
        j++;
      }

      if (!selfClosing) {
        stack.push(tagName);
      }
      i = j;
      continue;
    }

    // Text node
    const nextTag = trimmed.indexOf('<', i);
    const textEnd = nextTag === -1 ? len : nextTag;
    const textChunk = trimmed.slice(i, textEnd);
    assert.equal(
      UNESCAPED_AMP_RE.test(textChunk),
      false,
      `${label}: unescaped "&" in text node: ${JSON.stringify(textChunk)}`
    );
    assert.equal(
      textChunk.includes(']]>'),
      false,
      `${label}: forbidden "]]>" sequence in text node`
    );
    i = textEnd;
  }

  assert.deepEqual(stack, [], `${label}: unclosed XML tags remaining: ${stack.join(', ')}`);
  assert.equal(rootCount, 1, `${label}: expected exactly 1 root <svg> element`);
}

function hasPython3() {
  const probe = spawnSync('python3', ['--version'], { encoding: 'utf8', shell: false });
  return probe.status === 0;
}

test('all 21 vendored assets/*.svg exist and pass strict pure-JS XML well-formedness validation', () => {
  const diskSvgs = fs
    .readdirSync(ASSETS_DIR)
    .filter((f) => f.endsWith('.svg'))
    .sort();
  assert.deepEqual(diskSvgs, [...EXPECTED_SVGS].sort(), 'assets/*.svg inventory mismatch');
  assert.equal(diskSvgs.length, 21, 'Expected exactly 21 SVG assets');

  for (const name of EXPECTED_SVGS) {
    const filePath = path.join(ASSETS_DIR, name);
    assert.equal(fs.existsSync(filePath), true, `Missing SVG: assets/${name}`);
    const content = fs.readFileSync(filePath, 'utf8');
    assertStrictXmlSvg(content, `assets/${name}`);
  }
});

test('assets/logo-dark.svg escapes both ampersands in WALNUT & BRASS as &amp;', () => {
  const logoDark = fs.readFileSync(path.join(ASSETS_DIR, 'logo-dark.svg'), 'utf8');
  assert.equal(logoDark.includes('WALNUT & BRASS'), false, 'Raw unescaped "WALNUT & BRASS" found');
  const matches = logoDark.match(/WALNUT &amp; BRASS/g) || [];
  assert.equal(
    matches.length,
    2,
    `Expected 2 escaped "WALNUT &amp; BRASS" occurrences (aria-label + <text>), found ${matches.length}`
  );
});

test('all 21 assets/*.svg parse cleanly with Python xml.etree.ElementTree when python3 is available', (t) => {
  if (!hasPython3()) {
    t.skip('python3 not available in PATH');
    return;
  }
  const pyCode = [
    'import glob, os, sys, xml.etree.ElementTree as ET',
    'svgs = sorted(glob.glob(os.path.join(sys.argv[1], "*.svg")))',
    'assert len(svgs) == 21, f"Expected 21 SVGs, found {len(svgs)}"',
    'for p in svgs:',
    '    root = ET.parse(p).getroot()',
    '    assert root.tag.endswith("svg"), f"Bad root tag in {p}: {root.tag}"',
    'print(f"OK:{len(svgs)}")',
  ].join('\n');

  const res = spawnSync('python3', ['-c', pyCode, ASSETS_DIR], {
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(res.status, 0, `python3 ET.parse failed: ${res.stderr || res.stdout}`);
  assert.equal(res.stdout.trim(), 'OK:21');
});

test('all vendored SVGs include cross-OS Windows & Linux font fallbacks', () => {
  assert.match(FONT_SANS, /Segoe UI/);
  assert.match(FONT_SANS, /Roboto/);
  assert.match(FONT_SANS, /Liberation Sans/);
  assert.match(FONT_SANS, /DejaVu Sans/);
  assert.match(FONT_SERIF, /Didot/);
  assert.match(FONT_SERIF, /Bodoni MT/);
  assert.match(FONT_SERIF, /Georgia/);
  assert.match(FONT_SERIF, /Times New Roman/);
  assert.match(FONT_MONO, /Consolas/);
  assert.match(FONT_MONO, /Liberation Mono/);
  assert.match(FONT_MONO, /DejaVu Sans Mono/);

  let sansSvgCount = 0;
  let serifSvgCount = 0;
  let monoSvgCount = 0;

  for (const name of EXPECTED_SVGS) {
    const content = fs.readFileSync(path.join(ASSETS_DIR, name), 'utf8');
    const fontFamilies = [...content.matchAll(/font-family="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(fontFamilies.length > 0, `Expected at least one font-family in assets/${name}`);

    let hasSans = false;
    let hasSerif = false;
    let hasMono = false;
    for (const fam of fontFamilies) {
      if (/\bsans-serif\s*$/.test(fam)) {
        hasSans = true;
        assert.match(fam, /Segoe UI/, `assets/${name}: sans-serif stack missing Windows Segoe UI`);
        assert.match(fam, /Roboto/, `assets/${name}: sans-serif stack missing Roboto`);
        assert.ok(
          /Liberation Sans/.test(fam) && /DejaVu Sans/.test(fam),
          `assets/${name}: sans-serif stack missing Linux fallbacks (Liberation Sans / DejaVu Sans)`
        );
      } else if (/\bserif\s*$/.test(fam)) {
        hasSerif = true;
        assert.match(fam, /Georgia/, `assets/${name}: serif stack missing Georgia`);
        assert.match(fam, /Times New Roman/, `assets/${name}: serif stack missing Times New Roman`);
      } else if (/\bmonospace\s*$/.test(fam)) {
        hasMono = true;
        assert.match(fam, /Consolas/, `assets/${name}: monospace stack missing Windows Consolas`);
        assert.ok(
          /Liberation Mono/.test(fam) && /DejaVu Sans Mono/.test(fam),
          `assets/${name}: monospace stack missing Linux fallbacks (Liberation Mono / DejaVu Sans Mono)`
        );
      } else {
        assert.fail(`assets/${name}: unrecognized generic font-family stack "${fam}"`);
      }
    }
    if (hasSans) sansSvgCount++;
    if (hasSerif) serifSvgCount++;
    if (hasMono) monoSvgCount++;
  }

  // Logos (2) + Badges (6) = 8 sans-serif SVGs; Logos (2) + Emblems (4) = 6 serif SVGs; Seals (9) = 9 monospace SVGs
  assert.equal(sansSvgCount, 8, 'Expected all 8 logo/badge SVGs to include sans-serif fallbacks');
  assert.equal(serifSvgCount, 6, 'Expected all 6 logo/emblem SVGs to include serif fallbacks');
  assert.equal(monoSvgCount, 9, 'Expected all 9 verification seal SVGs to include monospace fallbacks');
});

test('XML escaping and comment helpers sanitize text/attrs and fail closed on illegal comment tokens', () => {
  assert.equal(escapeXmlText('A & B < C > D'), 'A &amp; B &lt; C &gt; D');
  assert.equal(escapeXmlText(null), '');
  assert.equal(escapeXmlText(undefined), '');

  assert.equal(
    escapeXmlAttr(`WALNUT & BRASS "v1" 'CEO' <ok>`),
    'WALNUT &amp; BRASS &quot;v1&quot; &apos;CEO&apos; &lt;ok&gt;'
  );

  assert.equal(assertSafeXmlComment('HeadHoncho dual adaptive SVG'), 'HeadHoncho dual adaptive SVG');
  assert.equal(escapeXmlComment('safe-single-hyphen'), 'safe-single-hyphen');
  assert.equal(formatXmlComment('Generated SVG'), '<!-- Generated SVG -->');

  for (const bad of ['foo -- bar', '--leading', 'trailing--', 'ends-with-dash-', 'ends-with-dash-  ', '-']) {
    assert.throws(
      () => assertSafeXmlComment(bad),
      /Invalid XML comment/,
      `assertSafeXmlComment should reject ${JSON.stringify(bad)}`
    );
    assert.throws(
      () => escapeXmlComment(bad),
      /Invalid XML comment/,
      `escapeXmlComment should reject ${JSON.stringify(bad)}`
    );
    assert.throws(
      () => formatXmlComment(bad),
      /Invalid XML comment/,
      `formatXmlComment should reject ${JSON.stringify(bad)}`
    );
  }
});

test('SVG builders safely escape adversarial characters (&, <, >, ", \') into well-formed XML', () => {
  const adversarial = `WALNUT & BRASS <script>"quoted" 'apos'</script>`;
  const dummyPath = 'M0 0 L10 10 Z';
  const customPalette = {
    ...PALETTES.mikeDark,
    displayName: `MIKE & "BOARD" <CEO>`,
    theme: `dark & 'strict'`,
  };

  const samples = [
    ['buildLogoSvg', buildLogoSvg(customPalette, dummyPath, dummyPath, dummyPath, adversarial)],
    ['buildBadgeSvg', buildBadgeSvg(customPalette, adversarial)],
    ['buildSealSvg', buildSealSvg(customPalette, dummyPath, dummyPath, dummyPath, adversarial)],
    ['buildAlterEgoEmblemSvg', buildAlterEgoEmblemSvg(customPalette, dummyPath, dummyPath, dummyPath)],
  ];

  for (const [name, svg] of samples) {
    assertStrictXmlSvg(svg, name);
    assert.equal(svg.includes('<script>'), false, `${name} must escape raw <script> tags`);
  }

  if (hasPython3()) {
    const pyCheck = [
      'import json, sys, xml.etree.ElementTree as ET',
      'for item in json.loads(sys.stdin.read()):',
      '    root = ET.fromstring(item["svg"])',
      '    assert root.tag.endswith("svg"), item["name"]',
      'print("OK")',
    ].join('\n');
    const res = spawnSync('python3', ['-c', pyCheck], {
      input: JSON.stringify(samples.map(([name, svg]) => ({ name, svg }))),
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(res.status, 0, `python3 ET.fromstring failed on adversarial SVG: ${res.stderr}`);
    assert.equal(res.stdout.trim(), 'OK');
  }
});

test('buildSvgAssets and portrait-preservation guard protect custom comic-ink PNGs by default', () => {
  assert.equal(isProtectedRasterPath('assets/logo.png'), true);
  assert.equal(isProtectedRasterPath('assets/logo-dark.png'), true);
  assert.equal(isProtectedRasterPath('assets/mike.png'), true);
  assert.equal(isProtectedRasterPath('assets/mike-dark.png'), true);
  assert.equal(isProtectedRasterPath('assets/michele.png'), true);
  assert.equal(isProtectedRasterPath('assets/michele-dark.png'), true);
  assert.equal(isProtectedRasterPath('assets/icons/icon-512.png'), true);
  assert.equal(isProtectedRasterPath('assets/logo.svg'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-assets-guard-'));
  try {
    // 1. --svg-only / buildSvgAssets writes ONLY the 21 SVGs and zero PNG/ICO files
    const svgResults = buildSvgAssets(tmpDir);
    assert.equal(svgResults.length, 21);
    assert.ok(svgResults.every((r) => r.path.endsWith('.svg')));
    assert.equal(fs.existsSync(path.join(tmpDir, 'assets', 'mike.png')), false);
    assert.equal(fs.existsSync(path.join(tmpDir, 'assets', 'favicon.ico')), false);

    // 2. Plant sentinel custom portrait & icon PNGs; default buildAllAssets must preserve them
    const sentinelPortrait = Buffer.from('CUSTOM-COMIC-INK-PORTRAIT-SENTINEL-MIKE');
    const sentinelIcon = Buffer.from('CUSTOM-COMIC-INK-ICON-SENTINEL-512');
    const mikePng = path.join(tmpDir, 'assets', 'mike.png');
    const icon512Png = path.join(tmpDir, 'assets', 'icons', 'icon-512.png');
    fs.mkdirSync(path.dirname(icon512Png), { recursive: true });
    fs.writeFileSync(mikePng, sentinelPortrait);
    fs.writeFileSync(icon512Png, sentinelIcon);

    const safeResults = buildAllAssets(tmpDir);
    assert.deepEqual(
      fs.readFileSync(mikePng),
      sentinelPortrait,
      'buildAllAssets without --overwrite-rasters must preserve existing assets/mike.png'
    );
    assert.deepEqual(
      fs.readFileSync(icon512Png),
      sentinelIcon,
      'buildAllAssets without --overwrite-rasters must preserve existing assets/icons/icon-512.png'
    );
    const mikeEntry = safeResults.find((r) => r.path === 'assets/mike.png');
    assert.equal(mikeEntry && mikeEntry.preserved, true);

    // 3. Explicit overwriteRasters replaces them with valid PNGs
    const overwriteResults = buildAllAssets(tmpDir, { overwriteRasters: true });
    const overwrittenMike = fs.readFileSync(mikePng);
    assert.notDeepEqual(overwrittenMike, sentinelPortrait);
    assert.deepEqual(
      [...overwrittenMike.subarray(0, 8)],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    );
    const overwriteEntry = overwriteResults.find((r) => r.path === 'assets/mike.png');
    assert.equal(Boolean(overwriteEntry && overwriteEntry.preserved), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('default logo, badge, and seal SVGs target Mandate Mike while keeping Mandate Michele variants intact', () => {
  const logoLight = fs.readFileSync(path.join(ASSETS_DIR, 'logo.svg'), 'utf8');
  const logoDark = fs.readFileSync(path.join(ASSETS_DIR, 'logo-dark.svg'), 'utf8');
  assert.match(logoLight, /MANDATE MIKE · ACTING CEO ↔ CHIEF OF STAFF/);
  assert.match(logoDark, /MANDATE MIKE · WALNUT &amp; BRASS/);
  assert.equal(logoLight.includes('MICHELE'), false, 'default logo.svg should lead cleanly with Mandate Mike');
  assert.equal(logoDark.includes('MICHELE'), false, 'default logo-dark.svg should lead cleanly with Mandate Mike');

  for (const [defFile, mikeFile, expectedText] of [
    ['badge.svg', 'badge-mike.svg', 'HEADHONCHO · MIKE'],
    ['badge-dark.svg', 'badge-mike-dark.svg', 'HEADHONCHO · MIKE'],
    ['seal.svg', 'seal-light.svg', 'HEADHONCHO · MANDATE MIKE'],
    ['seal.svg', 'seal-mike.svg', 'HEADHONCHO · MANDATE MIKE'],
    ['seal.svg', 'seal-mike-light.svg', 'HEADHONCHO · MANDATE MIKE'],
    ['seal-dark.svg', 'seal-mike-dark.svg', 'HEADHONCHO · MANDATE MIKE'],
    ['seal-michele.svg', 'seal-michele-light.svg', 'HEADHONCHO · MANDATE MICHELE'],
  ]) {
    const defSvg = fs.readFileSync(path.join(ASSETS_DIR, defFile), 'utf8');
    const mikeSvg = fs.readFileSync(path.join(ASSETS_DIR, mikeFile), 'utf8');
    assert.equal(defSvg, mikeSvg, `${defFile} must match paired variant ${mikeFile}`);
    assert.ok(defSvg.includes(expectedText), `${defFile} must display ${expectedText}`);
  }

  for (const [micheleFile, expectedText] of [
    ['badge-michele.svg', 'HEADHONCHO · MICHELE'],
    ['badge-michele-dark.svg', 'HEADHONCHO · MICHELE'],
    ['seal-michele.svg', 'HEADHONCHO · MANDATE MICHELE'],
    ['seal-michele-light.svg', 'HEADHONCHO · MANDATE MICHELE'],
    ['seal-michele-dark.svg', 'HEADHONCHO · MANDATE MICHELE'],
    ['michele.svg', 'MICHELE · C✦'],
    ['michele-dark.svg', 'MICHELE · C✦'],
  ]) {
    const content = fs.readFileSync(path.join(ASSETS_DIR, micheleFile), 'utf8');
    assert.ok(content.includes(expectedText), `${micheleFile} must retain Mandate Michele variant copy`);
  }

  // Unified 512x512 serrated tax-stamp medallion parity across all 9 seal SVGs and 9 seal PNGs
  const sealNames = [
    'seal',
    'seal-light',
    'seal-dark',
    'seal-mike',
    'seal-mike-light',
    'seal-mike-dark',
    'seal-michele',
    'seal-michele-light',
    'seal-michele-dark',
  ];
  for (const base of sealNames) {
    const svg = fs.readFileSync(path.join(ASSETS_DIR, `${base}.svg`), 'utf8');
    assert.match(svg, /viewBox="0 0 512 512" width="512" height="512"/, `${base}.svg must be 512x512`);
    assert.match(svg, /<polygon points="/, `${base}.svg must render serrated rosette & stars`);
    assert.match(svg, /<image href="data:image\/png;base64,/, `${base}.svg must embed canonical sticker portrait`);
    assert.match(svg, /3-GATE VERIFIED/, `${base}.svg must include 3-GATE VERIFIED verification ribbon`);

    const png = decodePng(fs.readFileSync(path.join(ASSETS_DIR, `${base}.png`)));
    assert.equal(png.width, 512, `${base}.png width must be 512`);
    assert.equal(png.height, 512, `${base}.png height must be 512`);
    // All 4 outer corners must be fully transparent (rgba 0,0,0,0) outside the serrated teeth
    for (const [cx, cy] of [[0, 0], [511, 0], [0, 511], [511, 511]]) {
      const off = (cy * 512 + cx) * 4;
      assert.equal(png.data[off + 3], 0, `${base}.png corner (${cx},${cy}) must be transparent`);
    }
  }
});
