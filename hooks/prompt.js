'use strict';
const _act = require('./activation');
// UserPromptSubmit: parses and handles HeadHoncho (Mandate Mike / Michele) commands:
//   - /headhoncho, /mandate, /mike, /michele, $headhoncho, @headhoncho, "stop headhoncho"
//   - /headhoncho-brief, /headhoncho-arbitrate, /headhoncho-charter, /headhoncho-memory
//   - Levels: lite, full, paranoid (ultra), off
//   - Personas: persona mike|michael|michele (and direct /mike, /michele)
//   - Modes: mode autopilot|hands-on|acting-ceo|chief-of-staff|cos (via transitionMode)
//   - Governance verbs: brief, arbitrate, charter [mission], budget [usd],
//     enclave [commercial|cmmc|finsec|hipaa], vv, crew, spark, share on|off
//   - Unified $CREW_CONFIG_DIR 3-Tier Memory Inspector verbs:
//     inspect [bucket], pin <bucket> <id>, unpin <bucket> <id>,
//     edit <bucket> <id> <text>, forget <bucket> <id>, reset [bucket] [--keep-pinned]

const {
  readInput,
  readLevel,
  writeLevel,
  defaultPersona,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  normalizeMode,
  modeLabel,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  stateDir,
  defaultLevel,
} = require('./lib');
const {
  COMPARTMENTS,
  REGULATED_COMPARTMENTS,
  SAFE_SLUG_RE,
  readLedger,
  writeLedger,
  readCrewPolicy,
  readSparkConfig,
  resolveOperatingMode,
  transitionMode,
  parseCrewPushback,
  arbitratePushback,
  recordDecision,
  appendDecisionLog,
  readVibesSummary,
  acceptVerifiedValue,
  computeDeltaBrief,
  readCrewPeerStores,
  formatCrewContext,
  formatLedgerContext,
} = require('./ledger');
const {
  BUCKETS,
  normalizeBucket,
  inspectMemory,
  pinMemory,
  editMemory,
  forgetMemory,
  resetMemory,
} = require('./memory');

function parseMemoryArgs(rawArgs) {
  const rest = String(rawArgs || '').trim();
  if (!rest) return { action: 'memory', sub: 'inspect', bucket: null, args: '' };

  const tokens = rest.split(/\s+/);
  const verb = tokens[0].toLowerCase();

  if (verb === 'inspect' || verb === 'list' || verb === 'show') {
    return { action: 'memory', sub: 'inspect', bucket: tokens[1] || null, args: rest };
  }
  if (verb === 'pin' || verb === 'unpin') {
    return {
      action: 'memory',
      sub: verb,
      bucket: tokens[1] || '',
      id: tokens[2] || '',
      args: rest,
    };
  }
  if (verb === 'forget' || verb === 'delete' || verb === 'rm') {
    return {
      action: 'memory',
      sub: 'forget',
      bucket: tokens[1] || '',
      id: tokens[2] || '',
      args: rest,
    };
  }
  if (verb === 'edit' || verb === 'update') {
    const m = rest.match(/^(?:edit|update)\s+(\S+)\s+(\S+)\s+([\s\S]+)$/i);
    if (!m) {
      return { action: 'memory', sub: 'edit', bucket: tokens[1] || '', id: tokens[2] || '', text: '', args: rest };
    }
    return {
      action: 'memory',
      sub: 'edit',
      bucket: m[1],
      id: m[2],
      text: m[3].trim(),
      args: rest,
    };
  }
  if (verb === 'reset' || verb === 'clear') {
    const tail = tokens.slice(1);
    const keepPinned = tail.some((t) => /^--?keep-?pinned$/i.test(t));
    const nonFlags = tail.filter((t) => !t.startsWith('-'));
    return {
      action: 'memory',
      sub: 'reset',
      bucket: nonFlags[0] || null,
      keepPinned,
      args: rest,
    };
  }

  // Allow shorthand "/headhoncho-memory preferences" to inspect that bucket
  if (normalizeBucket(verb)) {
    return { action: 'memory', sub: 'inspect', bucket: verb, args: rest };
  }

  return { action: 'memory', sub: 'unknown', rawSub: verb, args: rest };
}

function parseModeValue(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  const direct = normalizeMode(cleaned);
  if (direct) return direct;
  const firstToken = cleaned.split(/\s+/)[0];
  return normalizeMode(firstToken);
}

function parseCommand(prompt) {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase();

  if (/^(?:stop\s+headhoncho|headhoncho\s+off|mandate\s+off|mike\s+off|michele\s+off)\b/.test(low)) {
    return 'off';
  }

  const branchMatch = raw.match(
    /^[/@$](?:headhoncho(?::headhoncho)?|mandate)-(brief|arbitrate|charter|memory)(?:\s+([\s\S]*))?$/i
  );
  if (branchMatch) {
    const branch = branchMatch[1].toLowerCase();
    const rest = (branchMatch[2] || '').trim();
    if (branch === 'memory') return parseMemoryArgs(rest);
    return { action: branch, value: rest };
  }

  // Direct alter-ego invocation: /mike, /michael, /michele, /michelle
  const directMike = raw.match(/^[/@$](?:mike|michael|mandate-mike)(?:\s+([\s\S]+))?$/i);
  if (directMike && !directMike[1]) {
    return { action: 'persona', value: 'mike' };
  }
  const directMichele = raw.match(/^[/@$](?:michele|michelle|mandate-michele)(?:\s+([\s\S]+))?$/i);
  if (directMichele && !directMichele[1]) {
    return { action: 'persona', value: 'michele' };
  }

  const m = raw.match(
    /^[/@$](?:headhoncho(?::headhoncho)?|mandate|mike|michael|michele|michelle)(?:\s+([\s\S]+))?$/i
  );
  if (!m) return null;
  if (!m[1]) return 'on';

  const rest = m[1].trim();
  const tokens = rest.split(/\s+/);
  const sub = tokens[0].toLowerCase();
  const afterSub = rest.slice(tokens[0].length).trim();

  if (tokens.length === 1) {
    if (sub === 'on' || sub === 'enable') return 'on';
    if (sub === 'disable') return 'off';
    if (sub === 'status') return { action: 'status' };
    const lvl = normalizeLevel(sub);
    if (lvl) return lvl;
    const per = normalizePersona(sub);
    if (per) return { action: 'persona', value: per };
    const directMode = normalizeMode(sub);
    if (directMode) return { action: 'mode', value: directMode };
    if (sub === 'persona') return { action: 'persona', value: '' };
    if (sub === 'mode' || sub === 'posture') return { action: 'mode', value: '' };
    if (sub === 'brief') return { action: 'brief', value: '' };
    if (sub === 'arbitrate') return { action: 'arbitrate', value: '' };
    if (sub === 'charter') return { action: 'charter', value: '' };
    if (sub === 'decide' || sub === 'assume') return { action: 'decide', value: '' };
    if (sub === 'budget') return { action: 'budget', value: '' };
    if (sub === 'enclave' || sub === 'compartment') return { action: 'enclave', value: '' };
    if (sub === 'vv') return { action: 'vv', value: '' };
    if (sub === 'crew') return { action: 'crew', value: '' };
    if (sub === 'spark' || sub === 'sparks') return { action: 'spark', value: '' };
    if (sub === 'share') return { action: 'share', value: '' };
    if (sub === 'memory' || sub === 'mem') return parseMemoryArgs('');
    return 'unknown';
  }

  if (sub === 'persona') {
    const per = normalizePersona(afterSub) || normalizePersona(tokens[1]);
    return per ? { action: 'persona', value: per } : 'unknown';
  }
  if (sub === 'mode' || sub === 'posture') {
    const mode = parseModeValue(afterSub);
    return mode ? { action: 'mode', value: mode } : 'unknown';
  }
  if (sub === 'brief') return { action: 'brief', value: afterSub };
  if (sub === 'arbitrate') return { action: 'arbitrate', value: afterSub };
  if (sub === 'charter') return { action: 'charter', value: afterSub };
  if (sub === 'decide' || sub === 'assume') return { action: 'decide', value: afterSub };
  if (sub === 'budget') return { action: 'budget', value: afterSub };
  if (sub === 'enclave' || sub === 'compartment') return { action: 'enclave', value: afterSub };
  if (sub === 'vv') return { action: 'vv', value: afterSub };
  if (sub === 'crew') return { action: 'crew', value: afterSub };
  if (sub === 'spark' || sub === 'sparks') return { action: 'spark', value: afterSub };
  if (sub === 'memory' || sub === 'mem') return parseMemoryArgs(afterSub);
  if (sub === 'share') {
    const toggle = tokens[1].toLowerCase();
    return toggle === 'on' || toggle === 'off' ? { action: 'share', value: toggle } : 'unknown';
  }

  // Handle two-word mode names like "/headhoncho acting ceo" or "/headhoncho chief of staff"
  const multiMode = normalizeMode(rest);
  if (multiMode) return { action: 'mode', value: multiMode };

  const _lvlHead = normalizeLevel(sub);
  if (_lvlHead && _lvlHead !== 'off' && tokens.length >= 2) {
    return { action: 'oneshot', level: _lvlHead, prompt: rest.slice(tokens[0].length).trim() };
  }
  if (tokens.length >= 2) {
    return { action: 'oneshot', prompt: rest };
  }
  return 'unknown';
}

function handleMemoryCommand(cmd, cwd, env = process.env) {
  if (cmd.sub === 'inspect') {
    try {
      const data = inspectMemory(cwd, { bucket: cmd.bucket || undefined }, env);
      const scopeLabel = data.isRegulated
        ? `enclave/${data.enclaveId} (${data.compartment}, Wall=LOCKED)`
        : `commercial/${data.teamSlug}`;
      const lines = [
        `HEADHONCHO 3-Tier Memory Inspector (${scopeLabel}):`,
        data.digest,
      ];
      for (const [bucketName, items] of Object.entries(data.buckets)) {
        if (!Array.isArray(items) || items.length === 0) {
          lines.push(`- ${bucketName}: (empty)`);
          continue;
        }
        lines.push(`- ${bucketName} (${items.length}):`);
        for (const it of items.slice(0, 12)) {
          const pin = it.pinned ? ' [PIN]' : '';
          lines.push(
            `  • ${it.id}${pin} (conf=${Number(it.confidence || 0).toFixed(2)}, grpo=${Number(it.grpoScore || 0).toFixed(2)}): ${String(it.summary || it.slug || '').slice(0, 110)}`
          );
        }
      }
      lines.push(
        `Tier-3 GRPO: ${data.grpo.count} signal(s), net delta ${data.grpo.netDelta >= 0 ? '+' : ''}${Number(data.grpo.netDelta || 0).toFixed(2)}.`
      );
      return lines.join('\n');
    } catch (err) {
      return `HEADHONCHO memory inspect error: ${err.message}`;
    }
  }

  if (cmd.sub === 'pin' || cmd.sub === 'unpin') {
    if (!cmd.bucket || !cmd.id) {
      return `Usage: /headhoncho-memory ${cmd.sub} <${BUCKETS.join('|')}> <id>`;
    }
    try {
      const pinned = cmd.sub === 'pin';
      const updated = pinMemory(cwd, cmd.bucket, cmd.id, pinned, env);
      if (!updated) {
        return `HEADHONCHO memory ${cmd.sub}: record "${cmd.id}" not found in "${cmd.bucket}".`;
      }
      return `HEADHONCHO memory ${pinned ? 'pinned' : 'unpinned'}: ${updated.bucket}/${updated.id} (pinned=${updated.pinned}). Confirm in one short line.`;
    } catch (err) {
      return `HEADHONCHO memory ${cmd.sub} error: ${err.message}`;
    }
  }

  if (cmd.sub === 'edit') {
    if (!cmd.bucket || !cmd.id || !cmd.text) {
      return `Usage: /headhoncho-memory edit <${BUCKETS.join('|')}> <id> <new-summary-or-value>`;
    }
    try {
      const normBucket = normalizeBucket(cmd.bucket);
      const patch =
        normBucket === 'preferences'
          ? { summary: cmd.text, value: cmd.text }
          : { summary: cmd.text };
      const updated = editMemory(
        cwd,
        cmd.bucket,
        cmd.id,
        patch,
        { source: 'human-inspector', trustTier: 'verified-human' },
        env
      );
      if (!updated) {
        return `HEADHONCHO memory edit: record "${cmd.id}" not found in "${cmd.bucket}".`;
      }
      return `HEADHONCHO memory updated: ${updated.bucket}/${updated.id} -> "${updated.summary}". Confirm in one short line.`;
    } catch (err) {
      return `HEADHONCHO memory edit BLOCKED: ${err.message}`;
    }
  }

  if (cmd.sub === 'forget') {
    if (!cmd.bucket || !cmd.id) {
      return `Usage: /headhoncho-memory forget <${BUCKETS.join('|')}> <id>`;
    }
    try {
      const res = forgetMemory(cwd, cmd.bucket, cmd.id, env);
      if (!res.removed) {
        return `HEADHONCHO memory forget: record "${cmd.id}" not found in "${res.bucket}".`;
      }
      return `HEADHONCHO memory forgotten: removed ${res.bucket}/${res.id}. Confirm in one short line.`;
    } catch (err) {
      return `HEADHONCHO memory forget error: ${err.message}`;
    }
  }

  if (cmd.sub === 'reset') {
    try {
      const res = resetMemory(
        cwd,
        { bucket: cmd.bucket || undefined, keepPinned: Boolean(cmd.keepPinned) },
        env
      );
      return `HEADHONCHO memory reset (${res.enclaveId ? `enclave/${res.enclaveId}` : `commercial/${res.teamSlug}`}, buckets=[${res.bucketsReset.join(', ')}], keepPinned=${res.keepPinned}): removed ${res.removedCount}, kept ${res.keptCount}. Confirm in one short line.`;
    } catch (err) {
      return `HEADHONCHO memory reset error: ${err.message}`;
    }
  }

  return `HEADHONCHO memory: unknown subcommand "${cmd.rawSub || ''}". Use inspect [bucket], pin <bucket> <id>, unpin <bucket> <id>, edit <bucket> <id> <text>, forget <bucket> <id>, or reset [bucket] [--keep-pinned].`;
}

function parseShorthandPushback(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const vsMatch = s.match(/^([a-z0-9-]+)\s+vs\.?\s+([a-z0-9-]+)(?:\s*[:\-]\s*([\s\S]+))?$/i);
  if (!vsMatch) return null;
  return {
    id: `PB-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    from: vsMatch[1].toLowerCase(),
    vs: vsMatch[2].toLowerCase(),
    severity: 'strategic',
    conflict: (vsMatch[3] || `${vsMatch[1]} vs ${vsMatch[2]} priority conflict`).trim(),
    evidence: 'Submitted via /headhoncho arbitrate',
    recommendation: `Resolve ${vsMatch[1]} vs ${vsMatch[2]} within Founder Charter bounds`,
  };
}

function handleSubcommand(cmd, cwd, env = process.env) {
  const safeEnv = env || process.env;

  if (cmd.action === 'persona') {
    const cfg = readLedger(cwd, safeEnv);
    if (!cmd.value) {
      const cur = (cfg && cfg.persona) || defaultPersona(safeEnv);
      return `HEADHONCHO persona is currently ${personaLabel(cur)}. Toggle with /headhoncho persona mike|michele (or /mike, /michele). Confirm in one short line.`;
    }
    const saved = writeLedger(cwd, { persona: cmd.value }, safeEnv);
    return `HEADHONCHO persona switched to ${personaLabel(saved.persona)} (${saved.shared ? '.headhoncho.json, shared' : 'local'}). Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
  }

  if (cmd.action === 'mode') {
    const cfg = readLedger(cwd, safeEnv);
    const crewPolicy = readCrewPolicy(cwd);
    if (!cmd.value) {
      const resolved = resolveOperatingMode(cfg, crewPolicy);
      return `HEADHONCHO operating mode is ${resolved.label} [${resolved.posture}] (source: ${resolved.source}). Switch with /headhoncho mode autopilot|hands-on (or acting-ceo|chief-of-staff). Confirm in one short line.`;
    }
    try {
      const transitioned = transitionMode(cwd, cmd.value, safeEnv);
      return `HEADHONCHO mode switched to ${transitioned.label} [${transitioned.posture}]. Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
    } catch (err) {
      return `HEADHONCHO mode error: ${err.message}`;
    }
  }

  if (cmd.action === 'brief') {
    const noSave = /\b--no-save\b|\bpreview\b/i.test(cmd.value || '');
    const res = computeDeltaBrief(cwd, safeEnv, { persistSnapshot: !noSave });
    if (!res.changed) {
      return 'No change';
    }
    return res.brief;
  }

  if (cmd.action === 'arbitrate') {
    const cfg = readLedger(cwd, safeEnv);
    const crewPolicy = readCrewPolicy(cwd);
    const { peers, inboxPending } = readCrewPeerStores(cwd);

    if (!cmd.value) {
      const resolved = resolveOperatingMode(cfg, crewPolicy);
      const activePeers = Object.keys(peers);
      return (
        `HEADHONCHO Cross-VP Arbitration (${resolved.label} [${resolved.posture}]):\n` +
        `Active Peers (${activePeers.length}/12): ${activePeers.length ? activePeers.join(', ') : 'none'} | Pending Inbox Proposals: ${inboxPending}.\n` +
        'Pass a canonical [CREW-PUSHBACK id=... from=<peer> severity=critical|strategic|hard-block vs=<peer>] block or "<peerA> vs <peerB>: <conflict>" to arbitrate.\n\n' +
        formatLedgerContext(cwd, safeEnv)
      );
    }

    const pb = parseCrewPushback(cmd.value) || parseShorthandPushback(cmd.value);
    if (!pb) {
      return 'HEADHONCHO arbitrate: provide a valid [CREW-PUSHBACK id=... from=<persona> severity=critical|strategic|hard-block] block or "<peerA> vs <peerB>: <conflict>".';
    }

    const ruling = arbitratePushback(pb, cfg, peers, crewPolicy);
    recordDecision(cwd, ruling.decision, safeEnv);
    return ruling.envelope;
  }

  if (cmd.action === 'charter') {
    const cfg = readLedger(cwd, safeEnv);
    const crewPolicy = readCrewPolicy(cwd);
    const rawVal = String(cmd.value || '').trim();

    if (!rawVal || /^show$/i.test(rawVal)) {
      const active = cfg || writeLedger(cwd, {}, safeEnv);
      const resolved = resolveOperatingMode(active, crewPolicy);
      const enclaveLabel = active.enclaveId
        ? `${active.compartment}/${active.enclaveId}`
        : active.compartment;
      return (
        `HEADHONCHO Founder Charter (${personaLabel(active.persona)} · ${resolved.label} [${resolved.posture}] · ${enclaveLabel}):\n` +
        `Mission: ${active.charter.mission}\n` +
        `Hard Budget Cap: $${active.charter.hardBudgetCapUsd.toFixed(2)}${crewPolicy && crewPolicy.missionBudgetCapUsd !== null ? ` (.crew.json cap: $${crewPolicy.missionBudgetCapUsd.toFixed(2)})` : ''}\n` +
        `Always Confirm: ${(active.charter.alwaysConfirmActions || []).join(', ') || 'none'}\n` +
        `Delegations: ${(active.charter.delegations || []).length} | Veto Rails: SafeGateNonOverridable=true, WorktreeOnlyAutopilot=true (INV-LLM-06), Stage&Propose=true.\n\n` +
        formatLedgerContext(cwd, safeEnv)
      );
    }

    // Sub-verbs routed via /headhoncho-charter <budget|enclave|mode|mission|delegate>
    const subParts = rawVal.split(/\s+/);
    const first = subParts[0].toLowerCase();
    const tail = rawVal.slice(subParts[0].length).trim();

    if (first === 'budget') return handleSubcommand({ action: 'budget', value: tail }, cwd, safeEnv);
    if (first === 'enclave' || first === 'compartment') {
      return handleSubcommand({ action: 'enclave', value: tail }, cwd, safeEnv);
    }
    if (first === 'mode' || first === 'posture') {
      return handleSubcommand({ action: 'mode', value: parseModeValue(tail) || '' }, cwd, safeEnv);
    }
    if (first === 'delegate' && tail) {
      const existing = (cfg && cfg.charter && Array.isArray(cfg.charter.delegations))
        ? cfg.charter.delegations
        : [];
      const saved = writeLedger(
        cwd,
        { charter: { delegations: [...existing, { action: tail, grantedBy: 'chairman' }] } },
        safeEnv
      );
      return `HEADHONCHO Charter delegation recorded (${saved.charter.delegations.length} active). Note: SafeGateNonOverridable, DeleteData, and regulated Stage & Propose locks remain non-overridable. Confirm in one short line.`;
    }

    const missionText = first === 'mission' && tail ? tail : rawVal;
    const saved = writeLedger(cwd, { charter: { mission: missionText } }, safeEnv);
    return `HEADHONCHO Founder Charter mission saved (${saved.shared ? '.headhoncho.json, shared' : 'local'}): "${saved.charter.mission}". Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
  }

  if (cmd.action === 'decide') {
    const rawVal = String(cmd.value || '').trim();
    if (!rawVal) {
      return 'Usage: /headhoncho decide <call> | <why> | <revert> (appends 1 reversible line to DECISIONS.md).';
    }
    const parts = rawVal.split('|').map((p) => p.trim());
    if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) {
      return 'Usage: /headhoncho decide <call> | <why> | <revert> (all 3 pipe-separated fields are required).';
    }
    try {
      const res = appendDecisionLog(cwd, {
        persona: 'headhoncho',
        call: parts[0],
        why: parts[1],
        revert: parts.slice(2).join(' / '),
      });
      return `HEADHONCHO DECISIONS.md appended: ${res.line}. Confirm in one short line.`;
    } catch (err) {
      return `HEADHONCHO decide error: ${err.message}`;
    }
  }

  if (cmd.action === 'budget') {
    const cfg = readLedger(cwd, safeEnv);
    const crewPolicy = readCrewPolicy(cwd);
    if (!cmd.value) {
      const cap = cfg && cfg.charter ? cfg.charter.hardBudgetCapUsd : 50;
      const crewCap =
        crewPolicy && crewPolicy.missionBudgetCapUsd !== null
          ? ` (.crew.json cap: $${crewPolicy.missionBudgetCapUsd.toFixed(2)})`
          : '';
      return `HEADHONCHO hardBudgetCapUsd: $${cap.toFixed(2)}${crewCap}. Set with /headhoncho budget <usd>. Confirm in one short line.`;
    }
    const cleaned = String(cmd.value).replace(/^\$/, '').trim();
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num <= 0) {
      return `HEADHONCHO budget rejected "${cmd.value}": hardBudgetCapUsd must be a strictly positive finite USD number.`;
    }
    const saved = writeLedger(cwd, { charter: { hardBudgetCapUsd: +num.toFixed(2) } }, safeEnv);
    return `HEADHONCHO hardBudgetCapUsd saved: $${saved.charter.hardBudgetCapUsd.toFixed(2)}. Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
  }

  if (cmd.action === 'enclave') {
    const cfg = readLedger(cwd, safeEnv);
    if (!cmd.value) {
      const comp = (cfg && cfg.compartment) || 'commercial';
      const enc = (cfg && cfg.enclaveId) || null;
      const wall = REGULATED_COMPARTMENTS.has(comp) || enc ? 'LOCKED (Stage & Propose INV-DC-10)' : 'commercial';
      return `HEADHONCHO compartment: ${comp}${enc ? ` (enclaveId=${enc})` : ''} · Wall: ${wall}. Switch with /headhoncho enclave <${COMPARTMENTS.join('|')}> [enclave-slug]. Confirm in one short line.`;
    }
    const parts = cmd.value.trim().split(/\s+/);
    const comp = parts[0].toLowerCase();
    if (!COMPARTMENTS.includes(comp)) {
      return `HEADHONCHO enclave rejected "${parts[0]}": expected one of ${COMPARTMENTS.join(', ')}.`;
    }
    if (comp === 'commercial') {
      const saved = writeLedger(cwd, { compartment: 'commercial', enclaveId: null }, safeEnv);
      return `HEADHONCHO compartment set to commercial (enclaveId=null, teamSlug=${saved.teamSlug}). Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
    }
    const desiredId = (parts[1] || comp).toLowerCase();
    if (!SAFE_SLUG_RE.test(desiredId)) {
      return `HEADHONCHO enclave rejected invalid enclaveId "${desiredId}": must match ${SAFE_SLUG_RE}.`;
    }
    const saved = writeLedger(cwd, { compartment: comp, enclaveId: desiredId }, safeEnv);
    return `HEADHONCHO regulated enclave activated: ${saved.compartment}/${saved.enclaveId} (Hard Compliance Compartment Wall LOCKED inside $CREW_CONFIG_DIR/enclaves/${saved.enclaveId}/; Stage & Propose INV-DC-10 enforced). Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`;
  }

  if (cmd.action === 'vv') {
    const cfg = readLedger(cwd, safeEnv);
    const rawVal = String(cmd.value || '').trim();

    if (/^accept\b/i.test(rawVal)) {
      const m = rawVal.match(/^accept\s+(\S+)\s+([0-9]+(?:\.[0-9]+)?)\s+([\s\S]+)$/i);
      if (!m) {
        return 'Usage: /headhoncho vv accept <taskId> <vvPoints> <verified-proof>';
      }
      const res = acceptVerifiedValue(
        cwd,
        { taskId: m[1], vvPoints: Number(m[2]), proof: m[3].trim() },
        safeEnv
      );
      if (!res.accepted) {
        return `HEADHONCHO VV REJECTED: ${res.reason}`;
      }
      return `HEADHONCHO VV ACCEPTED: ${res.record.taskId} (+${res.record.vvPoints} VV by ${res.record.acceptedBy}) · Proof: ${res.record.proof}. Confirm in one short line.`;
    }

    const list = (cfg && Array.isArray(cfg.vvAccepted)) ? cfg.vvAccepted : [];
    const total = +list.reduce((sum, r) => sum + (Number(r.vvPoints) || 0), 0).toFixed(2);
    const vibes = readVibesSummary(cwd);
    const { peers } = readCrewPeerStores(cwd);
    return (
      `HEADHONCHO Verified Value (VV) Ledger: ${total} VV across ${list.length} record(s).\n` +
      `VIBES Audit (.ai-audit/): ${vibes.exists ? `${vibes.verifiedCount}/${vibes.totalAnnotations} verified (${vibes.integrityOk ? 'PASS' : 'FAIL'}), $${vibes.costUsd.toFixed(2)}` : 'not present'} | Active Peers: ${Object.keys(peers).length}/12.\n` +
      'Accept new VV with: /headhoncho vv accept <taskId> <points> <proof>\n\n' +
      formatLedgerContext(cwd, safeEnv)
    );
  }

  if (cmd.action === 'crew') {
    const crewSummary =
      formatCrewContext(cwd) ||
      'No sibling Crew peer stores initialized in this workspace yet.';
    const crewPolicy = readCrewPolicy(cwd);
    const policyLine = crewPolicy
      ? `Crew Policy (.crew.json, read-only): threshold=${crewPolicy.escalationThreshold || 'unset'}${crewPolicy.missionBudgetCapUsd !== null ? `, cap=$${crewPolicy.missionBudgetCapUsd.toFixed(2)}` : ''}`
      : 'Crew Policy (.crew.json): not present';
    return `HEADHONCHO (Mandate Mike / Michele) 13-Persona Crew Universe Status:\n${crewSummary}\n${policyLine}\n\n${formatLedgerContext(cwd, safeEnv)}`;
  }

  if (cmd.action === 'spark') {
    const spark = readSparkConfig(cwd);
    if (!spark.found) {
      return 'HEADHONCHO Crew Spark (✦): no .crew/sparks.yaml (or .maestro/cue.yaml read-fallback) found in this workspace. Configure standing briefs via `crew spark`.';
    }
    const modeTag = spark.isFallback ? 'read-fallback' : 'primary';
    const names = spark.names.length ? spark.names.join(', ') : 'none named';
    return `HEADHONCHO Crew Spark (✦): ${spark.source} (${modeTag}) · ${spark.sparkCount} spark(s): ${names}.`;
  }

  if (cmd.action === 'share') {
    if (!cmd.value) {
      const cfg = readLedger(cwd, safeEnv);
      const shared = !cfg || cfg.shared !== false;
      return `HEADHONCHO sharing is currently ${shared ? 'ON (stored in .headhoncho.json for git commit)' : 'OFF (stored locally in $CREW_CONFIG_DIR/projects/headhoncho/ and excluded via .git/info/exclude)'}. Toggle with /headhoncho share on|off. Confirm in one short line.`;
    }
    const shared = cmd.value === 'on';
    writeLedger(cwd, { shared }, safeEnv);
    return shared
      ? `HEADHONCHO sharing enabled: sanitized governance ledger written to .headhoncho.json (ready to commit to git). Confirm in one short line.\n\n${formatLedgerContext(cwd, safeEnv)}`
      : 'HEADHONCHO sharing disabled: .headhoncho.json relocated to $CREW_CONFIG_DIR/projects/headhoncho/ and added to .git/info/exclude. Confirm in one short line.';
  }

  if (cmd.action === 'memory') {
    return handleMemoryCommand(cmd, cwd, safeEnv);
  }

  return '';
}


function _buildActivationFullContext(input, env, ensembleInfo, level) {
  try {
    const ss = require('./session-start');
    if (typeof ss.buildFullContext === 'function') {
      const out = ss.buildFullContext(input, env, ensembleInfo, level);
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionStartContext === 'function') {
      const out = ss.buildSessionStartContext(input, { ...(env || process.env), HEADHONCHO_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionContext === 'function') {
      const out = ss.buildSessionContext(input, { ...(env || process.env), HEADHONCHO_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
  } catch { /* fallback to rules */ }
  try {
    return typeof formatEnsembleRules === 'function'
      ? formatEnsembleRules(rules(level), ensembleInfo)
      : rules(level);
  } catch {
    return '';
  }
}

function _handleActivatedPrompt(input, env = process.env) {
  const safeInput = input && typeof input === 'object' ? input : {};
  const safeEnv = env || process.env;
  const promptText = String(safeInput.prompt || '');
  const sessionId = safeInput.session_id || safeInput.sessionId || '';
  const cwd = safeInput.cwd || process.cwd();
  const sDir = typeof stateDir === 'function' ? stateDir(safeEnv) : null;
  const ensembleInfo = detectCrewEnsemble('headhoncho', cwd, safeEnv);
  const isLeader = Boolean(ensembleInfo.isEnsembleLeader || !ensembleInfo.installedPeers || ensembleInfo.installedPeers.length <= 1);
  const defLvl = (typeof defaultLevel === 'function' && defaultLevel(safeEnv) !== 'off') ? defaultLevel(safeEnv) : 'full';

  // 1. Global /crew on | /crew off | /crew status toggle
  const crewCmd = _act.parseCrewCommand(promptText);
  if (crewCmd) {
    if (crewCmd.crewAction === 'on') {
      _act.writeCrewSessionState(sessionId, { enabled: true, level: crewCmd.level || defLvl }, safeEnv);
      _act.writePersonaSessionState('headhoncho', sessionId, { enabled: null, oneShot: false, oneShotLevel: null }, safeEnv, sDir);
      _act.clearHydrated('headhoncho', sessionId, sDir);
      return isLeader ? _act.formatCrewRosterBanner(ensembleInfo, crewCmd.level || defLvl) : '';
    }
    if (crewCmd.crewAction === 'off') {
      _act.writeCrewSessionState(sessionId, { enabled: false }, safeEnv);
      _act.writePersonaSessionState('headhoncho', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
      _act.clearHydrated('headhoncho', sessionId, sDir);
      return isLeader
        ? 'CREW MODE OFF for this session. All personas returned to standby (use /<persona> <prompt> for one-shot tasks, /<persona> on to enable one persona, or /crew on to re-enable Crew). Confirm in one short line.'
        : '';
    }
    if (crewCmd.crewAction === 'status') {
      return isLeader ? _act.formatCrewStatusBanner(ensembleInfo, sessionId, safeEnv) : '';
    }
  }

  const cmd = parseCommand(promptText);
  const actBefore = _act.resolveActivation('headhoncho', sessionId, safeEnv, {
    personaStateDir: sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });

  // 2. Ordinary prompt (no /<persona> command)
  if (!cmd) {
    if (_act.isPersonaBranchSlash('headhoncho', ["mandate","mike","michael","michele","michelle"], promptText)) {
      _act.writePersonaSessionState('headhoncho', sessionId, { oneShot: true, oneShotLevel: actBefore.active ? actBefore.level : defLvl }, safeEnv, sDir);
      return '';
    }
    _act.clearPersonaOneShot('headhoncho', sessionId, safeEnv, sDir);
    const act = _act.resolveActivation('headhoncho', sessionId, safeEnv, {
      personaStateDir: sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!act.active) return '';
    if ((act.mode === 'crew' || act.mode === 'persona') && !_act.isHydrated('headhoncho', sessionId, sDir) && _act.matchesPersonaRelevance('headhoncho', promptText)) {
      _act.markHydrated('headhoncho', sessionId, sDir);
      return _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, act.level);
    }
    return '';
  }

  // 3. One-shot ("onesie-twosie") task invocation: /<id> <prompt>
  if (typeof cmd === 'object' && cmd.action === 'oneshot') {
    const oneLevel = cmd.level || (actBefore.active ? actBefore.level : defLvl);
    _act.writePersonaSessionState('headhoncho', sessionId, { oneShot: true, oneShotLevel: oneLevel }, safeEnv, sDir);
    const fullCtx = _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, oneLevel);
    return _act.formatOneShotHeader('HeadHoncho', 'headhoncho', oneLevel) + (fullCtx ? '\n\n' + fullCtx : '');
  }

  // 4. Status query: /<id> status
  if (typeof cmd === 'object' && cmd.action === 'status') {
    return _act.formatPersonaStatusLine('HeadHoncho', 'headhoncho', actBefore);
  }

  // 5. Known subcommands (map, load, memory, triage, verify, persona, share, etc.)
  if (typeof cmd === 'object' && cmd.action) {
    return null; // delegate to native main() subcommand handler
  }

  // 6. Explicit enable / disable / level switch
  if (cmd === 'off') {
    _act.writePersonaSessionState('headhoncho', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
    _act.clearHydrated('headhoncho', sessionId, sDir);
    try { writeLevel(sessionId, 'off', safeEnv); } catch { /* best-effort */ }
    return 'HEADHONCHO MODE OFF for this session (returned to standby). Confirm in one short line.';
  }
  if (cmd === 'on' || cmd === 'lite' || cmd === 'full' || cmd === 'paranoid') {
    const curLvl = actBefore.active ? actBefore.level : defLvl;
    const next = cmd === 'on' ? curLvl : cmd;
    _act.writePersonaSessionState('headhoncho', sessionId, { enabled: true, level: next, oneShot: false }, safeEnv, sDir);
    _act.markHydrated('headhoncho', sessionId, sDir);
    try { writeLevel(sessionId, next, safeEnv); } catch { /* best-effort */ }
    return null; // delegate to native main() to emit persona-flavored level confirmation + rules
  }

  return null;
}

async function main() {
  const input = await readInput();
  const _activatedOut = _handleActivatedPrompt(input, process.env);
  if (_activatedOut !== null) {
    if (_activatedOut) emitContext('UserPromptSubmit', _activatedOut);
    return;
  }
  const cmd = parseCommand(input.prompt);
  if (!cmd) return;

  const sessionId = input.session_id || input.sessionId || '';
  const cwd = input.cwd || process.cwd();
  const current = readLevel(sessionId, process.env);
  const cfg = readLedger(cwd, process.env);
  const crewPolicy = readCrewPolicy(cwd);
  const resolved = resolveOperatingMode(cfg, crewPolicy);
  const persona = (cfg && cfg.persona) || defaultPersona(process.env);

  if (typeof cmd === 'object' && cmd.action) {
    emitContext('UserPromptSubmit', handleSubcommand(cmd, cwd, process.env));
    return;
  }

  if (cmd === 'unknown') {
    emitContext(
      'UserPromptSubmit',
      `HEADHONCHO: unknown command or level. Use lite, full, paranoid, off, persona mike|michele, mode autopilot|hands-on, brief, arbitrate, charter [mission], decide <call> | <why> | <revert>, budget [usd], enclave [commercial|cmmc|finsec|hipaa], vv, crew, spark, memory [inspect|pin|unpin|edit|forget|reset], or share on|off. Level stays ${current}.`
    );
    return;
  }

  const next = cmd === 'on' ? (current === 'off' ? 'full' : current) : cmd;
  writeLevel(sessionId, next, process.env);
  if (next === 'off') {
    emitContext('UserPromptSubmit', 'HEADHONCHO MODE OFF for this session. Confirm in one short line.');
    return;
  }

  const ensembleInfo = detectCrewEnsemble('headhoncho', cwd, process.env);
  const activeRules = formatEnsembleRules(rules(next, persona, resolved.mode), ensembleInfo);
  emitContext(
    'UserPromptSubmit',
    `HEADHONCHO level is now ${next} (${personaLabel(persona)} · ${resolved.label} [${resolved.posture}]). Confirm in one short line.\n\n${activeRules}`
  );
}

module.exports = {
  parseCommand,
  handleSubcommand,
  main,
};

if (require.main === module) {
  main()
    .catch(() => {
      /* never crash harness hook */
    })
    .finally(() => setTimeout(() => process.exit(0), 0));
}
