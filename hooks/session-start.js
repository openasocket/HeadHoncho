'use strict';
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

  return blocks.join('\n\n');
}

async function main() {
  const input = await readInput();
  const text = buildSessionStartContext(input, process.env);
  if (text) emitContext('SessionStart', text);
}

module.exports = { buildSessionStartContext, main };

if (require.main === module) {
  main()
    .catch(() => {
      /* never crash harness hook */
    })
    .finally(() => setTimeout(() => process.exit(0), 0));
}
