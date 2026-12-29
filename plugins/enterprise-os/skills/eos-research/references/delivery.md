# Synthesis and handoff

## Comparison only, before search

Set `candidates` in `brief.json` to distinct software names in a fixed order. Supply `criteria` with one object per axis, for example `{"id":"d1","title":"Latency","definition":"p95 under the agreed load","weight":2}`. Give each weight an integer from 1 to 1000. Include `rejected_dimensions` and `api_caps` when applicable. Name any capped measurements with their limit. Inspect generated `criteria.md` before collecting scores.

For three or more similar candidates, use independent workers only where authorized. Give each the same brief, rubric, time window and public sources. Compare their evidence yourself. Otherwise proceed sequentially. Set `spawn_mode` to `parallel` only when actually used. Honour `--no-parallel`.

## Synthesis

Read all summaries and deciding sources again. Fill `synthesis.json` in DIR. Use the person's language. Preserve disagreements, counterexamples, limitations and evidence that would change the decision. Put every important factual assertion in `claims`. Keep summary and recommendations traceable to those claims. No production code. The sample illustrates structure only.

```json
{
  "summary": "A pilot is feasible within the published limit.",
  "decision": "Try the smallest reversible pilot and compare against the current system.",
  "tradeoff": "Throughput remains unmeasured. Reconsider after the trial.",
  "claims": [{
    "id": "c1",
    "text": "The documented limit is ten.",
    "confidence": "high",
    "checks": [{"evidence_id":"e1","quote":"Up to ten requests.","checked_at":"2025-10-01","rationale":"The service manual specifies this limit for our version."}]
  }],
  "actions": [{"title":"Run a pilot","owner":"Dispatch team","target":"dispatch","claim":"c1","acceptance":"Compare delivery time against baseline","value":"high","effort":"S","days":3}],
  "quick_wins_gap": "Only one low-effort action meets the evidence bar.",
  "risks": [{"risk":"Peak load may exceed the limit","severity":"high","mitigation":"Bound the pilot","claim":"c1"}],
  "caveats": ["Production capacity remains open."],
  "perspectives": []
}
```

- Trace each claim to exact short evidence. Reopen the URL, check the quote verbatim, surrounding context, date, version, contrary findings and applicability. Use the actual UTC check date. `confidence` is `high`, `medium` or `low`. Include evidence grades only when justified. A missing source leaves an unsupported claim. The CLI compares the recorded excerpts, and the researcher verifies that they are authentic and actually support the claim.
- For `--deep`, obtain an independent model's analysis through an authorized integration or an existing response supplied for the task. Use a public, redacted prompt. Examples include Gemini, Grok or an independent model available on the host. Never bypass tool restrictions or send private material. Preserve `model`, `response`, `disagreement` and an `evidence` array of reopened IDs in each perspective. Record any authorized capture as a local reference. Cross-check important claims using original sources. One completed perspective suffices. An explicit request without one stays pending. An optional failed check needs a caveat.
- Each action needs a supported claim. Select quick wins only for high value, XS or S effort, at most seven days and a concrete target. Give three or explain the gap in `quick_wins_gap`. Include risks and mitigations, `roadmap`, `alternatives` or UX `patterns` with `name`, `description` and `claim` where supported. Leave an absent category empty.
- Discovery needs supported evidence on the job and user constraints, public complaints about alternatives, willingness to pay, differentiation and actual validation experiments. Include at least three alternatives in `players`, each with `name` and `claim`. Distinguish stated preferences, previous purchases and real payment attempts. Do not invent interviews or infer a commercial verdict.
- For comparisons use one player per candidate in order. Supply one item in `rows` per criterion, e.g. `{"criterion":"d1","cells":{"Alpha":{"status":"partial","claim":"c1"},"Beta":{"status":"uncertain","claim":"c2"}}}`. Use `confirmed` (2), `partial` (1), `uncertain` (0.5) after an inconclusive search or `not_present` (0) with proof of absence. Unevaluated items remain gaps. Supply `gap_analysis` covering structural deficits, risk and a prioritised path from clarity through repeatability, measurement, teaching and scale. With three or more candidates add five distinct `use_cases`, each with `title`, `primary`, `secondary`, `decisive_dimension` and `gap_to_mitigate`. The portable scorer for three or more criteria can reproduce `scores.csv` offline using Python 3. Inspect generated code before running it.

## Check and hand off

When resuming a dossier from an older release, `coverage_recheck` means that the archived wave no longer proves coverage. Start a numbered follow-up with the verified sources. For `synthesis_recheck`, restore the exact previously rejected draft and run `finish` once to record its inputs before editing it. If those inputs cannot be proved, preserve the archive and use a follow-up with only the remaining budget. Never repeat an earlier paid call by default.

For a fresh source during a citation repair, append a row to `recovered` in `synthesis.json` using the same format as a [wave](sources.md) and a new evidence ID. Link the corrected check to that ID. This can repair citations while preserving the original coverage and gaps. For new scope use a follow-up. Keep prior rows, including failed searches. Include incremental usage on every new row and perspective. A retry reads these records once and rechecks elapsed time. Missing prices remain unknown. If a retry loses earlier entries, restore the lists from `synthesis-inputs.json` and append only new work.

For a historical dossier reporting `required_url_missing`, inspect `unbound_questions`, the recorded evidence and the original pages. Only after checking the match, run `eos research validate DIR --bind-source q1=https://example.org/limits` with one pair per unbound question. The recorded title must match the required name after trimming and Unicode normalization. Save the receipt for this check only. A mismatch returns `source_identity_unverified`. If the title differs or the original address cannot be proved, keep the archive and use `--follow-up` with the original name and a verified `required_url`. Check the new evidence before handing it off.

Name a responsible owner in every action. State what changes, where and how to confirm it. Distinguish a required decision from a step the team can already take.

Run `eos research finish DIR --model MODEL --harness HOST` and inspect `next`, both gates and unsupported IDs. Below 85% verified, fix by returning to evidence and correcting or withdrawing the claim. Two revised attempts are allowed. Preserve `original_claim` on rewriting. A residual unsupported claim at or above 85% means REVIEW. A veto halts. Never recast a review as approval.

Check `eos provenance DIR/02-research-report.md` for the author and evidence of the delivered revision.

Run `eos research validate DIR` after generation. It rechecks recorded evidence and artifact integrity. Return the folder, README, quick wins, log, elapsed time, source count, both verdicts, remaining gaps and limits. Hand off to an automated caller only when `valid` and `caller_ready` are both true. Discovery then feeds the project's product-validation process when available. Otherwise offer the next supported decision. Omit that suggestion for `--yolo`.
