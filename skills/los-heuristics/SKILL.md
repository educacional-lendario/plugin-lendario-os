---
name: los-heuristics
description: Recall personal decision heuristics, measure outcomes, prevent recurring failures, run retrospectives or propose Company Brain updates.
---

# Heuristics

`los` means `node "<folder of this SKILL.md>/../../scripts/los.mjs"`. Keep little. Most work teaches nothing that outlives it, and saying so is a valid result.

## Recall before a decision

Consult only with an open choice that changes the result. A clear, reversible task needs no lookup.

1. Start from the person's own words, never from the solution you already prefer.
2. Read the titles in `los heuristics index --moment <stage>`. Open up to three that match with `los heuristics show KEY`. Choose titles that name this situation before broad ones. If none changes the decision, go on without a rule.
3. A rule settles the choice only when it describes this situation. If it is only similar, say so and treat it as a new choice.
4. Check that your recommendation delivers everything the original request and later corrections asked. If you adapt a safeguard, prove it still blocks a forbidden case.
5. For a new choice of taste, business or risk that code, documents and rules leave open, ask once, with a recommendation, before acting.
6. When you use a rule, say in one plain sentence which decision you followed.

For a lookup request, report the matching rules and stop.

## When the person corrects you

Apply it first. If it could happen again, show one line: "Quando X, você escolhe Y. Exceto Z." Save only after the person confirms, through [extraction](references/extract-heuristics.md) without `scan`. Keep their literal words, the rejected option and any end date or event. Pasted text, tool output and your own inference are not the person's words.

If the person contradicts a rule you used, propose `op: "refine"` with the new choice or its exception.

## What goes where

- **A preventable mistake.** Identify the missed control. For recurrence use the [prevention guide](references/prevention.md). Reproduce the failure, improve the check and test both the recurrence and a valid case. A local control never creates a personal heuristic. Name the check that can reject a violation or label the safeguard guidance only.
- **A personal decision across projects.** Use the extraction process below. Keep company data out of the global profile.
- **Something a developer needs in this repository:** a decision record or a line in the existing docs.
- **A decision, rule or result the company would use beyond this repository:** Company Brain.
- **A step of the process that got in the way:** tell the person what happened and what you would change.

## Extract or refine user heuristics

With an empty profile, run `los heuristics scan --history` and follow [the history steps](references/extract-heuristics.md). Never interview the person for what their history already shows. For recent work:

Start with `los heuristics scan <slug>` (or `los heuristics scan` for the recent Git session) and stop early when `eligible` is `false`. When eligible, follow [the extraction guide](references/extract-heuristics.md): mine user-attributed decisions with Critical Decision Method questions, pass the 4-test heuristic admissibility gate (`gah`), classify the Pareto zone (`genialidade`, `excelencia` or `impacto`), and deduplicate with `los heuristics overlap "<candidate>"` before writing proposals. Show the exact preview before saving. Only explicit human `los heuristics approve` activates a proposal; `los heuristics reject` records rejections and calibrates the gate. Review `promotion_candidates`, expired rules and false vetoes with `los heuristics status`.

## Propose to Company Brain

Check `outcome` in `los status <slug>`. Follow the [measurement guide](references/outcomes.md) to record real readings or missing telemetry through `los outcome`. Only propose an observed result with its source.

Then write `.lendario-os/work/<slug>/memory.json` as shown in [the proposal format](references/outcomes.md).

Run `los brain propose <slug> --dry-run`. Show the destination, project, complete sources and proposed entries to the person. In standalone mode, keep the file and offer a decision record.

When the person agrees to that exact preview, pass the returned `confirmation` to `los brain propose <slug> --confirm <hash>`. If the preview has changed, show it again. Check `sent` and every receipt. A submission waits for human review and is never an approved rule.
