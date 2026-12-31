# Commit by subject

It works in any Git repository, prepared or not.

Typing `commit`, `commita` or `faça o commit` authorizes local commits grouped by subject. Push only when the person explicitly asks for push in the request (such as `commit e push`). Neither request authorizes force-push, `--amend`, `--no-verify`, merge, opening a PR, publishing a release or deploying to production.

| Request | Effect |
| --- | --- |
| `commit` / `commita` | Commit locally by subject (no push) |
| `commit e push` | Commit by subject, then push the current branch |
| `commit <folder>` | Only changes in that path |
| `commit sem push` | Local commits only |
| `commit em um só` | One commit |
| `commit prévia` | Show the plan and stop |
| `commit tudo` | Include changes this conversation did not make |

## 1. Inspect

Run `los ship commit-inspect [path ...]` (or `los commit inspect [path ...]`), then read the diff of the files you will commit, including new ones. If `ready` is false, explain `blocked` and stop. Never finish, abort or resolve someone's merge or rebase to get there.

## 2. Choose the files

- If this conversation changed files, take those. List the others as left out. Another session may be working in the same folder.
- If it changed none, take every change, unless another session is clearly editing them now.
- Leave out each file in `warnings` with a secret, conflict marker, nested repository or unexpected size, and name it without showing the value. `not_scanned` needs your own look. A real secret stays out even with `tudo`.
- `partial` means the person staged only part of the file. Keep it out unless they include it, since step 4 commits the whole file.
- Leave `los_state` files out unless the project already tracks them.

## 3. Plan by subject

Group files that explain one change together: code with its test, documentation and lockfile. Separate a fix from a feature and unrelated areas. Folder names are only a clue. Prefer fewer commits when a split would leave a broken intermediate version.

Follow the project's commit rules, then the style and language of `recent_subjects`. Without a pattern use `type: subject`, up to 72 characters. Say why in the body when the diff does not show it. Add trailers only when the project or host requires them. State only checks you actually ran.

Never raise the version to describe a commit. Notes go under the unreleased heading of the changelog. If the diff changes the number outside `release/X.Y.Z`, leave those lines out and say so. See [Version](delivery.md).

## 4. Commit

For each group, in dependency order:

```
git add -- <new files>
git commit --only -m "<subject>" -- <every file in the group>
git show --stat --format="%h %s" HEAD
```

For a rename include both paths. `--only` preserves what someone else staged. Compare the result with the plan before the next group. Never use `git add -A`, `--no-verify`, `reset --hard`, `clean` or stash. If a hook fails, nothing was committed: fix what this change caused and try again. Otherwise report the hook's error and stop.

Committing the same content keeps the LendárioOS proof valid. If a hook rewrites files, run the checks again.

## 5. Push (only when requested)

Skip this step unless the person explicitly asked to push (for example `commit e push`).

1. Run `git fetch`, then read `behind` from a new `los ship commit-inspect`. If the remote moved ahead, keep the local commits and report. Do not pull, merge or rebase on your own.
2. Read `push.workflows_on_push` and `push.deploy_files`. If pushing this branch deploys to production, stop here and ask for that specific go-ahead. Tests alone are not a deployment. Empty lists prove nothing: hosting may be linked only at the provider. On GitHub, also check `gh api 'repos/{owner}/{repo}/deployments?per_page=5'` for production deployments from this branch.
3. Run `git push`. For a new branch use `git push -u <remote> <branch>`. With several remotes and no upstream, ask which one. On rejection or a protected branch, report it and never force.
4. Confirm that the remote branch points to the local commit.

## 6. Report

List each commit with its hash, subject and file count. State whether it stayed local or where it was pushed (or why push stopped), and which files stayed out. For a PR, release or deployment continue in [los-ship](../SKILL.md).
