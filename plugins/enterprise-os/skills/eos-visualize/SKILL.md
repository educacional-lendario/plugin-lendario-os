---
name: eos-visualize
description: Turn existing results into an interactive report, before/after comparison, explorable example or offline HTML. Explain what changes when a reader varies one condition.
---

# Visualize a result

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`. Work in the reader's language. Use this skill directly or read it in place from another skill. No new delivery step, agent or model call is required.

## Take the handoff

Start from the caller's existing work. On a direct request, use the supplied material and inspect its references locally. Recover these five facts without making the caller reformat them.

- **Question** the reader needs to answer.
- **Conclusion** and who reached it, including an undecided result.
- **Case** with a concrete input and the outcome to inspect.
- **Sources** that support the comparison, with revision, units and scope where relevant.
- **Limits** including missing evidence, allowed actions and the difference between a measured result and an illustration.

Keep the originating skill's conclusion, citations, verdict and permissions intact. If a fact is missing, name the gap and show only what the material supports. Return contradictions to the owner. Do not start a new analysis, judge a review, mark work complete or publish anything.

## Choose the smallest useful answer

1. Respect a text-only request. For a single fact, reply in chat with its source. In read-only work write no files. Explain a comparison inline or link to an existing authorized view. Do not create a report to explain why a report is unnecessary.
2. For architecture, dependencies or system workflows, follow the [report guide](../eos-research/references/html-report.md). Update the report the person named instead of adding one. Use the interactive map only for how parts connect. Preserve the request, source checks, history and opening preferences.
3. Use a comparison when the same input produces different outcomes, a simulation when one choice changes the decision, and a filtered view when the reader must inspect a subset. State what interaction would change the answer. Drop controls that only restyle it.
4. For a new product decision, return to [design](../eos-design/SKILL.md). Send requests to establish new facts to the originating skill. Do not call the same handoff recursively.

## Make the result inspectable

Start with a headline that names the subject and the conclusion, never a riddle, then the consequence. Put the decisive input next to the outcome. Label evidence, hypothesis, simulation and gap distinctly. Cite the source of each material claim near the relevant result and say what could change the conclusion.

For example, one result says seven of ten orders were sent. A design question concerns eligibility to retry. A reviewer needs to see whether an already successful order replaced a failed one. Both can use the same ten items.

For an interactive deliverable, follow the [report guide](references/report.md). Open the [runnable example](assets/report.html) for the visual standard. Use the existing project menu for authorized HTML. Keep all content local and respect explicit format and opening preferences. Return the conclusion, link, one thing to try, what was verified and what remains uncertain. Hand control back to the caller without changing its work status.
