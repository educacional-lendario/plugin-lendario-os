# Measure an outcome

Before approval, put one optional block under the expected result. Use strings in the person's language. Include units and the time window in the values.

```outcome
{
  "hypothesis": "A visible total will reduce checkout abandonment",
  "indicator": "Share of started checkouts abandoned",
  "baseline": "20% in the previous week",
  "period": "Seven days after full rollout",
  "owner": "Product lead"
}
```

Read `los status <slug>` for the agreed plan, the closed fingerprint, any recorded rollout and the latest result. Confirm the actual exposure period, cohort and source with the owner. If the measurement is pending, say when to check. If unavailable, record the reason. Never turn missing telemetry into zero. A before/after comparison alone cannot establish causation.

```
los outcome <slug> --source "<report or run ID>" --unknown "<reason>"
los outcome <slug> --source "<report or run ID>" --value "<reading with period>" --decision keep
```

Use `keep`, `revise` or `stop` for an actual decision. State uncertainty and relevant confounders. Technical work without a business hypothesis can cite the reproducible behaviour and regression proof. Each new entry goes into `outcome.md` after local finish, preserving existing notes and the closed snapshot. Review the entire file before proposing anything to shared memory.

## Company Brain proposal

Write `.lendario-os/work/<slug>/memory.json`:

```json
[
  {
    "key": "refund-window",
    "kind": "decision",
    "title": "Refund window",
    "text": "Refunds are accepted within 14 days of delivery.",
    "rationale": "Matches the carrier's claim window.",
    "alternatives": "30 days: rejected, claims would expire first.",
    "source": "spec.md",
    "excerpt": "accepted within 14 days of delivery"
  }
]
```

`kind` is usually `decision`, `rule` or `result`. Copy the `excerpt` literally. Choose one source per entry.

- For an existing Company Brain record, replace `"source": "spec.md"` with `"record_id": "<existing-id>"`. This sends the proposal with its excerpt and no local document. The server verifies the excerpt. Prefer this route with agents limited to `propose_items`.
- For a new source, `source` accepts `spec.md` or `outcome.md`. This requires `remember` and sends that whole document. If it contains secrets, unrelated or personal data, stop and use an approved source instead. Editing the approved spec would invalidate the evidence.
