import type { Flow } from "@agent-flows/core"
import {
  CAPPED_CHECK,
  CHECK_LOG_NAME,
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  HOOK_RESULTS,
  HOOKS_COMMAND,
  hooksInvariant,
  migrationRule,
  RELEVANT_TESTS,
  REQUIRE_CONFIG,
  SAFE_CHECKS,
  STACK_PARENT,
  UNKNOWN_FLAGS,
  USE_INTEGRATIONS,
} from "./kit.ts"

// The bar every automatic fix clears, said once and pointed to from each step.
const CONFIDENCE =
  "**Every fix must be high-confidence; if it isn't, stop and ask.** High-confidence: a lint, format, or type error with one obvious fix; a test that fails because the test itself is out of date with a change the branch meant to make; a version bump or changelog entry a check requires, made with the repo's own command for it, at the smallest level; generated files regenerated with the repo's command; a missing database migration, created as the migrations policy allows; an automated reviewer's suggestion that is mechanical and unambiguous (a rename, a null check, a missing `await`). Stop and ask when: a test fails for a reason that needs a change to source logic; a type error means a real API change; a review comment needs a judgment call (architecture, scope, behavior); the same failure survives a fix attempt; the failure is in infrastructure, is flaky, or is in code the branch doesn't touch; a version bump past the smallest level looks warranted; it involves a database migration in any other way, or a dependency or toolchain version; anything unfamiliar. The bar: if you'd write a comment apologizing for a wrong guess, don't make the guess. Hand it back."

export const readyFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "ready",
  title: "{{cmd}}ready",
  frontmatter: {
    description:
      "Take finished branch work to a ready, green pull request: scoped local cleanup and checks, commit, publish, mark it ready, and fix CI with high confidence. Not for merging, reviewing, or one-off checks.",
    argumentHint: {
      deriveFromModes: true,
      suffix:
        "[--review | --no-review] [--skip <steps>] [--ignore-check <pattern>]...",
    },
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
    sync: {
      description:
        "`upstream` fetches the branch's remote tip and says what's on it that HEAD lacks, for the push after a catch-up by rebase",
      args: "<subcommand>",
    },
    ready: {
      description:
        "`mark` records that ready ran on the branch, for finish; `plan` scopes the branch (merge base, changed files, touched packages and their check scripts, agent instructions, the config's ready commands, and the steps to skip and CI checks to ignore); `ci start`, `ci record`, and `ci wait` track each pushed commit's CI pass: settled, timed out, new failures, and fixes that didn't work",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: {
    // Help and the local cleanup stay inline; publishing and the CI pass
    // load only once the branch is clean.
    mode: { default: "split-chain" },
    inlinePhases: ["main"],
  },
  entries: {
    default: "main/prepare",
    loop: "main/prepare",
    draft: "main/prepare",
    help: "main/help",
  },
  defaultMode: "default",
  modeHints: {
    default:
      "Run the full pipeline: local cleanup, sync local, publish and mark the PR ready, sync remote, then one CI fix pass.",
    loop: "Same pipeline, then babysit CI until every check is green or progress stalls.",
    draft:
      "Same pipeline, but leave the PR a draft: everything except marking it ready.",
    help: "Show usage and exit without running the pipeline.",
  },
  intro:
    "Take a branch from \"I think I'm done\" to \"this pull request is ready and green.\" It bundles scoped local cleanup (what must change together, tests, the repo's own fix and check commands for what the branch touches), `{{cmd}}sync local`, the push and the draft-to-ready flip, `{{cmd}}sync remote`, and a CI fix pass into one command. Local checks cover what the branch touches; CI stays the full-suite backstop. The two sync calls bookend the publish on purpose: `local` commits the cleanup without touching anything remote, publish pushes and marks the pull request ready in one beat, and `remote` refreshes the pull request body and its issue against the published state (so the issue moves to in review). Every vendor-specific action goes through the repo's configured integrations (`{{cmd}}configure`), so the same skill works with any source-control host and CI, with or without a stacking tool. Any step can be skipped, and any CI check ignored, from the config's `ready` section or for one run with `--skip` and `--ignore-check`.",
  invariants: [
    `This command fixes CI failures itself. ${CONFIDENCE}`,
    "**Act through the integrations' ops.** Pull requests, checks, logs, review threads, and stacks are reached only through the ops `configure.ts integrations` returns, run as given. Plain `git` is fine for everything local.",
    "**Sync owns the pull request's body and the issue.** Ready never writes either; it runs `{{cmd}}sync` for them.",
    "**Never rewrite pushed history yourself, and never force-push,** except a `--force-with-lease` push: when a stacking integration's `submit` fails on a branch it rebased, or, with the config's `sync.catchUp` `rebase`, of the branch sync rebased, leased on the remote tip `upstream` read. Without a stacking integration, sync catches up (by merging, unless `sync.catchUp` is `rebase`); with one, its `restack` and `submit` ops own the rebase and the push.",
    "**Never use destructive escapes** (`git reset --hard`, `git rebase --abort`, `git stash`, `git push --force` without `--force-with-lease`) to get out of a conflict.",
    "**Never run a command with side effects outside the checkout** to check the branch: nothing that deploys, publishes, migrates or writes to a database, or calls a shared service (the migrations policy says when a local dev database is fine). Read a script before running it when its name doesn't make that plain.",
    migrationRule("stop and tell the user"),
    "**Never move a dependency or toolchain version** to make a check pass. That's the team's decision: surface it.",
    "**Only change tests when fixing a failing test**, never source. A test that shows a source bug is the user's to look at.",
    hooksInvariant("ready", {
      afterPoint: true,
      extra: "--base <mergeBase> --pr <the pull request's number>",
    }),
  ],
  phases: [
    {
      id: "main",
      title: "Local cleanup",
      stepStyle: "headers",
      steps: [
        {
          id: "help",
          kind: "action",
          title: "Help shortcut",
          preamble: true,
          body: `If mode is \`help\`, print the block below verbatim and exit. No reads, no writes.

\`\`\`
{{cmd}}ready  [loop | draft | help] [--review | --no-review]
              [--skip <steps>] [--ignore-check <pattern>]...

Modes:
  default  One full pass: local cleanup, sync local, publish (push and
           mark ready), sync remote, one CI fix pass. Doesn't wait for
           the run its fixes start.
  loop     Default, then: fix failures locally as they appear, wait for
           the run to settle, rerun the local checks, push all fixes at
           once, and repeat until green or progress stalls.
  draft    Leaves the pull request a draft. Everything else still runs.
  help     Show this and exit.

Flags:
  --review                  Ask the configured code reviewer for a review
                            of the published commit (it may cost a run)
  --no-review               Don't, even when the config asks for one on
                            every run
  --skip <steps>            Skip steps for this run, comma-separated:
                            cleanup, tests, fix, checks, local (those
                            four), ci, reviews, all (every step: only
                            commit, publish, and sync)
  --ignore-check <pattern>  Don't wait on or fix CI checks whose name
                            matches (* is any run of characters).
                            Repeatable

Steps (all modes):
  1. Local cleanup: scope the branch, update what must change with it
     (cleanup) and its tests (tests), then the repo's fix and check
     commands for what it touches (fix, checks)
  2. {{cmd}}sync local: commit and catch up to the base, no push
  3. Publish: push, open the pull request if there's none, mark it
     ready (not in draft)
  4. {{cmd}}sync remote: refresh the pull request body and its issue
  5. CI: wait for the checks (ci), and read automated reviewers'
     threads and a requested review's findings (reviews); fix what's
     high-confidence, push once

It uses the integrations in .agent-flows/config.json: source control
for the pull request, its checks, and its review threads (at write
level), a stacking tool when there is one, and a code reviewer when
one is configured (codeReview: at \`every\` it reviews every run, at
\`request\` only runs with --review). The config's \`ready\`
section can name the fix and check commands; otherwise it runs the
scripts of each package the branch touches, as the repo's agent
instructions say. Its \`migrations\` says what happens when a schema
change has no database migration: \`create\` generates it, \`ask\` stops
for you; unset, the agent instructions decide, else it stops. Its
\`skip\` and \`ignoreChecks\` lists apply to every run; the flags add
to them. Its \`before\`, \`beforePublish\`,
\`beforePush\`, \`beforeFixPush\`, and \`after\` hooks, and the general
ones in the \`hooks\` section, run whatever is skipped.
\`\`\``,
          next: null,
        },
        {
          id: "prepare",
          kind: "action",
          title: "Local cleanup",
          refName: "local cleanup",
          commandCalls: ["configure", "hooks", "ready"],
          body: `Parse the argument for a mode keyword (\`loop\`, \`draft\`, \`help\`). No keyword means default mode.

**Flags:** take \`--skip <steps>\` (comma-separated, may repeat) and \`--ignore-check <pattern>\` (may repeat) out of the arguments, for the plan below, and \`--review\` or \`--no-review\` (not both: that's a usage error) for the code review. ${UNKNOWN_FLAGS} Read plain words the same way: "don't write tests" is \`--skip tests\`; "skip the local checks" is \`--skip local\`; "don't wait for CI" or "just push it" is \`--skip ci\`; "ignore the review bots" is \`--skip reviews\`; "skip everything" or "just publish it" is \`--skip all\`; "don't wait on the Vercel preview" is \`--ignore-check 'Vercel*'\`; "get it reviewed" or "ask for a code review" is \`--review\`; "no review this time" is \`--no-review\`.

Stop the whole flow and tell the user if any part of this step leaves something unresolved (a check it couldn't fix, a source bug a test found, a change elsewhere that needs judgment, a migration the policy leaves to them). Don't go on to sync with known-broken local state.

### 1a. Survey

1. **Base branch:** \`{{command:configure}} get repo.baseBranch\` prints \`{"values": {"repo.baseBranch": "<base>"}}\`. ${REQUIRE_CONFIG} When \`git branch --show-current\` is a branch \`{{command:configure}} get repo.protectedBranches --optional\` lists, stop: \`Refusing to ready <branch>: it's protected (repo.protectedBranches). Check out a feature branch first.\`
2. **Integrations:** \`{{command:configure}} integrations sourceControl stacking codeReview --optional\`. ${USE_INTEGRATIONS}
   - **Source control:** keep the entry whose repository (from its \`values\`) is this checkout's \`origin\` in \`git remote -v\`. With none, stop: \`No configured source-control repository is this checkout's origin. Run {{cmd}}configure sourceControl, then re-run.\` With one at \`level\` \`read\`, stop too: \`The team uses <entry> read-only, so ready can't push, mark pull requests ready, or resolve review threads. Run {{cmd}}configure <integration> to change that.\`
   - **Stacking:** the first entry, if any.
   - **Code review:** the entries that review this run, \`<reviewers>\`: every one with \`--review\`, else the ones at \`level\` \`every\`, none with \`--no-review\`. With \`--review\` and no entry, stop: \`No code reviewer is configured. Run {{cmd}}configure codeReview, then re-run.\` A requested review costs a run and posts on the pull request, so never request one the level and flags don't call for.
3. **Pull request:** the source-control entry's \`currentPr\` op: \`<pr>\` is its number, or none.
4. **Parent:** ${STACK_PARENT}
5. **Scope:** \`{{command:ready}} plan --base <landed, else parent>\`, plus each \`--skip\` and \`--ignore-check\` from the flags as given (quote each pattern for the shell), fetches the parent and prints JSON: \`mergeBase\` (keep it as \`<mergeBase>\` for the whole flow, so a base that moves meanwhile doesn't change the scope), \`ahead\`, \`dirty\`, \`changed\` (every file the pull request will hold: committed since the merge base, uncommitted, and untracked), \`packages\` (each touched package's directory, manifest, how to run its scripts, and its fix and check scripts), \`instructions\` (the agent instruction files at the root and above each changed file, then the path-scoped rule files, \`.claude/rules/\` and \`.cursor/rules/\`, whose globs match a changed file), \`commands\` (the config's \`ready\` section, with \`{base}\` and \`{files}\` filled in: \`fix\`, \`checks\`, the \`tests\` template with \`{tests}\` still in it, and \`dropped\`, the commands left out because their \`{files}\` matched no changed file), \`skip\` (the steps this run skips: the config's \`ready.skip\` and the flags'), \`ignoreChecks\` (the CI check patterns this run ignores: the config's \`ready.ignoreChecks\` and the flags'), \`ci\` (\`timeoutMinutes\`, how long a CI pass waits, as \`<ciTimeout>\`; \`maxPasses\`, the most passes a \`loop\` run makes, when the config sets one; \`requiredChecks\`, the checks every wait holds out for until they report, which \`ci wait\` and \`ci record\` read from the config themselves, as they do \`settleGraceSeconds\`, \`requireChecks\`, and \`rollupChecks\` when the config sets them; \`fixPushChecks\` \`failed\` when the config's \`ready.fixPushChecks\` is \`failed\`; and \`noCiConfig\` when the repo has no CI config at all, so an empty check set reads as no CI after one poll rather than 3 minutes), \`migrations\` (the \`policy\` for database migrations, \`ask\`, \`create\`, or \`unset\`, and the config's \`command\` that generates one), and \`logDir\`. Keep \`skip\` and \`ignoreChecks\` for the whole flow: every step below names the \`skip\` entry that turns it off. When \`skip\` has \`reviews\`, \`<reviewers>\` is empty: nobody would read the findings (say so in the report when \`--review\` asked for one). If it fails because HEAD is detached, stop and tell the user to check out a branch; because it couldn't fetch the base branch, relay its message and stop (scoping against a stale base would pull in work that's already merged); because it can't skip a step, relay its message and the usage block from \`help\`, and stop.
6. **Anything to publish?** With no pull request, \`ahead\` 0, and \`dirty\` false, stop: \`Nothing to publish: no pull request, and no work ahead of <parent>.\`
7. **Mark the run:** \`{{command:ready}} mark --mode <mode>\` records that ready ran on this branch, so \`{{cmd}}finish\` doesn't run it again.
8. **The repo's \`before\` hooks:** \`{{command:hooks}} run ready.before --flow ready --mode <mode> --base <mergeBase> --pr <pr>\` (leave \`--pr\` out with no pull request). ${HOOK_RESULTS} They run whatever \`skip\` says: they're the repo's own requirements, not ready's steps. When they changed files, run the scope (5) again, with the same flags, so the steps below see them.

Read every file in \`instructions\` you haven't already: they're where the repo says what must change together and how to check it, and they win over anything below, except a \`migrations.policy\` of \`ask\` or \`create\`, which the config set.

### 1b. What must change together

**Skip when \`skip\` has \`cleanup\`.** Walk the changed files against the repo's rules, from the agent instructions first, then the repo's own evidence:

- **Docs:** a change to a public API, a command, a config field, or an install step, and the docs or README that describe it.
- **Mirrors:** files the instructions say are kept in step (two implementations of one interface, a rule written in two places, one skill per host).
- **Generated files:** output the repo commits (built skills, clients, lockfiles); regenerate it with the repo's command when its source changed.
- **Version and changelog:** a bump or changelog entry the repo's instructions or CI require for a package the branch changed, made with the repo's own command, at the smallest level.
- **Schema:** a schema change with no matching migration. Go by the migrations policy: create it and review the file (the local sync commits it with the branch), or stop and tell the user.

Fix what's missing when it's straightforward; flag it when it needs judgment. Only flag what genuinely applies (a dev-dependency bump doesn't need docs). Keep this quick.

### 1c. Tests

**Skip when \`skip\` has \`tests\`.** Find source files in \`changed\` with new or changed behavior and no matching test change. Write or extend tests for that behavior, following the package's test conventions. When a test shows a source bug, flag it; don't change the source to make it pass.

### 1d. Fix, then check

**Skip the fix commands when \`skip\` has \`fix\`, and the check commands when it has \`checks\`;** with both, skip this step. Skipping \`checks\` doesn't skip CI: that's \`ci\`.

**Which commands:** the config's \`commands\` when \`commands.configured\` is true: \`fix\` then \`checks\`, from the repo root, as given, then \`tests\` when it's there, with \`{tests}\` replaced by the relevant test files below (each shell-quoted, space-separated; with none, skip it and say so). Name the commands in \`dropped\` in the report as not needed for this branch. Otherwise, per touched package, what its agent instructions say to run before committing, else its own scripts from \`packages\`: fix scripts first (\`lint:fix\`, \`format\`, \`fix\`), then checks in this order: lint and type checks (\`lint\`, \`check\`, \`validate\`, \`typecheck\`, \`tsc\`), the **relevant tests**, then \`build\` when the package builds something the checks read. For a package with no scripts (\`manifest\` not \`package.json\`), use its toolchain's usual lint and test commands as its instructions name them. A root package (\`dir\` \`.\`) runs only when its own files changed, unless the instructions say its scripts cover the others.

**Relevant tests, not the suite:** ${RELEVANT_TESTS}. After a failure, rerun only the failing files until they pass. Run a package's whole suite only when the user asks, or to reproduce a CI-only failure that can't be isolated: CI runs the full suite after publishing.

**Order and concurrency:** run every fix command (and generators, and the edits from 1b and 1c) before any check starts, since a check must not read files still being rewritten. Then run independent packages' checks at most two at a time, each package's in order, building a shared package before the ones that use it. Keep going with other packages after a failure, but skip the ones that depend on a package that failed.

${SAFE_CHECKS}

**Keep the output out of context.** Run every check (not fix commands, whose short output says what they changed) as:

\`\`\`bash
${CAPPED_CHECK}
\`\`\`

${CHECK_LOG_NAME} On success that shows up to 20 warning and error lines from anywhere in the log, then its summary; on failure, the last 200 lines. Fix warnings as well as errors (CI often treats some as failures), and rerun the package's lint after the last fix until it reports nothing.

### 1e. Rescan

Skip when \`skip\` has both \`fix\` and \`checks\`: there's nothing to run for new packages. Otherwise run \`{{command:ready}} plan --base <landed, else parent>\` again, with the same flags. When the edits above touched packages that weren't in \`packages\` before, run 1d for them. This rescan is what keeps a stale first plan from skipping files the cleanup itself changed.

### 1f. Before publishing

\`{{command:hooks}} run ready.beforePublish --flow ready --mode <mode> --base <mergeBase> --pr <pr>\` (leave \`--pr\` out with no pull request), whatever \`skip\` says. ${HOOK_RESULTS} Sync commits what they change with the rest. When they changed source files and \`skip\` doesn't have \`checks\`, rerun 1d's checks for those packages first.`,
          next: {
            byMode: {
              default: "run/sync-local",
              loop: "run/sync-local",
              draft: "run/sync-local",
              help: null,
            },
          },
        },
      ],
    },
    {
      id: "run",
      title: "Run",
      stepStyle: "headers",
      steps: [
        {
          id: "sync-local",
          kind: "action",
          title: "Sync (local pass)",
          refName: "sync local",
          body: `Run {{flow:sync}} with the argument \`local\`: follow it through rather than redoing its steps. It commits pending work (the cleanup included), catches up to the base, and leaves the branch ahead of its remote; \`local\` never pushes, opens a pull request, or touches the issue. The publish step owns the push.

When sync stops (a conflict it needs you for, a hook it couldn't satisfy), stop too and pass its message on.

**No-op rule.** When sync has nothing to commit or catch up, carry on: an existing pull request can still need marking ready, its body refreshed, review threads addressed, or CI fixed. Stop only when there's no pull request and nothing ahead of the base: there's no work to publish.`,
          next: "run/publish",
        },
        {
          id: "publish",
          kind: "action",
          title: "Publish",
          refName: "publish",
          commandCalls: ["hooks", "ready"],
          body: `The source-control and stacking entries, \`<base>\`, \`<parent>\`, \`<mergeBase>\`, and \`<ciTimeout>\` are from 1a of {{skill-ref:main}}. Re-run \`currentPr\`: sync may have changed things.

### Before pushing

\`{{command:hooks}} run ready.beforePush --flow ready --mode <mode> --base <mergeBase> --pr <its number>\` (leave \`--pr\` out when \`currentPr\` found none), whatever \`skip\` says. ${HOOK_RESULTS} They see the commits sync just made. When they changed files, commit them (\`git add -A\`, then a message in the repo's convention) before the push, so the commit they checked is the one published.

### Push

Skip the push when the branch's remote has this exact commit: \`git fetch origin <branch>\` and \`git rev-parse HEAD\` equals \`git rev-parse origin/<branch>\`.

- **With a stacking integration:** its \`submit\` op. It pushes and opens the pull request as a draft when there's none, and leaves an existing one's title, body, and draft or ready state alone. When it says the branch isn't tracked, run its \`track\` op with \`<parent>\`, then \`submit\` again. When it fails for another reason than a conflict (the tool's own API or sign-in), push anyway with \`git push --force-with-lease -u origin HEAD\` (the stacking tool rebased the branch, and the lease refuses to overwrite work pushed since the last fetch), and say so in the report. Keep the stacking tool's URL for the pull request when it prints one.
- **Without one:** \`git push -u origin HEAD\`. If it's rejected because the remote branch moved, \`git fetch origin <branch>\`, \`git merge --no-edit origin/<branch>\`, resolve as sync does, and push again. Never force. With the config's \`sync.catchUp\` \`rebase\`, a rejection goes by the next bullet instead.
- **Without one, when \`git push\` is refused as not a fast-forward and the config's \`sync.catchUp\` is \`rebase\`** (\`{{command:configure}} get sync.catchUp --optional\`; sync rebased the branch): \`{{command:sync}} upstream\`. When its \`missing\` isn't empty, someone pushed to the branch since: run {{flow:sync}} with \`local\` again (it folds their commits in before rebasing), then push again. Otherwise \`git push --force-with-lease=<branch>:<its remote> -u origin HEAD\`, the lease naming the tip it read; when that's refused, start this bullet over. Never \`--force\`, and never \`--force-with-lease\` without the tip.

### Pull request

When there's still none (no stacking integration, or one whose \`submit\` didn't open it): the \`prCreate\` op with \`<base>\` \`<parent>\`, a title in the repo's convention (its agent instructions, then the shape of recent subjects on the base, \`git log -20 --format=%s <parent>\`), and an empty body file. The remote sync below writes the body; anything put there now would survive it as text outside sync's block. Quote the title for the shell: single quotes, with any \`'\` written as \`'\\''\`.

Then the \`prMergeability\` op: \`pending\` → wait 3 seconds and ask again, up to 3 times, then treat it as clean; \`conflicting\` or \`behind\` → run {{flow:sync}} with \`local\` once more, push again, and ask again. Still not clean: stop and show the user what the op returned.

### Mark ready

**Skip in \`draft\` mode**: the pull request stays a draft. Otherwise, when \`currentPr\` says it's a draft, the \`prReady\` op. Already ready: nothing to do; note it for the report.

### Start the CI pass

**Skip when \`skip\` has \`ci\`:** no pass, no waiter.

\`<sha>\` is \`git rev-parse HEAD\`, the commit just published. Run \`{{command:ready}} ci start --sha <sha> --first\`: it starts this run's first pass (its \`<ciTimeout>\`-minute clock, and the record later snapshots are compared against). Print \`Ready CI pass <pass>: waiting up to <ciTimeout> minutes for <short sha>.\`

When the \`checks\` op has a \`script\` variant that runs here, start the waiter now, in the background if this host can run a command in the background, so the remote sync overlaps the wait:

\`\`\`bash
{{command:ready}} ci wait --sha <sha> --command '<the checks op's script variant, with <sha> filled in and <parent> as <base>>' [--ignore-check '<pattern>']...
\`\`\`

with an \`--ignore-check\` for each entry of \`ignoreChecks\` from 1a of {{skill-ref:main}}. Giving the \`checks\` op the pull request's base (\`<parent>\`) has it mark the checks merging there requires and list a required one that hasn't reported yet as pending, so a quick check settling first can't read as the whole run; ready still waits on every check. It polls every 30 seconds until every check settles or the pass times out, prints \`[ready-ci]\` progress and each new failure to stderr, and the final report to stdout. Read its progress at least once a minute and relay it in one line. Keep its handle: the CI step joins it, and never starts a second waiter for the same commit. Pinning it to the local \`<sha>\` keeps a lagging pull request head from making it watch the previous commit. When the host limits how long one command runs, add \`--max-wait <a bit under that limit>\` and run it again until it settles: the pass's clock started at \`ci start\`, so a rerun keeps the same deadline.

### Request the code review

**Only with \`<reviewers>\`** from 1a of {{skill-ref:main}}. For each, its \`requestReview\` op with the pull request's number as \`<pr>\` and \`git rev-parse HEAD\` as \`<sha>\`. Keep its \`requested\` as \`<requested>\` and its \`url\`; the CI step reads the review. Request once per run: the CI step's fix pushes never request another, since each one is a new paid run. A request that fails gets a one-line warning in the report, not a stop.`,
          next: "run/sync-remote",
        },
        {
          id: "sync-remote",
          kind: "action",
          title: "Sync (remote pass)",
          refName: "sync remote",
          body: `Run {{flow:sync}} with the argument \`remote\`. It refreshes everything outside the git tree against the published state: the pull request's body and title, the issue's description and Status, and the issue's state, which follows the pull request (now \`in review\` once it's ready; still \`in progress\` in \`draft\` mode). It never commits, pushes, or creates a pull request, so the push above has to come first.

Run it even when the local sync and the publish changed nothing: an already-published pull request can still need its links or issue state refreshed. When it fails, say so in the report and carry on to CI: the remote sync can be re-run on its own.`,
          next: "run/ci",
        },
        {
          id: "ci",
          kind: "action",
          title: "CI",
          refName: "ci",
          commandCalls: ["hooks", "ready"],
          body: `Read every check and the automated reviewers' threads, fix what's high-confidence, push, and in \`loop\` mode repeat. ${CONFIDENCE}

**Skips** (\`skip\` and \`ignoreChecks\` from 1a of {{skill-ref:main}}):

- \`ci\`: don't wait for the checks, read their logs, or fix them. With \`reviews\` too, skip this step and go to the report. Otherwise handle only the automated reviewers' threads and the requested reviews, once: wait for the reviews as below, read them, fix and push as below (with no \`ci start\` after the push), resolve what shipped, and go to the report. \`loop\` mode has no run to watch, so it makes this one pass.
- \`reviews\`: don't read, fix, or resolve review threads, and a green pass doesn't wait on them (no review was requested either).
- \`ignoreChecks\`: pass an \`--ignore-check\` for each to every \`ci wait\` and \`ci record\`. Those checks aren't waited on, counted, or failed; the report lists them as \`ignored\`. Never fix an ignored check, even when its failure is plain.

**Settled** means every check has reached \`pass\`, \`skipping\`, \`fail\`, or \`cancelled\`; a \`pending\` check isn't settled, and CI is green only once every check settled with none failed. In \`loop\` mode, prepare fixes for visible failures while other checks still run, but **never commit or push until the commit's checks have all settled**: that keeps the rest of the run's signal and puts every fix from it in one push. A pass waits at most \`<ciTimeout>\` minutes (1a of {{skill-ref:main}}); past that, list what's still pending (\`Timed out waiting for checks to settle (<ciTimeout>m). Still pending: <names>. These may need manual inspection.\`) and exit without pushing partial fixes. A report's \`missing\` lists required checks that haven't reported at all: they're pending too. With \`ready.settleGrace\`, a set with nothing pending is \`settling\` until it has held still that long, so a check that registers late still counts.

### Wait for the checks

Join the waiter the publish step started. When there's none (the op has no \`script\` variant that runs here, or its handle was lost), wait in the foreground: with a \`script\` variant, \`ci wait\` as in the publish step; without one, every 30 seconds run the \`checks\` op for \`<sha>\` and \`<parent>\` as \`<base>\`, write its JSON (in the shape the op describes) to a file, and run \`{{command:ready}} ci record --sha <sha> --file <file>\` (with the \`--ignore-check\` flags), until it says \`settled\` or \`timedOut\`. Never poll with a second waiter for the same commit.

Each report has \`settled\`, \`timedOut\`, \`green\`, \`noChecks\`, \`counts\`, \`pending\`, \`failures\` (each with its \`name\`, \`state\`, \`link\`, \`log\`, and \`codeScanning\` for a code-scanning check), \`newFailures\` (not reported before in this pass), \`stalled\`, \`noProgress\`, \`rollupFailures\` (failed checks in \`ready.rollupChecks\`, which only gather the others), \`ignored\` (checks left out by \`ignoreChecks\`), \`missing\` (required checks not reported yet, counted as pending), \`settling\`, and \`awaitingChecks\`. Use them as given: the last report once settled is the authority for this pass.

- \`noChecks\`: nothing reported on the commit within 3 minutes (one 30-second poll when the plan's \`ci\` has \`noCiConfig\`), so the repo runs no CI on it, or every check reported is ignored. Say which in the report and skip to the review threads.
- \`timedOut\`: list \`pending\` and stop as above. With \`awaitingChecks\` true, nothing reported at all, and \`ready.requireChecks\` says every commit runs CI: stop, \`No CI check reported on <short sha> within <ciTimeout> minutes, and ready.requireChecks needs one to. Check that CI ran on the commit.\`
- \`stalled\` not empty: checks a fix was pushed for failed again. The fix didn't work: stop and hand them to the user with their logs. Don't push again.
- \`noProgress\`: this run's previous pass settled with failures, and every one of them failed again, so nothing the last push did turned a check green. Stop and hand the failures to the user, as for \`stalled\`. Don't push again.

In \`loop\` mode, act on each \`newFailures\` entry as it arrives (from the waiter's \`[ready-ci]\` lines or a record): read its log, categorize it, and prepare a high-confidence fix **locally only**.

### Read the failures

For each failure with a \`log\`, the \`checkLog\` op with \`<log>\`; read logs for failures visible at the same time in parallel, but edit files one at a time. A failure with \`codeScanning\` (CodeQL and other static analysis) has no log: its findings are the \`codeScanningAlerts\` op's for the pull request, read in its place, each alert's \`rule\`, \`path:line\`, and \`message\` standing for the log's error. Any other failure with no \`log\` is an outside service's status: its \`link\` is all there is, so name it in the report rather than guess at it.

**Rollups:** never fix a check in \`rollupFailures\`, or read it as a failure of its own: it only reports the others' results. Work the failing checks it gathers instead, and leave it out of \`--fixed\`. When it's the only failure (what it gathers isn't on the commit, or passed), stop and name it with its \`link\`: whatever failed under it is out of ready's sight.

Then, unless \`skip\` has \`reviews\`, the \`reviewThreads\` op for the pull request. A thread is an **automated reviewer's** when its first comment's author is a bot, or is a reviewer the repo's agent instructions name as automated. Read only those threads' comments; leave people's threads to the people (count them for the report). Do this once per settled pass, not on every poll.

**Requested reviews**, for each review the publish step requested that no pass has read yet (in \`loop\` mode, one still running carries over to the next pass): its \`reviewResult\` op with \`<pr>\` and \`<requested>\`. While it's \`pending\`, ask again every 30 seconds alongside the checks, until it's \`done\`, \`failed\`, \`missing\`, or \`skipped\`, or the pass's \`<ciTimeout>\` minutes run out; then it's still running: give its \`run\` in the report, and don't hold the pass for it. \`failed\`, \`missing\`, and \`skipped\` go in the report with the run (\`missing\`: no run picked the request up, so check the workflow's trigger; \`skipped\`: the workflow woke for it, and its condition turned the request away, so check the mention it matches); none is a stop. A \`note\` (the run matched only loosely) goes in the report too. On \`done\`, read its \`findings\`: each is a comment or review summary that may hold several points, so take them one point at a time. Its inline comments are threads by a bot, already read with the threads above.

### Categorize

| Bucket | Trigger | What to do |
|---|---|---|
| **Local check miss** | A lint, format, type, test, or build check fails on code the branch touched | Reproduce the one failing check or test file locally with the command chosen in 1d of {{skill-ref:main}}, fix it, and keep it local until the batch push. Run the cleanup again only when the failure shows its scope missed something |
| **Required bookkeeping** | A check says a version bump, changelog entry, or regenerated file is missing | Make it with the repo's own command, at the smallest level. A bigger bump looks warranted: stop |
| **Automated review** | An unresolved thread from an automated reviewer, or a point in a requested review's findings | A mechanical, unambiguous suggestion: apply it, and resolve the thread after the push (a finding in a comment has no thread to resolve: the report lists it as fixed). A judgment call, or a point that's only an observation: hand it back, without stopping the other fixes |
| **Code scanning** | An open alert on a failed \`codeScanning\` check | A mechanical alert with one obvious, behavior-preserving fix on code the branch touched (an unused variable or import, a missing \`await\`): fix it like a local check miss. Anything that takes security judgment (an injection, an auth or permission check, crypto, secrets, data exposure, a sanitizer) or a dismissal: stop, with the alert's \`url\` |
| **Migration or schema** | A check finds a schema change with no migration, or a migration problem | No migration, and the migrations policy is to create it: create it and review the file. Anything else (the policy is to ask, or an existing migration is the problem): stop |
| **Dependency or toolchain version** | A check wants a dependency, runtime, or tool version moved or aligned | Stop: that's the team's decision |
| **Cancelled** | A check ended \`cancelled\` | Stop: don't read a cancellation as a pass |
| **Not the branch's** | Infrastructure, a flaky test, a timeout, or a failure in code the branch doesn't touch | Stop, with the check's name and log tail |
| **Other** | Anything else | Only a non-controversial fix (mechanical, one obvious correction, no source-logic judgment, no new dependency, no scope or infrastructure change). Otherwise stop, with the check's name and log tail |

On a **stop** bucket, don't attempt the uncertain fix and don't push any partial fix. In \`loop\` mode before the commit settles, note the blocker and keep waiting, so the report has every failure from that commit; surface them all together once it settles.

### Fix and push

Apply the high-confidence fixes in this order, so later ones build on earlier ones: local check misses, then a missing migration, then required bookkeeping, then automated review suggestions. After each bucket, \`git status --short\` must show a change; a fix that produced no diff is a stalled fix: stop and surface it.

Once the commit's checks have all settled, with no stop bucket and at least one fix, **rerun the local checks** on the batch before committing it, so a fix push never trades one failure for another: the fix commands, then the check commands, chosen as in 1d of {{skill-ref:main}} (the config's \`commands\`, else the touched packages' scripts with the relevant tests), run and capped the same way, minus what \`skip\` turns off there (\`fix\`, \`checks\`). Rerun them for every package the branch touches, not only the ones the fixes did. **With the plan's \`ci.fixPushChecks\` \`failed\`,** rerun only what the batch fixes: the fix commands on the files the fixes changed, then, for each failed check the batch fixes, the local command that runs what it runs (the lint of a lint check, the type check of a type check, the failing test files of a test check), in the packages the fixes touched; a CI failure with no local equivalent (a deploy, a service CI alone reaches) has none to rerun. CI runs everything on the push. A failure the batch caused gets a high-confidence fix and another rerun; one it didn't cause, or one that survives a fix, is a stop: report it and don't push. Then commit them in one batch: \`git add -A\`, then \`git commit -m "<message>"\` in the repo's convention (\`CI: address review comments\`, say), with attribution only as sync's commits have it (none at all when \`{{command:configure}} get repo.attribution --optional\` prints \`none\`).

Before each fix push, the repo's \`beforeFixPush\` hooks, whatever \`skip\` says: \`{{command:hooks}} run ready.beforeFixPush --flow ready --mode <mode> --base <mergeBase> --pr <the pull request's number>\`. ${HOOK_RESULTS} They see the batch just committed. When they changed files, commit them too (\`git add -A\`, then a message in the repo's convention), so the commit they checked is the one pushed. A \`stop\` here is a stop bucket: report it and don't push.

Push as the publish step does: the stacking entry's \`submit\`, else \`git push origin HEAD\`. The push leaves the pull request's draft or ready state alone. Then:

\`\`\`bash
{{command:ready}} ci start --sha <the new HEAD> --fixed <check name>...
\`\`\`

with a \`--fixed\` for each failed check the batch meant to fix, so the next pass can tell a fix that didn't work. When the config sets \`maxPasses\`, its output has \`capped\`: true means this is the run's last pass.

**Resolve review threads** only after that push succeeds: for each automated reviewer's thread whose fix is now on the remote, the \`resolveThread\` op. A thread whose fix stayed local (a stop, a failed commit or push) stays unresolved, so the host never claims an unshipped fix. Never resolve a person's thread. A resolve that fails gets a one-line warning, not a stop.

### Loop or exit

- **\`default\` and \`draft\` mode:** one pass. Go to the report; don't wait for the run the fix push started.
- **\`loop\` mode:** a stop bucket, a stalled fix, or \`noProgress\` ends it: report the blockers and exit without pushing. A fix push starts the next pass: print \`Ready CI pass <pass>: waiting up to <ciTimeout> minutes for <short sha>.\`, start one waiter for the new commit as the publish step does, and come back to *Wait for the checks*. A pass that settled green, with no automated reviewer's thread left unresolved and every requested review read (unless \`skip\` has \`reviews\`), ends it successfully. On a pass \`ci start\` said was \`capped\`, wait for it to settle and read it, but don't fix or push again: when it isn't green, report \`Stopped at the pass cap (<maxPasses>)\` with what's still failing. Report success only for a commit you saw go green; never because a number of passes or minutes went by.

\`loop\` mode is a long-running foreground task by design: the user asked you to sit on it. Run the waiter in the background only so you can keep fixing while it waits, never to end your turn and come back later.`,
          next: "run/report",
        },
        {
          id: "report",
          kind: "action",
          title: "Report",
          refName: "report",
          body: `Lead with anything that needs the user's attention: every stop bucket and stalled fix with the check's name and log tail, what you would have done and why you didn't, a failed remote sync, a timeout. Don't bury it under the rest. Then:

- **Open findings:** when any \`hooks.ts run\` this run printed an \`open\` list (a \`recheck: "report"\` hook's findings you left), \`Open (<hook>): <finding>\`, one line each, with the hook's log; leave the line out when there were none. They didn't stop ready, but they're the reviewer's to weigh.
- **Mode** that ran (\`default\`, \`loop\`, or \`draft\`), the steps it skipped, and the CI check patterns it ignored, each with where it came from (the config or a flag).
- **Local cleanup:** clean, fixed N things (what changed together, tests written, check fixes), each migration created (its path, the command, what it does, and whether it was applied to a local dev database), or surfaced N for the user; the packages checked and with which commands.
- **Sync (local):** committed, caught up (and any conflicts resolved, by file), or nothing to do.
- **Publish:** pushed or already published (and a \`submit\` that failed, with the push it fell back to); pull request opened or existing, with its URL in the stacking tool's app when \`submit\` printed one; marked ready, already ready, or left a draft in \`draft\` mode; its mergeability.
- **Sync (remote):** the pull request and issue URLs, the issue's state, and whether sync created the issue (and as a sub-issue of which) or updated an existing one, from its report.
- **CI:** in \`loop\` mode, the passes it waited on, the fix pushes, the final state of the checks, and which exit it took; otherwise, what the one pass fixed and pushed, and what's left for the next run. Pass and fail counts for the last settled commit, and the checks it ignored. With \`ci\` skipped: \`CI: skipped\`.
- **Review threads:** \`Automated review: N open / M resolved this run\`, always, even when both are 0, then one line per automated reviewer with threads on the pull request, named by its first comment's author (a bug-finding bot, say): \`<reviewer>: N open / M resolved\`. Then the number of people's threads still open. With \`reviews\` skipped: \`Automated review: skipped\`.
- **Code review:** for each requested review, \`Code review (<entry>) on <short sha>: <state>\`, with its run's link and its \`note\` (for \`skipped\`, say the workflow turned the request away, and to check the mention it matches); on \`done\`, the number of points it raised, fixed, and handed back (each handed-back point in a line, with its link), and its inline threads. None requested: \`Code review: not requested\`, and why when a reviewer is configured (its level is \`request\` and there was no \`--review\`, \`--no-review\`, or \`reviews\` skipped). A request that failed: its warning.`,
          next: null,
        },
      ],
    },
  ],
})
