---
name: eos-setup
description: Set up EnterpriseOS checks, clean incompatible skills and plugins, align global instructions across Claude Code, Codex and Antigravity, remove AIOX, connect Company Brain, or migrate L0 to L4 folders.
---

# Set up a project and machine

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`.

## 1. Clean incompatible skills and plugins first

After installing or updating EnterpriseOS, run the machine-wide preview first:

```
eos setup cleanup --dry-run
```

Inspect `candidates_for_judgment`. When a third-party item overlaps an EnterpriseOS skill, rerun with `--judge` citing the matching `eos-*` skill and an exact substring from that item's description. Never judge personal items.

Show the generated HTML report (`report`, titled "Limpa das ferramentas de IA neste computador") before asking permission. Ask **once** for a single confirmation covering all incompatible items (`interference` and `unnecessary_complexity`), with optional `--except` or `--include`. Apply with `eos setup cleanup --confirm <plan_code>`, decline with `eos setup cleanup --decline <plan_code>`, or restore a backup with `eos setup restore <backup>`.

## 2. Align global instructions across the three hosts

Run the read-only preview:

```
eos setup globals
```

Show the comparative HTML report (`report`, titled "O que cada IA lê sobre você") with the coverage matrix across Claude Code, Codex and Antigravity, contradictions, word counts, and proposed blocks (plus `~/.enterprise-os/rules.md` on initial migration). Ask once and apply with `eos setup globals --confirm <plan_code>`. Revert with `eos setup globals --restore <backup>` or remove blocks with `eos setup globals --remove`.

## 3. Remove AIOX if present

Run `eos doctor` and read its `aiox` check. If anything appears, read [references/aiox.md](references/aiox.md), explain the conflict, show what was found and remove only what the person confirms.

## 4. Find the project checks

Use `eos ship inspect` to locate CI, infrastructure and release files; confirm owners, protected environments and recovery procedures. Keep external operations out of project checks and send operational requests to [eos-ship](../eos-ship/SKILL.md).

Configure only the target Git project using the installed user plugin. Read its manifest, CI, agent instructions and `.enterprise-os/config.json`. Verify which checks run, cover affected paths and fail on errors without live side effects. Keep failing checks, note baseline failures and report anything not run.

```
eos init --check "npm test" --check "npm run lint"
```

If the project has no tests, use build or type checks and state that behaviour is uncovered. Before sharing `.enterprise-os/`, review specs, evidence, reviewer names and proposals for sensitive data. For recurring failures, inspect [prevention evidence](../eos-heuristics/references/prevention.md) and keep an explicit retirement condition.

## 5. Company Brain, if they have it

EnterpriseOS works standalone. Ask once whether they use Company Brain; never search the disk for credentials.

- **Cloud:** `eos brain connect --name <company> --url <address>`. The person sets `COMPANY_BRAIN_TOKEN` (an **agent** token) and `COMPANY_BRAIN_URL` in their environment; never set them yourself or ask for tokens in chat.
- **Local:** `eos brain connect --name <company> --core <company-brain folder> --folder <company folder>`, or `--db <file>`.

Connect only to user-supplied targets, using `--replace` only on confirmation. Link the repo with `eos init --brain-project <id>`, verify with `eos brain status` and `eos brain brief`, or return to standalone with `eos brain disconnect`.

## 6. User decision heuristics, if they already have a package

Run `eos heuristics status`. Preview an existing heuristics JSON, index or `decision-cards.yaml` with `eos heuristics import <path> --dry-run`, then import on confirmation with `eos heuristics import <path> --confirm <hash>` (adding `--by` and `--statement` only when asked to activate immediately).

## 7. Long conversations, optional

If long sessions lose context and `contexto-300k` is not installed, mention it once (`claude plugin install contexto-300k@enterprise-os --scope user` or `codex plugin add contexto-300k@enterprise-os`). Install only if requested.

## 8. Existing L0 to L4 folders

Read [references/from-layered-folders.md](references/from-layered-folders.md).

## Done when

`eos doctor` returns `ok: true`, or you have told the person exactly what is missing.
