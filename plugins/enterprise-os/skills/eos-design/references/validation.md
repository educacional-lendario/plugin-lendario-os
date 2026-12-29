# What would prove the screen wrong?

Start with one claim and one plausible failure that looks like success. Name the actor, starting state, action, expected effect, forbidden effect and a way to observe each. Choose only checks relevant to the risk.

## Worked example · retry a partial batch

Seven of ten orders succeeded. The service confirms P-03, P-06 and P-09 failed and are safe to retry. The list can reorder. After retry, the button disappears. For this flow the team chose a focusable result heading. A status update that leaves a usable control in place can instead announce the result while keeping focus there.

For full work, copy the contents of the first block to the spec and the second to the ticket, without the code fences. Adapt the rules before approval. Keep each case name identical to its test name when using TAP.

```text
R1: A single retry sends exactly P-03, P-06 and P-09 once each, even after a reorder.
R2: After keyboard retry removes the button, focus reaches the result heading.
```

```text
R1.1 | retry_only_failed | One request carries exactly the three failed IDs, each once.
R1.2 | reject_wrong_identity | After reordering, no previously successful ID is sent and P-09 is still included.
R2 | focus_result | Activate with Enter and verify the result heading has focus after the button disappears.
```

Compare sorted lists including duplicates, with the expected IDs taken from the starting fixture. A set alone loses multiplicity. Make the assertion fail by sending all ten, substituting P-08 for P-09, or sending P-09 twice. Separately, let focus fall back to the page body. All variants can display “10 of 10 sent”. A count, screenshot or passing trace can miss the defect.

## Replay the observations

For this fixture, capture two keyboard attempts from a reset state, once before and once after reordering the rows. Save them as `initial` and `reordered` in `retry.json`. Each record holds the list of outgoing ID arrays in `calls`, the retry button's visibility after the update in `retry_visible`, and the focused element's ID in `focus`. The result heading has ID `status`.

Save this example as `retry.test.mjs` beside the recording. Run `node --test retry.test.mjs` there. For ticket evidence run each test separately through [eos-build](../../eos-build/SKILL.md). These tests check the recording. Capture fresh observations from the revision under review before claiming a live interaction works.

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { initial, reordered } = JSON.parse(readFileSync('retry.json', 'utf8'));
function check_retry({ calls }) {
  assert.equal(calls.length, 1);
  assert.deepEqual([...calls[0]].sort(), ['P-03', 'P-06', 'P-09']);
}

test('retry_only_failed', () => check_retry(initial));
test('reject_wrong_identity', () => check_retry(reordered));
test('focus_result', () => {
  for (const result of [initial, reordered]) {
    assert.equal(result.retry_visible, false);
    assert.equal(result.focus, 'status');
  }
});
```

## Match the observation to the claim

- **Appearance.** Inspect the rendered view at the tightest supported width and a wide one, with long labels, zoom and real density. Check hierarchy, contrast, clipping, overlap and visible focus. Compare equivalent states.
- **Interaction.** Reach the state from the actual entry point. Check keyboard order and exit, touch targets, accessible names, roles and feedback. Test announcements with assistive technology before claiming they work. Record manual checks still open after automation.
- **Effect.** Inspect requests and responses, then the authorized test system's public history or a fresh read. Check affected and untouched records, permissions, repeated activation and persistence. A mock proves only what crossed its boundary. Never create a live charge or message to test a flow.
- **Understanding.** With permission, give a participant a goal without naming the control. Ask what changed and how they know. Record completion, help, mistakes and recovery separately from interpretation. A walkthrough by an agent is a prediction.

Attach the observation, environment, limitations and a reproducible failing control to the relevant case via [eos-build](../../eos-build/SKILL.md). At [review](../../eos-review/SKILL.md), independently repeat the risky path against the same revision. Report any claim that remains untested.
