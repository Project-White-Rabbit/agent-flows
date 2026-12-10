# /<caller>-cancel: Run

This continues the flow you were following: `<caller>`, the arguments, and `$DEV_FLOWS_BASE` mean what they did there.

**Mode:** you were dispatched with a mode (`default` or `force`); which steps apply and where they route below depend on it.

**Run only when mode is `default` or `force`.**

## 1. Survey and gates

Reads only, apart from one `git fetch`, the issue search's files in the worktree's git dir, and the repo's `cancel.before` hooks. A gate that fails stops the command with nothing written.

### Survey

1. **Base branch:** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get repo.baseBranch` prints `{"values": {"repo.baseBranch": "<base>"}}`. If it exits with status 2 and prints `"configured": false`, stop this command here. Relay its `message`: the repo isn't set up for these commands yet, its config is invalid (`issues`), or it doesn't set what this command needs (`missing`: config paths, or capabilities with no integration). Tell the user to run `/<caller>-configure` (naming the missing sections or capabilities, if any) and then re-run this command. Don't guess the values instead. Then `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get repo.protectedBranches --optional`: `<protected>`, the branches no flow works on directly (`null` for none).
2. **Integrations:** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations sourceControl stacking issueTracker --optional`. Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them.
   - **Source control:** the entry whose repository (from its `values`) is this checkout's `origin` in `git remote -v`, if any. At `level` `read`, its pull request is only read: say it can't be closed here, and leave it.
   - **Stacking:** the first entry, if any.
   - **Issue tracker:** every entry is searched; only an issue in an entry at `level` `track` is changed.
3. **Branch:** `git branch --show-current` is `<branch>`.
4. **Pull request:** the source-control entry's `branchPr` op for `<branch>`: `<N>`, its URL, title, and state, or none.
5. **Remote branch:** `git ls-remote --heads origin <branch>`. Empty output means there's none; a failure stops the command.
6. **What's left behind:** `git status --porcelain` (changes left in the working tree), and, when the remote branch exists, `git fetch origin <branch>` then `git rev-list --count <branch>..origin/<branch>`: `<remoteAhead>`, commits on the remote that the local branch doesn't have, which deleting it throws away.
7. **Stacked branches:** with a stacking entry, its `downstack` op: `above` is how many branches sit on this one. And when the remote branch exists, the source-control entry's `childPrs` op for `<branch>`: `<children>`, the open pull requests based on it, however they were stacked (by a stacking tool or by hand). When it fails, stop: `Couldn't list the pull requests based on <branch>, so it isn't safe to close: <the error>.` A list that wasn't read isn't an empty one.
8. **The issue**, stopping at the first that loads with its entry's `getIssue` op (a ref is a string an issue-tracker entry's `issueRef` op matches):
   1. The issue a sync recorded for this branch: `node "$DEV_FLOWS_BASE/src/commands/sync.ts" issue` prints `{"branch", "issue"}`.
   2. A ref in the branch name: the leftmost one only. When it doesn't load, don't try the others: cancelling the wrong issue is far worse than missing the right one.
   3. The pull request body's `> Issue:` line (or a `> ` line named for the tracker).

   The first that loads is `<issue>`, named by the branch. Its attached pull requests other than this branch's, open, merged, or closed, are `<otherPrs>`: any one means other work has used the issue.

   **When none of those finds one:** look for it, and keep what turns up as `<candidates>`, never `<issue>`: nothing the branch names ties it to this work, so it's never changed without the person's answer, in `force` mode too.
   1. Each entry's `findIssue` op with `<branch>`: open issues whose description has a `> Branch:` line for this branch. They come first, marked `anchored`.
   2. Each entry's `searchIssues` op with the pull request's title (else the branch name in words), then with each of up to three commit subjects (`git log --format=%s <base>..<branch>`): open issues that plausibly describe this branch's work, best first.
   3. The ranking create-tickets matches by, over every recent issue rather than the search's few. In `<dir>`, `git rev-parse --absolute-git-dir` plus `/agent-flows/cancel` (create it), write `match.json` as `{"items": [{"key": "branch", "title": "<the pull request's title, else the branch name in words>", "description": "<the commit subjects, one per line>"}]}`, and `issues.json` as `{"<entry>": {"link": <true at level link>, "issues": [<its recentIssues op's issues>], "hits": {"branch": [<the ids 2 found in it, best first>]}}}`, under each entry's `instance` (else its `integration`); when `recentIssues` is `unsupported` or fails, put the issues 2 returned in `issues`. Then `node "$DEV_FLOWS_BASE/src/commands/tickets.ts" match --plan <dir>/match.json --issues <dir>/issues.json`: its `CANDIDATE` lines (and a `MATCH` line) rank issues by the words they share with the work and by the search. Take the open ones (not marked `closed`) that plausibly describe this branch's work, after the anchored ones and beside 2's, judged against the pull request and the commits. It writes only the plan file.

   Keep up to three in all, each with its id, title, URL, state, assignee, attached pull requests, and a one-sentence summary of its description.

### Gates

In order. 1 to 3 refuse; 4 to 6 drop what has nothing to act on and carry on, so the teardown always runs.

1. **The base branch:** `<branch>` is `<base>` or one of `<protected>`, or HEAD is detached: stop, `Refusing to close <branch, or a detached HEAD>.`
2. **Stacked branches:** `above` is more than 0, or `<children>` isn't empty: stop, `Refusing to close <branch>: <the larger of the two counts> branch(es) are stacked on it (<the children's URLs>). Closing it would leave their pull requests pointing at a deleted branch. Close or restack those first.`
3. **A merged pull request:** stop, `Pull request <N> merged. cancel is for abandoning work, not finishing it; /<caller>-finish cleans up after a merge (it closes out the issue and runs the teardown).`
4. **Already closed:** a closed pull request isn't closed again. An issue whose state is already done (completed, in any of the tracker's done states) or canceled isn't changed: moving a done one to canceled would undo finished work, and cancel never does. Read the state from `getIssue`, never from the branch's history. Note each for the report.
5. **Other work on the issue:** `<otherPrs>` isn't empty (a merged one counts: the issue may hold work that shipped): leave `<issue>` open, and say so.
6. **Nothing to close:** no open pull request to close, no remote branch, no issue to change, and no `<candidates>`: say `Nothing to close: no open pull request, no remote branch, and no issue to cancel. Running the teardown only.` and carry on. The dev server stop and the repo's teardown still run: a worktree with nothing to close can still hold a dev server, a database branch, or a marker.

A close whose only action is deleting an orphaned remote branch is still a close.

### The repo's `before` hooks

`node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run cancel.before --flow cancel --mode <mode> --branch <branch> --pr <N>` (leave `--pr` out with no pull request). It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop.

## 2. Summary and the searched issue

Show what will run, then go on without asking, except about a searched issue.

**Actions**, only those the gates left:

- `Close pull request #<N> ("<title>")`
- `Delete remote branch origin/<branch>`
- `Cancel issue <ID> ("<title>")`
- `Stop the dev server /<caller>-server started here`, when one runs
- `Run the repo's teardown: <the hooks.teardown and cancel.after hooks' names>`

**Warnings**, below them, the first one first:

- `<remoteAhead>` above 0: `origin/<branch> has <remoteAhead> commit(s) the local branch doesn't. Deleting it throws them away.`
- `<issue> is attached to other pull requests (<URLs>), so it stays open. Cancel it by hand if all of that work is abandoned too.`
- No issue found and no `<candidates>`: `The branch names no issue, and none matched it. Cancel one by hand if there is one.`
- Uncommitted changes: `<n> uncommitted change(s) stay in the working tree.`

### The searched issue

Only with `<candidates>`. Invoking cancel doesn't authorize changing an issue the branch never named (one whose `> Branch:` line names it included: that line can be stale or copied), so the person picks it.

**In `force` mode,** nobody can answer: change none, and list each as `Possible issue, left open: [<ID>: <title>](<URL>)`.

**Otherwise,** show each as a short block: `[<ID>: <title>](<URL>)`, its state and assignee, the one-sentence summary, `Its description names this branch.` when it's `anchored`, and `Also attached to <URLs>.` when other pull requests are. Then ask both at once with `AskQuestion` (or in plain text with lettered options if it is not available) :

- `The branch names no issue. Is one of these its issue?`: one option per candidate (`<ID>`, with its title and summary), and `None of these`.
- `What should happen to it?`: `Cancel it` (the work is abandoned) or `Mark it done` (the work was finished elsewhere).

`None of these` changes no issue. A picked issue in an entry at `link` can't be changed here: say so.

## 3. Writes

Each is independent: one that fails (someone closed the pull request in the meantime) is noted and the rest still run.

1. **Close the pull request:** the source-control entry's `prClose` op with `<N>`. It deletes no branch, local or remote.
2. **Delete the remote branch:** `git push origin --delete <branch>`. One that says the remote ref doesn't exist was already gone, which counts as done. The local branch and its unpushed commits stay.
3. **The issue:** for `<issue>` (when the gates left it) its entry's `updateIssue` op with only `<state>` `canceled`; for the issue the person picked, `canceled` or `done` as they said. Leave the title, description, and fields out. Only in an entry at `track`.

4. **Stop the dev server:** `node "$DEV_FLOWS_BASE/src/commands/server.ts" stop`. It stops only a dev server `/<caller>-server` started in this worktree (and any it started for worktrees that are gone, as `reaped`), never one the person started by hand, and stopping none is fine; with the repo's own server manager (`server.up`), it runs the manager's `server.down` for this worktree instead. It runs the repo's `server.stopped` hooks itself. Keep what it prints for the report, with any hook in its `hooks.failures`.
5. **The repo's teardown:** `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run teardown --flow cancel --mode <mode> --branch <branch> --pr <N>` (leave `--pr` out with no pull request). It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. These are the `hooks.teardown` hooks finish runs too (a database branch, services, a marker the workspace app reads), after the dev server stops so they don't pull a database out from under it. A failure is reported, and the rest still run. The `cancel.after` hooks follow at the end, as the hooks rule says.

Never delete the local branch, switch branches, or touch the working tree: that's the person's, or their workspace app's teardown.

## 4. Report

The repo's `cancel.after` hooks run just before this, as the hooks rule above says, after the shared `hooks.teardown` ones the writes ran: between them, that's where its own teardown happens (a database branch, dev servers, a closed marker).

Lead with anything that needs attention: a failed write, a failed teardown hook, commits on the remote branch that were thrown away (`Discarded <remoteAhead> remote-only commit(s) on origin/<branch>.`). Then one line per action, with its outcome:

- **Pull request:** closed, already closed, none (skipped), or failed (and why).
- **Remote branch:** deleted, already gone, none, or failed.
- **Issue:** canceled or marked done (as a link), already done or canceled (left as it is), left open (other pull requests attached, or a tracker at `link`), no issue changed (with the candidates' links when the person picked none, or `force` mode skipped the question), or none found.
- **Dev server:** the dev server `/<caller>-server` had started here, stopped (its `pid` and `command`), with any `reaped` ones; leave the line out when it stopped none.
- **Teardown:** each `hooks.teardown` and `cancel.after` hook and how it went; none configured, when neither has any.
- **Local:** `<branch>` and its working tree are still here; deleting them is the person's call.
