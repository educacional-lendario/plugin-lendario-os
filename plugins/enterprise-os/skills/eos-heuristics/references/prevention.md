# Prevent recurrence

Find two distinct occurrences, the control that should have caught them and the specific invalid input. Determine whether the original control was missing, skipped or too weak. Prefer improving the existing check. If the decision depends on context and cannot be tested, record concise guidance with its limits and an example. Keep personal preferences in the separate approval process.

For a testable defect, use the [TDD guide](../../eos-build/references/tdd.md) on the authorized delivery. Put the previously missed case and a legitimate counterpart in the **same** top-level Node TAP run. Confirm the first fails for the intended reason and the second passes. Keep the test file and command fixed. Change the implementation and rerun both. With a green pair on this revision, before closing the ticket, record the local control.

```
eos prevent <slug> --ticket 01 --control "<control and failure>" --episode "<first reference>" --episode "<second reference>" --positive "<exact passing test name>" --retire-when "<condition>"
```

Omit `--ticket` for quick work without tickets. Check `preventions` in `eos status <slug>`. A stale record remains historical. While the work is open, repeat the original green `verify` command on a later revision. Keep the ticket, case, plan, command, test file and ignored input metadata unchanged. Both original cases must run and pass. Inspect `current` and `last_verification` alongside the original `verification`. Reconfirming a control never replaces the red and green pair.

Review the occurrence references, the actual assertions, any changes to helpers or dependencies, and whether the routine project checks run both cases. Confirm the original reproducer would fail on a broken control. For other test runners retain the before and after commands and results in the review with the same two examples and retirement condition. Never promote a local observation into a global preference by inference.
