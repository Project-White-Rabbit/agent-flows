import type { Flow } from "@agent-flows/core"
import {
  CAPPED_CHECK,
  CHECK_LOG_NAME,
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  flowDir,
  HOOKS_COMMAND,
  hooksInvariant,
  migrationRule,
  RELEVANT_TESTS,
  REQUIRE_CONFIG,
  SAFE_CHECKS,
  STACK_PARENT,
  USE_INTEGRATIONS,
} from "./kit.ts"

// What the reviewer is told. It only finds; the session confirms and fixes, so
// the code is never judged only by the one that wrote it.
const REVIEW_PROMPT = `You are reviewing code for correctness, with fresh eyes. Find what is actually wrong. Read only: never edit a file, run a command that writes, or touch a service. Read what you need from this checkout, the callers and tests of the code included.

**Branch:** \`<branch>\`, at the repo root \`<root>\`
**Files in scope:** <the scope's files, one per line>
**Reviewing:** <\`change\`: what this branch changed in those files | \`code\`: those files as they stand>
**The change** (\`change\` only): \`git diff <mergeBase> -- <files>\` shows committed and uncommitted work together. These files are untracked, so they aren't in it and are new in full: <the scope's files in \`git ls-files --others --exclude-standard\`, or none>
**What it's meant to do:** <the person's own words for the scope, the PR's title and body, and the commit subjects; whichever exist>
**The repo's rules:** read these first: <\`instructions\`>
**The repo's review rubric:** <\`<rubric>\` verbatim, or none>
**Checks failing now:** <each failing check and its log, or none>. Leads to explain, not findings by themselves.

Trace each path through real inputs: empty and missing values, a call that fails or times out, the same thing happening twice at once, stale state, a user who shouldn't have access. Look for:

- Wrong results, and behavior that regressed or doesn't do what it's meant to
- Data lost, corrupted, or shown to someone who shouldn't see it
- A caller, contract, or copy of the logic that had to change too and didn't
- Errors swallowed, unhandled, or validated wrongly
- Races, ordering, and stale state
- A test that passes while the behavior it names is broken
- A repo rule broken in a way that causes one of the above, and whatever the rubric says counts

Leave out: style, naming, and formatting; rewrites that would only be nicer; a missing test with no bug behind it; what might matter if the code were used some other way; and, when reviewing a \`change\`, problems it neither caused nor made worse.

For each finding, worst first:

- **Where:** \`path:line\`
- **Severity:** high (wrong results, lost or leaked data, or a crash in normal use), medium (wrong in a case that will come up), or low (real, but rare or minor)
- **Why it's real:** the input or state that triggers it, and what happens
- **Smallest fix:** the least change that makes it right

Report only what you can point to in the code. "No findings" is a good answer, and a better one than a padded list.`

export const auditFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "audit",
  title: "{{cmd}}audit",
  frontmatter: {
    description:
      "Check whether work is correct and fix what's wrong: the branch's changes, a PR checked out here, or the code you name. One pass, or with `loop`, again and again until a pass finds nothing to fix. Leaves its fixes uncommitted. Not for a read-only review (evaluate) or getting a PR green (ready).",
    argumentHint: {
      deriveFromModes: true,
      suffix: "[PR number or URL | files, or what to audit in words]",
    },
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
    sync: {
      description:
        "`upstream` fetches the branch's remote tip and says what's on it that HEAD lacks",
      args: "<subcommand>",
    },
    audit: {
      description:
        "`start` records the working tree before the first edit; `changes` lists what changed since, which of those files already had uncommitted edits, and a patch of it, and fails when another branch is checked out",
      args: "<subcommand>",
    },
    ready: {
      description:
        "`plan` scopes the branch (merge base, changed files) and gives the touched packages, agent instructions, and the config's check commands, for the paths in `--files` when given",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: {
    mode: { default: "split-chain" },
    inlinePhases: ["main"],
  },
  entries: {
    default: "run/scope",
    loop: "run/scope",
    help: "main/help",
  },
  defaultMode: "default",
  modeHints: {
    default:
      "One pass over the scope: audit, fix what's clearly wrong, check the fixes, report.",
    loop: "The same, then audit the updated code again, until a pass finds nothing to fix or it stops making progress.",
    help: "Show usage and exit without auditing.",
  },
  intro:
    "Check whether work is correct, and fix what isn't. The rest of the arguments, after the mode, say what to audit: nothing for everything on the branch (commits ahead of its base, uncommitted changes, and untracked files), a pull request, or plain words (files, a package, a feature, \"the retry code\"). A fresh reviewer looks for real bugs, this session confirms each one against the code, makes the smallest fix it's sure of, and runs the repo's checks on it. What needs the person's judgment is set aside for them, not guessed at. It sits between two siblings: `{{cmd}}evaluate` reads and gives a verdict, and changes nothing; `{{cmd}}ready` takes the branch to a green pull request, and doesn't go looking for bugs.",
  invariants: [
    "**Fix only what you're sure of.** Sure means the right behavior is settled by something you can point to (the caller's contract, a test, the docs, the repo's rules, what the person said they wanted) and one small fix gives it. **Set the finding aside for the person** when the right behavior is their call, or when the fix would change a public contract, rewrite broadly, touch a database migration beyond what the migrations policy allows, move a dependency or toolchain version, need a credential, or weaken a security check. If you'd write a comment apologizing for a wrong guess, don't make the guess.",
    migrationRule("set the finding aside for the person"),
    "**The person's uncommitted edits stay.** They may be half done, and they're part of what's audited. Build on them, and never revert, reformat, stage, or stash them: no `git checkout`, `git restore`, `git reset`, `git clean`, or `git stash`, and no repo-wide fixer. To undo a fix of your own, edit it back by hand.",
    "**Never commit, push, or write to a service.** The fixes stay uncommitted, for the person to look over; `{{cmd}}sync` or `{{cmd}}ready` publishes them. Pull requests are only read.",
    "**Only edit the branch audit started on.** Never check out another one.",
    "**Never make a check pass by weakening it:** no skipped or deleted test, loosened assertion, or silenced rule. Change a test only when the test itself is what's wrong.",
    hooksInvariant("audit", {
      extra: "--base <mergeBase> --pr <the pull request's number>",
      note: "Audit did its job when its result is `clean` or `fixed`.",
    }),
  ],
  phases: [
    {
      id: "main",
      title: "Main",
      stepStyle: "headers",
      steps: [
        {
          id: "help",
          kind: "action",
          title: "Help shortcut",
          preamble: true,
          body: `If mode is \`help\`, print the block below verbatim and exit. No reads, no writes.

\`\`\`
{{cmd}}audit  [loop | help] [scope]

Checks whether work is correct, and fixes what's clearly wrong.

Modes:
  default  One pass: audit, fix, check the fixes, report. The fixes
           themselves aren't audited again.
  loop     Audit, fix, check, then audit the updated code again, until
           a pass finds nothing to fix or it stops making progress.
  help     Show this and exit.

Scope:
  nothing              Everything on this branch: commits ahead of its
                       base, uncommitted changes, and untracked files
  1234, or a PR's URL  That pull request, when its branch is the one
                       checked out here
  anything else        The files you name or describe: src/retry.ts,
                       the billing webhook, the API client

loop stops when:
  - a pass finds nothing new to fix
  - a finding comes back after its fix
  - it stops making progress
  - a check fails and the right fix isn't clear
  - it reaches the pass cap: 6, or the config's audit.maxPasses
A finding that needs your call doesn't stop it: audit sets it aside,
fixes the rest, and asks at the end.

It never commits or pushes. Your uncommitted edits stay, with the
fixes on top of them; run {{cmd}}sync or {{cmd}}ready to publish.

To only read and get a verdict, use {{cmd}}evaluate. To get the branch
to a green pull request, use {{cmd}}ready.
\`\`\``,
          next: null,
        },
      ],
    },
    {
      id: "run",
      title: "Run",
      stepStyle: "headers",
      steps: [
        {
          id: "scope",
          kind: "action",
          title: "Scope",
          refName: "scope",
          commandCalls: ["configure", "sync", "ready", "audit"],
          body: `Nothing is edited in this step.

1. **Branch:** \`git branch --show-current\` is \`<branch>\`. Empty (HEAD is detached): stop, and ask the person to check out a branch.
2. **Config:** \`{{command:configure}} get repo.baseBranch\` prints \`{"values": {"repo.baseBranch": "<base>"}}\`. ${REQUIRE_CONFIG} Then \`{{command:configure}} get audit.maxPasses evaluate.instructions --optional\`: \`<maxPasses>\` (rounded down; \`null\` reads as 6), and the files with the repo's review rubric, whose text is \`<rubric>\` (\`null\`: none; name a missing file in the report and go on).
3. **Integrations:** \`{{command:configure}} integrations sourceControl stacking --optional\`. ${USE_INTEGRATIONS} Keep the source-control entry whose repository (from its \`values\`) is one of this checkout's remotes in \`git remote -v\`, and the first stacking entry; either may be missing.
4. **Pull request:** with a source-control entry, its \`currentPr\` op: \`<pr>\` is the open pull request it finds, or none. Its title and body say what the work is meant to do.
5. **What to audit,** from the arguments after the mode:
   - **Nothing:** the whole branch. \`<reviewing>\` is \`change\`.
   - **A bare number or a pull request's URL:** audit it only when it's \`<pr>\`, the open pull request of the branch checked out here; the scope is then the whole branch, as for nothing, so it covers work not pushed yet too. Otherwise **stop, having changed nothing**, since its fixes would land on the wrong branch:
     - No source-control entry, or a URL that belongs to another repository: say so, and that it has to be audited from a checkout of its repository with \`{{cmd}}configure sourceControl\` done.
     - Its state from the \`prMetadata\` op is merged or closed: say so, and offer to audit its files as they are now, by name.
     - Else: \`PR #<N> is on <its head branch>, and this checkout is on <branch>.\` When \`git worktree list\` shows a worktree on that branch, say to run audit there, with its path; else to check the branch out first. Add that \`{{cmd}}evaluate <N>\` reviews it from here without editing.
   - **Anything else** is a description. Resolve it to files in this checkout (\`git ls-files\`, a search for the names and words in it, the packages' manifests, the branch's own diff). When it's about the branch's work ("what I just changed", "the auth part of this branch"), keep the changed files it means and \`<reviewing>\` is \`change\`; when it names code, \`<reviewing>\` is \`code\`, and problems that were there before the branch count too. Take the narrowest reading that fits and say what you took. Ask one question only when two readings would have you edit different code, or when it's too broad to read properly in a pass (a whole monorepo).
6. **Is the branch current?** With \`<reviewing>\` \`change\`, \`{{command:sync}} upstream\`. When its \`missing\` isn't empty, stop: the branch was pushed to from somewhere else, and auditing this checkout would review stale code. Tell the person to bring those commits in first (\`git pull\`). When it fails, go on and say so in the report.
7. **Parent:** ${STACK_PARENT}
8. **Files:** \`{{command:ready}} plan --base <landed, else parent>\`, with \`--files <a file in <dir>, below, listing them one per line>\` when the scope isn't the whole branch. Keep \`mergeBase\` as \`<mergeBase>\` for the whole run, and use \`changed\` (every file the branch changes: committed, uncommitted, and untracked), \`packages\`, \`instructions\`, \`commands\` (the config's \`ready\` section, filled in), \`migrations\` (the policy for database migrations, and the config's command that generates one), and \`logDir\`. When it fails, relay its message and stop. With the whole branch as the scope and \`changed\` empty, stop: \`Nothing to audit: <branch> has no changes against <parent>. Name the files or feature to audit.\`
9. **Remember where the person's work stood:** \`{{command:audit}} start\`. It must come before any edit, and only once a run.

Keep your files in \`<dir>\`, ${flowDir("audit")}, which you make if it isn't there: the list of scope files, and \`ledger.md\`, which you update as you go, so a long run doesn't lose track: each pass's number, its findings (\`path\`, cause, and whether it was fixed, set aside, or rejected, with why), the files edited, and the checks run.

Say in one line what's being audited, in which mode, and that fixes will be left uncommitted.`,
          next: "run/audit",
        },
        {
          id: "audit",
          kind: "branch",
          title: "Audit",
          refName: "audit",
          commandCalls: ["ready", "audit"],
          body: `Start of a pass. In \`loop\` mode print \`Audit pass <n> of at most <maxPasses>\`.

**Read the scope again, from the second pass on.** The fixes changed the code, and the person may have too, so never review from what an earlier pass read. \`{{command:audit}} changes\` (when it exits 2, another branch is checked out now: stop and edit nothing), then the \`plan\` of the {{step-ref:run/scope}} step again, with \`--files\` now listing the scope's files plus every file audit edited when the scope isn't the whole branch.

**Run the checks, on the first pass only,** before anything is edited, chosen and run as in the {{step-ref:run/verify}} step for the scope's files. What fails now was failing before audit: give it to the reviewer, and keep the list, so a later failure can be told from it.

### Review

Give the prompt below, filled in, to a fresh general-purpose subagent: not a fork of this conversation, and without your opinion of the code, what earlier passes found, or what was fixed, so it judges the code as it is now. Start a new one every pass. When it fails, try once more. When that fails too, or this host has no subagents, do the review yourself by the same prompt, reading the files again from disk, and say so in the report.

~~~~markdown
${REVIEW_PROMPT}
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

{{whens}}`,
          branches: [
            {
              when: "a finding came back",
              description:
                "stop, and fix nothing more: the result is `stopped`, since another try at it would be a guess. The pass's other findings are reported as not fixed",
              next: "run/report",
            },
            {
              when: "nothing is left to fix",
              description:
                "the pass is clean. The result is `clean`, or `needs you` when anything was set aside",
              next: "run/report",
            },
            {
              when: "`loop` mode, and this is pass `<maxPasses>`",
              description:
                "the last pass only audits, so no fix is left unaudited. The result is `stopped` at the cap, which isn't a clean result, with what's left to fix",
              next: "run/report",
            },
            {
              when: "`loop` mode, and this is the second pass in a row whose every finding to fix is in lines audit's own fixes wrote",
              description:
                "the fixes are making the work, not finishing it. The result is `stopped` for no progress, with what's left to fix",
              next: "run/report",
            },
            {
              when: "otherwise",
              description: "fix them",
              next: "run/fix",
            },
          ],
        },
        {
          id: "fix",
          kind: "action",
          title: "Fix",
          refName: "fix",
          commandCalls: ["audit"],
          body: `Just before the first edit of each pass, \`{{command:audit}} changes\` again: when it exits 2, another branch is checked out now, so stop and edit nothing.

Fix the findings to fix, the worst first:

- Make the smallest change that makes it right, in the style of the code around it. Findings with one cause get one fix, at the cause.
- Read the file right before you edit it, and edit only the lines the fix needs. Never write a whole file back from an earlier read: the person may have changed it since.
- Edit outside the scope only where the fix needs it (a caller, a mirrored copy, the docs of what changed), and regenerate generated files with the repo's command instead of editing them.
- Where the package has tests, add one that fails without the fix, or correct the one that missed it.
- A fix that turns out bigger than it looked, or to need a choice, isn't one you're sure of: edit it back by hand and set the finding aside.

Record each in the ledger, then check them.`,
          next: "run/verify",
        },
        {
          id: "verify",
          kind: "branch",
          title: "Check the fixes",
          refName: "verify",
          body: `Run the checks that would show a fix is wrong, for what the fixes touched:

- **Which:** with \`commands.configured\` true, the config's \`commands.checks\` as given, then \`commands.tests\` with \`{tests}\` replaced by the relevant test files (each shell-quoted, space-separated; with none, skip it). Otherwise, for each package the fixes touched, what its agent instructions say to run, else its own scripts from \`packages\`: lint and type checks, then the relevant tests. Run \`plan\` again first when a fix touched a file the last one didn't cover, since it fills those commands in.
- **Relevant tests, not the suite:** ${RELEVANT_TESTS}. After a failure, rerun only what failed until it passes.
- **Nothing that rewrites files.** Leave out \`commands.fix\`, formatters, and lint autofixes, which would rewrite the person's unfinished edits too. Read a script first when its name doesn't make it plain: when it also fixes (a \`validate\` that runs \`lint:fix\`), run its checking parts instead. Correct the formatting of your own lines by hand.
- ${SAFE_CHECKS}

Run each from the repo root, with its output kept out of context:

\`\`\`bash
${CAPPED_CHECK}
\`\`\`

${CHECK_LOG_NAME} A failure that was there on the first pass, unchanged, isn't the fixes' doing: leave it for the report. For a new one:

- **A fix caused it, and what's wrong is plain:** correct the fix and run the check again. Once per failure.
- **Anything else** (the correction didn't work, the cause isn't clear, it would take a judgment call): don't guess. When one of your fixes caused it, edit that fix back by hand, set its finding aside with the failure, and run the check again, so the tree isn't left worse than it was. This is a **check you couldn't settle**.

A check that can't run here (a missing tool, a service) is a gap: name it in the report, and never count it as passed.

Then, the first that applies:

{{whens}}`,
          branches: [
            {
              when: "there was a check you couldn't settle",
              description:
                "stop. The result is `stopped`, with the check and the end of its log",
              next: "run/report",
            },
            {
              when: "no fix from this pass is left in the tree",
              description:
                "every one was edited back, or changed nothing. The result is `needs you` when they were all set aside, else `stopped` for no progress",
              next: "run/report",
            },
            {
              when: "`default` mode",
              description:
                "one pass is done. The result is `fixed`, or `needs you` when anything was set aside",
              next: "run/report",
            },
            {
              when: "`loop` mode",
              description: "audit the updated code",
              next: "run/audit",
            },
          ],
        },
        {
          id: "report",
          kind: "action",
          title: "Report",
          refName: "report",
          commandCalls: ["audit"],
          body: `\`{{command:audit}} changes\` lists what changed in the working tree since the run started. Check it against the ledger: a file in it that audit didn't edit is the person's, changed meanwhile, so don't claim it.

\`\`\`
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
\`\`\`

Leave out a part with nothing in it. The results:

- **\`clean\`**: the last pass found nothing to fix, with nothing set aside. Only a pass you saw come back empty earns it, never a number of passes.
- **\`fixed\`**: the one pass fixed all it found, and the checks pass. Say that the fixes themselves weren't audited again, and that \`{{cmd}}audit loop\` does that.
- **\`needs you\`**: what could be fixed is, and the findings under Needs you wait for an answer.
- **\`stopped\`**: say why, in plain words: \`<finding> came back after its fix\`, \`no progress\`, \`<check> fails and the right fix isn't clear\`, or \`Stopped at the pass cap (audit.maxPasses, <maxPasses>): not a clean result\`. Anything set aside is listed too.

Then:

- Under Not checked, name a check that was already failing before audit, a check that couldn't run, a review this session had to do itself, a branch that couldn't be fetched, and parts of the scope nobody read closely. Don't let \`clean\` hide them.
- When a file audit edited has \`hadEdits\`, say that its diff now holds the person's edits and the fixes together, and that \`patch\` has the changes made since audit started.
- When there are fixes, end with how to publish them: \`{{cmd}}sync\` to commit and push, or \`{{cmd}}ready\` to take the branch to a green pull request.

Keep it short: no account of each pass, and rejected findings as a count at most.`,
          next: null,
        },
      ],
    },
  ],
})
