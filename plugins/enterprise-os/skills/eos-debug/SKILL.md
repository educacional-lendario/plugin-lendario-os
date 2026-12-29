---
name: eos-debug
description: Diagnose a bug, flaky test, slowdown or recurring failure when the cause is unknown.
---

# Debug

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`. Hide secrets in everything you show.

1. **Reproduce safely.** Use a test, fixed input, local request, browser script or replay. Measure intermittent failures over repeated runs. Avoid live side effects. If reproduction fails, list attempts and request the missing evidence.
2. **Shrink it.** Remove inputs and steps one at a time while it still fails.
3. **Look at what changed.** Check recent commits, dependencies, data and environment. If an earlier version worked, isolate the regression without switching the person's checkout. For agent failures, verify the host, loaded instructions, inputs and tools. Replay the same case before changing prompts or models.
4. **Rank plausible causes.** Predict what would disprove each. Check `eos brain context "<symptom>"` and `eos heuristics context "<symptom>" --moment debug` for prior evidence. Report connection errors. For a cause inside a dependency, service or closed product, use [eos-research](../eos-research/SKILL.md). For a slow query, lock or access rule, use [eos-data](../eos-data/SKILL.md).
5. **Test one cause at a time.** Prefer a debugger or a probe at a boundary. Give temporary logs a unique tag. For slowness, measure before and after instead of logging.
6. **Explain the whole chain** from cause to symptom. A change that silences the symptom without that explanation is not a fix.

Remove temporary probes. For diagnosis alone, report the reproduction, cause and remaining uncertainty. Stop without changing the product or opening a delivery.

For a requested fix, return to [eos](../eos/SKILL.md) with the known cause. Resume matching work, reassess risk and follow `next.step`. At implementation, turn the smallest reproduction into a regression test, check for the same pattern elsewhere and rerun the original signal.

If a safeguard blocks legitimate work, identify what must remain protected and who controls the operation. First change the producer, destination or behaviour to comply. Verify the intended use and a forbidden one. If the operation truly cannot change and policy already provides a cheap, narrowly scoped exception, recommend requesting that exact grant and testing its limits. Hold execution until approved. If it would weaken protection elsewhere, keep the operation blocked and name the unresolved constraint. If the exception needs its own design or repeated repairs, reopen the approach immediately, even if it was approved.

After two failed fixes or a `reconsider` signal, stop patching. Recheck the premise and test a different explanation. Settle reversible changes within scope. Escalate only a genuine unresolved decision or required approval.
