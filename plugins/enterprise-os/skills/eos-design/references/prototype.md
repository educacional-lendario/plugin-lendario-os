# Prototype the uncertain decision

## Ask a question that can change the design

State the choice, your prediction and the observation that would overturn it. Preserve the current flow as a control when available. Keep task, data, permissions, device and finish criterion constant. Change one meaningful aspect of the interaction. Styling variations answer a visual question only.

Use the smallest artifact that exposes the risk.

- For hierarchy or wording, compare a sketch with real labels, long content and the most important action visible.
- For navigation, editing, back or recovery, make the relevant states reachable with the actual controls. Include one way to get stuck and a way out.
- For focus, gestures, native behaviour or response timing, exercise the target runtime or report the limit of the substitute.

Use existing components and tools. Work with synthetic or authorized, redacted data. Keep the experiment separate from production. Make a reset possible between attempts. Simulate unsafe writes at the boundary and expose what would have been sent.

## Example · retry in place or review first

Start both versions with the same ten orders. P-03, P-06 and P-09 failed. Keep one successful item close to the failed ones. Reorder the list between attempts.

**A. Retry in place.** Show “7 of 10 sent”, the failed references and “Retry 3 failed orders”. Preserve filters and position. After a second partial failure, offer only the remaining confirmed failure. This saves a step for frequent, safe retries.

**B. Review first.** Open a list of affected orders with reasons. Separate confirmed failures from orders awaiting confirmation. Refresh unresolved status before allowing those retries. Show any change in scope before committing. The extra step buys a chance to catch an expensive or ambiguous repeat.

Try the prompt “Three orders still need attention. Resolve what's left and tell me how you know you're finished.” Avoid naming a control. Observe scope mistakes, duplicate effects, help required, recovery and what the person thinks happened. Keep a successful run for comparison. If participants try both versions, vary the order to reduce learning effects.

Prefer A when the failure set is trustworthy, repetition is safe and people can identify the scope. Prefer B when the service may have accepted a timed-out request or distinct items carry different consequences. Neither version makes an unsafe retry safe by itself.

Return the choice, supporting observations, trade-off, reversal condition and remaining uncertainty. Label simulated runs explicitly. Use the [validation guide](validation.md) for evidence that could contradict the chosen path.
