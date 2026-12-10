# /<caller>:finish: Run

This continues the flow you were following: `<caller>`, the arguments, and `$DEV_FLOWS_BASE` mean what they did there.

**Mode:** you were dispatched with a mode (`default` or `cleanup`); which steps apply and where they route below depend on it.

## 1. Sync

**In `cleanup` mode, skip this step:** there's nothing to sync.

**With `<readyRun>`** from the *Pre-flight* section of [the flow file](../flow.md): run the ready flow (read `$DEV_FLOWS_BASE/flows/claude/ready/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `loop` in place of the sync below: follow it through rather than redoing its steps. It does what the sync would (commits, catches up to the base, pushes, and refreshes the pull request and its issue), and before that the branch's cleanup and checks, then fixes CI with high confidence until it's green. For `stack`, it readies only `<branch>`: 1d already checked the branches below. When it ends on anything but a green pass (a stop, a question it handed back, a timeout, the pass cap, no progress), stop and pass its report on: nothing has merged. A green pass goes on to the merge, which waits on the same commit again and finds it settled. Keep its report's summary (what it fixed and pushed, its passes) for finish's.

Otherwise, skip this step when the pre-flight already ran sync, and else, by `<syncMode>` from the *Pre-flight* section of [the flow file](../flow.md):

- **`full`:** run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with no arguments: follow it through rather than redoing its steps. The tree is clean, so it commits nothing, but it catches the branch up to its base, pushes what's unpushed, and refreshes the pull request body and its issue.
- **`remote`:** nothing in finish pushes, so first `git fetch origin <branch>`: when `git rev-parse HEAD` isn't `git rev-parse origin/<branch>`, stop, `<branch> has commits that aren't pushed, and finish.sync is remote, so finish won't push them. Run /<caller>:sync, then re-run /<caller>:finish.` Then run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `remote`: it refreshes the pull request body and its issue, and never commits, catches up, or pushes. A branch that's behind its base or conflicting stops at the merge state below.

When it stops (a conflict it needs you for), stop too and pass its message on; nothing has merged.

## 2. Merge

**In `cleanup` mode, skip this step:** nothing lands.

The entries, `<base>`, `<branch>`, `<N>`, the chain, the scope, and the method are from the *Pre-flight* section of [the flow file](../flow.md).

### Mark ready

When pull request <N> is a draft, the `prReady` op. For `stack`, the same for every other draft in the chain: a draft can't merge, so one left below would stop the chain partway.

### The repo's `beforeCi` hooks

`node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run finish.beforeCi --flow finish --mode default --branch <branch> --pr <N> --prs '<numbers>'`. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. These are for a commit that must land with the merge (a changelog entry): a hook may commit and push it, so CI below runs on it, and the repo's CI can check only what it adds. After them, `git status --porcelain` must print nothing (a hook that left changes uncommitted: stop, as gate 2 of 1b does). They run again after each catch-up below, on the new head, so a hook that already committed what it adds should find nothing left to do.

### Wait for CI

`git fetch origin <branch>`. `<sha>` is `git rev-parse HEAD`; when it isn't `git rev-parse origin/<branch>`, stop: `<branch> has commits that aren't pushed. Run /<caller>:sync, then re-run /<caller>:finish.` What merges is the pushed head, so that's what CI must pass on.

### Recorded evaluation

`node "$DEV_FLOWS_BASE/src/commands/evaluate.ts" gate --base origin/<the pull request's base>` reads `finish.requireEvaluation` and the branch's recorded verdict, and prints `gate`, its `reason`, `rerun` (on a `stop` a fresh evaluation can settle), and the `record` (its `verdict`, `summary`, and `sha`):

- `off`: the repo doesn't gate on it. Go on.
- `pass`: go on. When `carried` is true, the verdict was on an earlier commit whose files changed the same way (the branch only took in its base), and now names `<sha>`: say so in the report.
- `ask`: show the `summary` lines and ask `The evaluation of <short sha> flagged these. Merge anyway?`; merge only on an explicit yes, and note it in the report. Anything else stops. After a catch-up, when the record is the one the user already said yes to in this run (carried to the new head), don't ask again.
- `stop` with `rerun` true: no verdict is recorded, or it's on another commit, so evaluate it now. Say why (its `reason`), then run the evaluate flow (read `$DEV_FLOWS_BASE/flows/claude/evaluate/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `record`: follow it through rather than redoing its steps. It reviews the pushed head (only what moved, with `evaluate.scope: delta`), records the verdict, and shows its report. Then run `gate` again, once, and act on what it prints by these same rules, except that a second `stop` with `rerun` stops: `The evaluation of <short sha> wasn't recorded: <its Not recorded reason, else the gate's reason>. Fix that, then re-run /<caller>:finish.` Nothing has merged.
- `stop` otherwise (a `stop` verdict): stop with its `reason` and the `summary` lines, `Address the evaluation's findings, then re-run /<caller>:evaluate and /<caller>:finish.` Nothing has merged.

Merge waits only on the checks the base requires: the `checks` op given `<base>` (the pull request's base branch) says which, and `--required-only` waits on just those (all of them when the op can't say). With `<requireAllChecks>` true, leave `--required-only` off every `ci wait` and `ci record` below: it waits on every check. Checks matching `<ignoreChecks>` aren't waited on either: pass `--ignore-check '<pattern>'` for each, on every `ci wait` and `ci record` below. The host still refuses a merge a required check blocks, so the merge state below stays the authority.

Run `node "$DEV_FLOWS_BASE/src/commands/ready.ts" ci start --sha <sha>`, then wait for the checks: with a `script` variant of the `checks` op that runs here,

```bash
node "$DEV_FLOWS_BASE/src/commands/ready.ts" ci wait --sha <sha> --timeout <ciTimeout × 60> --required-only [--ignore-check '<pattern>']... --command '<the checks op's script variant, with <sha> and <base> filled in>'
```

It polls every 30 seconds, prints `[ready-ci]` progress to stderr and the final report to stdout. Relay its progress in one line at least once a minute. When the host limits how long one command runs, add `--max-wait <a bit under that limit>` and run it again until it settles; the deadline stays the one `ci start` set. Without a `script` variant, every 30 seconds run the `checks` op for `<sha>` and `<base>`, write its JSON to a file, and run `node "$DEV_FLOWS_BASE/src/commands/ready.ts" ci record --sha <sha> --file <file> --timeout <ciTimeout × 60> --required-only` (with the `--ignore-check` flags), until it says `settled` or `timedOut`. Both read `ready.settleGrace`, `ready.requireChecks`, and `ready.requiredChecks` from the config themselves.

The report's `noChecks` means nothing it waits on runs on the commit (no CI, or every check reported is optional or ignored): go on. Keep `optional` and `ignored` for the report. `timedOut`: stop with the pull request open, listing `pending`; with `awaitingChecks` true, say instead `No check it waits on reported on <short sha> within <ciTimeout> minutes, and ready.requireChecks needs one to.` Settled with `failures` (failed or cancelled checks): with `<requireAllChecks>` true, stop, `<names> failed or were cancelled, and finish.requireAllChecks needs every check to pass. Fix them with /<caller>:ready, then re-run /<caller>:finish.` Otherwise go on to the merge state below, which says whether the host needs them; keep their names for the report.

### Review threads

**Skip when `<unresolvedThreads>` is `allow` and `<blockingReviewers>` is empty.** Otherwise the `reviewThreads` op for <N> (for `stack`, for every pull request in the chain). A thread is an automated reviewer's when its first comment's author is a bot, or is a reviewer the repo's agent instructions name as automated. With `bots`, any unresolved automated reviewer's thread stops the merge; with `all`, any unresolved thread does; whatever it is, so does any unresolved thread whose first comment's author is in `<blockingReviewers>` (case aside, with or without a `[bot]` suffix: `github-advanced-security` is CodeQL's). Stop with each one's `path:line` and author: `#<number> has unresolved review threads, and <finish.unresolvedThreads is <value>, or finish.blockingReviewers names their author>: <threads>. Address them (/<caller>:ready fixes an automated reviewer's mechanical ones), then re-run /<caller>:finish.` People's threads under `bots`, and others' threads when only `<blockingReviewers>` applies, don't stop it: list them in the report. An op that fails is a stop too: unread threads aren't no threads.

### Merge state

The `prMergeState` op for <N>:

- `ready`: merge. Failed checks that it lets through are ones the base doesn't require: list them in the report.
- `pending`: wait 3 seconds and ask again, up to 3 times; still pending, stop.
- `blocked`: stop with its reasons. Failed checks: `Fix them with /<caller>:ready, then re-run /<caller>:finish.` A review or approval: the people who own it.
- `behind` or `conflicting`: the base moved under the branch (often while CI ran). Catch up below when it can; otherwise stop, `Run /<caller>:sync to catch <branch> up to its base, then re-run /<caller>:finish.` With `<syncMode>` `remote` this is the usual way a branch whose base moved stops: finish leaves the catch-up to sync, so a fresh CI run (and any review) covers it before it lands.

A stop here leaves the pull request open and unmerged. Push nothing from here to the merge but a catch-up, and every catch-up goes back to the CI wait on its new head.

### Catch up

For `behind` or `conflicting`, finish catches the branch up itself, within this run, when all of these hold; otherwise it stops as above, naming the one that didn't:

- `<syncMode>` is `full`: `remote` pushes nothing, by design.
- The scope is `branch`. A `stack` stops: catching it up restacks and pushes every branch in the chain, and this run waited on CI for only the top one, so the ones below would land on checks nobody waited on (1d read them before they moved). Say `Run /<caller>:sync to restack the chain onto <base>, then re-run /<caller>:finish stack.`
- Fewer than `<catchUps>` catch-ups have run in this run. At the cap, stop: `<base> kept moving: <branch> fell behind it again after <catchUps> catch-up(s) (onto <their short base commits>). Re-run /<caller>:finish, or raise finish.catchUps.`

To catch up: `git fetch origin <the pull request's base>` and keep `git rev-parse --short origin/<that base>` as this round's base commit. Say `<branch> is <state> <base> (now at <base commit>). Catching up, <round> of <catchUps>...`. Then, with `<readyRun>`, run the ready flow (read `$DEV_FLOWS_BASE/flows/claude/ready/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `loop` again, as the sync step did; otherwise run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with no arguments: follow it through rather than redoing its steps. Either one rebases (or merges) the base in and pushes.

- It stops, hands back a question, or (ready) ends on anything but a green pass: stop and pass its message on; nothing has merged.
- It resolved a conflict while catching up (its report names the files): stop once it has pushed, `<branch> caught up to <base> at <base commit>, but only by resolving conflicts in <files>. Look over the resolution (CI is running on <short head>), then re-run /<caller>:finish.` Invoking finish authorizes landing the branch as it was; a resolution an agent wrote is new code nobody has seen, so it doesn't land in the same breath. A `conflicting` state usually ends here; it goes on only when the base applied cleanly after all.
- Otherwise go back to **The repo's `beforeCi` hooks** above and run everything from there again on the new head: the hooks, the unpushed check and its new `<sha>`, the recorded evaluation (with `evaluate.scope: delta` a verdict carries to a head that only took in its base), a fresh `ci start` and CI wait, the review threads, and this merge state. Keep each round (its base commit, and the head it pushed) for the report.

### Merge one branch

For `branch`: the `prMerge` op with <N>, the method, and `<sha>`. When the host refuses because the branch is out of date with its base (the base moved after the merge state was read), treat it as `behind` and catch up as above. When it refuses otherwise (a moved head, a rule, a method the repository doesn't allow), stop and show its reason as given; for a method it doesn't allow, name the ones to pass instead when it says. Never retry with a bypass.

Then the `prMetadata` op for <N>: its state must be merged. If it isn't, stop: nothing after this runs for an unmerged pull request.

### Merge the chain

For `stack`, instead: the stacking entry's `mergeStack` op. It can take minutes; run it in the foreground. Then the `branchPr` op for every branch in the chain. All merged: go on. Otherwise stop and say plainly that **part of the chain is merged**: list which pull requests merged and which didn't, with the op's output. The usual next step is `/<caller>:sync` to restack what's left, fix the blocked one, and re-run `/<caller>:finish`. When it says local branches differ from their remotes, it refused rather than land unpushed work: `/<caller>:sync`, then re-run.

### Merge commit

Once the host said merged: the source-control entry's `mergeCommit` op for <N> (for `stack`, the top of the chain) is `<landed>`; while it's null, ask again every 5 seconds, up to 3 times, then go on without it and say in the report that the merge commit couldn't be read. The repo's `after` hooks get it as `--merge-commit`.

### Close out

Run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `remote` (and `--leave-issue` when `<issueOnMerge>` is `tracker` or `leave`: the tracker moves the issue itself, or nothing does, so sync leaves it as it is). With the pull request merged, it moves the issue to done and resolves the errors the pull request fixed, as far as each integration's `level` allows. A failure here goes in the report; the merge stands.

### Watch the deployment

**Only when `<watchDeploy>` is true.** With no deployments entry, say so in the report (`finish.watchDeploy is on, but no deployments integration is configured: run /<caller>:configure deployments`) and skip this. Otherwise it watches `<landed>`, the merge commit read above; without one, skip this.

For each deployments entry, its `deployment` op with `<landed>` as `<sha>`, every 30 seconds for the first 5 minutes and every 60 seconds after, until it's `success` or `failed` or `<deployTimeout>` minutes have gone by. Relay its state and steps in one line at least once a minute. `none` for 5 minutes: that entry deployed nothing for this commit (it may not deploy this branch); say so and stop watching it. Past `<deployTimeout>` minutes: report it still `pending`, with its `url` (`finish.deployTimeout` waits longer).

Read its `steps` by state: `failed` ones are what went wrong; `skipped` ones aren't failures (a deploy skips the parts the commit didn't need, a migration step when nothing changed the schema), so list them apart and never lead with them; `pending` ones at the end are what the timeout cut off.

A failed deployment doesn't undo the merge, and nothing here fixes it: never redeploy, roll back, re-run its workflow, or revert. Lead the report with it, its `url`, and its failed steps. With `<deployLogLines>`, for each failed step with a `log`, the source-control entry's `checkLog` op with that `<log>`, keeping only its last `<deployLogLines>` lines: they go under the step in the report, since a later step can fail after an earlier one already put the new code live, and only the log says how far it got.

## 3. Clean up

Runs once the host said merged, and in `cleanup` mode, where it's all that runs. A stop before the merge skips it: nothing here runs for work that hasn't landed. The entries, `<base>`, `<branch>`, `<N>`, `above`, and `<landed>` are from the steps before (in `cleanup` mode, `<N>` is the merged or closed pull request, if any, and `<landed>` its merge commit when it merged). Each part is independent: one that fails goes in the report, and the rest still run.

### The issue, in `cleanup` mode

The merge step closed out a pull request this run merged. In `cleanup` mode:

- **A pull request that merged before this run** (a finish that stopped after the merge, or a merge by hand): its close-out may never have run, so run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `remote` (and `--leave-issue` when `<issueOnMerge>` is `tracker` or `leave`), as the merge step's close-out does. The merge is the evidence the work is done.
- **Otherwise** (no pull request, or a closed one): leave the issue as it is. Read it only: `node "$DEV_FLOWS_BASE/src/commands/sync.ts" issue` prints the issue a sync recorded for the branch, else take the leftmost ref in the branch name an issue-tracker entry's `issueRef` op matches; load it with that entry's `getIssue` op for its state. Nothing merged, so nothing says whether its work is finished (a task that needed only reading and tracker comments may be; one that moves to another branch isn't), and finish never cancels an issue: that's `/<caller>:cancel`, for abandoned work. Moving it is the person's call; the report says its state.

### Delete the remote branch

After a merge, or in `cleanup` mode when `git ls-remote --heads origin <branch>` listed it (the pre-flight found nothing on it that isn't in the base or what merged, so deleting it loses nothing). Keep it when branches are stacked on it, since their pull requests target it until they're restacked; say so in the report. After a merge, that's `above` more than 0. In `cleanup` mode, read it now: with a stacking entry, its `downstack` op's `above`, and the source-control entry's `childPrs` op for `<branch>`; any branch above, any child, or an op that fails keeps it (a list that wasn't read isn't an empty one). Otherwise `git push origin --delete <branch>`; one that says the remote ref doesn't exist was already deleted (the host may do it on merge), which counts as done. Never `git branch -D`, never switch branches, and never remove this worktree: the local branch stays for the user to clean up.

### Stop the dev server

The work is done, so the dev server `/<caller>:server` started for it isn't needed. `node "$DEV_FLOWS_BASE/src/commands/server.ts" stop`. It stops only one `/<caller>:server` started in this worktree (and any it started for worktrees that are gone, as `reaped`), never one the person started by hand, and stopping none is fine; with the repo's own server manager (`server.up`), it runs the manager's `server.down` for this worktree instead. It runs the repo's `server.stopped` hooks itself. Keep what it prints for the report, with any hook in its `hooks.failures`.

### The repo's teardown

`node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run teardown --flow finish --mode <mode> --branch <branch> --pr <N> [--merged --merge-commit <landed>]`: `--merged` when <N> merged, in this run or before it; leave out `--pr` with no pull request, and `--merge-commit` with no `<landed>`. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. These are the repo's `hooks.teardown` hooks, the same cancel runs: a database branch, services, a marker the workspace app reads. They run after the dev server stops, so they don't pull a database out from under it. A failure is reported; the merge, if any, stands.

When no `hooks.teardown` hook ran, `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get hooks.teardown cancel.after --optional`: with `hooks.teardown` unset and `cancel.after` hooks set, the repo's teardown lives where only cancel runs it. Say so in the report: `This repo's teardown is in cancel.after (<their names>), which finish doesn't run. Move what's the same for a merge and an abandoned branch to hooks.teardown (/<caller>:configure hooks), then re-run /<caller>:finish cleanup.` Never run cancel's hooks from finish.

## 4. Report

Lead with anything that needs the user's attention: a stop and its reason, a chain that merged partway, failed checks the host let through, a failed close-out, a failed deployment with its failed steps and their log tails, a failed teardown hook, teardown that lives only in `cancel.after`.

**In `cleanup` mode,** say first that there was nothing to land, and then only these lines:

- **Cleanup only:** why (no pull request, or pull request <N> merged or closed before this run; no commits beyond `<base>`; a clean tree), and that the sync, ready, CI wait, and merge were skipped, with nothing pushed and no pull request opened.
- **Issue:** for a pull request that merged before, the close-out's result, as **Close-out** below. Otherwise the issue left as it is, as a link with its state (`<ID> is <state>; finish leaves it, since nothing merged: mark it done by hand if its work is finished`), or none found.
- **Remote branch**, **Dev server**, **Teardown**, and **Local**, as below.

Otherwise:

- **Merged:** the pull request's number and URL; for a chain, every pull request bottom first, the current branch marked.
- **Scope:** `branch` or `stack`, and how it was decided (an argument, the user's answer, or nothing below this branch). Branches still open above this one, and that `/<caller>:sync` on each restacks them.
- **Method:** the method and why; for a chain, `set by the stacking tool or the host`, and a method argument that wasn't used.
- **CI:** the commit it passed on (short sha), how long it waited (across every round), the checks it didn't wait on (not required by the base, or ignored by `ready.ignoreChecks`; with `finish.requireAllChecks`, only the ignored ones), and any failed checks the host didn't require.
- **Ready:** ran `/<caller>:ready loop` (what it fixed and pushed, and its passes), or didn't, and why: it already ran on this branch (its mode and commit), `no-ready`, `finish.runReady`, or `finish.sync` remote.
- **Sync:** `full` (caught up and pushed, or nothing to do), `remote` (only the pull request and issue refreshed, from `finish.sync`), or done by ready.
- **Catch-ups:** how many times finish caught the branch up to a base that moved while it waited on CI, each with the base commit it caught up to and the head it pushed (short shas); leave the line out when it caught up none. When it stopped instead (`finish.sync` remote, a stack, the `finish.catchUps` cap, or a resolved conflict), say which.
- **Hooks:** what the `beforeCi` hooks committed and pushed, if anything, in each round.
- **Evaluation:** with `finish.requireEvaluation`, the verdict it merged on and its commit, whether it carried over from an earlier commit (a catch-up's) or finish ran evaluate for it, and a flag the user accepted.
- **Close-out:** the issue and its state (or left to the tracker, or as it was, with `finish.issueOnMerge` `tracker` or `leave`), errors resolved, and any to resolve by hand, from the remote sync.
- **Review threads:** with `finish.unresolvedThreads` or `finish.blockingReviewers` set, the unresolved threads it checked, and the ones still open that didn't block.
- **Remote branch:** deleted, already gone, or kept (and why).
- **Dev server:** the dev server `/<caller>:server` had started here, stopped (its `pid` and `command`), with any `reaped` ones; leave the line out when it stopped none.
- **Teardown:** each `hooks.teardown` hook and how it went (ran, skipped and why, failed); none configured, and where the repo's teardown lives instead when it's in `cancel.after`.
- **Deployment:** with `finish.watchDeploy`, each entry's result for `<landed>` (short sha): `success`, `failed`, still `pending`, or nothing deployed, with its `url` and how long it took; its failed steps (each with its log tail, with `finish.deployLogLines`), then, apart, the steps it skipped, and the ones still pending when the watch timed out.
- **Local:** still on `<branch>`; deleting it and its worktree is the user's call.
