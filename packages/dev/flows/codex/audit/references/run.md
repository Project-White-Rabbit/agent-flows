# $<caller>:audit: Run

This continues the flow you were following: `<caller>`, the arguments, and `$DEV_FLOWS_BASE` mean what they did there.

**Mode:** you were dispatched with a mode (`default` or `loop`); which steps apply and where they route below depend on it.

**Run only when mode is `default` or `loop`.**

## 1. Scope

Nothing is edited in this step.

1. **Branch:** `git branch --show-current` is `<branch>`. Empty (HEAD is detached): stop, and ask the person to check out a branch.
2. **Config:** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get repo.baseBranch` prints `{"values": {"repo.baseBranch": "<base>"}}`. If it exits with status 2 and prints `"configured": false`, stop this command here. Relay its `message`: the repo isn't set up for these commands yet, its config is invalid (`issues`), or it doesn't set what this command needs (`missing`: config paths, or capabilities with no integration). Tell the user to run `$<caller>:configure` (naming the missing sections or capabilities, if any) and then re-run this command. Don't guess the values instead. Then `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get audit.maxPasses evaluate.instructions --optional`: `<maxPasses>` (rounded down; `null` reads as 6), and the files with the repo's review rubric, whose text is `<rubric>` (`null`: none; name a missing file in the report and go on).
3. **Integrations:** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations sourceControl stacking --optional`. Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them. Keep the source-control entry whose repository (from its `values`) is one of this checkout's remotes in `git remote -v`, and the first stacking entry; either may be missing.
4. **Pull request:** with a source-control entry, its `currentPr` op: `<pr>` is the open pull request it finds, or none. Its title and body say what the work is meant to do.
5. **What to audit,** from the arguments after the mode:
   - **Nothing:** the whole branch. `<reviewing>` is `change`.
   - **A bare number or a pull request's URL:** audit it only when it's `<pr>`, the open pull request of the branch checked out here; the scope is then the whole branch, as for nothing, so it covers work not pushed yet too. Otherwise **stop, having changed nothing**, since its fixes would land on the wrong branch:
     - No source-control entry, or a URL that belongs to another repository: say so, and that it has to be audited from a checkout of its repository with `$<caller>:configure sourceControl` done.
     - Its state from the `prMetadata` op is merged or closed: say so, and offer to audit its files as they are now, by name.
     - Else: `PR #<N> is on <its head branch>, and this checkout is on <branch>.` When `git worktree list` shows a worktree on that branch, say to run audit there, with its path; else to check the branch out first. Add that `$<caller>:evaluate <N>` reviews it from here without editing.
   - **Anything else** is a description. Resolve it to files in this checkout (`git ls-files`, a search for the names and words in it, the packages' manifests, the branch's own diff). When it's about the branch's work ("what I just changed", "the auth part of this branch"), keep the changed files it means and `<reviewing>` is `change`; when it names code, `<reviewing>` is `code`, and problems that were there before the branch count too. Take the narrowest reading that fits and say what you took. Ask one question only when two readings would have you edit different code, or when it's too broad to read properly in a pass (a whole monorepo).
6. **Is the branch current?** With `<reviewing>` `change`, `node "$DEV_FLOWS_BASE/src/commands/sync.ts" upstream`. When its `missing` isn't empty, stop: the branch was pushed to from somewhere else, and auditing this checkout would review stale code. Tell the person to bring those commits in first (`git pull`). When it fails, go on and say so in the report.
7. **Parent:** With a stacking entry, its `parent` op. When that succeeds and names a branch other than `<base>`, check it hasn't already merged: the source-control entry's `branchPr` op for it (with no source-control entry, skip the check). Merged means it landed, so `<parent>` is the base that pull request merged into, and `<landed>` is the old parent: `$<caller>:sync` moves the branch off it (until then, the branch still holds the landed parent's commits, so compare its own work against `<landed>`, not `<parent>`). Otherwise `<parent>` is the branch the op named. When there's no stacking entry, or its `parent` op fails (the branch isn't tracked): the pull request's base branch when there's a pull request, else `<base>`.
8. **Files:** `node "$DEV_FLOWS_BASE/src/commands/ready.ts" plan --base <landed, else parent>`, with `--files <a file in <dir>, below, listing them one per line>` when the scope isn't the whole branch. Keep `mergeBase` as `<mergeBase>` for the whole run, and use `changed` (every file the branch changes: committed, uncommitted, and untracked), `packages`, `instructions`, `commands` (the config's `ready` section, filled in), `migrations` (the policy for database migrations, and the config's command that generates one), and `logDir`. When it fails, relay its message and stop. With the whole branch as the scope and `changed` empty, stop: `Nothing to audit: <branch> has no changes against <parent>. Name the files or feature to audit.`
9. **Remember where the person's work stood:** `node "$DEV_FLOWS_BASE/src/commands/audit.ts" start`. It must come before any edit, and only once a run.

Keep your files in `<dir>`, `git rev-parse --absolute-git-dir` plus `/agent-flows/audit`, which you make if it isn't there: the list of scope files, and `ledger.md`, which you update as you go, so a long run doesn't lose track: each pass's number, its findings (`path`, cause, and whether it was fixed, set aside, or rejected, with why), the files edited, and the checks run.

Say in one line what's being audited, in which mode, and that fixes will be left uncommitted.

## 2. Audit

Start of a pass. In `loop` mode print `Audit pass <n> of at most <maxPasses>`.

**Read the scope again, from the second pass on.** The fixes changed the code, and the person may have too, so never review from what an earlier pass read. `node "$DEV_FLOWS_BASE/src/commands/audit.ts" changes` (when it exits 2, another branch is checked out now: stop and edit nothing), then the `plan` of the scope step again, with `--files` now listing the scope's files plus every file audit edited when the scope isn't the whole branch.

**Run the checks, on the first pass only,** before anything is edited, chosen and run as in the verify step for the scope's files. What fails now was failing before audit: give it to the reviewer, and keep the list, so a later failure can be told from it.

### Review

Give the prompt below, filled in, to a fresh general-purpose subagent: not a fork of this conversation, and without your opinion of the code, what earlier passes found, or what was fixed, so it judges the code as it is now. Start a new one every pass. When it fails, try once more. When that fails too, or this host has no subagents, do the review yourself by the same prompt, reading the files again from disk, and say so in the report.

~~~~markdown
You are reviewing code for correctness, with fresh eyes. Find what is actually wrong. Read only: never edit a file, run a command that writes, or touch a service. Read what you need from this checkout, the callers and tests of the code included.

**Branch:** `<branch>`, at the repo root `<root>`
**Files in scope:** <the scope's files, one per line>
**Reviewing:** <`change`: what this branch changed in those files | `code`: those files as they stand>
**The change** (`change` only): `git diff <mergeBase> -- <files>` shows committed and uncommitted work together. These files are untracked, so they aren't in it and are new in full: <the scope's files in `git ls-files --others --exclude-standard`, or none>
**What it's meant to do:** <the person's own words for the scope, the PR's title and body, and the commit subjects; whichever exist>
**The repo's rules:** read these first: <`instructions`>
**The repo's review rubric:** <`<rubric>` verbatim, or none>
**Checks failing now:** <each failing check and its log, or none>. Leads to explain, not findings by themselves.

Trace each path through real inputs: empty and missing values, a call that fails or times out, the same thing happening twice at once, stale state, a user who shouldn't have access. Look for:

- Wrong results, and behavior that regressed or doesn't do what it's meant to
- Data lost, corrupted, or shown to someone who shouldn't see it
- A caller, contract, or copy of the logic that had to change too and didn't
- Errors swallowed, unhandled, or validated wrongly
- Races, ordering, and stale state
- A test that passes while the behavior it names is broken
- A repo rule broken in a way that causes one of the above, and whatever the rubric says counts

Leave out: style, naming, and formatting; rewrites that would only be nicer; a missing test with no bug behind it; what might matter if the code were used some other way; and, when reviewing a `change`, problems it neither caused nor made worse.

For each finding, worst first:

- **Where:** `path:line`
- **Severity:** high (wrong results, lost or leaked data, or a crash in normal use), medium (wrong in a case that will come up), or low (real, but rare or minor)
- **Why it's real:** the input or state that triggers it, and what happens
- **Smallest fix:** the least change that makes it right

Report only what you can point to in the code. "No findings" is a good answer, and a better one than a padded list.
~~~~

### Sort what it found

A finding is a claim until you've checked it. Read the code it names, and put each in one of these, in the ledger:

- **Rejected:** it isn't real, can't be pointed to in the code, or is something the prompt leaves out. Note why in a line.
- **Known:** the same place and cause as one already rejected or set aside this run. Nothing new.
- **Came back:** the same place and cause as one this run already fixed. The fix didn't hold.
- **Set aside:** real, but the person's call, by the first invariant. Note the question they need to answer. Set aside with it any finding whose fix depends on the answer. This doesn't stop the run: the others still get fixed.
- **To fix:** real, and you're sure of the fix.

A check that fails because of the code in scope is a finding too, whether or not the reviewer named it: fix it or set it aside like the rest. One that fails for another reason goes in the report.

### Where to go next

The first that applies:

- **a finding came back**: stop, and fix nothing more: the result is `stopped`, since another try at it would be a guess. The pass's other findings are reported as not fixed → step 5
- **nothing is left to fix**: the pass is clean. The result is `clean`, or `needs you` when anything was set aside → step 5
- **`loop` mode, and this is pass `<maxPasses>`**: the last pass only audits, so no fix is left unaudited. The result is `stopped` at the cap, which isn't a clean result, with what's left to fix → step 5
- **`loop` mode, and this is the second pass in a row whose every finding to fix is in lines audit's own fixes wrote**: the fixes are making the work, not finishing it. The result is `stopped` for no progress, with what's left to fix → step 5
- **otherwise**: fix them → step 3

## 3. Fix

Just before the first edit of each pass, `node "$DEV_FLOWS_BASE/src/commands/audit.ts" changes` again: when it exits 2, another branch is checked out now, so stop and edit nothing.

Fix the findings to fix, the worst first:

- Make the smallest change that makes it right, in the style of the code around it. Findings with one cause get one fix, at the cause.
- Read the file right before you edit it, and edit only the lines the fix needs. Never write a whole file back from an earlier read: the person may have changed it since.
- Edit outside the scope only where the fix needs it (a caller, a mirrored copy, the docs of what changed), and regenerate generated files with the repo's command instead of editing them.
- Where the package has tests, add one that fails without the fix, or correct the one that missed it.
- A fix that turns out bigger than it looked, or to need a choice, isn't one you're sure of: edit it back by hand and set the finding aside.

Record each in the ledger, then check them.

## 4. Check the fixes

Run the checks that would show a fix is wrong, for what the fixes touched:

- **Which:** with `commands.configured` true, the config's `commands.checks` as given, then `commands.tests` with `{tests}` replaced by the relevant test files (each shell-quoted, space-separated; with none, skip it). Otherwise, for each package the fixes touched, what its agent instructions say to run, else its own scripts from `packages`: lint and type checks, then the relevant tests. Run `plan` again first when a fix touched a file the last one didn't cover, since it fills those commands in.
- **Relevant tests, not the suite:** the test files that changed, the tests next to each changed file, and the tests that import one directly, through the test runner's own selection when it has one (`--changed <mergeBase>`, `related`). After a failure, rerun only what failed until it passes.
- **Nothing that rewrites files.** Leave out `commands.fix`, formatters, and lint autofixes, which would rewrite the person's unfinished edits too. Read a script first when its name doesn't make it plain: when it also fixes (a `validate` that runs `lint:fix`), run its checking parts instead. Correct the formatting of your own lines by hand.
- **Never** run a script that deploys, publishes, migrates, or writes to a database or shared service, even as part of a build: read a `build` or `validate` script before running it, and use a side-effect-free variant (or skip it and say so) when it has one of those steps.

Run each from the repo root, with its output kept out of context:

```bash
(<command>) > <logDir>/<package>-<step>.log 2>&1 && { grep -iE "(warning|error)" <logDir>/<package>-<step>.log | head -20; tail -10 <logDir>/<package>-<step>.log; } || tail -200 <logDir>/<package>-<step>.log
```

In the log's name, `<package>` is the package's directory name (`root` for the repository root) and `<step>` the check's (`lint`, `typecheck`, `test`), so no two checks share a log. A failure that was there on the first pass, unchanged, isn't the fixes' doing: leave it for the report. For a new one:

- **A fix caused it, and what's wrong is plain:** correct the fix and run the check again. Once per failure.
- **Anything else** (the correction didn't work, the cause isn't clear, it would take a judgment call): don't guess. When one of your fixes caused it, edit that fix back by hand, set its finding aside with the failure, and run the check again, so the tree isn't left worse than it was. This is a **check you couldn't settle**.

A check that can't run here (a missing tool, a service) is a gap: name it in the report, and never count it as passed.

Then, the first that applies:

- **there was a check you couldn't settle**: stop. The result is `stopped`, with the check and the end of its log → step 5
- **no fix from this pass is left in the tree**: every one was edited back, or changed nothing. The result is `needs you` when they were all set aside, else `stopped` for no progress → step 5
- **`default` mode**: one pass is done. The result is `fixed`, or `needs you` when anything was set aside → step 5
- **`loop` mode**: audit the updated code → step 2

## 5. Report

`node "$DEV_FLOWS_BASE/src/commands/audit.ts" changes` lists what changed in the working tree since the run started. Check it against the ledger: a file in it that audit didn't edit is the person's, changed meanwhile, so don't claim it.

```
AUDIT: <what was audited> | <branch> | <N> pass(es)
Result: <result>

Needs you
  <each finding set aside: path:line, what's wrong, and the question to answer>

Not fixed
  <each finding left when the run stopped: path:line, what's wrong, and why it wasn't fixed>

Fixed
  <each fix: path:line, what was wrong, and what it does now>

Checked: <each check run, and whether it passed>
Not checked: <what wasn't, and why>
Uncommitted: <the files audit edited>
```

Leave out a part with nothing in it. The results:

- **`clean`**: the last pass found nothing to fix, with nothing set aside. Only a pass you saw come back empty earns it, never a number of passes.
- **`fixed`**: the one pass fixed all it found, and the checks pass. Say that the fixes themselves weren't audited again, and that `$<caller>:audit loop` does that.
- **`needs you`**: what could be fixed is, and the findings under Needs you wait for an answer.
- **`stopped`**: say why, in plain words: `<finding> came back after its fix`, `no progress`, `<check> fails and the right fix isn't clear`, or `Stopped at the pass cap (audit.maxPasses, <maxPasses>): not a clean result`. Anything set aside is listed too.

Then:

- Under Not checked, name a check that was already failing before audit, a check that couldn't run, a review this session had to do itself, a branch that couldn't be fetched, and parts of the scope nobody read closely. Don't let `clean` hide them.
- When a file audit edited has `hadEdits`, say that its diff now holds the person's edits and the fixes together, and that `patch` has the changes made since audit started.
- When there are fixes, end with how to publish them: `$<caller>:sync` to commit and push, or `$<caller>:ready` to take the branch to a green pull request.

Keep it short: no account of each pass, and rejected findings as a count at most.
