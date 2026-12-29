# Interview in rounds

Open this guide only when the person asks to be questioned: "grill me", "me questione", "brainstorm" or the same request in other words. It works with or without a delivery. A request to examine, audit or explain an existing repository is not an interview. Send it to [los-research](../../los-research/SKILL.md).

The method is adapted from the `grilling` skill by Matt Pocock (see NOTICE). Here the person's recorded criteria also remove questions.

## Before the first question

1. Look for the facts in the code, the documents and the disk. Read what already exists about the subject.
2. Read `los heuristics index --moment spec` once and open the rules that describe a decision still open. Use `los brain context "<situation>"` when connected.
3. Never ask what those sources answer. State the answer with its source and move on, so the person can correct it.
4. List the decisions that remain and which ones depend on another. A decision is open only if a different answer would change the result.

## Each round

- Ask only the questions that can be answered now. When a question depends on another one still open, keep it for a later round and say that it is waiting.
- Number every question and keep counting across rounds. Give one recommendation for each, with the reason in a sentence. Word it so that "yes" accepts the recommendation.
- Each question stands alone, in plain language, for someone who has not seen the code. Say what changes with each answer.
- Then stop and wait. Do not answer for the person, and do not start building.

```
1. <question that can be understood by itself>
   If <answer A>, <what happens>. If <answer B>, <what happens>.
   Recommendation: <answer>, because <reason>.
```

After the reply, record what was settled, drop the questions it made irrelevant and open the ones it released. If a reply creates a fact to check, check it before the next round. If it contradicts an earlier one, show both and ask which one holds.

## When it ends

End when no open decision would change the result, or as soon as the person asks to stop. Do not invent questions to extend the conversation.

Close in the chat with:

- **Decided:** each decision and its reason.
- **Discarded:** each option that lost and why.
- **Still open:** what was not answered and what it affects. Say "nothing" when that is true.

Create no delivery and no file. Turn the summary into a spec only when the person says to build it. Then return to [los-spec](../SKILL.md), step 3.
