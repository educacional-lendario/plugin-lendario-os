---
name: eos-plan
description: Plan implementation, obtain independent model reviews of a plan, split an approved spec into tickets, manage priorities, blockers, work in progress and cycle time, or resume planning.
---

# Plan

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`.

## Cut vertical slices

For structural changes to modules, interfaces or dependencies, [map the current and proposed architecture](../eos-research/references/architecture.md) this turn. Routine tickets stay in scope.

For a planning-only request without an active delivery, prepare the implementation plan, run the [model council](../eos-research/references/council.md) on the standalone draft and stop after presenting it. Do not start a delivery just to review a plan.

Read `eos status <slug>` and the current spec. Return to `eos-spec` for missing approval on the full route. Complete existing ticket drafts first. Add only missing slices. Each ticket delivers one narrow, demonstrable behaviour through every layer it needs in one session.

- Put the riskiest assumption first. When slice order or migration trade-offs are open, check `eos heuristics context "<plan trade-off>" --moment plan`.
- If that assumption is about an outside technology or product, settle it with [eos-research](../eos-research/SKILL.md) before cutting. Make it a ticket only when it needs code in this project.
- For stored data, follow the migration guide in [eos-data](../eos-data/SKILL.md): expand, migrate, contract, each in its own ticket.
- If the code resists the change, make the first ticket the preparation that makes the change easy, with behaviour unchanged.
- Plan the whole transition, including consumers and retirement of duplicate paths. Stage it without leaving the owner to finish integration. Preserve working contracts and concurrent edits. Isolate real overlap.
- Cover distinct behaviours with representative examples. Seek direct evidence when simulations leave a material doubt. Respect access limits.
- For advice, recommend the full correction, checks and rollback even if execution must wait. Preserve original evidence. Correct a live record disproved by reproduction, including dependent totals. For immutable records, append a correction instead. Confirm authority before writing.
- **Wide mechanical changes** (renaming a column, changing a shared type) cannot land as one slice. Add the new form beside the old, move callers in batches that keep checks green, then remove the old form. For a shared contract change, list affected consumers and choose what stays, migrates or stops. Preserve issued identities and prove retries are safe before retiring the old form.

Add blockers before the tickets that wait for them, and declare only real blockers, since everything else can run in parallel:

```
eos ticket add <slug> --title "<behaviour>"
eos ticket add <slug> --title "<behaviour>" --blocked-by 01
```

Fill each file in `.enterprise-os/work/<slug>/tickets/`. On full work, write one line per case as `R1 | case name | expected result`. Use `R1.1` and `R1.2` for multiple cases of one rule. Match the exact top-level name for Node TAP. Include the command or the agreed human observation. Inspect `trace.issues` in `eos status <slug>`. Prose mentions do not assign cases.

For a user journey, carry the chosen interaction into observable cases. Include the affected items and the way back after failure. See the [partial retry example](../eos-design/references/validation.md).

## Check the plan

Check coverage in both directions. Before presenting or executing the plan, automatically run the [model council](../eos-research/references/council.md) for the actual author and current version. Use `eos status <slug>` and inspect `plan_review` on resume. Reuse a current review. Save the reviewed plan under `docs/` when permitted. Stop for a planning-only request. Otherwise refresh status and follow `next.step`. A changed full spec needs fresh approval.

## When the team tracks flow

Use the existing board as the source of truth where available. Read `eos flow <slug>`. Prioritize with `eos ticket prioritize <slug> <id> --priority 1`. Lower numbers come first. Unranked tickets follow in creation order. Never invent a quota. Set an agreed per-delivery limit with `eos flow <slug> --limit N` or remove it with `--limit none`. External waits still consume a slot.

For started work, use `eos ticket block <slug> <id> --by "<person with the answer>" --reason "<dependency>"` and `eos ticket resume <slug> <id>`. Keep the original owner. When every slot is waiting, resolve the blocker before opening more work. Report age, waiting time and completed count over the stated window. Missing start times mean unknown cycle times.
