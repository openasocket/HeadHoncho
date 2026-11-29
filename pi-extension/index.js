// HeadHoncho (Mandate Mike / Michele) native extension for Pi and Oh My Pi (omp).
// Renders live TUI status strip `● 🏛️ headhoncho(mike|CoS): FULL`, registers
// /headhoncho, /mandate, /headhoncho-brief, /headhoncho-arbitrate, /headhoncho-charter,
// and /headhoncho-memory, and injects active HeadHoncho rules + compact ledger digest
// (<= 800 tokens) + compact $CREW_CONFIG_DIR memory digest (<= 800 tokens) on before_agent_start.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  LEVELS,
  DEFAULT_LEVEL,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  normalizeMode,
  defaultLevel,
  defaultPersona,
  defaultMode,
  readGuardStats,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  formatRuntimeToolingDirective,
} = require('../hooks/lib.js');
const {
  MAX_DIGEST_TOKENS,
  readLedger,
  readCrewPolicy,
  resolveOperatingMode,
  readCrewPeerStores,
  formatLedgerContext,
} = require('../hooks/ledger.js');
const {
  DIGEST_TOKEN_BUDGET,
  formatCompactMemoryDigest,
} = require('../hooks/memory.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../hooks/prompt.js');

export function modeShortTag(mode) {
  return normalizeMode(mode) === 'acting-ceo' ? 'CEO' : 'CoS';
}

export function formatStatusBadge({ level, persona, mode, busy = false, paint }) {
  const draw = typeof paint === 'function' ? paint : (_tone, text) => text;
  const dot = busy ? draw('accent', '●') : draw('dim', '○');
  const shortMode = modeShortTag(mode);
  return `${dot} 🏛️ ${draw('muted', `headhoncho(${persona}|${shortMode}):`)} ${draw('text', String(level || DEFAULT_LEVEL).toUpperCase())}`;
}

export function parseHeadhonchoPiCommand(rawInput, currentLevel = DEFAULT_LEVEL) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return currentLevel && currentLevel !== 'off'
      ? { type: 'status' }
      : { type: 'set-level', level: DEFAULT_LEVEL };
  }
  const parts = trimmed.split(/\s+/);
  const verb = parts[0].toLowerCase();
  if (verb === 'status') return { type: 'status' };

  const parsed = parseCommand(`/headhoncho ${trimmed}`);
  if (parsed === 'on') return { type: 'set-level', level: currentLevel === 'off' ? DEFAULT_LEVEL : currentLevel };
  if (typeof parsed === 'string' && normalizeLevel(parsed)) {
    return { type: 'set-level', level: normalizeLevel(parsed) };
  }
  if (parsed && typeof parsed === 'object' && parsed.action) {
    return { type: 'subcommand', cmd: parsed };
  }
  return { type: 'invalid' };
}

export default function registerHeadhonchoPi(host) {
  let activeLevel = defaultLevel();
  let agentBusy = false;

  function renderStatusStrip(ctx) {
    const ui = ctx?.ui;
    if (!ui?.setStatus) return;
    if (activeLevel === 'off') {
      ui.setStatus('headhoncho', undefined);
      return;
    }

    let paint = (_tone, text) => text;
    try {
      if (ui.theme && typeof ui.theme.fg === 'function') {
        paint = (t, s) => ui.theme.fg(t, s);
      }
    } catch {
      return;
    }

    const cwd = process.cwd();
    const ledger = readLedger(cwd);
    const crewPolicy = readCrewPolicy(cwd);
    const resolved = resolveOperatingMode(ledger, crewPolicy);
    const persona = (ledger && ledger.persona) || defaultPersona();
    const { inboxPending } = readCrewPeerStores(cwd);
    const guard = readGuardStats();

    const badge = formatStatusBadge({
      level: activeLevel,
      persona,
      mode: resolved.mode,
      busy: agentBusy,
      paint,
    });

    const details = [];
    if (ledger && ledger.enclaveId) details.push(`🔒 ${ledger.compartment}/${ledger.enclaveId}`);
    if (inboxPending > 0) details.push(`📥 ${inboxPending} inbox`);
    if (guard && guard.total > 0) details.push(`🛡️ ${guard.total} blocked`);
    const suffix = details.length ? paint('muted', ` · ${details.join(' · ')}`) : '';
    ui.setStatus('headhoncho', badge + suffix);
  }

  const commandSpec = {
    description:
      'Configure HeadHoncho level (lite|full|paranoid|off), persona (mike|michele), mode (autopilot|hands-on), brief, arbitrate, charter, enclave, memory, or share on|off',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart();
      return [
        ...LEVELS,
        'ultra',
        'off',
        'status',
        'persona mike',
        'persona michele',
        'mode autopilot',
        'mode hands-on',
        'brief',
        'arbitrate ',
        'charter ',
        'budget ',
        'enclave commercial',
        'enclave cmmc',
        'enclave finsec',
        'enclave hipaa',
        'vv',
        'crew',
        'spark',
        'memory inspect',
        'share on',
        'share off',
      ]
        .filter((opt) => opt.startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const cmd = parseHeadhonchoPiCommand(args, activeLevel);
      const cwd = process.cwd();

      if (cmd.type === 'status') {
        const ledger = readLedger(cwd);
        const resolved = resolveOperatingMode(ledger, readCrewPolicy(cwd));
        const pName = personaLabel((ledger && ledger.persona) || defaultPersona());
        const comp = ledger && ledger.enclaveId ? `${ledger.compartment}/${ledger.enclaveId}` : (ledger && ledger.compartment) || 'commercial';
        ctx?.ui?.notify?.(
          `HeadHoncho [${activeLevel}] • ${pName} • ${resolved.label} [${resolved.posture}] • ${comp}`,
          'info'
        );
        return;
      }

      if (cmd.type === 'set-level') {
        activeLevel = cmd.level;
        host.appendEntry?.('headhoncho-level', { level: activeLevel });
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(`HeadHoncho level switched to ${activeLevel}.`, 'info');
        return;
      }

      if (cmd.type === 'subcommand') {
        const out = handleSubcommand(cmd.cmd, cwd, process.env);
        renderStatusStrip(ctx);
        const firstLine = String(out || '').split('\n')[0] || 'HeadHoncho command executed.';
        ctx?.ui?.notify?.(firstLine.slice(0, 200), 'info');
        return;
      }

      ctx?.ui?.notify?.(
        'Usage: /headhoncho [lite|full|paranoid|off|persona mike|michele|mode autopilot|hands-on|brief|arbitrate|charter|budget|enclave|vv|crew|spark|memory|share on|off]',
        'warning'
      );
    },
  };

  host.registerCommand('headhoncho', commandSpec);
  host.registerCommand('mandate', commandSpec);

  for (const skillCmd of [
    'headhoncho-brief',
    'headhoncho-arbitrate',
    'headhoncho-charter',
    'headhoncho-memory',
  ]) {
    host.registerCommand(skillCmd, {
      description: `Run /skill:${skillCmd}`,
      handler: (args, ctx) => {
        const trimmed = String(args || '').trim();
        const prompt = trimmed ? `/skill:${skillCmd} ${trimmed}` : `/skill:${skillCmd}`;
        if (ctx?.isIdle?.() === false) {
          host.sendUserMessage(prompt, { expandPromptTemplates: true, deliverAs: 'followUp' });
        } else {
          host.sendUserMessage(prompt, { expandPromptTemplates: true });
        }
      },
    });
  }

  host.on('session_start', async (_evt, ctx) => {
    activeLevel = defaultLevel();
    renderStatusStrip(ctx);
  });

  host.on('agent_start', async (_evt, ctx) => {
    agentBusy = true;
    renderStatusStrip(ctx);
  });

  host.on('agent_end', async (_evt, ctx) => {
    agentBusy = false;
    renderStatusStrip(ctx);
  });

  host.on('before_agent_start', async (evt) => {
    if (!activeLevel || activeLevel === 'off') {
      if (evt?.systemPromptOptions?.sections) delete evt.systemPromptOptions.sections.headhoncho;
      return;
    }

    const cwd = process.cwd();
    const ledger = readLedger(cwd);
    const crewPolicy = readCrewPolicy(cwd);
    const resolved = resolveOperatingMode(ledger, crewPolicy);
    const persona = (ledger && ledger.persona) || defaultPersona();
    const mode = (resolved && resolved.mode) || defaultMode();

    const ensembleInfo = detectCrewEnsemble('headhoncho', cwd, process.env);
    const parts = [formatEnsembleRules(rules(activeLevel, persona, mode), ensembleInfo)];

    try {
      const ledgerCtx = formatLedgerContext(cwd, process.env, {
        includeCrewPeers: ensembleInfo.isEnsembleLeader,
      });
      if (ledgerCtx) parts.push(ledgerCtx);
    } catch {
      /* best-effort ledger digest */
    }

    try {
      const configuredMax =
        ledger && ledger.memoryConfig && Number(ledger.memoryConfig.maxDigestTokens);
      const maxTokens = Math.min(
        DIGEST_TOKEN_BUDGET,
        MAX_DIGEST_TOKENS,
        Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : DIGEST_TOKEN_BUDGET
      );
      const memDigest = formatCompactMemoryDigest(cwd, { maxTokens }, process.env);
      if (memDigest) parts.push(memDigest);
    } catch {
      /* best-effort compact memory digest */
    }

    try {
      const toolingDirective = formatRuntimeToolingDirective(cwd, process.env);
      if (toolingDirective) parts.push(toolingDirective);
    } catch {
      /* best-effort runtime tooling directive */
    }

    const bundle = parts.join('\n\n');
    if (evt?.systemPromptOptions?.sections && typeof evt.systemPromptOptions.sections === 'object') {
      evt.systemPromptOptions.sections.headhoncho = bundle;
      return;
    }
    if (Array.isArray(evt?.systemPrompt)) {
      return { systemPrompt: [...evt.systemPrompt, bundle] };
    }
    const prefix = evt?.systemPrompt ? `${evt.systemPrompt}\n\n` : '';
    return { systemPrompt: `${prefix}${bundle}` };
  });
}
