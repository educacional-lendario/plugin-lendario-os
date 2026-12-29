---
name: los-setup
description: Set up Lendário OS checks, clean incompatible skills and plugins, align global instructions across Claude Code, Codex and Antigravity, remove AIOX, connect Company Brain, or migrate L0 to L4 folders.
---

# Set up a project and machine

`los` means `node "<folder of this SKILL.md>/../../scripts/los.mjs"`.

## 1. Clean incompatible skills and plugins first

After installing or updating Lendário OS, run the machine-wide preview first:

```
los setup cleanup --dry-run
```

Inspect `candidates_for_judgment`. When a third-party item overlaps an Lendário OS skill, rerun with `--judge` citing the matching `los-*` skill and an exact substring from that item's description. Never judge personal items.

Show the generated HTML report (`report`, titled "Limpa das ferramentas de IA neste computador") before asking permission. Ask **once** for a single confirmation covering all incompatible items (`interference` and `unnecessary_complexity`), with optional `--except` or `--include`. Apply with `los setup cleanup --confirm <plan_code>`, decline with `los setup cleanup --decline <plan_code>`, or restore a backup with `los setup restore <backup>`.

## 2. Align global instructions across the three hosts

Run the read-only preview:

```
los setup globals
```

Show the comparative HTML report (`report`, titled "O que cada IA lê sobre você") with the coverage matrix across Claude Code, Codex and Antigravity, contradictions, word counts, and proposed blocks (plus `~/.lendario-os/rules.md` on initial migration). Ask once and apply with `los setup globals --confirm <plan_code>`. Revert with `los setup globals --restore <backup>` or remove blocks with `los setup globals --remove`.

## 3. Remove AIOX if present

Run `los doctor` and read its `aiox` check. If anything appears, read [references/aiox.md](references/aiox.md), explain the conflict, show what was found and remove only what the person confirms.

## 4. Find the project checks

Use `los ship inspect` to locate CI, infrastructure and release files; confirm owners, protected environments and recovery procedures. Keep external operations out of project checks and send operational requests to [los-ship](../los-ship/SKILL.md).

Configure only the target Git project using the installed user plugin. Read its manifest, CI, agent instructions and `.lendario-os/config.json`. Verify which checks run, cover affected paths and fail on errors without live side effects. Keep failing checks, note baseline failures and report anything not run.

```
los init --check "npm test" --check "npm run lint"
```

`los init` also creates whichever of `docs/product.md`, `docs/architecture.md` and `docs/design.md` is missing. Tell the person what it returned in `docs`, both the created files and any misplaced one, then open [los-docs](../los-docs/SKILL.md) to fill them from the project. Never move an existing document from here.

If the project has no tests, use build or type checks and state that behaviour is uncovered. Before sharing `.lendario-os/`, review specs, evidence, reviewer names and proposals for sensitive data. For recurring failures, inspect [prevention evidence](../los-heuristics/references/prevention.md) and keep an explicit retirement condition.

## 5. Company Brain, if they have it

Lendário OS works standalone. Ask once whether they use Company Brain; never search the disk for credentials.

- **Cloud:** `los brain connect --name <company> --url <address>`. The person sets `COMPANY_BRAIN_TOKEN` (an **agent** token) and `COMPANY_BRAIN_URL` in their environment; never set them yourself or ask for tokens in chat.
- **Local:** `los brain connect --name <company> --core <company-brain folder> --folder <company folder>`, or `--db <file>`.

Connect only to user-supplied targets, using `--replace` only on confirmation. Link the repo with `los init --brain-project <id>`, verify with `los brain status` and `los brain brief`, or return to standalone with `los brain disconnect`.

## 6. User decision heuristics, if they already have a package

Run `los heuristics status`. Preview an existing heuristics JSON, index or `decision-cards.yaml` with `los heuristics import <path> --dry-run`, then import on confirmation with `los heuristics import <path> --confirm <hash>` (adding `--by` and `--statement` only when asked to activate immediately).

## 7. Long conversations, optional

If long sessions lose context and `contexto-300k` is not installed, mention it once (`claude plugin install contexto-300k@lendario-os --scope user` or `codex plugin add contexto-300k@lendario-os`). Install only if requested.

## 8. Existing L0 to L4 folders

Read [references/from-layered-folders.md](references/from-layered-folders.md).

## Done when

`los doctor` returns `ok: true` and its `project_docs` check has no warning, or you have told the person exactly what is missing.
