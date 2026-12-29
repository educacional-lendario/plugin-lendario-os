# Extract and Maintain User Decision Heuristics

Heuristics capture **how the responsible person makes trade-offs across repositories**, stored privately on their computer (`~/.lendario-os/heuristics/`). Semantic discovery is strictly your job (LLM reading); the `los` CLI performs deterministic eligibility scanning, admissibility enforcement (`gah` + Pareto `zone`), overlap checks, literal excerpt verification, atomic delta updates, and human-verdict calibration.

## 1. Eligibility Gate (`scan` before reading)

Before mining a delivery or session, run the deterministic eligibility check:

```
los heuristics scan <slug>
los heuristics scan --since 6
```

If `eligible` is `false`, stop and tell the person that the work was mechanical or straightforward and produced no durable cross-project heuristic. Never force extraction from shallow deliveries. A single correction the person just confirmed needs no `scan`: go to the proposal.

### Start from the chat history

For an empty profile, or when the person asks for their own heuristics, mine what they already told their agents. Do not interview them.

```
los heuristics scan --history
```

It reads the local prompt history of Claude Code and Codex, keeps typed corrections and preferences, masks recognised secrets and writes private notes. Nothing leaves the computer through the CLI, but the notes enter this session's model: say so before reading. Report `files_skipped`, `files_unreadable` and `unreadable` as unread history.

1. Read the whole notes file, in parts when it is large. A rule shows up when the same correction returns in different projects.
2. Require three independent episodes, on different days and work items. Accept a single explicit "always" or "never" only when labelled as such to the person.
3. Skip pasted assistant text, documents and dictated content. The filter cannot detect every paste.
4. Look for the opposite choice and use it to narrow `scope`.
5. Write `heuristics.json` beside the notes, cite `"source": "messages.md"` and propose with `--from`. Show the strongest rules first with the person's own words, at most ten at a time.

Every active rule appears in `los heuristics index`. The title is all the model sees before opening it, so write it as "Quando X, escolha Y" in the person's language. The CLI rejects other new titles with `unclear_title`.

Optional fields: `rejected_alternative` (what the person refused), `valid_until` (`YYYY-MM-DD`, the rule leaves the index after it) and `ends_when` (an event). Save their message to a file and quote it literally. Excerpts found only inside pasted or tool text are rejected.

Imported rules can receive clearer titles without changing the rule: `los heuristics titles FILE --dry-run`, then `--confirm <hash> --by "<name>" --statement "<their words>"`. `--sync` keeps the title and lists `outdated_index_titles` and `missing_in_source`. Show both lists to the person. Nothing is disabled automatically.

## 2. Semantic Discovery (5 Categories + 3 CDM Questions)

Read the eligible sources (`spec.md`, `approval`, `reviews/*.md`, `outcome.md`, or user-authored ADRs/notes — chunking large files rather than skipping sections). Look for user choices across five categories:
- **Pivot decisions** — moments where the person redirected scope, architecture, or route.
- **Bugs and incidents** — defects or red-green cycles that exposed a hidden boundary rule.
- **Avoided anti-patterns** — shortcuts or abstractions the person explicitly rejected.
- **Validated patterns** — approaches the person ratified with an explicit reason.
- **Empirical refutations** — real outcomes that overturned an earlier assumption.

Apply Gary Klein's three Critical Decision Method (CDM) questions to each candidate:
1. *What worked or mattered here that was non-obvious?*
2. *What almost went wrong, and at what exact boundary?*
3. *What IF/THEN decision rule emerged, and where does it stop applying?*

### Six Non-Negotiable Evidence Invariants

1. **User speaker attribution only (`speaker: "user"`):** Mine only choices, approvals, review rejections, ADRs, or notes authored or explicitly ratified by the user. Assistant suggestions are context, never evidence of the user's heuristic.
2. **One episode = one vote (`episode`):** A spec, its review, and a summary of the same event share one `episode` id so retellings never inflate repetition.
   Imported totals (`reported_episodes`) remain claims. Count only distinct, named episodes with a supplied user decision. Check the original source before relying on an imported quotation. An import receipt identifies the file.
3. **Separate decision from reason (`reason_kind`):**
   - `declared`: quote the user's actual explanation in `reason_excerpt`. Select a distinct span, even when the reason is part of the sentence recording the decision.
   - `hypothesis`: put the inference in a nonempty `reason_note` and omit `reason_excerpt`. Check a similar case where the person accepted the recommendation. State what would disprove the inference.
   - `absent`: omit both fields. Choosing an option does not endorse the assistant's explanation. A trigger describes when the rule applies.

   Check the request and later corrections separately. Distinguish the target result from the method rejected. Only information available before the choice belongs in a prediction test. A later explanation may clarify the decision without providing advance evidence.
4. **Bipolar approval symmetry:** Every heuristic must define both when to **proceed without extra blocks** (`proceed_when` + `preserve`) and when to **stop or change a variable** (`veto_when` + `change`), anchored to a narrow `scope`.
5. **Bitter Lesson expiry for model workarounds:** Separate enduring preferences (`values`, `domain`, `governance`) from temporary LLM guardrails (`compensation`, which requires `review_after` in `YYYY-MM-DD`, typically 60 to 90 days).
6. **Structured deltas only (`op`):** Never rewrite the store. Use `add`, `refine`, `supersede` (with `supersedes`), or `retire` (with `reason`).

## 3. Heuristic Admissibility Gate (`gah` — 4 Structured Tests)

Many lessons are valuable **without** being personal cross-project heuristics. Evaluate every new candidate (`add` or `supersede`) across four structured tests (`pass`, `flag`, or `fail`):

1. **`vocabulary_strip`** (lexical agnosticism): Strip repo, table, file, and framework names. Does a clear decision rule survive? (`fail` if bound to one codebase or stack).
2. **`cross_domain`** (transfer breadth): Name distinct literal domains where the rule applies unchanged in `domains` (`pass` for 3+, `flag` for 2, `fail` for 1).
3. **`other_human`** (external decision utility): Would another experienced engineer in an unrelated repository gain leverage from this rule, rather than hearing generic textbook advice?
4. **`anti_test`** (real trade-off vs tautology): State a concrete situation where doing the opposite is valid in `opposite_valid_when`. If the opposite is absurd ("never write bugs"), score `fail` — tautologies are not trade-off heuristics.

**Aggregate verdict enforced by `los heuristics propose`:**
- `4 pass` -> `admit`
- `3 pass, 1 flag` -> `admit_with_rewrite` (tighten the flagged field before confirming)
- `1 fail` or `2+ flag` -> `rewrite_required` (blocked by the CLI; rewrite first, or pass `--allow-flagged` only when asking the human to arbitrate a borderline rule)
- `2+ fail` -> `reject` (blocked by the CLI; reclassify to the right destination instead):
  - `check`: a deterministic test, linter, or project check.
  - `repo_doc`: a repository ADR or local documentation line.
  - `company_brain`: a company-wide business or domain rule (`memory.json`).
  - `discard`: one-off task detail.

## 4. Pareto ao Cubo (`zone`) & Overlap Deduplication

Classify every surviving heuristic into one Pareto zone (`zone`):
- `genialidade` (0.8%): paradigm-shifting mental model or root decision lens across domains.
- `excelencia` (4%): structural guardrail that prevents recurring rework, drift, or false vetoes.
- `impacto` (20%): concrete decision practice backed by literal user evidence.
- Discard the 80% generic noise (`merda` / generic truisms are rejected by the CLI).

Before writing `heuristics.json`, check overlap against active and pending cards:

```
los heuristics overlap "<title, trigger and rule>"
```

- When `recommended_action` is `"refine"`, attach the new `episode` to the existing key with `op: "refine"` instead of creating a duplicate card.
- When `recommended_action` is `"review_overlap"`, either refine the existing card or declare the trade-off boundary in `tension_with` + `resolution`.
- Once a card accumulates **3+ independent episodes** (`independent_episodes >= 3`), the CLI marks `promotion_candidate: true` in `los heuristics status` so the person can promote the pattern into a deterministic project check or Company Brain rule (recording `promoted_to` via `op: "refine"` after mechanization).

## 5. Proposing from Finished Work or External Corpus

Write `.lendario-os/work/<slug>/heuristics.json` (or an external JSON file next to user-authored notes/ADRs for `--from`):

```json
[
  {
    "op": "add",
    "key": "fix-core-seam-first",
    "title": "When an internal contract breaks, fix it in the owning module",
    "zone": "excelencia",
    "class": "values",
    "moments": ["spec", "plan", "build", "review"],
    "scope": "defects caused by an internal module contract",
    "trigger": "choosing between a quick caller workaround and fixing the module contract",
    "rule": "Fix the contract in the owning module on day one instead of wrapping callers.",
    "proceed_when": "the proposal fixes the owning contract or bounds a temporary adapter with an explicit removal trigger",
    "preserve": "working callers and unrelated modules outside the requested change",
    "veto_when": "the proposal leaves a broken contract in place and layers permanent shims on callers",
    "change": "move the fix to the owning contract seam",
    "tension_with": ["minimal-blast-radius"],
    "resolution": "Fix the owning seam for the requested bug; keep blast radius minimal on unrelated debt.",
    "gah": {
      "vocabulary_strip": "pass",
      "cross_domain": "pass",
      "other_human": "pass",
      "anti_test": "pass",
      "domains": ["API adapters", "database schema contracts", "CLI argument parsers"],
      "opposite_valid_when": "hotfixing an external third-party payload you do not own with an expiring edge adapter"
    },
    "evidence": [
      {
        "episode": "ep-return-window",
        "speaker": "user",
        "source": "spec.md",
        "decision_excerpt": "exact user decision words from spec.md",
        "reason_kind": "declared",
        "reason_excerpt": "exact user reason words from spec.md"
      }
    ]
  }
]
```

Preview, show every card and its `gah` verdict to the person, and confirm only after they agree:

```
los heuristics propose <slug> --model MODEL --harness HOST --dry-run
los heuristics propose <slug> --model MODEL --harness HOST --confirm <hash>
los heuristics propose --from <candidates.json> --model MODEL --harness HOST --dry-run
los heuristics propose --from <candidates.json> --model MODEL --harness HOST --confirm <hash>
```

## 6. Human Activation, Rejection Calibration, and Pruning

Use one batch per extractor. Keep the real model, host, session, proposal and evidence unchanged between preview and confirmation. Inspect `los provenance --heuristic KEY` for each rule, its source versions, the previous author and any pending revision. Do not attribute an import to the model that loaded it. Unknown author or creation time must stay unknown.

Saved proposals stay `pending` and never appear in `los heuristics index` until the person decides:

```
los heuristics approve <key> --by "<name>" --statement "<their words>"
los heuristics reject <key> --by "<name>" --reason "<why>" --reclassify check
```

Every `approve` and `reject` logs agreement against the `gah` verdict in `~/.lendario-os/heuristics/calibration.jsonl` and preserving active rules untouched when a pending `refine` is rejected.

During retrospectives, run `los heuristics status`:
- **`promotion_candidates` (`3+` independent episodes):** ask whether to mechanize the heuristic into a deterministic test/linter (`check`), repository ADR, or Company Brain proposal.
- **`flagged_false_veto`:** narrow `scope` and sharpen `proceed_when` via `op: "refine"`, or retire via `op: "retire"`.
- **`expired_compensation`:** verify whether current models still fail without the guardrail; if absorbed, propose `op: "retire"`.
