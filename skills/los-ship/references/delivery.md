# Git, integration and release

## Establish scope

Read the project rules, local branch, tracking branch, working tree, diff, release history and intended destination. Run `los ship inspect`. `ci` is scoped to root configuration. Inspect `nested_ci` and `context` before attributing a workflow to a component. The inventory labels test, dependency and example paths separately. `dockerignore` lists exclusions. Confirm active workflows, external environments, protected branches and owners in the project and provider. Keep credentials with the provider. Report missing access explicitly.

For a draft, name the change, scope, assertions, reviewer, unresolved risks, migration needs, target checks and recovery. Stop with the text. For an authorized commit, stage only the intended paths and inspect the staged diff. Keep branches, existing commits, hooks and other people's edits intact.

## CI/CD

1. Identify the exact commit and artifact digest. Inspect the workflow triggers, required jobs, versions, permissions, environment protections, approved variables by name, timeouts and dependency on other pipelines. Check whether push or merge would itself deploy. Resolve any additional side effect before starting.
2. Compare the provider's run SHA to the intended commit. Check each required job, skipped paths, pending approvals and flaky retries. Distinguish a provider failure from failing product checks. Hand an unknown failure to [Debug](../../los-debug/SKILL.md). Keep logs redacted. Repeat only the authorized job.
3. For push, PR, merge and each external operation, follow the [operation record](operations.md). Check destination, branch and effective commit or merge result on the provider. Pin `--base <ref>` for merge and recheck the live base. A PR draft never implies creation. A PR does not authorize merge.
4. After an authorized push or merge, list the provider runs for the exact resulting commit. Follow downstream publications through completion. Report skipped, inaccessible, missing or outstanding runs explicitly. Keep branch arrival and each publication separate. Link each release or deployment to its own provider attempt, authorization and destination observation. Never retry automatically.
5. Review the file and line indicated by `inspect.floating_versions` in workflows that publish. A pinned action can still install a moving tool version. This is a literal YAML scan for `latest` in version fields, not a determination of active jobs. Check `unscanned_ci` for oversized or unreadable files. Report repeated publication failures on the main branch with the last successful run, duration, affected releases and owner. Treat two consecutive failures still open a day after the second as a signal to investigate, pending validation on fresh history.

## Version

One rule for every project whose version lives in the root `package.json` or a plugin manifest. A project with its own release tool or written version policy keeps it.

1. **Work never touches the number.** A feature, fix or docs branch writes its notes under `## Não publicado` or `## [Unreleased]`. Two branches that each pick a number collide, and the number stops meaning anything.
2. **Only `release/X.Y.Z` raises it, one step from the main branch.** Group what is ready. A second version on the same day needs an urgent fix as its reason.
3. **Patch is the only step you choose.** It covers fixes and features while the project is below 1.0. From 1.0 on, propose minor for a new capability and major for a break. Minor, major and a restart need the person's own words, recorded in the changelog. Never infer them from an approved spec, a passing review or the size of the diff.
4. **A version exists when its tag exists.** Tag it before preparing the next one. A tagged number is never reused, moved or replaced.

Run in order:

```
los ship version
los ship version --next patch
git switch -c release/X.Y.Z
los ship version --next patch --confirm
los ship version --check --base origin/main
```

The first command shows the current number, pending notes and other branches that claim a different one. Without `--confirm` nothing is written. For minor or major add `--by NAME --statement WORDS`. After the authorized merge, tag the merge commit and run `los ship version --check --tag vX.Y.Z` before pushing the tag, since that push may publish.

In CI run the check on pull requests with `--base HEAD^1 --branch "$BRANCH"`, a full checkout and the branch name passed through the environment. Without that job the rule is only guidance, so say so.

An inflated number can go back once with `--restart X.Y.Z` and the person's approval. The old versions move to `## Numeração antiga` and their tags stay. First confirm on a temporary profile or registry that each installer accepts a lower number. npm and most stores do not replace a higher published version, so do not restart there.

`unsupported_version` covers prereleases. For Python, Rust and other manifests follow the same four rules with the project's own tool.

## Release

Follow the Version section above. Align manifests, lockfiles and changelog. Check breaking changes, configuration, migration compatibility and rollout order. Inspect package contents, excluded files, license and reproducible build evidence. Bind tag, artifact digest and release notes to the reviewed commit. Protect signing material. Never replace a published tag or version silently. Record the provider run and verify the exact published artifact.

## Infrastructure

Inspect root and component infrastructure independently. Ship lists Supabase configuration and conventional function entry points, Railway, Render and Netlify configuration. Confirm the actual deployment, custom entry points and provider-side configuration independently.

Use `los ship inspect --compose_file compose.yaml --compose_file deploy/compose.prod.yml` to indicate the exact order of [Compose files](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/). Ship checks the shape of a root services map in Git-visible files up to 1 MiB. Inspect unresolved YAML with the project tooling. Ship does not interpolate, merge, resolve includes or run services.

Identify environment, cloud account, region, state backend and workspace. Review the [saved plan](https://developer.hashicorp.com/terraform/cli/commands/apply) for drift, replacements, privileges, cost and recovery. Repeat `--action infra --plan <file> --workspace <id> --state_version <version>` with target and revision on authorize, check and record. Compare the state version with the backend immediately before applying. A new plan or changed state requires fresh authorization. Keep the file private. Coordinate migrations with [Data](../../los-data/SKILL.md). Verify reconciliation and service health. Route infrastructure code changes through normal delivery.

## Delivery performance

Use `los ship metrics --service shop --from 2026-12-01T00:00:00Z --to 2026-12-08T00:00:00Z --events events.json`. Supply a JSON array or an object with `events`, up to 16 MiB. Use only authorized, normalized provider facts. Include earlier exposures so the first production exposure of each change can be identified. A local finish, a pending deployment or a CI job alone cannot establish exposure.

```json
{
  "events": [{
    "service": "shop", "environment": "production", "deployment_id": "d2",
    "exposure": true, "deployed_at": "2026-12-02T10:00:00Z",
    "changes": [{"id": "c1", "committed_at": "2026-12-02T08:30:00Z"}],
    "intervention": true, "rework": false, "incident_id": "i1",
    "impact_at": "2026-12-02T10:02:00Z", "recovered_at": "2026-12-02T10:37:00Z"
  }]
}
```

For a single change use `revision` and `committed_at` in place of `changes`. With the timestamp alone the calculation assumes one change per deployment and reports the assumption. Use `null` for unknown classifications or absent times. `intervention` indicates a deployment requiring immediate intervention. `rework` indicates an unplanned deployment driven by a production incident. Attribute impact to the failed deployment. A subsequent repair can be rework without itself being a failure.

Report the [five DORA measures](https://dora.dev/guides/dora-metrics/) per service. Ship uses a half-open UTC period, deduplicates production deployment IDs and exposes exclusions. Frequency counts distinct deployments reaching production. Lead time is the median time from commit to first exposure in the supplied history. Recovery is the median time from attributed impact to verified restoration. Report open and unmeasured recoveries separately. Failure and rework rates use all included deployments. Lower and upper bounds treat unknown classifications as all negative or all positive. With an empty population, report the gap.
