# Evidence and report

## Label every claim that matters

A claim matters when changing it would change the recommendation.

| Label | Meaning |
|---|---|
| **Supported** | An opened source, or evidence from the artifact, states it directly |
| **Contradicted** | Good sources disagree. Show both and say which you follow and why |
| **Inferred** | You concluded it from facts. Name the facts |
| **Unknown** | You looked and could not determine it. Say where you looked |
| **Unavailable** | A tool, licence or access was missing. Say which |

Unknown and unavailable are results. Never turn them into "it does not exist".

## Confidence

- **HIGH:** a primary source for the exact version in question, or a reproduction you ran.
- **MEDIUM:** a primary source for another version, or two independent secondary sources.
- **LOW:** one secondary source, an old source, or a chain of inference.

Repetition is not independence. Ten articles copied from one release note are one source.

Write it inline, next to the claim: `Connections are pooled per process [HIGH; S02]`.

## Sources table

| ID | What | Where | Version or commit | Published | Opened |
|---|---|---|---|---|---|
| S01 | Official pooling guide | URL with section | 8.2 | 2026-10-02 | 2026-12-28 |
| E01 | Output of the bundle analysis | path of the saved file | sha256 of the artifact | does not apply | 2026-12-28 |

`S` is a document. `E` is evidence you produced: a command, a test, a tool record. Write `date_unknown` when the page shows no date. Do not guess it from the URL.

For code, link the commit and the line, not the moving branch.

## The file

Save in `.enterprise-os/research/<topic>.md` when the project already has `.enterprise-os/`. Otherwise use the folder where the project keeps research, or answer in the conversation. Never create `.enterprise-os/` only for this. If a file on the topic exists, update it and note what changed.

Use the person's language:

```markdown
# <the question>

**Answer.** <two or three sentences, with confidence>
**Decision it serves.** <what will be chosen, and by whom>
**Checked on** <date>. **Expires when** <version, date or event>.

## Why
<the reasons that decided it, each with its label and source>

## Options
<table: option, fits when, fails when, cost to adopt, cost to leave>

## In this project
<reuse, adapt or build; affected parts; smallest first step; how to prove it>

## What is still open
<unknowns, contradictions, what would change the answer>

## Sources
<table>
```

Leave out a section that has nothing to say. A report nobody can finish reading is not finished.

## Check before delivering

1. Does the first paragraph answer the question that was asked?
2. Does every citation exist in the table, and did you open it?
3. Do the versions match what this project uses?
4. Did you look for the best argument against your recommendation?
5. Is anything private in the file or in a search you made?
6. Quotes are short. The rest is in your own words.

Link the file from the spec or ticket that depends on it. If the answer became a lasting rule, [eos-heuristics](../../eos-heuristics/SKILL.md) can propose it.
