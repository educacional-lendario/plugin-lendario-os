---
name: los-review
description: At review, independently check code against the spec and project rules. Record the verdict.
---

# Review

`los` means `node "<folder of this SKILL.md>/../../scripts/los.mjs"`. The author does not judge their own work.

## 1. Fix the scope

Before reading, take `base_commit`, `code` and `review_key` from one `los status <slug>`. Keep that pair. If it expires, review the new inputs before approving. Never fetch a fresh key for an old report. The change is `git diff <base_commit>` plus the untracked files from `git ls-files --others --exclude-standard`. When there is no base commit, review every project file. Distinguish pre-existing edits from this delivery. Check `git show` for upstream commits, PRs and sibling branches against project ADRs and active heuristics. Read the work records separately. Keep unrelated company material private. Run `los heuristics context "<artifact or change>" --moment review` for each distinct structural artifact in scope (such as a new skill, command, module, schema or public surface) and share only applicable review criteria with an authorized reviewer.

## 2. Send independent reviewers

When the [model council](../los-research/references/council.md) is enabled and the person has authorized sharing this code with the other providers, use `los council review --stage code --author <family> --input FILE` with the approved excerpt. Use `--work <slug>` only when the entire preview, including the spec and any untracked files, is authorized. Activation alone never grants that permission. Respect single-model, local-only and `--no-council` requests.

In parallel or when the council is disabled, start fresh subagents with read-only instructions. Give them paths and commands, not your opinion of the work:

- **Spec:** [references/spec-reviewer.md](references/spec-reviewer.md)
- **Code:** [references/code-reviewer.md](references/code-reviewer.md)

For quick work, one reviewer can take both. If the host has no subagents, ask the person to open a new session or use the other assistant. If they prefer that you review it, name the reviewer `self-review` and say so in the report.

For a changed user journey, ask the spec reviewer to [replay the risky interaction](../los-design/references/validation.md). Check the actual effect and recovery even when the final screen looks correct.

Compare the affected sections of `docs/product.md`, `docs/architecture.md` and `docs/design.md` against the code. If architecture documentation or its map is part of the change, run `los research architecture --check` for the native map. Replay a changed path, verify both sides of the comparison against source and flag proposals presented as implemented. Keep review read-only.

## 3. Judge the findings

Confirm each one in the code before accepting it. A reviewer can be wrong. Keep the finding, or discard it with the reason. If a heuristic triggered a false veto outside its `scope` or despite satisfying `proceed_when`, discard it and record `los heuristics feedback <key> --outcome false_veto`. A finding blocks when it breaks a requirement, behaviour, data, security, a written project rule, or an in-scope active `governance` / `values` heuristic. The rest are suggestions. When reviewers disagree on behaviour, replay the smallest case that separates their claims. Record the result or the unresolved decision and its owner.

## 4. Record it

Record confirmed findings per axis, discarded ones with reasons and gaps in evidence. For risky changes, compare actual callers and side effects with approved scope, and state what stays damaged if the commit is rolled back after release. Name any unverified consumer. Save the report in a temporary folder outside the project. `los` keeps a copy.

For full work, follow each `trace.requirements` entry through its cases, expected results and current proof. Require a real assertion or observation that could refute the rule. Inspect commands, skipped tests and manual evidence. A passing report needs one line per rule, `R1 | pass | why the case would catch a violation`, with the reviewer's own reasoning. Use `changes` for a gap, even if all commands passed. Earlier records show advisory links.

```
los review <slug> --verdict pass --by "<reviewer>" --report <file> --code <code> --review-key <review_key>
los review <slug> --verdict changes --by "<reviewer>" --report <file> --code <code> --review-key <review_key>
```

`pass` requires no blocking finding. After `changes`, return to `los-build` and review fixes and regressions. Escalate unresolved blockers after round three.

For a visual explanation of a recorded verdict, pass the question, conclusion, case, sources and limits to [los-visualize](../los-visualize/SKILL.md). Keep review read-only.
