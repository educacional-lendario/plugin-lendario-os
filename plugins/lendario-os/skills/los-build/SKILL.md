---
name: los-build
description: TDD, red-green-refactor, integration and regression tests. Implement a ticket, fix review findings or run checks at build, verify or fix.
---

# Build

`los` means `node "<folder of this SKILL.md>/../../scripts/los.mjs"`.

Use the authorized checkout and follow project branch rules. For new work or a change in risk, return to [los](../los/SKILL.md) before editing, then resume here at build. Read `los status <slug>`, the spec and the configured checks. Before implementation decisions use `los heuristics context "<task>" --moment build`. Report a missing profile or error. A lookup without a match imposes no restriction.

- At `build`, resume your own `next.active_tickets` or take one ID from `next.ready_tickets`. Read its ticket. If tracking flow, claim it using `los ticket start <slug> <id> --by "<owner>"`. A configured WIP limit requires a claim. Respect other owners and external waits. Quick work may have no tickets.
- At `fix`, inspect the failing check, conflict or review first. Use `los-debug` for an unknown cause.
- At `verify`, go straight to project checks. For any other step follow [los](../los/SKILL.md).

## The loop

Honor `plan_review` on resume. For pending changes or a stale plan, return to [planning](../los-plan/SKILL.md). Before executing a new standalone plan, use the [model council](../los-research/references/council.md).

For feature work, bug fixes and tests, read the [native TDD guide](references/tdd.md) before the first test. Use it throughout. Work in vertical slices, one behaviour at a time.

1. Red. Prove a single public behaviour fails at an agreed boundary. A setup error or a passing test proves nothing about a regression.
2. Green. Write the smallest change and rerun the same test unchanged. Repeat for the next behaviour.
3. Review with all tests green. Refactor in small steps and retest each. Never mix structural redesign into a failing cycle.

Choose expected results independently of the code. Exercise the real path. Keep substitutes at external boundaries and verify them against the provider.

For a changed interaction, follow the [design checks](../los-design/references/validation.md) that match the claim. Observe the effect on the intended items and the recovery path.

Where a test makes no sense (copy, styling, configuration), run the thing and look at it.

If the change makes a `docs/` section untrue, update it in the same ticket. Stay within the ticket. For repeated failures, trace the shared cause across callers, fix it within scope and test affected paths. Report unrelated findings separately. If the spec turns out to be wrong, stop that ticket, return to `los-spec`, and get the change approved.

For a migration, access policy or query, follow [los-data](../los-data/SKILL.md). It rehearses the change before anything is written.

## Prove and close a ticket

`los` runs the command itself and ties the result to the current code:

```
los verify <slug> --ticket 01 --case R1 -- npm test -- invoice
los ticket done <slug> 01
```

For full work, pass one declared `--case` per run, including red and green. With `node --test --test-reporter=tap` the exact top-level name must pass. For other runners show which assertion ran. For an agreed human check use `los verify <slug> --ticket 01 --case R2 --by "<observer>" --observed "<actual result>" --code <hash>`. This also runs the project checks. Use the actual observer and revision. Never invent acceptance.

Commands are stored in the record, so keep secrets in environment variables. If the person asked for commits, commit each finished ticket by project convention.

## Running tickets in parallel

Parallelize only independent ready tickets when the host supports subagents and the project permits isolated worktrees. Give each worker the spec and ticket paths. Workers leave the shared record to the coordinator. Integrate authorized changes one result at a time, verify each in the target checkout and then close its ticket.

## Before review

When the architecture changes and the project maintains an [architecture map](../los-research/references/html-report.md), refresh it before final checks. Keep the baseline, reconcile the proposed design with the implementation and test the changed path.

Follow `next.step` after each ticket. At `verify` run `los verify <slug>`. Repeat `next.pending_cases` on the final revision, including earlier tickets. Confirm commands before running them. Fix causes. Never weaken tests, lint, type checks or CI. On `reconsider` or two failed attempts, use `los-debug` before retrying. Refresh status before review.
