'use strict';
const _act = require('./activation');
// SessionStart: load active HeadHoncho (Mandate Mike / Michele) level, persona,
// and dual operating mode (Acting CEO <-> Chief of Staff), adapt rules for
// Singleton vs. 13-Persona Ensemble mode, and append a compact <= 800-token
// ledger digest (Crew Peers [active] only when Ensemble Leader) plus a compact
// <= 800-token memory digest from $CREW_CONFIG_DIR. Never dumps raw .json stores.

const {
  readInput,
  readLevel,
  writeLevel,
  defaultPersona,
  defaultMode,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  formatRuntimeToolingDirective,
  defaultLevel,
  stateDir,
} = require('./lib');
const {
  MAX_DIGEST_TOKENS,
  readLedger,
  readCrewPolicy,
  resolveOperatingMode,
  formatLedgerContext,
} = require('./ledger');
const {
  DIGEST_TOKEN_BUDGET,
  formatCompactMemoryDigest,
} = require('./memory');
const { maybeSpawnBackgroundUpdateCheck } = require('../lib/auto-update');

function triggerSoloAutoUpdate(input = {}, env = process.env, opts = {}) {
  try {
    const safeInput = input && typeof input === 'object' ? input : {};
    const harness =
      typeof safeInput.harness === 'string' && safeInput.harness.trim()
        ? safeInput.harness.trim()
        : null;
    return maybeSpawnBackgroundUpdateCheck({
      env: env || process.env,
      harness,
      ...opts,
    });
  } catch {
    return { spawned: false, reason: 'error' };
  }
}

function buildSessionStartContext(input = {}, env = process.env) {
  const safeInput = input && typeof input === 'object' ? input : {};
  const safeEnv = env || process.env;
  const sessionId = safeInput.session_id || safeInput.sessionId || '';
  const level = readLevel(sessionId, safeEnv);
  try {
    writeLevel(sessionId, level, safeEnv);
  } catch {
    /* best-effort session level persistence */
  }
  if (level === 'off') return '';

  const cwd = safeInput.cwd || process.cwd();
  const ledger = readLedger(cwd, safeEnv);
  const crewPolicy = readCrewPolicy(cwd);
  const resolved = resolveOperatingMode(ledger, crewPolicy);
  const persona = (ledger && ledger.persona) || defaultPersona(safeEnv);
  const mode = (resolved && resolved.mode) || defaultMode(safeEnv);

  const ensembleInfo = detectCrewEnsemble('headhoncho', cwd, safeEnv);
  const blocks = [formatEnsembleRules(rules(level, persona, mode), ensembleInfo)];

  try {
    const ledgerDigest = formatLedgerContext(cwd, safeEnv, {
      includeCrewPeers: ensembleInfo.isEnsembleLeader,
    });
    if (ledgerDigest) blocks.push(ledgerDigest);
  } catch {
    /* best-effort compact ledger digest */
  }

  try {
    const configuredMax =
      ledger && ledger.memoryConfig && Number(ledger.memoryConfig.maxDigestTokens);
    const maxTokens = Math.min(
      DIGEST_TOKEN_BUDGET,
      MAX_DIGEST_TOKENS,
      Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : DIGEST_TOKEN_BUDGET
    );
    const memoryDigest = formatCompactMemoryDigest(cwd, { maxTokens }, safeEnv);
    if (memoryDigest) blocks.push(memoryDigest);
  } catch {
    /* best-effort compact memory digest */
  }

  try {
    const toolingDirective = formatRuntimeToolingDirective(cwd, safeEnv);
    if (toolingDirective) blocks.push(toolingDirective);
  } catch {
    /* best-effort runtime tooling directive */
  }

  return blocks.join('\n\n');
}

async function main() {
  const input = await readInput();
  triggerSoloAutoUpdate(input, process.env);
  const text = buildSessionStartContext(input, process.env);
  if (text) emitContext('SessionStart', text);
}

module.exports = { buildSessionStartContext, triggerSoloAutoUpdate, main };


async function _runActivatedSessionStart() {
  const input = await readInput();
  triggerSoloAutoUpdate(input, process.env);
  const sessionId = input.session_id || input.sessionId || '';
  const cwd = input.cwd || process.cwd();
  const sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
  const act = _act.resolveActivation('headhoncho', sessionId, process.env, {
    personaStateDir: sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });
  if (!act.active) return;
  try { writeLevel(sessionId, act.level, process.env); } catch { /* best-effort */ }
  const ensembleInfo = detectCrewEnsemble('headhoncho', cwd, process.env);
  if (act.mode === 'crew') {
    if (ensembleInfo.isEnsembleLeader || (ensembleInfo.installedPeers && ensembleInfo.installedPeers.length <= 1)) {
      const roster = _act.formatCrewRosterBanner(ensembleInfo, act.level);
      if (roster) emitContext('SessionStart', roster);
    }
    return;
  }
  const text = buildSessionStartContext(input, { ...process.env, HEADHONCHO_LEVEL: act.level });
  _act.markHydrated('headhoncho', sessionId, sDir);
  if (text) emitContext('SessionStart', text);
}

if (require.main === module) {
  _runActivatedSessionStart()
    .catch(() => {})
    .finally(() => setTimeout(() => process.exit(0), 0));
}

module.exports.buildFullContext = function buildFullContext(input = {}, env = process.env, _ens = null, levelOverride = null) {
  const e = levelOverride ? { ...(env || process.env), HEADHONCHO_LEVEL: levelOverride } : (env || process.env);
  return buildSessionStartContext(input, e);
};
