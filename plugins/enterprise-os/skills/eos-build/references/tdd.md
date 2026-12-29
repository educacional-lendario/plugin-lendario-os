# Test-driven delivery

## Set the boundary

Read the relevant glossary (often `GLOSSARY.md`), decisions and adjacent tests. List observable behaviours in the project's language. Prioritise the riskiest outcome, a common success, and consequential refusals or empty states. Reuse the boundaries agreed in the request or approved spec. State what each catches and misses. Return to shaping for unresolved product choices or a changed contract. Avoid a second approval for the same decision.

For example, a public CLI can prove that reopening a cancelled order is rejected, including its exit status. It cannot establish that a browser explains the rejection. Add a UI case only if that matters here.

Prefer a narrow interface that keeps significant policy inside the module. Simplify arguments, group meaningful values, pass in outside capabilities and return a result the caller can use. Avoid exporting private helpers for tests. If ownership is unclear, use the architecture guide in [eos-research](../../eos-research/SKILL.md).

## One cycle

1. Pick one behaviour at one public boundary. Begin with a small end-to-end case to prove the path works. Give it a descriptive name, real inputs and one coherent outcome. Keep a list of later behaviours, leaving the rest of the tests unwritten.
2. Run this case against the old code. Inspect the assertion, actual value, failure location and exit. A syntax error, missing facility, skipped case, unrelated failure or existing success needs investigation. For a bug, reproduce the reported input first. For existing behaviour, label a passing baseline as characterization.
3. Make the smallest production change that satisfies the case. Rerun the very same check. Keep expectations, fixtures and filters intact. If the test was wrong, correct it and reproduce a fresh failure. Keep evidence of both runs.
4. Run nearby checks, then pick the next example based on what this case taught you. Avoid speculative generalisation. A failing case stays the only focus until green.

## Choose a reliable expectation

Use the spec, an independently worked example or a known-good fixture. For a basket with two items at 400 cents and a fixed discount of 150 cents, assert a total of 650 cents. Recomputing the total with production helpers, regenerating the expected snapshot from the failing run, or comparing a constant to itself can make a broken system look correct.

For persistence, save through the public write operation and reload through the public read operation. Inspect SQL directly when SQL is the agreed interface. Check what callers receive. Private methods, internal call counts, order of helper invocations and peeking at hidden state make a harmless rewrite break tests.

Use real modules, temporary directories and isolated databases when feasible. Replace only an external boundary that is expensive, nondeterministic or unsafe to exercise, such as a gateway, clock or source of randomness. Inject a narrow operation like `quote_shipping(destination)`. Avoid a fake HTTP client with an entire routing implementation. Base success, refusal and timeout responses on redacted recordings, provider types or published contracts. Refresh with a contract test to catch drift. Never charge a real account to exercise a fixture.

## Record proof

For any runner, use `eos verify <slug> --ticket 01 --case R1 -- <focused command>` before and after. Inspect both outputs. A nonzero exit alone does not establish the cause. Keep a short note of the observed assertion for review. Omit `--ticket 01 --case R1` for quick work without tickets.

A confirmed assertion failure in a named Node TAP case requires the same command and arguments to pass even without `--red`. A skip or manual observation cannot clear it. Extra checks may follow a pass on the same revision. If another command exposes an assertion failure for this case, both commands must pass on the same revision, in either order. Repeat each on later revisions. An additional name filter may help diagnosis. A `supplemental` run cannot renew the original evidence. If the agreed method changes, add `evidence_change R2 | reason for the new method` to the ticket for that case. Review the new contract and repeat the checks. Never edit a plan to hide a failure.

For a single file of top-level Node tests, the CLI can also link evidence automatically. Use a unique single-line assertion message and one `--change` per agreed JavaScript or TypeScript implementation file, relative to the project root. The CLI rejects data files and common test and fixture paths. Verify each file's actual role in the diff. Keep expectations and test helpers outside the list. The rest of the Git snapshot must stay fixed. An ignored file whose metadata changes during or between runs invalidates the proof. This check uses file metadata only and follows the same initialized submodules and nested repositories as the project snapshot. Inspect dependencies in `node_modules`, `.enterprise-os` state, link targets and external inputs separately. If a test generates ignored files inside the project, use a temporary directory outside the project for its outputs or use ordinary verification. Use ordinary verification and review for other paths or languages.

```
eos verify checkout --ticket 01 --case R1 --red "discount applied once" --change src/order.mjs -- node --test --test-reporter=tap --test-name-pattern=discount tests/order.test.mjs
eos verify checkout --ticket 01 --case R1 -- node --test --test-reporter=tap --test-name-pattern=discount tests/order.test.mjs
```

Expect exit 1 and `tdd.phase=red` on the first run. Change only production code. Repeat the same command for the same case without `--red` or `--change`. Checking another case on that ticket leaves the original failure pending. Expect exit 0 and `green`. If the same assertion still fails, `still_red` keeps the original proof for another attempt. After `unconfirmed`, reproduce the failure with `--red` and `--change`. A pending named case rejects a substitute command or observation. Without a case ID, the pending check applies to that command. Other checks remain available. Only a passing run can close a ticket. Project checks and independent review still apply. Keep secrets out of arguments and case names.

On the second distinct failed implementation revision for that same assertion and command, `verify` reports `reconsider.failed_revisions` and `reconsider.skill`. Inspect the latest verification on resume. Repeated runs of one revision and the initial red do not count. Use `eos-debug` to recheck the approach. A fresh red starts another cycle. The signal never waives the failing test.

Interleaving an independent test neither adds a revision to this count nor clears it. Editing the test itself invalidates the proof. Reproduce the failure again before counting further attempts.

## Review on green

Would the old bug fail this test? Would a rename inside the module leave it green? Could the substitute behave that way? Did we implement only the promised behaviour? If evidence is missing, test the old input in an isolated copy without discarding anyone's edits.

After all cases pass, look for repeated logic, long methods, logic far from its data, primitive values hiding domain rules and layers that only forward calls. Move work behind a smaller interface where it improves cohesion. Recheck after each change. Defer unrelated redesigns to a separate decision. Run project checks before handing off to [eos-review](../../eos-review/SKILL.md).
