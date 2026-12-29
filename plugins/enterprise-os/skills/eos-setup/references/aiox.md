# Remove AIOX

## Why they cannot run together

Tell the person, in their language:

- **Two owners for one delivery.** Both bring their own agents, skills, rules and work records. The assistant may follow one process while the other holds the approval and the evidence.
- **Hooks on the same assistant.** AIOX Cockpit installs `conductor-*.cjs` hooks in Claude Code. They run on questions, shell commands, stops and notifications. In conductor mode they can intercept the question that EnterpriseOS uses to obtain a decision.
- **Files in the project.** AIOX keeps state in `.aiox/` and its framework in `.aiox-core/`. These files enter searches and can change the code fingerprint that EnterpriseOS checks.

Removing AIOX does not remove projects or repositories.

## Remove it

1. Run `eos doctor`. The `aiox` check lists `computer`, `hooks`, `project`, `project_hooks` and any `unreadable` settings file. It changes nothing. It finds names that start with `aiox`, so inspect other skills before calling them AIOX.
2. Look inside each folder before proposing its removal. `~/.aiox` may hold a browser profile with saved logins. Check whether the app or its binary is running and ask the person to close it.
3. Show the exact list and sizes. Say that deletion is permanent and ask for one confirmation that covers it. A general request to set up EnterpriseOS is not that confirmation. If the host denies a command, stop and give it to the person to run.
4. Remove the hooks first. Copy the settings file to a dated backup, delete only the listed hook entries, parse the result as JSON and compare the remaining hooks with the backup. Then remove the matching `conductor-*.cjs` files and their `authority-verbs.json`, if nothing else uses it.
5. Remove the confirmed items from `computer`: the app, `~/.aiox`, `~/.aiox-cockpit*`, the `aiox-core` command, preferences and AIOX skills.
6. Treat `project` separately. Remove an `.aiox/` folder only when it contains no files. Tracked files, `.aiox-core/` and project skills may support CI or other people, so change them in that repository's own delivery with its owner's approval.
7. Never remove a repository, session history or a folder just because its name mentions AIOX.

## Done when

`eos doctor` shows no `warning` in `aiox`, the other hooks match the backup and the person knows what stayed. Restart open assistant sessions, because they may keep the old hooks loaded.
