# Deployment, monitoring and recovery

## Establish the boundary

Use the project's tools to check the actual account, environment, service, requester and effect. Use a stable target such as `account/production/shop` throughout. Ask for any missing authority. One explicit request covers one exact operation. Closing local work, verifying a signature, reading a receipt or seeing `eligible` never grants permission to change a service.

Ship is a local ledger. It neither authenticates a speaker nor contacts a provider. Keep credentials, signed URLs, payloads, raw logs and personal data out of arguments, events and proof references. Use regular, project-relative files without symlinks. Keep sensitive plans and supporting evidence out of Git. Only the separately obtained trust file is an absolute path outside the checkout. Use UTC timestamps with seconds and up to three fractional digits.

## 1. Verify identity before authorization

Run `los ship identity --revision <commit> --artifact <file>` without creating an operation. Compare the bytes to the release registry using `--artifact_digest sha256:<64 lowercase hex>`. Providing both forces equality. A digest alone is a provider declaration. `basis` distinguishes `file` and `declared`. For a multi-platform artifact give the deployed variant as the artifact plus `--index_digest sha256:<hex> --platform linux/arm64`. Repeat the same relationship at every step.

Use `--provenance <receipt.json> --trust <absolute-file>` on identity and authorization. The trust policy contains `builder` and `repository` as stable identifiers and `public_key` as the trusted Ed25519 public key in SPKI PEM. Get it from the operator's approved channel. The receipt contains `payload` and `signature` in standard padded Base64. The signature covers the exact decoded payload bytes. These bytes encode a UTF-8 JSON object:

```json
{
  "type": "artifact_provenance_v1",
  "builder": "release/worker",
  "repository": "team/shop",
  "revision": "<full Git commit>",
  "artifact_digest": "sha256:<variant digest>"
}
```

For a variant, sign `index_digest` and `platform` as well. Never generate an approval or a signature on the builder's behalf. This is a narrow signed receipt. It does not validate a certificate chain, a full build specification or the builder's isolation. The ledger retains identities and fingerprints. A missing receipt leaves `origin` unknown. A rejected receipt blocks authorization.

## 2. Authorize, reserve and reconcile

Actions are `push`, `pr`, `merge`, `ci`, `release`, `infra`, `deploy` and `rollback`. Keep the exact scope on `authorize`, `check` and `record`. Include the base commit for merge, the plan evidence for infrastructure, and the artifact for release, deploy or rollback. Use `--work` only when the commit matches a finished delivery. Use `--expires_at` to bound permission. If there is no agreed policy, omit both `--policy` and `--exposure_pct`. Promotion then stays on hold.

```text
los ship authorize shop-qa --action deploy --target account/qa/shop --revision HEAD --artifact dist/shop.tar --by "<owner>" --statement "<actual request>" --recovery "<plan>" --provenance origin.json --trust <absolute-file> --policy policy.json
los ship check shop-qa --action deploy --target account/qa/shop --revision HEAD --artifact dist/shop.tar --exposure_pct 5
los ship record shop-qa --action deploy --target account/qa/shop --revision HEAD --artifact dist/shop.tar --exposure_pct 5 --provider ci --source run/117 --attempt 1 --pipeline pending
los ship reconcile shop-qa --provider ci --source run/117 --attempt 1
los ship record shop-qa --action deploy --target account/qa/shop --revision HEAD --artifact dist/shop.tar --exposure_pct 5 --provider ci --source run/117 --attempt 1 --pipeline passed --receipt jobs/117
```

Obtain the provider's execution key before dispatch where possible. Use the provider's own idempotency and concurrency controls. The local writer lock covers one checkout. A pending execution blocks a competing mutation on the same target. When the response is lost, look up the key with `reconcile`, optionally omitting the operation ID. Verify the actual result with the provider. `not_recorded`, `waiting` and `settled` never authorize replay. Escalate if correlation fails. Settle the same key once using the provider's receipt. A different attempt requires another authorization. Use `not_applicable` only where the provider really has no pipeline.

### Close a pending operation after an upgrade

If `target_busy` or `legacy_pending` points to `close_legacy`, stop the previous client and look up the exact run with the provider. Do not retry, edit the ledger, supply a guessed digest or infer closure from a probe. If the provider cannot prove the attempt has ended, keep the target on hold.

Use `los ship close_legacy <op> --by <operator> --evidence <file>` only for an unkeyed pending record. Normalize the authorized provider evidence into project-relative JSON. Match the stored operation, action, target, full revision and run (the original `pipeline.source`). Identify the provider and attempt. Include a distinct receipt reference for the terminal result (`passed`, `failed` or `cancelled`) and its UTC completion time between the pending record and now.

```json
{
  "operation": "shop-qa", "action": "deploy", "target": "account/qa/shop",
  "revision": "<full commit>", "run": "run/117", "provider": "ci", "attempt": "1",
  "result": "cancelled", "completed_at": "2026-12-01T10:02:00Z", "receipt": "audit/117/end"
}
```

If the original run contains a URL fragment or another character now rejected, match it exactly in the local evidence file. Keep that file private and out of version control. Never strip the fragment or paste the link into a report. Ship keeps the original entry in the ledger and displays a `legacy-sha256:…` reference. Use that reference for `reconcile` after closure. It cannot replace the run in the evidence. New references, including the receipt, still follow the current rules.

The operator confirms the provider's evidence. Ship validates its scope locally, retains the original pending entry, and records `closed_unverified` even if the provider reported success. This settles one reservation only. Check the live destination, account for partial effects and obtain separate authorization for any new attempt. Use `reconcile` for a read-only lookup.

## 3. Observe and decide

Record what is serving from an independent controller or probe. Never substitute the expected bytes for the observed bytes. Use `--result unknown` and a safe source explaining the gap when the probe is unavailable. Report an unexpected revision or digest as observed. Keep the latest probe separate from promotion.

```text
los ship observe shop-qa --target account/qa/shop --revision <actual> --artifact_digest sha256:<observed> --result passed --source probe/118 --window interval.json
los ship status shop-qa
```

Use one interval per observation. Calibrate the [comparison](https://sre.google/workbook/canarying-releases/) before looking at results. The numbers below illustrate a single service. An exhausted budget defaults to `hold`. Set `budget_action` to `stop` in the approved policy for a mandatory stop.

```json
{
  "version": "shop-v1", "cohort": "west", "windows": 3, "window_ms": 60000,
  "min_samples": 200, "max_age_seconds": 120, "max_error_delta_pp": 1,
  "max_control_error_pct": 2, "max_p95_ratio": 1.25, "max_exposure_pct": 10
}
```

```json
{
  "operation": "shop-qa", "provider": "ci", "run": "run/117", "attempt": "1",
  "cohort": "west", "start": "2026-12-01T10:01:00Z", "end": "2026-12-01T10:02:00Z",
  "samples": 400, "errors": 2, "control_samples": 800, "control_errors": 4,
  "p95_ms": 120, "control_p95_ms": 110, "telemetry": true, "critical_ok": true,
  "budget_ok": true, "exposure_pct": 5
}
```

Use comparable simultaneous populations. The error threshold is in percentage points. The latency threshold is the ratio of p95 values. Do not average percentiles. Compare the observation's historical `assessment` with the current `promotion`. An earlier recommendation can expire. A result of `hold` requests evidence or a risk decision. `stop` pauses expansion and calls for impact assessment. `eligible` goes to the responsible operator. For a confirmed successor use `--superseded_by <other-op>` with the controller's revision, artifact and source. A later successful receipt on the same target must agree. Never order Git hashes or revert a successor.

Keep exposure at the recorded percentage for the attempt. Exceeding it stops expansion even below the policy ceiling. A smaller population cannot prove the intended exposure. Missing telemetry or too few samples cannot clear a regression still present in the active windows for the same artifact. After mitigation, collect the entire required sequence again before closing an incident.

## 4. Respond and recover

A failed mutation may have changed the destination. Reconcile it and collect fresh destination evidence after its last result or probe. For a monitored rollout, restart the full sequence of windows. Never promote or close an incident using evidence from before the attempt.

Use `los ship incident <op> --incident <id> --event <event> --by <person> --source <ref>`. Record impact and population with `open --impact <text> --scope <cohort> --impact_at <UTC> --detected_at <UTC> --next_update <UTC>`. Use `update --next_update <UTC>` for the next checkpoint. `handoff --to <person>` keeps the current owner until the named person records `accept`. Record `mitigate` when impact is contained.

For a reversal, get [Data](../../los-data/SKILL.md) evidence for the old client against current data and external effects. Run `los ship recovery <original-op> --target <target> --revision <return-commit> --artifact <return-file> --data-proof proof.json`. The evidence must identify the return artifact, including index and platform if applicable.

```json
{
  "operation": "shop-qa", "target": "account/qa/shop", "revision": "<full return commit>",
  "artifact_digest": "sha256:<return digest>", "data_version": "schema/3",
  "status": "compatible", "read_ok": true, "write_ok": true, "external_effects_ok": true,
  "by": "<reviewer>", "source": "checks/41", "checked_at": "2026-12-01T10:05:00Z",
  "expires_at": "2026-12-01T10:35:00Z"
}
```

Use `unknown`, `incompatible` or `not_applicable` when appropriate. For the last case, give `reason` and use null for inapplicable checks. For a restore drill add `restore` with `source`, `isolated`, `integrity_ok`, `journey_ok`, `recovery_seconds`, `loss_seconds`, `rto_seconds` and `rpo_seconds`. Confirm isolation and compare both measured values with their objectives. Never run an actual restoration from this record.

Only `rollback_candidate` can support a new, separately authorized `--action rollback --for <original-op> --data_version <version>`. An open incident alone cannot establish continuing impact. On authorization, optional `--data compatible|not_applicable --data-proof <source>` must agree with the linked assessment. A declaration alone is insufficient. Repeat the data version at check and record. Reassess after a new reading, data change or expired proof. If the proof becomes invalid during a pending rollback, keep the actual provider result and investigate `recovery_unconfirmed`. For `contain`, `forward_fix` or `isolated_restore` keep exposure bounded. A forward repair during an active incident uses a separately authorized deploy with `--for <original-op>` and a different artifact.

For an infrastructure incident, save a different plan for the same target and workspace. Obtain separate approval and run `los ship authorize repair --action infra --for original --target qa --revision HEAD --plan repair.bin --workspace team/qa --state_version v2 --by Ana --statement "Repair QA" --recovery "Isolate QA"`. Repeat the approved plan scope on `check` and `record`. After mitigation, verify the destination again with `observe` and cite `--restored_by repair` when resolving the original incident.

After mitigation, reconcile pending changes on the target and confirm recovery with a fresh successful journey on the original or linked operation. Use `resolve [--restored_by <op>] --prevention <action> --prevention_owner <person> --verification <check>`. Keep the original failure. [Debug](../../los-debug/SKILL.md) investigates unknown causes. [Review](../../los-review/SKILL.md) independently evaluates the fix. [Learn](../../los-heuristics/SKILL.md) follows recurrence.
