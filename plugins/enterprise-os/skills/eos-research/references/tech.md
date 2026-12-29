# Technical research

For a decision that depends on how a technology behaves today. Set the question and size in [SKILL.md](../SKILL.md) first.

For a Tech Research dossier, follow-up under `docs/research/`, budget, product validation, or a multi-model check, switch to [advanced research](advanced.md). For academic work see [sources](sources.md).

## 1. Frame it

Write these six lines before searching. They are the brake on the work:

- **Question**, literal.
- **Decision** and who makes it.
- **In scope**, with the versions this project uses. Read them from the lockfile, not the manifest range.
- **Out of scope.**
- **Criteria**, in order. Include one that would eliminate an option at once: licence, platform, cost, data location.
- **Limit**, in rounds.

## 2. Break it down

Split the question into 3 to 7 that can each be answered yes, no or with a value. "Is X good?" cannot. "Does X resume a stream after the connection drops?" can.

Order them by how much the answer could eliminate. Check these dimensions and drop the ones the decision does not touch:

| Dimension | What it settles |
|---|---|
| Fundamentals | How it works and what it guarantees |
| Implementation | The smallest correct use, setup, limits, failure modes |
| Comparison | Alternatives, including what the project already has and doing nothing |
| Good practice | What maintainers recommend and what they warn against |
| Real use | Projects of similar size running it, and what broke |
| Current state | Latest release, activity, deprecations, security notices, licence |

## 3. Search in rounds

**Where, in this order:**

1. This repository, its lockfile and the installed package. The types and source on disk are the exact version you run.
2. Official documentation for that version, the changelog and the migration guide.
3. Source code, tests and issues in the official repository. Tests show the behaviour the authors promise.
4. Standards, papers, security advisories.
5. Engineering reports with numbers and a date.
6. Forums and articles, as leads to something above.

Use a documentation tool, an MCP server or a repository CLI when the host has one. Otherwise use web search and open the page. If the host has no web access, say so, answer from the repository and list what stays open.

**How to search well:**

- Search the exact symbol, error text or flag before the topic.
- Search for the failure: `<name> memory leak`, `<name> breaking change`, `why we moved away from <name>`.
- Search in English and in the language of the subject when law, tax or a local service is involved.
- Compare dates before comparing opinions. An answer about version 3 can be false for version 5.

**After each round** write three lines: what changed in the answer, what is still open, what contradicts. The next round goes only after the open item with the most weight. If nothing changed, stop.

Independent questions can go to parallel subagents when the host allows it and the person asked for that scale. Give each one a question, the version and the labels. Check their sources yourself: a subagent's report is a claim.

## 4. Test what reading cannot settle

When documents disagree, or a number decides, run the smallest experiment in a temporary folder outside the project. Installing a package runs its code, so ask first and use invented data. Record the command, version, machine and result as evidence. Measure at least three times when time matters. Delete the experiment afterwards.

A benchmark by the vendor is a claim. Look for the setup, and for the case it leaves out.

## 5. Judge a dependency

Answer each with a source before recommending something new:

- Does the platform, the framework or an installed package already do this?
- Does the licence allow this use? Read the licence file, not the badge.
- Who maintains it, when was the last release, how are security reports handled?
- What does it bring: transitive packages, size, install scripts, native builds, network calls, telemetry?
- Which data leaves the machine, and to where?
- What is the full cost at the expected volume, and at ten times that?
- How do we leave? Which parts of the code would know its name?
- Verify the exact package name in its registry and that it points to the official repository. Look-alike names exist.

## 6. Recommend

For each part choose one:

- **Reuse** what is already here. Name the file or package.
- **Adapt** a known pattern. Say what changes and why.
- **Build**, when the need is small or specific and no option passes the criteria.

Give one recommendation, not a list to choose from. State the strongest reason against it, and the observation that would make you change your mind. A tie goes to the option that is easier to undo.

Then follow [dossier](dossier.md).

## Mistakes to catch

| Sign | Do this |
|---|---|
| The answer came before the sources | Look for a source that proves it wrong |
| Every source comes from the vendor | Find one user and one critic |
| "The best", "industry standard" | Replace it with the criterion and the value |
| A star count as an argument | Use releases, open security issues and real use |
| The API in the example is missing from the installed types | Wrong version. Start again from the lockfile |
| Many tabs, no change in the answer | Stop and deliver |
