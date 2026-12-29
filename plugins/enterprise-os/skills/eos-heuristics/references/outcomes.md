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

Read `eos status <slug>` for the agreed plan, the closed fingerprint, any recorded rollout and the latest result. Confirm the actual exposure period, cohort and source with the owner. If the measurement is pending, say when to check. If unavailable, record the reason. Never turn missing telemetry into zero. A before/after comparison alone cannot establish causation.

```
eos outcome <slug> --source "<report or run ID>" --unknown "<reason>"
eos outcome <slug> --source "<report or run ID>" --value "<reading with period>" --decision keep
```

Use `keep`, `revise` or `stop` for an actual decision. State uncertainty and relevant confounders. Technical work without a business hypothesis can cite the reproducible behaviour and regression proof. Each new entry goes into `outcome.md` after local finish, preserving existing notes and the closed snapshot. Review the entire file before proposing anything to shared memory.
