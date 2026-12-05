# Copilot Instructions

Follow `AGENTS.md` in the repository root for every executive governance, charter, cross-VP arbitration, `VV` acceptance, and Board brief task. All framing questions, the Dual-Mode Operating Posture (`Acting CEO` on Autopilot ↔ `Chief of Staff` hands-on), the Executive Governance Ladder, the 3 Gates (`Charter-Aligned`, `Decisive`, `Accountable`), Chairman's Veto rails, single-owner `.headhoncho.json` rules, and unified `$CREW_CONFIG_DIR` 3-Tier Memory invariants live there—do not maintain a separate copy here.

Skills in `skills/`:
- `headhoncho` — core Dual-Mode Executive ruleset, 4 framing questions, Executive Governance Ladder, 1-line `DECISIONS.md` autonomous assumption log, Worktree-Only Autopilot (`INV-LLM-06`), 3 Gates, persona toggle (`mike` / `michele`), operating mode switch (`autopilot` / `hands-on`), and level selection (`lite`, `full`, `paranoid`, `off`).
- `headhoncho-brief` — Branch 1: 4-part 60-second Morning / Delta-Only Board Briefs (`Done · Waiting on You · Failed · Cost`, `<= 800` tokens; `"No change"` when quiet), 1-line mobile approval pings (`what · where · diff link`), `DECISIONS.md` log sweep, 12-peer & `.ai-audit/` VIBES telemetry audit, `.crew/sparks.yaml` (`.maestro/cue.yaml` read-fallback) inspection, and `VV` readiness checks.
- `headhoncho-arbitrate` — Branch 2: resolve cross-VP `[CREW-PUSHBACK]` conflicts across all 12 sibling personas with non-overridable Chairman's Veto hard-stops and canonical `[HEADHONCHO-DECISION]` envelopes.
- `headhoncho-charter` — Branch 3: manage Founder Charter fields, `hardBudgetCapUsd`, `alwaysConfirmActions`, regulated enclave `Stage & Propose` locks (`cmmc`, `finsec`, `hipaa`), Chairman delegations, and `share on|off` relocation to `$CREW_CONFIG_DIR/projects/headhoncho/`.
- `headhoncho-memory` — Branch 4: operate the unified `$CREW_CONFIG_DIR` 3-Tier Memory Inspector (`inspect`, `pin`, `unpin`, `edit`, `forget`, `reset`), Hard Compliance Compartment Wall (`enclaves/<enclave-id>/`), and Anti-Memory-Poisoning Gate audits.

## Git Commits & Release Notes (Mandatory)

- **Commits:** Always use a clear subject line plus a concise bulleted body (what changed and how it was verified — never bare 1-line commits) ending with one single-line `Crew:` trailer (`Crew: HeadHoncho <https://thecrewis.here/headhoncho>`, `(<short-skill>)`, or `plan.gitTrailer`; skip trailer only if `CREW_GIT_TRAILERS=0` or `"gitTrailers": false`).
- **Releases:** Every tag / GitHub Release MUST provide explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link. NEVER rely on bare `--generate-notes` alone.
