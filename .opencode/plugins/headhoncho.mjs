// HeadHoncho (Mandate Mike / Michele) native plugin for OpenCode & Kilo Code.
// Mounts all 5 bundled HeadHoncho skills, registers /headhoncho and /headhoncho-memory
// commands, and injects active HeadHoncho rules + compact ledger digest (<= 800 tokens)
// + compact $CREW_CONFIG_DIR memory digest (<= 800 tokens). Zero raw .json store dumps.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const {
  defaultLevel,
  defaultPersona,
  defaultMode,
  normalizeLevel,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  formatRuntimeToolingDirective,
} = require('../../hooks/lib.js');
const {
  MAX_DIGEST_TOKENS,
  readLedger,
  readCrewPolicy,
  resolveOperatingMode,
  formatLedgerContext,
} = require('../../hooks/ledger.js');
const {
  DIGEST_TOKEN_BUDGET,
  formatCompactMemoryDigest,
} = require('../../hooks/memory.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../../hooks/prompt.js');

let sessionLevel = defaultLevel();

export function assembleContextPayload(workspaceRoot = process.cwd(), env = process.env) {
  if (!sessionLevel || sessionLevel === 'off') return '';
  const ledger = readLedger(workspaceRoot, env);
  const crewPolicy = readCrewPolicy(workspaceRoot);
  const resolved = resolveOperatingMode(ledger, crewPolicy);
  const persona = (ledger && ledger.persona) || defaultPersona(env);
  const mode = (resolved && resolved.mode) || defaultMode(env);

  const ensembleInfo = detectCrewEnsemble('headhoncho', workspaceRoot, env);
  const blocks = [formatEnsembleRules(rules(sessionLevel, persona, mode), ensembleInfo)];

  try {
    const ledgerDigest = formatLedgerContext(workspaceRoot, env, {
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
    const memDigest = formatCompactMemoryDigest(workspaceRoot, { maxTokens }, env);
    if (memDigest) blocks.push(memDigest);
  } catch {
    /* best-effort compact memory digest */
  }

  try {
    const toolingDirective = formatRuntimeToolingDirective(workspaceRoot, env);
    if (toolingDirective) blocks.push(toolingDirective);
  } catch {
    /* best-effort runtime tooling directive */
  }

  return blocks.join('\n\n');
}

export function loadBundledSkills() {
  const rootSkillsDir = path.resolve(pluginDir, '../../skills');
  try {
    return fs
      .readdirSync(rootSkillsDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .map((ent) => {
        const skillPath = path.join(rootSkillsDir, ent.name, 'SKILL.md');
        if (!fs.existsSync(skillPath)) return null;
        const raw = fs.readFileSync(skillPath, 'utf8');
        return {
          id: ent.name,
          name: ent.name,
          description: `HeadHoncho skill (${ent.name})`,
          path: skillPath,
          content: raw.replace(/^---[\s\S]*?---\s*/, '').trim(),
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export default {
  id: 'headhoncho',

  async setup(hostCtx) {
    const skills = loadBundledSkills();
    if (hostCtx?.skill?.transform) {
      await hostCtx.skill.transform((registry) => {
        for (const s of skills) registry.add(s);
      });
    }

    if (hostCtx?.command?.transform) {
      await hostCtx.command.transform((registry) => {
        registry.add({
          name: 'headhoncho',
          description:
            'Manage HeadHoncho level, Mandate Mike/Michele persona, Acting CEO/Chief of Staff mode, Charter, Arbitration, Delta Brief, and Crew Spark',
          execute: async ({ prompt }) => {
            const parsed = parseCommand(`/headhoncho ${(prompt && prompt.text) || ''}`);
            if (typeof parsed === 'string' && normalizeLevel(parsed)) {
              sessionLevel = normalizeLevel(parsed);
            } else if (parsed === 'on') {
              sessionLevel = sessionLevel === 'off' ? 'full' : sessionLevel;
            } else if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
          },
        });

        registry.add({
          name: 'headhoncho-memory',
          description:
            'Operate HeadHoncho unified $CREW_CONFIG_DIR 3-Tier Memory Inspector (inspect, pin, unpin, edit, forget, reset)',
          execute: async ({ prompt }) => {
            const parsed = parseCommand(`/headhoncho-memory ${(prompt && prompt.text) || ''}`);
            if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
          },
        });
      });
    }

    const appendSystemContext = (evt) => {
      const payload = assembleContextPayload(process.cwd(), process.env);
      if (payload && Array.isArray(evt?.system)) {
        evt.system.push({ type: 'text', text: payload });
      }
    };

    if (hostCtx?.session?.hook) {
      await hostCtx.session.hook('context', appendSystemContext);
      await hostCtx.session.hook('compaction', appendSystemContext);
    }
  },

  async server() {
    return {
      config: async (cfg) => {
        cfg.skills = cfg.skills || {};
        cfg.skills.paths = cfg.skills.paths || [];
        const rootSkillsDir = path.resolve(pluginDir, '../../skills');
        if (!cfg.skills.paths.includes(rootSkillsDir)) {
          cfg.skills.paths.push(rootSkillsDir);
        }
      },
      'experimental.chat.system.transform': async (_req, res) => {
        const payload = assembleContextPayload(process.cwd(), process.env);
        if (!payload) return;
        if (Array.isArray(res?.system)) {
          if (res.system.length > 0) {
            res.system[res.system.length - 1] += '\n\n' + payload;
          } else {
            res.system.push(payload);
          }
        }
      },
    };
  },
};
