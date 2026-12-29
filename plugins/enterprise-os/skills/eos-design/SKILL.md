---
name: eos-design
description: Design a UX/UI flow, choose a screen layout, prototype interaction alternatives or check accessibility and recovery in a user journey.
---

# Design

`eos` means `node "<folder of this SKILL.md>/../../scripts/eos.mjs"`. Start with the task a person is trying to finish and the decision that could change their experience.

For advice or a critique, answer directly in the person's language. For delivery, use [eos](../eos/SKILL.md) to start or resume the work and read `eos status <slug>`. During [spec](../eos-spec/SKILL.md), reuse the project context and personal criteria already gathered. If starting there, check `eos brain context "<situation>"` and `eos heuristics context "<situation>" --moment spec` once.

## Choose the smallest useful check

Inspect the existing flow, design system, real constraints and evidence first. Separate observations from hypotheses. Mark missing evidence. For a settled spacing change, reuse the component and inspect the rendered result. Skip this process for an internal change with no effect on the user.

Open only the guide the decision needs.

- [Experience](references/experience.md) when the task, navigation, hierarchy, content, affected items or recovery path is unclear. Show what the person sees, does and can verify.
- [Prototype](references/prototype.md) when competing approaches change the outcome. Compare the current path and a meaningful alternative on the same task. Say what would reverse your choice.
- [Validation](references/validation.md) when a screen could look right while the action, focus or understanding is wrong. Include a case that would expose that mistake.

## Return the decision

Show the recommended flow, the reason, the cost and the evidence still needed. Include the smallest useful artifact, such as an annotated screen, a state transition or a runnable comparison. Stop there for an exploratory request.

For delivery, return observable rules to the existing spec. Keep the route and its approval in [spec](../eos-spec/SKILL.md). If a discovery changes approved behaviour, surface the change there before building. Give [plan](../eos-plan/SKILL.md) the affected rule IDs and cases, [build](../eos-build/SKILL.md) a way to disprove each claim and [review](../eos-review/SKILL.md) a path to repeat independently. Keep quick work brief.

To explain an existing interaction or simulation, pass the question, conclusion, case, sources and limits to [eos-visualize](../eos-visualize/SKILL.md). Keep the design decision and label simulated effects.

Use Impeccable only for optional visual refinement after the interaction is settled. If available and within scope, use its polish guidance on the chosen surface. Preserve behaviour, copy intent, tokens and accessibility. Recheck the affected cases. Do not install tools, enable hooks or upload project material for this step.
