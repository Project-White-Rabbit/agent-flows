import type { Flow } from "@agent-flows/core"
import {
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  HOOK_RESULTS,
  HOOKS_COMMAND,
  hooksInvariant,
  REQUIRE_CONFIG,
  STACK_PARENT,
  USE_INTEGRATIONS,
} from "./kit.ts"
import { SERVER_STOP_COMMAND } from "./server.ts"

// How long finish waits for CI on the commit it lands, in minutes, when
// `finish.ciTimeout` doesn't say.
const CI_TIMEOUT_MINUTES = 30

// How many times one run catches the branch up to a base that moved while it
// waited on CI, when `finish.catchUps` doesn't say.
const CATCH_UPS = 3

export const finishFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "finish",
  title: "{{cmd}}finish",
  frontmatter: {
    description:
      "Land the current branch's pull request (or its stack): wait for CI on the commit that lands, merge it through the repo's source-control or stacking integration, then close out its issue and errors. With nothing to land (no commits ahead of the base, nothing uncommitted, no open pull request), it completes the issue (moves it to done) and cleans up: the repo's teardown, the remote branch, the dev server. Only when the user explicitly asks to land or merge the PR, or to finish, clean up, or wind down a workspace whose branch has nothing to merge; never for a git merge.",
    argumentHint:
      "[stack | branch] [squash | merge | rebase] [no-ready] [cleanup]",
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
    ready: {
      description:
        "`last` says whether ready has run on the branch; `ci start` and `ci wait` track the CI pass on the commit about to land: settled, timed out, and what failed",
      args: "<subcommand>",
    },
    server: SERVER_STOP_COMMAND,
    sync: {
      description:
        "`issue` prints the issue a sync recorded for the current branch, reading only",
      args: "<subcommand>",
    },
    evaluate: {
      description:
        "`gate --base <ref>` says whether `finish.requireEvaluation` lets the branch's recorded evaluation through: `off`, `pass`, `ask`, or `stop` (with `rerun` when a fresh evaluation can settle it)",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: {
    // The gates stay inline; the merge loads only once they pass.
    mode: { default: "split-chain" },
    inlinePhases: ["main"],
  },
  entries: {
    default: "main/preflight",
    // Completes the issue and cleans up: pre-flight stops rather than land anything. A run with
    // no argument switches to it when it finds nothing to land.
    cleanup: "main/preflight",
  },
  defaultMode: "default",
  intro:
    "Take the current branch from \"in flight\" to \"merged\" in one command: the last step of the dev workflow. It picks up where `{{cmd}}sync` and `{{cmd}}ready` left off, runs `{{cmd}}sync` itself when the branch has no pull request yet, and runs `{{cmd}}ready loop` first when ready has never run on the branch. It waits for CI on the exact commit that lands (when the base moves meanwhile, it catches the branch up and waits again), merges it, deletes the remote branch, and runs `{{cmd}}sync remote` so the issue moves to done and linked errors resolve. Every vendor-specific action goes through the repo's configured integrations (`{{cmd}}configure`): the source-control host merges a single branch, and a stacking tool, when there is one, lands a whole stack.\n\n**Arguments**, in any order:\n\n- `stack` lands every branch from the base up to and including this one; `branch` (or `no-stack`) lands only this one. Neither: when branches sit below this one in its stack, ask; otherwise only this one lands. Branches above this one are never touched.\n- `squash`, `merge` (or `no-squash`), or `rebase` picks the merge method for a single branch. Neither: `squash`, or `merge` when the branch is part of a stack of more than one, so each stacked pull request keeps its own boundary in the base's history. A stack lands by the stacking tool's or the host's own method, so a method passed with `stack` isn't used: say so in the report.\n- `no-ready` skips the `{{cmd}}ready loop` finish runs on a branch ready never saw (`finish.runReady: false` skips it every time).\n- `cleanup` only completes the issue and cleans up, and stops rather than land anything when the branch has work to land.\n\n**Nothing to land.** When the branch has no commits ahead of its base, nothing uncommitted, nothing on its remote branch the base lacks, and no open pull request (none, or one already merged or closed), finish completes the issue and cleans up instead of merging, in mode `cleanup`: running finish says the work is finished, so it moves the issue to done (unless `finish.issueOnMerge` is `leave`), deletes the remote branch, stops the dev server, and runs the repo's teardown (`finish.cleanup` hooks, else the `cancel.after` hooks cancel runs). It never pushes an empty branch or opens an empty pull request, never cancels the issue, and leaves the local branch and worktree alone, as it does after a merge.",
  invariants: [
    "**Invoking this command is the authorization to merge.** Don't ask for a second confirmation. The one question it asks is how much of a stack to land, and only when nothing said.",
    "**Act through the integrations' ops.** Pull requests, checks, merges, and stacks are reached only through the ops `configure.ts integrations` returns, run as given. Plain `git` is fine for everything local.",
    "**Never bypass the host:** no admin merge, no auto-merge, no skipping a required check or review, no rerunning someone's CI to get past it.",
    "**The only push between the CI wait and the merge is a catch-up**, when the base moved while CI ran, and every catch-up goes back to a fresh CI wait on the new head before anything merges. The merge is pinned to the commit CI last passed on; a head that moved since stops it.",
    "**Clean up only after the host says merged, or when there's nothing to land.** No branch deletion, issue update, or error resolution for a pull request that isn't merged. A branch with nothing to land (pre-flight's 1b) gets the cleanup without a merge: its teardown, its remote branch (which holds nothing the base lacks), and the dev server, and its issue moves to done: invoking finish says the work is finished, merge or no merge.",
    hooksInvariant("finish", {
      afterPoint: true,
      extra:
        "--branch <branch> --pr <N> --prs '<the numbers of every pull request it lands, bottom first, space-separated>' [--merged --merge-commit <landed>]",
      note: "Pass `--merged` whenever the host said <N> merged, even when what came after (the close-out, the deploy watch) failed, with `--merge-commit` the merge commit the run step read; leave both out when nothing merged. The mode is `cleanup` once pre-flight finds nothing to land (from the start with the `cleanup` argument), else `default`, so finish's mode is known only after pre-flight's *Nothing to land?* check, which only reads: run the `before` hooks then, with that mode, so they and the end's hooks see the same one. In mode `cleanup`, the end runs only `after`, never `finish.after`: its hooks are written for a merge, and the cleanup step runs `finish.cleanup` in its place.",
    }),
  ],
  phases: [
    {
      id: "main",
      title: "Pre-flight",
      stepStyle: "headers",
      steps: [
        {
          id: "preflight",
          kind: "branch",
          title: "Pre-flight",
          refName: "pre-flight",
          commandCalls: ["configure", "hooks", "ready"],
          body: `Reads only, apart from the sync that opens a missing pull request and the repo's own hooks. Any gate that fails stops the command with nothing written.

### 1a. Survey

1. **Arguments:** a scope (\`stack\`, \`branch\`, \`no-stack\`), a method (\`squash\`, \`merge\`, \`no-squash\`, \`rebase\`), \`no-ready\`, and \`cleanup\`, each at most once, in any order. Read plain words the same way: "don't run ready" or "skip ready" is \`no-ready\`; "just clean up" or "nothing to merge, tear it down" is \`cleanup\`. Anything else: stop and show the usage, \`{{cmd}}finish [stack | branch] [squash | merge | rebase] [no-ready] [cleanup]\`.
2. **Base branch:** \`{{command:configure}} get repo.baseBranch\` prints \`{"values": {"repo.baseBranch": "<base>"}}\`. ${REQUIRE_CONFIG} Then \`{{command:configure}} get ready.ignoreChecks finish.issueOnMerge finish.requireAllChecks finish.unresolvedThreads finish.watchDeploy finish.deployTimeout finish.deployLogLines finish.sync finish.ciTimeout finish.blockingReviewers finish.requireClean finish.runReady finish.catchUps --optional\`: \`<ignoreChecks>\`, the CI check patterns the team never waits on (\`null\` for none); \`<issueOnMerge>\`, what happens to the issue on merge: \`close\` (finish moves it to done; \`null\` reads as \`close\`), \`tracker\` (the tracker's own integration moves it), or \`leave\` (nothing moves it); \`<requireAllChecks>\` (\`true\`: every check must pass, not only the required ones; \`null\` reads as false); \`<unresolvedThreads>\`, which unresolved review threads stop the merge (\`bots\`, \`all\`, or \`allow\`; \`null\` reads as \`allow\`); \`<watchDeploy>\` (\`true\`: watch the deployment of what landed; \`null\` reads as false), with \`<deployTimeout>\` (minutes the watch waits; \`null\` reads as 30) and \`<deployLogLines>\` (lines of each failed step's log the report leads with; \`null\`: none); and \`<syncMode>\` from \`finish.sync\` (\`remote\`: the run phase refreshes only the pull request and its issue, and pushes nothing; \`null\` reads as \`full\`); \`<ciTimeout>\`, the minutes the CI wait waits (\`0\`: read CI once and stop while it runs; \`null\` reads as ${CI_TIMEOUT_MINUTES}); \`<blockingReviewers>\`, the logins whose unresolved review threads stop the merge whatever \`<unresolvedThreads>\` says (\`null\` for none); \`<requireClean>\` (\`true\`: uncommitted changes stop the merge even when there's no pull request yet; \`null\` reads as false); \`<runReady>\` (\`false\`: never run \`{{cmd}}ready\` from finish; \`null\` reads as true); and \`<catchUps>\`, the most times one run catches the branch up to a base that moved while it waited on CI (\`0\`: never; \`null\` reads as ${CATCH_UPS}).
3. **Integrations:** \`{{command:configure}} integrations sourceControl stacking deployments --optional\`. ${USE_INTEGRATIONS}
   - **Source control:** keep the entry whose repository (from its \`values\`) is this checkout's \`origin\` in \`git remote -v\`. With none, stop: \`No configured source-control repository is this checkout's origin. Run {{cmd}}configure sourceControl, then re-run.\` At \`level\` \`read\`, stop too: \`The team uses <entry> read-only, so finish can't land pull requests. Run {{cmd}}configure <integration> to change that.\`
   - **Stacking:** the first entry, if any.
   - **Deployments:** every entry, used only when \`<watchDeploy>\` is true.
4. **Branch:** \`git branch --show-current\` is \`<branch>\`. Detached, or \`<branch>\` is \`<base>\` or a branch \`{{command:configure}} get repo.protectedBranches --optional\` lists: stop, \`Refusing to merge from <branch, or a detached HEAD>. Check out the feature branch first.\`
5. **Pull request:** the source-control entry's \`currentPr\` op.

### Nothing to land?

Before any gate, whether the branch holds anything to land at all. A task that needed only reading and tracker comments leaves a branch with no commits and no pull request, and the host won't open a pull request for it, so the gates below (which run sync to open one) would stop before anything is cleaned up. Reads only:

1. **No open pull request:** the source-control entry's \`branchPr\` op for \`<branch>\` finds none, or one that's merged or closed. An open one, draft or not, is something to land.
2. **Nothing uncommitted:** \`git status --porcelain\` prints nothing (untracked files count).
3. **No commits ahead of the base:** \`git fetch origin <base>\`, then \`git rev-list --count origin/<base>..HEAD\` is 0.
4. **Nothing on the remote branch the base lacks:** \`git ls-remote --heads origin <branch>\`. When it's there, \`git fetch origin <branch>\`, then \`git rev-list --count origin/<base>..origin/<branch>\` is 0. Keep whether it's there as \`<remote>\`.

A read that fails (a fetch, \`ls-remote\`, or \`branchPr\`) is not an absence: stop, \`Couldn't tell whether <branch> has anything to land: <what failed and its error>.\` Nothing has been written.

The answer settles the mode, so the general \`before\` hooks run here, as the hooks rule above says: \`cleanup\` when all four hold, else \`default\` (with the \`cleanup\` argument, a run that doesn't hold stops below without them).

**All four hold:** there's nothing to land. The mode is \`cleanup\` from here on. Say \`<branch> has nothing to land (no commits ahead of <base>, nothing uncommitted, <no pull request, or pull request #<N> is merged, or closed>). Completing its issue and cleaning up instead of merging...\` and go to the cleanup, below: no gate, sync, ready, \`finish.before\` hook, CI wait, or merge runs. Keep the pull request (its number \`<N>\`, URL, state, and body) when there is one.

**Any doesn't hold:** with the \`cleanup\` argument, stop: \`<branch> has something to land: <each that didn't hold: an open pull request #<N>, <n> uncommitted change(s), <n> commit(s) ahead of <base>, or <n> commit(s) on origin/<branch> that <base> lacks>. finish cleanup only cleans up a branch with nothing to land: run {{cmd}}finish to land it, or {{cmd}}cancel to abandon it.\` Nothing has been written, and nothing is thrown away. Otherwise go on to the gates, the usual way: uncommitted changes and unpushed commits go through sync or stop there, never get discarded.

### 1b. Gates

With \`<requireClean>\` true, run gate 2 first: the sync below would commit uncommitted changes, and whether they ship is the user's call.

1. **No pull request?** Say \`No pull request for <branch>. Running {{cmd}}sync to open one...\` and run {{flow:sync}} with no arguments: it commits what's uncommitted, pushes, and opens the pull request and its issue. Then run \`currentPr\` again; still none: stop, \`Sync finished but there's still no pull request. Check its output, then re-run {{cmd}}finish.\` Note that sync ran, so the run phase doesn't run it again, and skip gate 2 (sync committed everything).
2. **Uncommitted changes?** \`git status --porcelain\` prints anything: stop, \`<branch> has uncommitted changes. Commit them (or run {{cmd}}sync), then re-run {{cmd}}finish.\` Don't commit them here: whether they ship is the user's call.
3. **Already merged or closed?** Merged: stop, \`Pull request <N> is already merged.\` (a \`{{cmd}}sync remote\` closes out its issue). Closed: stop, \`Pull request <N> is closed. Reopen it to merge it.\`
4. **Targets the base?** The pull request's base branch must be \`<base>\`, or, with a stacking entry, the branch's parent in its stack (its \`parent\` op; 1c checks that parent further). Anything else: stop, \`Pull request <N> targets <its base>, not <base>. Retarget it to <base>, then re-run {{cmd}}finish.\` A pull request opened by hand often targets the host's default branch, and landing it there can deploy what the base exists to hold back.

Keep the pull request's number \`<N>\`, URL, title, draft state, and base branch.

### 1c. Stack and method

**Parent:** ${STACK_PARENT} With a \`<landed>\`, stop: \`<branch> still sits on <landed>, which already merged. Run {{cmd}}sync to move it onto <parent>, then re-run {{cmd}}finish.\` Merging now would land it into a branch that's already gone.

With a stacking entry, run its \`downstack\` op: \`chain\`, \`above\`, and \`size\`. Without one, the chain is \`[<branch>]\`, with \`above\` 0 and \`size\` 1.

**Scope:** \`stack\` or \`branch\` from the arguments. Neither, and the chain has more than one branch: show the chain bottom first, one line per branch (\`#<number> <title>\`, \`(draft)\` for a draft, the current branch marked; each branch's pull request from the \`branchPr\` op), then ask: \`<branch> sits on <chain length - 1> other stacked branch(es). Land the whole chain, or just this branch?\`, with the options \`Land the whole chain\` (every pull request in it merges bottom first) and \`Just this branch\` (only #<N> merges, into its base <the pull request's base>; the branches below stay open). Otherwise \`branch\`. \`stack\` with a chain of one is \`branch\`. \`stack\` with no stacking entry: stop, \`Landing a stack needs a stacking integration. Run {{cmd}}configure stacking, or merge each pull request on its own.\`

**Method**, for \`branch\`: the argument (\`no-squash\` is \`merge\`), else \`merge\` when \`size\` is more than 1, else \`squash\`. Keep why (\`explicit\`, \`auto: stack of <size>\`, or \`auto: single branch\`).

### 1d. Chain gates

Only for \`stack\`, in order:

1. **Every branch has a pull request?** The \`branchPr\` op for each branch in the chain. Any without one: stop, \`Can't land the chain: <branches> have no pull request. Run {{cmd}}sync on each, then re-run {{cmd}}finish stack.\`
2. **Every one still open?** One merged or closed means the stack's record is out of date: stop, \`The stack is stale: <branch>'s pull request is <state>. Restack it ({{cmd}}sync), then re-run {{cmd}}finish.\`
3. **Any already failing?** \`git fetch origin <every branch in the chain>\`, then for each branch the \`checks\` op on \`git rev-parse origin/<branch>\`. Any \`fail\` or \`cancelled\`: stop, naming the branch and its pull request URL, \`Can't land the chain: #<number> has failing checks. Fix it with {{cmd}}ready, then re-run {{cmd}}finish stack.\` A chain that stops halfway leaves part of it merged, so this is checked before anything is written.

Drafts are fine: the merge step marks them ready.

### 1e. The repo's \`before\` hooks

\`{{command:hooks}} run finish.before --flow finish --mode default --branch <branch> --pr <N> --prs '<numbers>'\`, \`<numbers>\` every pull request it lands, bottom first (only \`<N>\` for \`branch\`). ${HOOK_RESULTS} Merge lands what's pushed, so hooks here check rather than change: when \`git status --porcelain\` prints anything after them, stop as gate 2 of 1b does.

### 1f. Ready

Whether the run phase runs \`{{cmd}}ready loop\` before the CI wait, and why. Not with the \`no-ready\` argument, nor with \`<runReady>\` false, nor with \`<syncMode>\` \`remote\` (ready pushes, and finish.sync remote means nothing in finish does). Otherwise \`{{command:ready}} last\` prints whether ready has run on this branch: \`ran\` true means it has (keep its \`mode\` and short \`sha\` for the report), so finish doesn't run it; \`ran\` false means ready never saw this branch, so the run phase runs it. Keep the decision as \`<readyRun>\`, with its reason (\`no-ready\`, \`finish.runReady\`, \`finish.sync remote\`, \`already ran\`, or \`never ran\`).

### Route

{{whens}}`,
          branches: [
            {
              when: "Nothing to land (all four held)",
              description: "complete the issue and clean up without merging",
              next: "cleanup/cleanup",
            },
            {
              when: "Otherwise, once the gates above pass",
              description: "sync, wait for CI, and merge",
              next: "run/sync",
            },
          ],
        },
      ],
    },
    {
      id: "run",
      title: "Run",
      stepStyle: "headers",
      steps: [
        {
          id: "sync",
          kind: "action",
          title: "Sync",
          refName: "sync",
          body: `**With \`<readyRun>\`** from {{skill-ref:main}}: run {{flow:ready}} with the argument \`loop\` in place of the sync below: follow it through rather than redoing its steps. It does what the sync would (commits, catches up to the base, pushes, and refreshes the pull request and its issue), and before that the branch's cleanup and checks, then fixes CI with high confidence until it's green. For \`stack\`, it readies only \`<branch>\`: 1d already checked the branches below. When it ends on anything but a green pass (a stop, a question it handed back, a timeout, the pass cap, no progress), stop and pass its report on: nothing has merged. A green pass goes on to the merge, which waits on the same commit again and finds it settled. Keep its report's summary (what it fixed and pushed, its passes) for finish's.

Otherwise, skip this step when the pre-flight already ran sync, and else, by \`<syncMode>\` from {{skill-ref:main}}:

- **\`full\`:** run {{flow:sync}} with no arguments: follow it through rather than redoing its steps. The tree is clean, so it commits nothing, but it catches the branch up to its base, pushes what's unpushed, and refreshes the pull request body and its issue.
- **\`remote\`:** nothing in finish pushes, so first \`git fetch origin <branch>\`: when \`git rev-parse HEAD\` isn't \`git rev-parse origin/<branch>\`, stop, \`<branch> has commits that aren't pushed, and finish.sync is remote, so finish won't push them. Run {{cmd}}sync, then re-run {{cmd}}finish.\` Then run {{flow:sync}} with the argument \`remote\`: it refreshes the pull request body and its issue, and never commits, catches up, or pushes. A branch that's behind its base or conflicting stops at the merge state below.

When it stops (a conflict it needs you for), stop too and pass its message on; nothing has merged.`,
          next: "run/merge",
        },
        {
          id: "merge",
          kind: "action",
          title: "Merge",
          refName: "merge",
          commandCalls: ["ready", "evaluate", "server"],
          body: `The entries, \`<base>\`, \`<branch>\`, \`<N>\`, the chain, the scope, and the method are from {{skill-ref:main}}.

### Mark ready

When pull request <N> is a draft, the \`prReady\` op. For \`stack\`, the same for every other draft in the chain: a draft can't merge, so one left below would stop the chain partway.

### The repo's \`beforeCi\` hooks

\`{{command:hooks}} run finish.beforeCi --flow finish --mode default --branch <branch> --pr <N> --prs '<numbers>'\`. ${HOOK_RESULTS} These are for a commit that must land with the merge (a changelog entry): a hook may commit and push it, so CI below runs on it, and the repo's CI can check only what it adds. After them, \`git status --porcelain\` must print nothing (a hook that left changes uncommitted: stop, as gate 2 of 1b does). They run again after each catch-up below, on the new head, so a hook that already committed what it adds should find nothing left to do.

### Wait for CI

\`git fetch origin <branch>\`. \`<sha>\` is \`git rev-parse HEAD\`; when it isn't \`git rev-parse origin/<branch>\`, stop: \`<branch> has commits that aren't pushed. Run {{cmd}}sync, then re-run {{cmd}}finish.\` What merges is the pushed head, so that's what CI must pass on.

### Recorded evaluation

\`{{command:configure}} get finish.evaluateWith --optional\`: \`<evaluateWith>\`, the command that evaluates for this gate (\`null\` reads as \`evaluate\`). Then \`{{command:evaluate}} gate --base origin/<the pull request's base>\` reads \`finish.requireEvaluation\` and the branch's recorded verdict, and prints \`gate\`, its \`reason\`, \`rerun\` (on a \`stop\` a fresh evaluation can settle), and the \`record\` (its \`verdict\`, \`summary\`, and \`sha\`):

- \`off\`: the repo doesn't gate on it. Go on.
- \`pass\`: go on. When \`carried\` is true, the verdict was on an earlier commit whose files changed the same way (the branch only took in its base), and now names \`<sha>\`: say so in the report.
- \`ask\`: show the \`summary\` lines and ask \`The evaluation of <short sha> flagged these. Merge anyway?\`; merge only on an explicit yes, and note it in the report. Anything else stops. After a catch-up, when the record is the one the user already said yes to in this run (carried to the new head), don't ask again.
- \`stop\` with \`rerun\` true: no verdict is recorded, or it's on another commit, so evaluate it now. Say why (its \`reason\`), then, with \`<evaluateWith>\` \`evaluate\`, run {{flow:evaluate}} with the argument \`record\`: follow it through rather than redoing its steps. It reviews the pushed head (only what moved, with \`evaluate.scope: delta\`), records the verdict, and shows its report. With any other \`<evaluateWith>\`, run \`{{cmd}}<evaluateWith>\` instead, the front end's own review, with no arguments, and follow it through the same way: it records its verdict itself. Then run \`gate\` again, once, and act on what it prints by these same rules, except that a second \`stop\` with \`rerun\` stops: \`The evaluation of <short sha> wasn't recorded: <its Not recorded reason, else the gate's reason>. Fix that, then re-run {{cmd}}finish.\` Nothing has merged.
- \`stop\` otherwise (a \`stop\` verdict): stop with its \`reason\` and the \`summary\` lines, \`Address the evaluation's findings, then re-run {{cmd}}<evaluateWith> and {{cmd}}finish.\` Nothing has merged.

Merge waits only on the checks the base requires: the \`checks\` op given \`<base>\` (the pull request's base branch) says which, and \`--required-only\` waits on just those (all of them when the op can't say). With \`<requireAllChecks>\` true, leave \`--required-only\` off every \`ci wait\` and \`ci record\` below: it waits on every check. Checks matching \`<ignoreChecks>\` aren't waited on either: pass \`--ignore-check '<pattern>'\` for each, on every \`ci wait\` and \`ci record\` below. The host still refuses a merge a required check blocks, so the merge state below stays the authority.

Run \`{{command:ready}} ci start --sha <sha>\`, then wait for the checks: with a \`script\` variant of the \`checks\` op that runs here,

\`\`\`bash
{{command:ready}} ci wait --sha <sha> --timeout <ciTimeout × 60> --required-only [--ignore-check '<pattern>']... --command '<the checks op's script variant, with <sha> and <base> filled in>'
\`\`\`

With \`<ciTimeout>\` 0, don't wait: run that \`ci wait\` once with \`--max-wait 1\` (or, without a \`script\` variant, one \`checks\` op and one \`ci record\`), and when its report hasn't \`settled\` and isn't \`noChecks\`, stop with the pull request open: \`CI is still running on <short sha>: <pending>. finish.ciTimeout is 0, so finish doesn't wait for it: re-run {{cmd}}finish once it settles.\` A settled report goes on as below.

It polls every 30 seconds, prints \`[ready-ci]\` progress to stderr and the final report to stdout. Relay its progress in one line at least once a minute. When the host limits how long one command runs, add \`--max-wait <a bit under that limit>\` and run it again until it settles; the deadline stays the one \`ci start\` set. Without a \`script\` variant, every 30 seconds run the \`checks\` op for \`<sha>\` and \`<base>\`, write its JSON to a file, and run \`{{command:ready}} ci record --sha <sha> --file <file> --timeout <ciTimeout × 60> --required-only\` (with the \`--ignore-check\` flags), until it says \`settled\` or \`timedOut\`. Both read \`ready.settleGrace\`, \`ready.requireChecks\`, and \`ready.requiredChecks\` from the config themselves.

The report's \`noChecks\` means nothing it waits on runs on the commit (no CI, or every check reported is optional or ignored): go on. Keep \`optional\` and \`ignored\` for the report. \`timedOut\`: stop with the pull request open, listing \`pending\`; with \`awaitingChecks\` true, say instead \`No check it waits on reported on <short sha> within <ciTimeout> minutes, and ready.requireChecks needs one to.\` Settled with \`failures\` (failed or cancelled checks): with \`<requireAllChecks>\` true, stop, \`<names> failed or were cancelled, and finish.requireAllChecks needs every check to pass. Fix them with {{cmd}}ready, then re-run {{cmd}}finish.\` Otherwise go on to the merge state below, which says whether the host needs them; keep their names for the report.

### Review threads

**Skip when \`<unresolvedThreads>\` is \`allow\` and \`<blockingReviewers>\` is empty.** Otherwise the \`reviewThreads\` op for <N> (for \`stack\`, for every pull request in the chain). A thread is an automated reviewer's when its first comment's author is a bot, or is a reviewer the repo's agent instructions name as automated. With \`bots\`, any unresolved automated reviewer's thread stops the merge; with \`all\`, any unresolved thread does; whatever it is, so does any unresolved thread whose first comment's author is in \`<blockingReviewers>\` (case aside, with or without a \`[bot]\` suffix: \`github-advanced-security\` is CodeQL's). Stop with each one's \`path:line\` and author: \`#<number> has unresolved review threads, and <finish.unresolvedThreads is <value>, or finish.blockingReviewers names their author>: <threads>. Address them ({{cmd}}ready fixes an automated reviewer's mechanical ones), then re-run {{cmd}}finish.\` People's threads under \`bots\`, and others' threads when only \`<blockingReviewers>\` applies, don't stop it: list them in the report. An op that fails is a stop too: unread threads aren't no threads.

### Merge state

The \`prMergeState\` op for <N>:

- \`ready\`: merge. Failed checks that it lets through are ones the base doesn't require: list them in the report.
- \`pending\`: wait 3 seconds and ask again, up to 3 times; still pending, stop.
- \`blocked\`: stop with its reasons. Failed checks: \`Fix them with {{cmd}}ready, then re-run {{cmd}}finish.\` A review or approval: the people who own it.
- \`behind\` or \`conflicting\`: the base moved under the branch (often while CI ran). Catch up below when it can; otherwise stop, \`Run {{cmd}}sync to catch <branch> up to its base, then re-run {{cmd}}finish.\` With \`<syncMode>\` \`remote\` this is the usual way a branch whose base moved stops: finish leaves the catch-up to sync, so a fresh CI run (and any review) covers it before it lands.

A stop here leaves the pull request open and unmerged. Push nothing from here to the merge but a catch-up, and every catch-up goes back to the CI wait on its new head.

### Catch up

For \`behind\` or \`conflicting\`, finish catches the branch up itself, within this run, when all of these hold; otherwise it stops as above, naming the one that didn't:

- \`<syncMode>\` is \`full\`: \`remote\` pushes nothing, by design.
- The scope is \`branch\`. A \`stack\` stops: catching it up restacks and pushes every branch in the chain, and this run waited on CI for only the top one, so the ones below would land on checks nobody waited on (1d read them before they moved). Say \`Run {{cmd}}sync to restack the chain onto <base>, then re-run {{cmd}}finish stack.\`
- Fewer than \`<catchUps>\` catch-ups have run in this run. At the cap, stop: \`<base> kept moving: <branch> fell behind it again after <catchUps> catch-up(s) (onto <their short base commits>). Re-run {{cmd}}finish, or raise finish.catchUps.\`

To catch up: \`git fetch origin <the pull request's base>\` and keep \`git rev-parse --short origin/<that base>\` as this round's base commit. Say \`<branch> is <state> <base> (now at <base commit>). Catching up, <round> of <catchUps>...\`. Then, with \`<readyRun>\`, run {{flow:ready}} with the argument \`loop\` again, as the sync step did; otherwise run {{flow:sync}} with no arguments: follow it through rather than redoing its steps. Either one rebases (or merges) the base in and pushes.

- It stops, hands back a question, or (ready) ends on anything but a green pass: stop and pass its message on; nothing has merged.
- It resolved a conflict while catching up (its report names the files): stop once it has pushed, \`<branch> caught up to <base> at <base commit>, but only by resolving conflicts in <files>. Look over the resolution (CI is running on <short head>), then re-run {{cmd}}finish.\` Invoking finish authorizes landing the branch as it was; a resolution an agent wrote is new code nobody has seen, so it doesn't land in the same breath. A \`conflicting\` state usually ends here; it goes on only when the base applied cleanly after all.
- Otherwise go back to **The repo's \`beforeCi\` hooks** above and run everything from there again on the new head: the hooks, the unpushed check and its new \`<sha>\`, the recorded evaluation (with \`evaluate.scope: delta\` a verdict carries to a head that only took in its base), a fresh \`ci start\` and CI wait, the review threads, and this merge state. Keep each round (its base commit, and the head it pushed) for the report.

### Merge one branch

For \`branch\`: the \`prMerge\` op with <N>, the method, and \`<sha>\`. When the host refuses because the branch is out of date with its base (the base moved after the merge state was read), treat it as \`behind\` and catch up as above. When it refuses otherwise (a moved head, a rule, a method the repository doesn't allow), stop and show its reason as given; for a method it doesn't allow, name the ones to pass instead when it says. Never retry with a bypass.

Then the \`prMetadata\` op for <N>: its state must be merged. If it isn't, stop: nothing after this runs for an unmerged pull request.

### Merge the chain

For \`stack\`, instead: the stacking entry's \`mergeStack\` op. It can take minutes; run it in the foreground. Then the \`branchPr\` op for every branch in the chain. All merged: go on. Otherwise stop and say plainly that **part of the chain is merged**: list which pull requests merged and which didn't, with the op's output. The usual next step is \`{{cmd}}sync\` to restack what's left, fix the blocked one, and re-run \`{{cmd}}finish\`. When it says local branches differ from their remotes, it refused rather than land unpushed work: \`{{cmd}}sync\`, then re-run.

### Merge commit

Once the host said merged: the source-control entry's \`mergeCommit\` op for <N> (for \`stack\`, the top of the chain) is \`<landed>\`; while it's null, ask again every 5 seconds, up to 3 times, then go on without it and say in the report that the merge commit couldn't be read. The repo's \`after\` hooks get it as \`--merge-commit\`.

### Close out

Run {{flow:sync}} with the argument \`remote\` (and \`--leave-issue\` when \`<issueOnMerge>\` is \`tracker\` or \`leave\`: the tracker moves the issue itself, or nothing does, so sync leaves it as it is). With the pull request merged, it moves the issue to done and resolves the errors the pull request fixed, as far as each integration's \`level\` allows. A failure here goes in the report; the merge stands.

### Delete the remote branch

Only after the host said merged. When \`above\` is more than 0, keep it: the pull requests stacked on top target it until they're restacked; say so in the report. Otherwise \`git push origin --delete <branch>\`; one that says the remote ref doesn't exist was already deleted (the host may do it on merge), which counts as done. Never \`git branch -D\`, never switch branches, and never remove this worktree: the local branch stays for the user to clean up.

### Stop the dev server

Only after the host said merged: the work is done, so the dev server \`{{cmd}}server\` started for it isn't needed. \`{{command:server}} stop\`. It stops only one \`{{cmd}}server\` started in this worktree (and any it started for worktrees that are gone, as \`reaped\`), never one the person started by hand, and stopping none is fine; with the repo's own server manager (\`server.up\`), it runs the manager's \`server.down\` for this worktree instead. It runs the repo's \`server.stopped\` hooks itself. Keep what it prints for the report, with any hook in its \`hooks.failures\`.

### Watch the deployment

**Only when \`<watchDeploy>\` is true.** With no deployments entry, say so in the report (\`finish.watchDeploy is on, but no deployments integration is configured: run {{cmd}}configure deployments\`) and skip this. Otherwise it watches \`<landed>\`, the merge commit read above; without one, skip this.

For each deployments entry, its \`deployment\` op with \`<landed>\` as \`<sha>\`, every 30 seconds for the first 5 minutes and every 60 seconds after, until it's \`success\` or \`failed\` or \`<deployTimeout>\` minutes have gone by. Relay its state and steps in one line at least once a minute. \`none\` for 5 minutes: that entry deployed nothing for this commit (it may not deploy this branch); say so and stop watching it. Past \`<deployTimeout>\` minutes: report it still \`pending\`, with its \`url\` (\`finish.deployTimeout\` waits longer).

Read its \`steps\` by state: \`failed\` ones are what went wrong; \`skipped\` ones aren't failures (a deploy skips the parts the commit didn't need, a migration step when nothing changed the schema), so list them apart and never lead with them; \`pending\` ones at the end are what the timeout cut off.

A failed deployment doesn't undo the merge, and nothing here fixes it: never redeploy, roll back, re-run its workflow, or revert. Lead the report with it, its \`url\`, and its failed steps. With \`<deployLogLines>\`, for each failed step with a \`log\`, the source-control entry's \`checkLog\` op with that \`<log>\`, keeping only its last \`<deployLogLines>\` lines: they go under the step in the report, since a later step can fail after an earlier one already put the new code live, and only the log says how far it got.`,
          next: "run/report",
        },
        {
          id: "report",
          kind: "action",
          title: "Report",
          refName: "report",
          body: `Lead with anything that needs the user's attention: a stop and its reason, a chain that merged partway, failed checks the host let through, a failed close-out, a failed deployment with its failed steps and their log tails. Then:

- **Merged:** the pull request's number and URL; for a chain, every pull request bottom first, the current branch marked.
- **Scope:** \`branch\` or \`stack\`, and how it was decided (an argument, the user's answer, or nothing below this branch). Branches still open above this one, and that \`{{cmd}}sync\` on each restacks them.
- **Method:** the method and why; for a chain, \`set by the stacking tool or the host\`, and a method argument that wasn't used.
- **CI:** the commit it passed on (short sha), how long it waited (across every round), the checks it didn't wait on (not required by the base, or ignored by \`ready.ignoreChecks\`; with \`finish.requireAllChecks\`, only the ignored ones), and any failed checks the host didn't require.
- **Ready:** ran \`{{cmd}}ready loop\` (what it fixed and pushed, and its passes), or didn't, and why: it already ran on this branch (its mode and commit), \`no-ready\`, \`finish.runReady\`, or \`finish.sync\` remote.
- **Sync:** \`full\` (caught up and pushed, or nothing to do), \`remote\` (only the pull request and issue refreshed, from \`finish.sync\`), or done by ready.
- **Catch-ups:** how many times finish caught the branch up to a base that moved while it waited on CI, each with the base commit it caught up to and the head it pushed (short shas); leave the line out when it caught up none. When it stopped instead (\`finish.sync\` remote, a stack, the \`finish.catchUps\` cap, or a resolved conflict), say which.
- **Hooks:** what the \`beforeCi\` hooks committed and pushed, if anything, in each round.
- **Evaluation:** with \`finish.requireEvaluation\`, the verdict it merged on and its commit, whether it carried over from an earlier commit (a catch-up's) or finish ran evaluate for it, and a flag the user accepted.
- **Close-out:** the issue and its state (or left to the tracker, or as it was, with \`finish.issueOnMerge\` \`tracker\` or \`leave\`), errors resolved, and any to resolve by hand, from the remote sync.
- **Review threads:** with \`finish.unresolvedThreads\` or \`finish.blockingReviewers\` set, the unresolved threads it checked, and the ones still open that didn't block.
- **Remote branch:** deleted, already gone, or kept (and why).
- **Dev server:** the dev server \`{{cmd}}server\` had started here, stopped (its \`pid\` and \`command\`), with any \`reaped\` ones; leave the line out when it stopped none.
- **Deployment:** with \`finish.watchDeploy\`, each entry's result for \`<landed>\` (short sha): \`success\`, \`failed\`, still \`pending\`, or nothing deployed, with its \`url\` and how long it took; its failed steps (each with its log tail, with \`finish.deployLogLines\`), then, apart, the steps it skipped, and the ones still pending when the watch timed out.
- **Local:** still on \`<branch>\`; deleting it and its worktree is the user's call.`,
          next: null,
        },
      ],
    },
    {
      id: "cleanup",
      title: "Cleanup",
      stepStyle: "headers",
      steps: [
        {
          id: "cleanup",
          kind: "action",
          title:
            "Complete the issue and clean up a branch with nothing to land",
          refName: "cleanup",
          commandCalls: ["configure", "server", "sync", "hooks"],
          body: `The mode is \`cleanup\`. \`<base>\`, \`<branch>\`, \`<remote>\`, the integrations, and the pull request (if any) are from {{skill-ref:main}}. Invoking finish says the work is finished, and authorizes completing its issue and this cleanup, as it does after a merge: don't ask. Nothing here pushes a commit, opens a pull request, or merges anything; there's nothing to land.

Each write below is independent: one that fails is noted for the report, and the rest still run.

### The remote branch

Only when \`<remote>\`: it holds nothing \`<base>\` lacks, so deleting it loses no work. Keep it when branches are stacked on it: with a stacking entry, its \`downstack\` op's \`above\` is more than 0, or the source-control entry's \`childPrs\` op for \`<branch>\` lists any (one that fails keeps it too: an unread list isn't an empty one). Otherwise \`git push origin --delete <branch>\`; one that says the remote ref doesn't exist was already deleted, which counts as done. Never \`git branch -D\`, never switch branches, and never remove this worktree: as after a merge, the local branch stays for the person (or their workspace app's teardown).

### The issue

Running finish is the person saying this work is finished, so its issue moves to done here even though nothing merged: the work may have been in the tracker or in other services. Don't second-guess that from the empty branch, or from what the issue says is left: move it, and name anything that looks unfinished in the report. finish never cancels an issue.

\`{{command:configure}} get finish.issueOnMerge --optional\` is \`<issueOnMerge>\` (\`null\` reads as \`close\`).

**A merged pull request** (its work landed earlier: a finish that stopped after the merge, or a merge on the host): run {{flow:sync}} with the argument \`remote\` (and \`--leave-issue\` when \`<issueOnMerge>\` is \`tracker\` or \`leave\`: that merge is one the tracker's own integration saw), as finish's close-out after a merge does. It moves the issue to done and resolves the errors the pull request fixed, as far as each integration's \`level\` allows. A failure here goes in the report.

**No merged pull request** (none, or one closed unmerged): do that close-out here, through the same ops. Don't run sync for it: sync sets the issue's state from the pull request, so with none merged it would move the issue to todo or canceled, or file a new one.

1. **Integrations:** \`{{command:configure}} integrations issueTracker errorTracking --optional\`. ${USE_INTEGRATIONS} With no issue tracker, there's no issue: go on to the errors.
2. **Find the issue:** the first of these that loads with its entry's \`getIssue\` op: the one a sync recorded for this branch (\`{{command:sync}} issue\` prints \`{"branch", "issue"}\`), the closed pull request body's \`> Issue:\` line, the leftmost ref in the branch name an entry's \`issueRef\` op matches, or the one issue each entry's \`findIssue\` op finds for \`<branch>\` (several: change none, and list them in the report). A lookup that fails isn't an absence: change nothing on it, and lead the report with it, since the issue is still open.
3. **Move it to done:** its entry's \`updateIssue\` op with only \`<state>\` \`done\`; leave the title, description, and fields out. Both \`close\` and \`tracker\` move it: \`tracker\` leaves the move to the tracker's own integration, which acts on a merge, and there was none. Leave the issue as it is, and say why in the report, when:
   - it's already done (in any of the tracker's done states) or canceled;
   - \`<issueOnMerge>\` is \`leave\`;
   - its entry is at \`level\` \`link\`: the team lets flows only link its issues, after a merge too.
4. **Errors:** \`{{command:sync}} survey remote --base <base> --pr <none, or <N>:closed:false>\`, with \`--error-ref <ref>\` for each ref an error-tracking entry's \`issueRef\` op matches in this session or the closed pull request's body, as sync collects them; skip this with no error-tracking entry. Resolve each of its \`errorRefs\` with the \`resolveIssue\` op of the entry whose \`issueRef\` matches it, when that entry is at \`level\` \`resolve\`; at \`link\`, list it in the report for the team. One that fails goes in the report as \`Needs manual resolve: <ref>\`.

### Stop the dev server

\`{{command:server}} stop\`. It stops only one \`{{cmd}}server\` started in this worktree (and any it started for worktrees that are gone, as \`reaped\`), never one the person started by hand, and stopping none is fine; with the repo's own server manager (\`server.up\`), it runs the manager's \`server.down\` for this worktree instead. It runs the repo's \`server.stopped\` hooks itself. Keep what it prints for the report, with any hook in its \`hooks.failures\`.

### The repo's teardown

\`{{command:hooks}} run finish.cleanup --flow finish --mode cleanup --branch <branch> --outcome <success, unless a write above failed, else failure>\`, with \`--pr <N>\` when there's a pull request. ${HOOK_RESULTS} When the config sets no \`finish.cleanup\`, it runs the \`cancel.after\` hooks in its place (the teardown cancel runs: a database branch, dev servers, a closed marker), whatever cancel modes they name, and its JSON's \`borrowed\` says so. A hook that's a prompt comes back as \`agent\`, not in \`ran\`: do its task, reading what a borrowed one says about cancel as about this cleanup, and count it as a hook that ran, since the call that resumes after it can print an empty \`ran\`. This is where the repo's own resources go; the \`finish.after\` hooks don't run in this mode, since they're written for a merge.

Then the general \`after\` hooks, as the hooks rule above says: \`--mode cleanup\`, and without \`finish.after\`.

### Report

Lead with anything that needs attention: a failed write, a failed teardown hook, a failed close-out, an issue still open that finish couldn't move. Then:

- **Nothing to land:** why (no commits ahead of \`<base>\`, at its short sha; nothing uncommitted; and no pull request, or #<N> merged or closed, with its URL). Nothing was pushed, opened, or merged.
- **Remote branch:** deleted, already gone, none, or kept (branches stacked on it, with their pull requests).
- **Issue:** \`Moved [<ID>: <title>](<URL>) to done.\` When it didn't move, the same link with its state and why: already done or canceled, \`finish.issueOnMerge\` is \`leave\`, left to the tracker (a merged pull request, with \`tracker\`), or \`<ID> is still <state>: this repo's config has <tracker> at level link, so finish can't move it. Mark it done by hand, or run {{cmd}}configure <integration> to set it to track.\` No issue found, or no tracker: say so.
- **Errors:** resolved, and any to resolve by hand; leave the line out when there were none.
- **Dev server:** the dev server \`{{cmd}}server\` had started here, stopped (its \`pid\` and \`command\`), with any \`reaped\` ones; leave the line out when it stopped none.
- **Teardown:** each hook that ran at \`finish.cleanup\` and how it went, saying when they were \`cancel.after\`'s, run in its place, and including each prompt whose task you did. None configured (no call printed \`borrowed\`, \`agent\`, or anything in \`ran\`): \`<owner>/<repo>'s .agent-flows/config.json sets no teardown hooks for this (finish.cleanup, or cancel.after), so anything it set up for the branch (a database branch, a daemon) is still there.\`
- **Local:** still on \`<branch>\`; deleting it and its worktree is the person's call.`,
          next: null,
        },
      ],
    },
  ],
})
