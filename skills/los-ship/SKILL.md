---
name: los-ship
description: Commit current changes by subject ("commit", "commita", "commit e push"), draft commits and PRs, finish local work, or handle DevOps including Git, CI/CD, releases, infrastructure, deployments, monitoring, incidents, rollback, artifact verification and delivery metrics.
---

# Ship

`los` means `node "<folder of this SKILL.md>/../../scripts/los.mjs"`. Ask for missing scope only when the person has not already provided it. With an open operational choice, read `los heuristics index --moment ship` and open up to three with `los heuristics show`.

## Pick the operation

- **Commit by subject.** When the person types "commit", "commita", "faça o commit" or "commit e push" (with an optional folder, "sem push", "em um só", "prévia" or "tudo"), read [commit](references/commit.md). Inspect with `los ship commit-inspect`, group changes by subject and commit locally with `git commit --only`; push only when explicitly requested.
- **Question or draft only.** Read the diff and evidence, answer and stop. Leave Git, work records, providers and remotes untouched. A PR describes users, before and after, rationale, verification, gaps, risk and recovery.
- **Finish.** Read `los status <slug>`. At `finish` inspect the diff for unrelated edits, secrets, debugging traces and conflicts. If the work touches a native architecture report, run `los research architecture --check` against the project model before closing. Corrections require new checks and review. Run `los finish <slug>`. On refusal follow [los](../los/SKILL.md). Report the local snapshot and reviewer. Publication, target health and product acceptance have separate evidence.
- **Git, CI/CD, releases and infrastructure.** Read [delivery](references/delivery.md). Discover the project's own tools with `los ship inspect` and confirm actual provider configuration. Commit only when asked. Stage approved files by name. Treat pushes, opening a PR, merges, release publication, applying plans and deployments as separate operations.
- **Version number.** Before raising, choosing or questioning a version, read Version in [delivery](references/delivery.md) and run `los ship version`. Only a `release/X.Y.Z` branch changes the number. Patch is the default. Minor, major and a restart need the person's words.
- **Deployment, monitoring, degraded service or recovery.** Read [operations](references/operations.md). An operational request can stand alone. Use [los-debug](../los-debug/SKILL.md) for diagnosis, [los-data](../los-data/SKILL.md) for data safety and restore rehearsals, and [los-review](../los-review/SKILL.md) for independent verification. Route product or infrastructure code changes through [los](../los/SKILL.md).
- **Delivery performance.** Read [delivery](references/delivery.md) and run `los ship metrics` with provider events for one service. Report exclusions, missing evidence and open recovery times.

## External scope

Use the project's authorized tools only for the exact action, target and revision requested. Record permission and verify scope through `los ship authorize` and `los ship check` before acting. A stored declaration is never independent permission. An approved spec, a passing review, and a request for a draft grant no permission to publish. If the plan changes, get approval for the changed scope.

Verify the exact artifact with `los ship identity` or the saved plan at check time. Bind the provider attempt with `los ship record`. Reconcile a lost response before retrying. Use `los ship observe` for independent destination evidence. Separate the provider result, the probe and the promotion decision. Eligibility requires a human decision before expansion. These commands only affect local records. Keep tokens, signed URLs, customer data and raw logs out of arguments. Send later outcome measurements and prevention work to [los-heuristics](../los-heuristics/SKILL.md).
