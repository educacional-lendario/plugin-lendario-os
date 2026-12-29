---
name: eos-heuristics
description: Recall personal decision heuristics, measure outcomes, prevent recurring failures, run retrospectives or propose Company Brain updates.
---

# Heuristics

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`. Keep little. Most work teaches nothing that outlives it, and saying so is a valid result.

## Recall before a decision

For a request to consult existing criteria, run `eos heuristics context "<decision>" --moment <stage>` first. Choose `spec`, `plan`, `build`, `debug`, `review`, `ship` or `learn` for the actual decision. Check each match against its scope, permission to proceed and veto conditions. Explain only applicable rules by key, including any genuine tension. Report missing profiles or errors. No match means no constraint. Stop here for a lookup. Do not propose a new rule or switch tools simply because a query found nothing.

## What goes where

- **A preventable mistake.** Identify the missed control. For recurrence use the [prevention guide](references/prevention.md). Reproduce the failure, improve the check and test both the recurrence and a valid case. A local control never creates a personal heuristic. For each proposed safeguard, name the check that can reject a violation or label it guidance only. Automate exact checks and leave meaning to review.
- **A personal decision across projects.** Use the extraction process below. Keep company data out of the global profile.
- **Something a developer needs in this repository:** a decision record or a line in the existing docs.
- **A decision, rule or result the company would use beyond this repository:** Company Brain.
- **A step of the process that got in the way:** tell the person what happened and what you would change.

A correction the person made twice deserves one of these.

## Extract or refine user heuristics

With an empty profile, run `eos heuristics scan --history` and follow [the history steps](references/extract-heuristics.md). Never interview the person for what their history already shows. For recent work:

Start with `eos heuristics scan <slug>` (or `eos heuristics scan` for the recent Git session) and stop early when `eligible` is `false`. When eligible, follow [the extraction guide](references/extract-heuristics.md): mine user-attributed decisions with Critical Decision Method questions, pass the 4-test heuristic admissibility gate (`gah`), classify the Pareto zone (`genialidade`, `excelencia` or `impacto`), and deduplicate with `eos heuristics overlap "<candidate>"` before writing proposals. Show the exact preview before saving. Only explicit human `eos heuristics approve` activates a proposal; `eos heuristics reject` records rejections and calibrates the gate. Review `promotion_candidates`, expired rules and false vetoes with `eos heuristics status`.

## Propose to Company Brain

Check `outcome` in `eos status <slug>`. Follow the [measurement guide](references/outcomes.md) to record real readings or missing telemetry through `eos outcome`. Only propose an observed result with its source.

Then write `.enterprise-os/work/<slug>/memory.json`:

```json
[
  {
    "key": "refund-window",
    "kind": "decision",
    "title": "Refund window",
    "text": "Refunds are accepted within 14 days of delivery.",
    "rationale": "Matches the carrier's claim window.",
    "alternatives": "30 days: rejected, claims would expire first.",
    "source": "spec.md",
    "excerpt": "accepted within 14 days of delivery"
  }
]
```

`kind` is usually `decision`, `rule` or `result`. Copy the `excerpt` literally. Choose one source per entry.

- For an existing Company Brain record, replace `"source": "spec.md"` with `"record_id": "<existing-id>"`. This sends the proposal with its excerpt and no local document. The server verifies the excerpt. Prefer this route with agents limited to `propose_items`.
- For a new source, `source` accepts `spec.md` or `outcome.md`. This requires `remember` and sends that whole document. If it contains secrets, unrelated or personal data, stop and use an approved source instead. Editing the approved spec would invalidate the evidence.

Run `eos brain propose <slug> --dry-run`. Show the destination, project, complete sources and proposed entries to the person. Check for unrelated or sensitive material. In standalone mode, keep the file and offer a decision record.

When the person agrees to that exact preview, pass the returned `confirmation` to `eos brain propose <slug> --confirm <hash>`. If the preview has changed, show it again. Check `sent` and every receipt. Newly created items wait for human review in Company Brain. Never treat a submission as an approved rule.
