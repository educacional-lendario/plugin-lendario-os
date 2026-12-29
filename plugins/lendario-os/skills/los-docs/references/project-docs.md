# The three project documents

Every prepared project has `docs/product.md`, `docs/architecture.md` and `docs/design.md`. Each answers one question. `los init` creates the missing ones from a template with `[[fill: ...]]` markers. A full delivery cannot close while one is missing, empty, unfilled or misplaced.

## Fill them

1. Run `los doctor` and read what it lists. Run `los init` only if a file is missing. It never overwrites and never moves.
2. Collect facts before writing: manifests, entry points, routes or commands, tests, styles, the README, agent instructions, decision records and approved specs. For each fact keep the file that proves it. Code wins over older text about what happens today.
3. Fill every section you can prove. Replace the whole marker.
4. List what is left. Drop anything the project already answers. Ask the rest in **one** round, numbered, each with a recommendation.
5. Write each answer in its section. Write each question still without an answer as open, never as a guess: in `product.md` under the open section, in the others as a line that starts with "Em aberto:" (or the document's language).
6. If nobody can answer now, finish anyway with the open lines in place. An open line is valid content. A marker is not.
7. Run `los doctor` again.

Write in the language the project uses for people. Keep each document short enough to read before a change.

## `docs/product.md`: what are we promising?

- What it is, in two or three sentences, and the problem it solves.
- Who it is for, in which situation, and who it is not for.
- How it behaves: the rules a person notices, one per line, with an example where doubt is likely.
- What it does not do on purpose, and why.
- What is still open, and who can settle it.

Keep out roadmaps, task lists, dates, status and any number without a source. If an old text mixes them in, leave them where they are and mention it. Never infer the audience or a business goal from code alone.

## `docs/architecture.md`: where does each thing live?

- The parts, what each does in one sentence and its folder or file.
- One real case from start to end: the input, the file that handles each step and the result. Follow it in the code before writing.
- The rules the code must respect, each with the test, constraint or tool that checks it. Say when a rule is only guidance.
- What someone would expect to find and does not exist on purpose, and why.

Open every path you cite. Reasons for past choices stay in the decision records, linked from here. If the project keeps an architecture map, link to it.

## `docs/design.md`: how should the interface look and behave?

**With a screen**, use these eight sections, with these English names and in this order: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts. Each value lives in one place. If the colour, size or font is in the code, name its role and point to the file instead of copying the value.

**Without a screen**, replace the whole file with a few lines: what the interface is (command, API, file, message) and what it guarantees, such as output format, exit codes and error shape. Do not keep the eight sections empty.

The technical design of a change never goes here. It belongs to the spec and the decision records.

## A document in the wrong place

`los doctor` reports `project_doc_misplaced` with the origin and the destination. That includes the root, `doc/` and other capitalisation, such as `docs/ARCHITECTURE.md`.

- **Without consent**, do not move, copy, edit or duplicate it. Say what you would do and continue with the other documents.
- **With consent to move**, use `git mv` so history follows. For a change of capitalisation only, move through a temporary name. Update the links that pointed to the old path. Then fit the content to the sections above without losing any of it. Content that does not belong there goes to its owner, or stays in a final section until the person decides.
- **With two copies**, compare them first. `docs/` keeps the result. Bring over what only the other has, show conflicts and ask which is right. Remove the other only with consent for that file.
- Move product and design together when both are at the root. Some design tools stop at the root if they find either one there.

## The table in `AGENTS.md`

A document helps only if the agent opens it at the right moment. Propose this table, adapted to the project, and write it only after the person accepts:

| Your change touches | Read first |
|---|---|
| What the product promises, who it serves or a rule people notice | `docs/product.md` |
| Folders, modules, data flow or where something lives | `docs/architecture.md` |
| Screens, text on screen, commands or messages | `docs/design.md` |

If the file already has an equivalent instruction, improve that one instead of adding a second. Keep every other line.
