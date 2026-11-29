'use strict';
const _act = require('./activation');
// SubagentStart: session context does not automatically reach spawned child subagents,
// so hand them the active HeadHoncho ruleset, compact Founder Charter & Chairman's Veto
// store digest (<= 800 tokens), and Deviation-Driven top-K memory injection strictly
// isolated to the active enclave/compartment (<= 1,500-2,500 tokens).
// HEADHONCHO_SUBAGENTS=0 disables this hook.

const {
  readInput,
  readLevel,
  defaultPersona,
  defaultMode,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  formatRuntimeToolingDirective,
  stateDir,
  defaultLevel,
} = require('./lib');
const {
  readLedger,
  readCrewPolicy,
  resolveOperatingMode,
  formatLedgerContext,
} = require('./ledger');
const {
  DEFAULT_INJECTION_TOKEN_BUDGET,
  MAX_INJECTION_TOKEN_BUDGET,
  selectDeviationMemories,
} = require('./memory');

function extractSubagentQuery(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const taskParts = [
    src.prompt,
    src.task,
    src.task_prompt,
    src.taskPrompt,
    src.subagent_prompt,
    src.subagentPrompt,
    src.agent_prompt,
    src.agentPrompt,
    src.description,
    src.task_description,
    src.taskDescription,
    src.role,
    src.subagent_type,
    src.subagentType,
  ]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim());

  const domain = String(src.domain || src.squad || src.persona || '').trim();
  const boundary = String(src.boundary || src.trustBoundary || src.trust_boundary || '').trim();
  const failureSignature = String(
    src.failureSignature || src.failure_signature || src.error || src.incident || ''
  ).trim();

  return {
    taskText: taskParts.join(' ').slice(0, 1200),
    domain,
    boundary,
    failureSignature,
  };
}

function buildSubagentStartContext(input = {}, env = process.env) {
  const safeEnv = env || process.env;
  if (String(safeEnv.HEADHONCHO_SUBAGENTS || '') === '0') return '';

  const safeInput = input && typeof input === 'object' ? input : {};
  const sessionId = safeInput.session_id || safeInput.sessionId || '';
  const level = readLevel(sessionId, safeEnv);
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
    /* best-effort compact charter & veto digest */
  }

  try {
    const query = extractSubagentQuery(safeInput);
    const ledgerCap =
      ledger && ledger.memoryConfig && Number(ledger.memoryConfig.maxInjectionTokens);
    const inputCap = Number(safeInput.maxTokens);
    const requestedCap =
      Number.isFinite(inputCap) && inputCap > 0
        ? inputCap
        : Number.isFinite(ledgerCap) && ledgerCap > 0
          ? ledgerCap
          : DEFAULT_INJECTION_TOKEN_BUDGET;
    const maxTokens = Math.min(MAX_INJECTION_TOKEN_BUDGET, Math.max(100, requestedCap));

    const deviation = selectDeviationMemories(
      cwd,
      {
        taskText: query.taskText,
        domain: query.domain,
        boundary: query.boundary,
        failureSignature: query.failureSignature,
        maxTokens,
      },
      safeEnv
    );
    if (deviation && deviation.text) {
      blocks.push(deviation.text);
    }
  } catch {
    /* best-effort deviation-driven memory injection */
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
  if (String(process.env.HEADHONCHO_SUBAGENTS || '') === '0') return;
  const input = await readInput();
  const _sid = input.session_id || input.sessionId || '';
  const _cwd0 = input.cwd || process.cwd();
  const _ens0 = detectCrewEnsemble('headhoncho', _cwd0, process.env);
  if (_act.isSubagentUtilityOrSibling('headhoncho', input, _ens0)) return;
  const _selfSub = _act.isSubagentTargetingSelf('headhoncho', input);
  const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
  const _actRes = _act.resolveActivation('headhoncho', _sid, process.env, {
    personaStateDir: _sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });
  if (!_selfSub && !_actRes.active) return;
  const level = _actRes.active ? _actRes.level : (typeof defaultLevel === 'function' && defaultLevel(process.env) !== 'off' ? defaultLevel(process.env) : 'full');
  if (!_selfSub && _actRes.mode === 'crew') {
    if (_ens0.isEnsembleLeader || (_ens0.installedPeers && _ens0.installedPeers.length <= 1)) {
      const roster = _act.formatCrewRosterBanner(_ens0, level);
      if (roster) emitContext('SubagentStart', roster);
    }
    return;
  }
  const text = buildSubagentStartContext(input, { ...process.env, HEADHONCHO_LEVEL: level });
  if (text) emitContext('SubagentStart', text);
}

module.exports = {
  extractSubagentQuery,
  buildSubagentStartContext,
  main,
};

if (require.main === module) {
  main()
    .catch(() => {
      /* never crash harness hook */
    })
    .finally(() => setTimeout(() => process.exit(0), 0));
}
