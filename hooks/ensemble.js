'use strict';
// Dynamic Self-Describing Crew Ensemble & Drop-In Presence Discovery (`hooks/ensemble.js`)
// Implements Crew Canon §4.1 & §4.5:
//
// 1. Dynamic Registry Discovery (`$CREW_CONFIG_DIR/registry/personas/*.json`):
//    - Loads every valid persona descriptor from `$CREW_CONFIG_DIR/registry/personas/`
//      and merges it with the built-in 13-persona universal fallback map
//      (`headhoncho:10` .. `dealmaker:130`).
//    - Enforces ALL §4.5 anti-hijack invariants on load:
//        * Reject symlinks (`lstatSync().isSymbolicLink()` + `O_NOFOLLOW`)
//        * Reject oversized files (> 32768 bytes)
//        * Reject invalid JSON or non-object descriptors
//        * Reject invalid `id` (`!/^[a-z][a-z0-9-]{1,47}$/`) or reserved names (`crew`, `ai-audit`)
//        * Reject any `storeFile !== "." + id + ".json"` (forbids `.crew.json` / `.ai-audit` spoofing)
//        * Reject descriptors containing raw secrets, URLs, or absolute local filesystem paths
//        * Clamp any non-core/unsigned descriptor (`kind !== "universal"` or `id` not in official
//          13 core IDs) whose `pipelinePriority < 200` to `200`, and lock official core personas
//          to never drop below their canonical reserved band priority
//    - Sorts deterministically by `(pipelinePriority ASC, id ASC)` for ANY N personas.
// 2. Singleton vs. Multi-Peer Ensemble Coexistence:
//    - Singleton / Solo (`installedPeers.length < 2` or `CREW_SOLO_PERSONA=<selfId>`):
//      preserves the full solo ruleset and mandatory 3-line footer unchanged.
//    - Multi-Peer Ensemble (`installedPeers.length >= 2`):
//      elects a single deterministic `leaderId`, adapts reply footers to domain-routed mode,
//      and emits `[Crew Universe Ensemble Active: ...]` ONLY when `isEnsembleLeader === true`.

const fs = require('fs');
const os = require('os');
const path = require('path');

const SUPPORTED_ENSEMBLE_HARNESSES = [
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
  'cursor',
];

function detectHarness(env = process.env) {
  const safe = env || {};
  if (safe.CREW_HARNESS && String(safe.CREW_HARNESS).trim()) {
    return String(safe.CREW_HARNESS).trim().toLowerCase();
  }
  if (safe.CLAUDE_PLUGIN_ROOT || safe.CLAUDECODE || safe.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (safe.CODEX_THREAD_ID || safe.CODEX_SANDBOX || safe.CODEX_CI) return 'codex';
  if (safe.GROK_SESSION_ID || safe.GROK_WORKSPACE_ROOT || safe.GROK_HOOK_EVENT) return 'grok';
  if (safe.ANTIGRAVITY_CLI || safe.ANTIGRAVITY_AGENT || safe.AGY_SESSION_ID) return 'antigravity';
  if (safe.CURSOR_PLUGIN_ROOT || safe.CURSOR_TRACE_ID) return 'cursor';
  if (safe.COPILOT_CLI || safe.GITHUB_COPILOT_CLI) return 'copilot';
  if (safe.GEMINI_CLI || safe.GEMINI_EXTENSION_ROOT) return 'gemini';
  if (safe.PI_CODING_AGENT_DIR || safe.OMP_SESSION_ID) return 'pi';
  if (safe.OPENCODE_SESSION_ID || safe.KILO_SESSION_ID) return 'opencode';
  if (safe.CREW_APP || safe.CREW_RUN_ID) return 'crew';
  return null;
}

const CREW_PIPELINE_ORDER = [
  'headhoncho',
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

const CORE_PERSONA_PRIORITIES = Object.freeze({
  headhoncho: 10,
  rainmaker: 20,
  propellerhead: 30,
  neckbeard: 40,
  hipster: 50,
  edgelord: 60,
  infrasmith: 70,
  storyteller: 80,
  cloutchaser: 90,
  userchamp: 100,
  redline: 110,
  measureup: 120,
  dealmaker: 130,
});

const CORE_PERSONA_IDS = new Set(CREW_PIPELINE_ORDER);
const RESERVED_DISALLOWED_IDS = new Set(['crew', 'ai-audit']);
const VALID_PERSONA_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;
const MAX_DESCRIPTOR_BYTES = 32768;
const MIN_NON_CORE_PRIORITY = 200;

const DESCRIPTOR_SENSITIVE_RE =
  /(?:https?:\/\/\S+|(?<![A-Za-z0-9_.-])(?:\/(?:Users|home|private|var\/folders|tmp|Volumes|etc|root)\/\S+|~\/[^\s"'<>]+)|(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>]+|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|(?:rk|pk)_live_[0-9A-Za-z]{20,})\b)/i;

const CREW_STORE_FILES = Object.freeze(
  CREW_PIPELINE_ORDER.reduce((acc, id) => {
    acc[id] = `.${id}.json`;
    return acc;
  }, {})
);

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function resolveCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR && String(safeEnv.CREW_CONFIG_DIR).trim()) {
    return path.resolve(String(safeEnv.CREW_CONFIG_DIR).trim());
  }
  const configBase =
    safeEnv.XDG_CONFIG_HOME && String(safeEnv.XDG_CONFIG_HOME).trim()
      ? String(safeEnv.XDG_CONFIG_HOME).trim()
      : path.join(getHomeDir(safeEnv), '.config');
  return path.join(configBase, 'crew');
}

function getPersonaRegistryDir(env = process.env) {
  return path.join(resolveCrewConfigDir(env), 'registry', 'personas');
}

function safeExists(targetPath) {
  try {
    return Boolean(targetPath) && fs.existsSync(targetPath);
  } catch {
    return false;
  }
}

function safeReadDirLower(dirPath) {
  if (!safeExists(dirPath)) return null;
  try {
    return fs.readdirSync(dirPath).map((entry) => String(entry).toLowerCase());
  } catch {
    return null;
  }
}

function comparePeerDescriptors(a, b) {
  if (a.pipelinePriority !== b.pipelinePriority) {
    return a.pipelinePriority - b.pipelinePriority;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function readDescriptorFileSafe(filePath) {
  let lst;
  try {
    lst = fs.lstatSync(filePath);
  } catch {
    return null;
  }
  if (lst.isSymbolicLink() || !lst.isFile()) return null;
  if (lst.size <= 0 || lst.size > MAX_DESCRIPTOR_BYTES) return null;

  const noFollowFlag =
    fs.constants && typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  let fd = null;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | noFollowFlag);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size <= 0 || fst.size > MAX_DESCRIPTOR_BYTES) return null;
    const buf = Buffer.alloc(fst.size);
    let offset = 0;
    while (offset < fst.size) {
      const readBytes = fs.readSync(fd, buf, offset, fst.size - offset, offset);
      if (readBytes <= 0) break;
      offset += readBytes;
    }
    const text = buf.subarray(0, offset).toString('utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_DESCRIPTOR_BYTES) return null;
    return text;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore close error */
      }
    }
  }
}

function validatePersonaDescriptor(parsed, rawText = '', fileName = '') {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) return null;
  if (rawText && DESCRIPTOR_SENSITIVE_RE.test(rawText)) return null;

  const id = typeof parsed.id === 'string' ? parsed.id : '';
  if (!VALID_PERSONA_ID_RE.test(id) || RESERVED_DISALLOWED_IDS.has(id)) return null;

  // Anti-spoofing: storeFile MUST strictly equal ".<id>.json" (forbids .crew.json / .ai-audit spoofing)
  const expectedStoreFile = `.${id}.json`;
  if (typeof parsed.storeFile !== 'string' || parsed.storeFile !== expectedStoreFile) return null;

  // Protect official core IDs from being shadowed by arbitrarily named files in personas/
  const isCoreId = CORE_PERSONA_IDS.has(id);
  if (isCoreId && fileName && fileName !== `${id}.json`) return null;

  const kind = typeof parsed.kind === 'string' ? parsed.kind.trim().toLowerCase() : 'community';
  // Official core IDs must remain universal; reject spoofed non-universal core overrides
  if (isCoreId && kind !== 'universal') return null;

  const isCoreUniversal = isCoreId && kind === 'universal';
  const rawPriority = Number(parsed.pipelinePriority);

  let pipelinePriority;
  let priorityClamped = false;
  if (isCoreUniversal) {
    // Official core universal personas stay strictly pinned to their canonical reserved band slot
    const canonical = CORE_PERSONA_PRIORITIES[id];
    pipelinePriority = canonical;
    if (Number.isFinite(rawPriority) && Math.trunc(rawPriority) !== canonical) {
      priorityClamped = true;
    }
  } else {
    if (Number.isFinite(rawPriority) && Math.trunc(rawPriority) >= MIN_NON_CORE_PRIORITY) {
      pipelinePriority = Math.trunc(rawPriority);
    } else {
      pipelinePriority = MIN_NON_CORE_PRIORITY;
      priorityClamped = true;
    }
  }

  return {
    schemaVersion: 1,
    id,
    handle: typeof parsed.handle === 'string' && parsed.handle.trim() ? parsed.handle.trim() : id,
    version: typeof parsed.version === 'string' ? parsed.version.trim() : '0.0.0',
    kind,
    squad: typeof parsed.squad === 'string' && parsed.squad.trim() ? parsed.squad.trim() : 'domaincraft',
    pipelinePriority,
    priorityClamped,
    storeFile: expectedStoreFile,
    wireEnvelope: typeof parsed.wireEnvelope === 'string' ? parsed.wireEnvelope.trim() : '',
    alterEgos: Array.isArray(parsed.alterEgos) ? parsed.alterEgos : [],
    themePosture: typeof parsed.themePosture === 'string' ? parsed.themePosture.trim() : '',
    gates: Array.isArray(parsed.gates) ? parsed.gates : [],
    pushbackDomain: typeof parsed.pushbackDomain === 'string' ? parsed.pushbackDomain.trim() : '',
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    memoryNamespace:
      typeof parsed.memoryNamespace === 'string' && parsed.memoryNamespace.trim()
        ? parsed.memoryNamespace.trim()
        : `memory/agents/${id}`,
    enclaveAware: Boolean(parsed.enclaveAware),
    installerScript: typeof parsed.installerScript === 'string' ? parsed.installerScript.trim() : '',
    source: 'registry',
  };
}

function loadRegisteredPersonas(env = process.env) {
  const personasDir = getPersonaRegistryDir(env);
  let dirStat;
  try {
    dirStat = fs.lstatSync(personasDir);
  } catch {
    return [];
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return [];

  let entries;
  try {
    entries = fs.readdirSync(personasDir).sort();
  } catch {
    return [];
  }

  const byId = new Map();
  for (const name of entries) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    const fullPath = path.join(personasDir, name);
    const rawText = readDescriptorFileSafe(fullPath);
    if (!rawText) continue;

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      continue;
    }

    const descriptor = validatePersonaDescriptor(parsed, rawText, name);
    if (!descriptor) continue;

    const existing = byId.get(descriptor.id);
    if (!existing || name === `${descriptor.id}.json`) {
      byId.set(descriptor.id, descriptor);
    }
  }

  return Array.from(byId.values()).sort(comparePeerDescriptors);
}

function getKnownPersonas(env = process.env) {
  const catalog = new Map();

  for (const id of CREW_PIPELINE_ORDER) {
    catalog.set(id, {
      schemaVersion: 1,
      id,
      handle: id,
      version: '0.0.0',
      kind: 'universal',
      squad: id === 'headhoncho' ? 'governance' : 'universal',
      pipelinePriority: CORE_PERSONA_PRIORITIES[id],
      priorityClamped: false,
      storeFile: `.${id}.json`,
      source: 'builtin',
    });
  }

  const registered = loadRegisteredPersonas(env);
  for (const desc of registered) {
    catalog.set(desc.id, desc);
  }

  return Array.from(catalog.values()).sort(comparePeerDescriptors);
}

function getSiblingStoreFiles(selfId = 'headhoncho', env = process.env) {
  const normalizedSelf = String(selfId || '').toLowerCase().trim();
  const known = getKnownPersonas(env);
  const out = [];
  for (const peer of known) {
    if (peer.id === normalizedSelf) continue;
    if (peer.storeFile && peer.storeFile === `.${peer.id}.json`) {
      out.push(peer.storeFile);
    }
  }
  return out;
}

function detectCrewEnsemble(selfId, cwd = process.cwd(), env = process.env) {
  const safeEnv = env || process.env;
  const normalizedSelf = String(selfId || '').toLowerCase().trim();
  const knownPersonas = getKnownPersonas(safeEnv);
  const peerOrder = knownPersonas.map((p) => p.id);
  const descriptorMap = {};
  for (const p of knownPersonas) {
    descriptorMap[p.id] = p;
  }

  if (
    safeEnv.CREW_SOLO_PERSONA &&
    String(safeEnv.CREW_SOLO_PERSONA).toLowerCase().trim() === normalizedSelf
  ) {
    return {
      selfId: normalizedSelf,
      installedPeers: normalizedSelf ? [normalizedSelf] : [],
      peerOrder,
      peerDescriptors: descriptorMap,
      isEnsemble: false,
      isEnsembleLeader: true,
      leaderId: normalizedSelf,
    };
  }

  const home = getHomeDir(safeEnv);
  const xdgConfig = safeEnv.XDG_CONFIG_HOME || path.join(home, '.config');
  const claudeRoot = safeEnv.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexRoot = safeEnv.CODEX_HOME || path.join(home, '.codex');
  const copilotRoot = safeEnv.COPILOT_HOME || path.join(home, '.copilot');
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  const agyPluginsDir = path.join(home, '.gemini', 'config', 'plugins');
  const geminiExtDir = path.join(home, '.gemini', 'extensions');
  const piExtDirs = [
    path.join(home, '.pi', 'agent', 'extensions'),
    path.join(home, '.omp', 'agent', 'extensions'),
    path.join(home, '.omp', 'extensions'),
  ];
  const openCodeDirs = Array.from(
    new Set([
      path.join(xdgConfig, 'opencode', 'plugins'),
      path.join(home, '.config', 'opencode', 'plugins'),
    ])
  );

  const cursorBase =
    safeEnv && safeEnv.CURSOR_CONFIG_DIR
      ? path.resolve(String(safeEnv.CURSOR_CONFIG_DIR))
      : path.join(home, '.cursor');

  // Layer 2 (<1 ms) harness scoping: when running inside a known harness, scan ONLY that
  // harness's config/plugin dir (+ drop-in registry & current workspace stores) instead of
  // stat'ing all harnesses. If CREW_HARNESS is not explicitly forced and the ambient harness
  // root doesn't exist in this HOME (e.g., cross-harness tests in a sandbox HOME), fall back.
  const activeHarness = detectHarness(safeEnv);
  const explicitOverride = Boolean(safeEnv.CREW_HARNESS && String(safeEnv.CREW_HARNESS).trim());
  const harnessRootFor = {
    claude: claudeRoot,
    codex: codexRoot,
    copilot: copilotRoot,
    grok: path.join(home, '.grok'),
    antigravity: agyPluginsDir,
    gemini: geminiExtDir,
    pi: path.join(home, '.pi'),
    opencode: openCodeDirs[0],
    cursor: cursorBase,
  };
  const scopedHarness =
    activeHarness &&
    SUPPORTED_ENSEMBLE_HARNESSES.includes(activeHarness) &&
    (explicitOverride || (harnessRootFor[activeHarness] && safeExists(harnessRootFor[activeHarness])))
      ? activeHarness
      : null;
  const shouldScan = (h) => !scopedHarness || scopedHarness === h;

  const detected = new Set();
  if (normalizedSelf && (descriptorMap[normalizedSelf] || VALID_PERSONA_ID_RE.test(normalizedSelf))) {
    detected.add(normalizedSelf);
  }

  let claudeEnabled = null;
  if (shouldScan('claude')) {
    const claudeSettingsPath = path.join(claudeRoot, 'settings.json');
    if (safeExists(claudeSettingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
        if (parsed && parsed.enabledPlugins && typeof parsed.enabledPlugins === 'object') {
          claudeEnabled = parsed.enabledPlugins;
        }
      } catch {
        /* ignore malformed settings */
      }
    }
  }

  const grokEntries = shouldScan('grok') ? safeReadDirLower(grokInstalledDir) : null;
  const copilotInstalledEntries = shouldScan('copilot')
    ? safeReadDirLower(path.join(copilotRoot, 'installed-plugins'))
    : null;
  const copilotPluginsEntries = shouldScan('copilot')
    ? safeReadDirLower(path.join(copilotRoot, 'plugins'))
    : null;

  for (const peer of knownPersonas) {
    const id = peer.id;

    // 0. Drop-In Presence Registry ($CREW_CONFIG_DIR/registry/personas/<id>.json)
    if (peer.source === 'registry') {
      detected.add(id);
      continue;
    }

    // 1. Claude Code (.claude)
    if (shouldScan('claude')) {
      if (claudeEnabled && claudeEnabled[`${id}@${id}`] === true) {
        detected.add(id);
        continue;
      }
      const claudeExplicitlyDisabled = Boolean(
        claudeEnabled && claudeEnabled[`${id}@${id}`] === false
      );
      if (
        !claudeExplicitlyDisabled &&
        (safeExists(path.join(claudeRoot, 'plugins', 'marketplaces', id)) ||
          safeExists(path.join(claudeRoot, 'plugins', 'cache', id)))
      ) {
        detected.add(id);
        continue;
      }
    }

    // 2. OpenAI Codex (.codex)
    if (
      shouldScan('codex') &&
      (safeExists(path.join(codexRoot, 'plugins', 'cache', id)) ||
        safeExists(path.join(codexRoot, 'plugins', id)))
    ) {
      detected.add(id);
      continue;
    }

    // 3. GitHub Copilot CLI (.copilot)
    if (
      shouldScan('copilot') &&
      (safeExists(path.join(copilotRoot, 'plugins', id)) ||
        safeExists(path.join(copilotRoot, 'installed-plugins', id)) ||
        safeExists(path.join(copilotRoot, 'plugins', 'cache', id)) ||
        safeExists(path.join(copilotRoot, 'marketplace-cache', id)) ||
        (copilotInstalledEntries &&
          copilotInstalledEntries.some((e) => e === id || e.startsWith(`${id}@`))) ||
        (copilotPluginsEntries &&
          copilotPluginsEntries.some((e) => e === id || e.startsWith(`${id}@`))))
    ) {
      detected.add(id);
      continue;
    }

    // 4. Grok CLI (.grok/installed-plugins)
    if (
      shouldScan('grok') &&
      grokEntries &&
      grokEntries.some((e) => e === id || e.startsWith(`${id}-`))
    ) {
      detected.add(id);
      continue;
    }

    // 5. Antigravity CLI (.gemini/config/plugins)
    if (shouldScan('antigravity') && safeExists(path.join(agyPluginsDir, id))) {
      detected.add(id);
      continue;
    }

    // 6. Gemini CLI (.gemini/extensions)
    if (shouldScan('gemini') && safeExists(path.join(geminiExtDir, id))) {
      detected.add(id);
      continue;
    }

    // 7. Pi / Oh My Pi (.pi/agent/extensions & .omp)
    if (shouldScan('pi')) {
      let foundPi = false;
      for (const dir of piExtDirs) {
        if (
          safeExists(path.join(dir, id)) ||
          safeExists(path.join(dir, `${id}.js`)) ||
          safeExists(path.join(dir, `${id}.mjs`))
        ) {
          foundPi = true;
          break;
        }
      }
      if (foundPi) {
        detected.add(id);
        continue;
      }
    }

    // 8. OpenCode / Kilo Code (.config/opencode/plugins)
    if (shouldScan('opencode')) {
      let foundOpenCode = false;
      for (const dir of openCodeDirs) {
        if (
          safeExists(path.join(dir, `${id}.mjs`)) ||
          safeExists(path.join(dir, `${id}.js`)) ||
          safeExists(path.join(dir, id))
        ) {
          foundOpenCode = true;
          break;
        }
      }
      if (foundOpenCode) {
        detected.add(id);
        continue;
      }
    }

    // Cursor IDE / CLI (.cursor/plugins/<id> & .cursor/skills/<id>)
    if (
      shouldScan('cursor') &&
      (safeExists(path.join(cursorBase, 'plugins', id)) ||
        safeExists(path.join(cursorBase, 'skills', id)))
    ) {
      detected.add(id);
      continue;
    }

    // 9. Repo-local single-owner store (.{id}.json)
    if (cwd && safeExists(path.join(cwd, peer.storeFile))) {
      detected.add(id);
    }
  }

  const installedPeers = peerOrder.filter((id) => detected.has(id));
  if (normalizedSelf && detected.has(normalizedSelf) && !installedPeers.includes(normalizedSelf)) {
    installedPeers.push(normalizedSelf);
  }
  const leaderId = installedPeers[0] || normalizedSelf;
  const isEnsemble = installedPeers.length >= 2;
  const isEnsembleLeader = leaderId === normalizedSelf;

  return {
    selfId: normalizedSelf,
    installedPeers,
    peerOrder,
    peerDescriptors: descriptorMap,
    isEnsemble,
    isEnsembleLeader,
    leaderId,
  };
}

function formatEnsembleRules(rawRulesText, ensembleInfo) {
  const text = String(rawRulesText || '');
  if (!ensembleInfo || !ensembleInfo.isEnsemble) {
    return text;
  }

  const adapted = text.replace(
    /End every reply with ([^.\n]+)\./i,
    'When acting as the lead specialist for this domain (or when invoked directly via its slash command / subagent), end your reply with $1.'
  );

  if (ensembleInfo.isEnsembleLeader) {
    const peers = Array.isArray(ensembleInfo.installedPeers)
      ? ensembleInfo.installedPeers.join(' -> ')
      : '';
    const header =
      `[Crew Universe Ensemble Active: ${peers}]\n` +
      "Multiple Crew Universe personas are active in unison on this harness. Route each task to its owning domain specialist and apply each active persona's 3 Gates without stacking competing footers (Governance: HeadHoncho; Build: RainMaker, PropellerHead, NeckBeard, Hipster, EdgeLord; Ship & Run: InfraSmith, UserChamp, RedLine; Growth: StoryTeller, CloutChaser, MeasureUp, DealMaker). Emit only the 3-line footer of the persona owning the primary task domain.\n\n";
    return header + adapted;
  }

  return adapted;
}

module.exports = {
  CREW_PIPELINE_ORDER,
  CORE_PERSONA_PRIORITIES,
  CORE_PERSONA_IDS,
  SUPPORTED_ENSEMBLE_HARNESSES,
  VALID_PERSONA_ID_RE,
  MAX_DESCRIPTOR_BYTES,
  MIN_NON_CORE_PRIORITY,
  CREW_STORE_FILES,
  detectHarness,
  resolveCrewConfigDir,
  getPersonaRegistryDir,
  validatePersonaDescriptor,
  loadRegisteredPersonas,
  getKnownPersonas,
  getSiblingStoreFiles,
  detectCrewEnsemble,
  formatEnsembleRules,
};
