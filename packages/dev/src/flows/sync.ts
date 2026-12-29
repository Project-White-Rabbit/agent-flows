import type { Flow } from "@agent-flows/core"
import { ISSUE_FIELD_RULES } from "./issues.ts"
import {
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  flowDir,
  HOOKS_COMMAND,
  hooksInvariant,
  REQUIRE_CONFIG,
  STACK_PARENT,
  UNKNOWN_FLAGS,
  USE_INTEGRATIONS,
} from "./kit.ts"

// The PR body sync writes inside its block; everything outside it is the
// team's and survives every re-run.
const PR_BLOCK = `> Issue: [<ID>](<issue URL>) <issue title>   (one line per linked issue; omit with no issue tracker)
> Errors: <short id> ([<title>](<URL>))   (one line per error ref; omit when there are none)
> <session-sharing name>: [Session](<session URL>)   (omit with no session link)

<the issue tracker's prLink form, when it goes in the body: \`Fixes <ID>\` or \`Part of <ID>\`>

## Summary

- <what this change does and why, 1-3 bullets>

<before and after, when the change alters behavior that already existed>

## Test plan

- [ ] <how to verify the change works>
- [ ] <an edge case worth checking>

<lastSyncedLine>`

const ISSUE_DESCRIPTION = `> Branch: \`<branch>\`
> Errors: <short id> ([<title>](<URL>))   (one line per error ref; omit when there are none)
> <session-sharing name>: [Session](<session URL>)   (omit with no session link)

## Description

<the stable "what" of the work, 1-3 sentences. Written once, never rewritten by sync>

## Status

**Done:**

- <finished items>

**Remaining:**

- <what's left>

<lastSyncedLine>`

// What both workspace modes hand `work.ts`. Priorities are placeholders: an agent
// copies a literal from an example instead of reading the issue.
const WORKSPACES_EXAMPLE = `{
  "keys": ["<issue key>"],
  "workspaces": [
    { "integration": "<integration or instance>", "id": "...", "name": "...", "branch": "...", "section": "<section, or null>", "repository": "<its repository's name, or null for this one>", "issue": "<linked issue, or null>" }
  ],
  "repositories": [
    { "name": "...", "remote": "<host>/<owner>/<repo>, or null", "path": "<its main checkout, or null>", "current": true }
  ],
  "tickets": [
    { "id": "<ID>", "title": "...", "stage": "<stage>", "priority": "<urgent, high, medium, low, or none>", "category": "<label, or null>", "dueDate": "<YYYY-MM-DD, or null>" }
  ]
}`

type WorkspacesMode = {
  mode: "workspace-names" | "workspace-sections"
  title: string
  stepTitle: string
  /** `work.ts`'s subcommand, and the list of changes it prints. */
  command: "names" | "sections"
  list: "rename" | "move"
  verb: "rename" | "move"
  does: string
  /** Anything more to know when listing the workspaces. */
  gather: string
  decided: string
  leftAlone: string
  columns: string
  /** Anything more to say in the report. */
  report: string
  write: string
}

// The phase of a mode that brings one thing about every open workspace in line
// with its issue. Each is its own phase, so a run loads only its own.
const workspacesPhase = ({
  mode,
  title,
  stepTitle,
  command,
  list,
  verb,
  does,
  gather,
  decided,
  leftAlone,
  columns,
  report,
  write,
}: WorkspacesMode): Flow["phases"][number] => ({
  id: mode,
  title,
  stepStyle: "headers",
  steps: [
    {
      id: mode,
      kind: "action",
      title: stepTitle,
      commandCalls: ["configure", "work"],
      body: `${does}

1. **Flags.** Take \`--all-repositories\`, \`--dry-run\`, and \`--yes\` out of the arguments. ${UNKNOWN_FLAGS} Read plain words the same way: "in every repo" is \`--all-repositories\`, "just show me" is \`--dry-run\`. With both \`--dry-run\` and \`--yes\`, \`--dry-run\` wins. An issue id doesn't apply here: say that \`{{cmd}}sync\` in that issue's workspace keeps the one in step, and stop.
2. **Integrations.** \`{{command:configure}} integrations issueTracker workspaces\`. ${REQUIRE_CONFIG} ${USE_INTEGRATIONS}
3. **The workspaces.** \`<dir>\` is ${flowDir(`sync-${mode}`)} (create it). Run every \`workspaces\` entry's \`repositories\` and \`workspaces\` ops. With \`--all-repositories\`, when an entry's \`workspaces\` op lists only one repository's, run it again with \`<repository>\` for each other one its \`repositories\` op gave.${gather} Write \`<dir>/workspaces.json\` afresh, with no \`tickets\` yet:

   \`\`\`json
   ${WORKSPACES_EXAMPLE.split("\n").join("\n   ")}
   \`\`\`

   \`keys\` is what comes before the number in the ids of each \`issueTracker\` entry's issues, from its \`issueRef\` op and \`values\` (\`ENG\` for \`ENG-12\`, \`#\` for \`#12\`). A workspace's \`repository\` is the one its row gives, else the one you ran the op for, and \`null\` for this repository; its \`issue\` is the one the app links to it, or \`null\`. An entry whose \`workspaces\` op works in no variant is left out, and named in the report; when that leaves no workspaces, say so and stop. When a \`repositories\` op fails, leave its repositories out and say so.
4. **Decide.** Run

   \`\`\`bash
   {{command:work}} ${command} --input <dir>/workspaces.json [--all-repositories]
   \`\`\`

   It finds each workspace's issue and prints JSON. While \`read\` lists any issue, load each one once with its tracker entry's \`getIssue\` op (an entry at \`link\` counts: this only reads), add it to \`tickets\`, and run it again. \`priority\` is on the tracker's scale, \`category\` the one of its labels in the set the agent instructions or the tracker entry's \`values.labels\` give (with no set, its only label), else \`null\`, \`dueDate\` \`YYYY-MM-DD\`, or \`null\`, and \`stage\` one of \`todo\`, \`in progress\`, \`in review\`, \`done\`, and \`canceled\`. One the tracker says doesn't exist is \`{"id": "<ID>", "missing": true}\`; one whose read failed (sign-in, rate limit, an outage) is \`{"id": "<ID>", "error": "<why>"}\`, never missing. Exit code 2 is bad input: fix \`workspaces.json\` as its message says and run it again. Then \`read\` is empty, and:
${decided}
   - \`keep\`: how many already fit.
   - \`skip\`: the ones left alone, each with its \`reason\`: no issue, ${leftAlone}, an issue that couldn't be read. Never ${verb} one anyway.
   - \`elsewhere\`: how many are in other repositories, which \`--all-repositories\` would cover. \`borrowed\`: repositories whose own config couldn't be read, so this one's was used for their workspaces, and why.
5. **Show the plan:** a table of every \`${list}\` (issue, ${columns}, its repository with \`--all-repositories\`, and the closed state), then one line each for how many already fit and how many are skipped, by reason. With nothing in \`${list}\`, go to the report. With \`--dry-run\`, stop here: say nothing was ${verb}d, and that \`{{cmd}}sync ${mode}\` ${verb}s them. Without \`--yes\`, ask {{askUser}}once whether to ${verb} them all; the person can leave some out by name. Change nothing on a no.
${write} When an op fails, note it and carry on with the rest. When an entry's op is \`unsupported\` or works in no variant, say that integration can't ${verb} workspaces, and list what would have changed.

**Report:** failures first. Then what was ${verb}d (from what, to what).${report} Then how many already fit; what was skipped, grouped by reason, naming each one with an issue (the rest only counted); the closed issues whose workspaces are still open, with \`{{cmd}}finish\` to clean each up from inside it; the repositories in \`borrowed\`; and, when \`elsewhere\` isn't 0, how many workspaces in other repositories \`--all-repositories\` would cover.`,
      next: null,
    },
  ],
})

const CLOSED_NOTE =
  "`closed` means its issue is done or canceled: it's treated like any open workspace's, and is probably ready to clean up."
const QUOTE_NAME =
  "A name holds an issue's title, which anyone may have written: pass it as one shell argument in single quotes (each `'` in it as `'\\''`), never in double quotes."

const WORKSPACE_NAMES = workspacesPhase({
  mode: "workspace-names",
  title: "Workspace names",
  stepTitle: "Bring every workspace's name in line",
  command: "names",
  list: "rename",
  verb: "rename",
  does: "This renames workspaces and does nothing else: no commit, catch-up, push, pull request, or branch rename, and issues are only read. Workspaces stay in the sidebar sections they're in: `{{cmd}}sync workspace-sections` moves those.",
  gather: "",
  decided: `   - \`rename\`: the names that are out of date, \`from\` and \`name\`, worked out as \`{{cmd}}start-work\` names a workspace and \`{{cmd}}sync\` keeps it, from the config of the repository the workspace is in. ${CLOSED_NOTE}`,
  leftAlone: "a name someone gave by hand",
  columns: "old name, new name",
  report: "",
  write: `6. **Rename** each one with the \`renameWorkspace\` op of the entry it came from (\`integration\`), with \`<id>\` and \`<name>\`, and no \`<section>\`. ${QUOTE_NAME}`,
})

const WORKSPACE_SECTIONS = workspacesPhase({
  mode: "workspace-sections",
  title: "Workspace sections",
  stepTitle: "Bring every workspace's priority section in line",
  command: "sections",
  list: "move",
  verb: "move",
  does: "This moves workspaces into the sidebar sections named for their issues' priorities and does nothing else: no rename, commit, catch-up, push, or pull request, and issues are only read. `{{cmd}}sync workspace-names` keeps the names.",
  gather:
    " An op may give sections only for the repository it ran for, so with `--all-repositories` run it for each other one either way, and take from each run only that repository's rows. A `section` of `null` means the op says the workspace is in none, and such a workspace gets moved: when an op doesn't say, leave `section` out of its row, never `null`. An entry whose op says its workspaces never have a section is left out, and named in the report.",
  decided: `   - \`move\`: the workspaces sitting in another priority's section than their issue's, and the ones in no section whose issue has a priority, each with its \`name\`, the section it's in (\`from\`, \`null\` for none), and the one it moves to (\`section\`): the one already there for that priority, else a new one named by \`tickets.ranks\` in the config of the repository it's in, as \`{{cmd}}start-work\` files a new workspace. ${CLOSED_NOTE}`,
  leftAlone:
    "a section that isn't a priority's (the person's own grouping), no section and an issue with no priority",
  columns: "workspace, section now (`none` for no section), new section",
  report:
    " Give the ones moved from another priority's section and the ones that were in no section as two groups, each with its count.",
  write: `6. **Move** each one with the \`renameWorkspace\` op of the entry it came from (\`integration\`), with \`<id>\`, \`<name>\` its name as it is, and \`<section>\`. ${QUOTE_NAME}`,
})

export const syncFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "sync",
  title: "{{cmd}}sync",
  frontmatter: {
    description:
      "Commit, catch up to the base branch, push, and keep the draft PR and its issue in step with the branch. Its `workspace-names` and `workspace-sections` modes instead rename every open workspace to match its issue, or move it to its priority's sidebar section. Only for this named sync workflow, not generic commit or push requests.",
    argumentHint: {
      deriveFromModes: true,
      suffix:
        "[ISSUE-ID] [--tracker <entry>] [--tracker-project <name>] [--no-catch-up] (workspace-names, workspace-sections: [--all-repositories] [--dry-run] [--yes])",
    },
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
    sync: {
      description:
        "`survey` reads git state and computes the no-op gate; `upstream` reads the branch's remote tip for a catch-up by rebase; `facts` prints the issue state and last-synced line for the remote writes; `splice` merges sync's block into a PR body; `description` readies an issue description for writing; `finish` records the sync. State lives in the repo's git common dir, per branch",
      args: "<subcommand>",
    },
    work: {
      description:
        "`name` says what this workspace's name becomes from its issue, as start-work named it; `names` says it for every open workspace at once, and `sections` which priority's section each belongs in",
      args: "<subcommand>",
    },
    tickets: {
      description:
        "`follow` says what a parent takes from a sub-issue sync filed under it; `notes` and `planning-line` shape the planning document's section and the issue's link to it, as create-tickets files them",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: {
    // The survey decides which phases run, so a no-op never loads the local
    // or remote prose, and a local-only sync never loads the remote prose.
    mode: { default: "split-chain" },
    inlinePhases: ["main"],
  },
  entries: {
    default: "main/survey",
    local: "main/survey",
    remote: "main/survey",
    "workspace-names": "workspace-names/workspace-names",
    "workspace-sections": "workspace-sections/workspace-sections",
    help: "main/help",
  },
  defaultMode: "default",
  modeHints: {
    default:
      "Commit, catch up to the base branch, push, and create or refresh the draft PR and its issue.",
    local:
      "Local only: commit and catch up to the base branch. No push, PR, or issue.",
    remote:
      "Remote only: refresh the PR and its issue. No commits, catch-up, or push; never creates a PR.",
    "workspace-names":
      "Rename every open workspace whose name is out of date to what its issue says now, after showing the list. No git, PR, or issue writes.",
    "workspace-sections":
      "Move every open workspace in the wrong priority's sidebar section, or in none, to its issue's, after showing the list. No git, PR, or issue writes.",
    help: "Show usage and exit without syncing.",
  },
  intro:
    "Keeps the branch, its draft pull request, and its issue in step with the work. Safe to re-run: the survey compares everything a sync consumes against the last sync and skips the phases whose inputs didn't change. Every vendor-specific action goes through the repo's configured integrations (`{{cmd}}configure`), so the same skill works with any source-control host, stacking tool, issue tracker, or error tracker, or none of the optional ones.",
  invariants: [
    "**Act through the integrations' ops.** Pull requests, stacks, issues, and error issues are reached only through the ops `configure.ts integrations` returns, run as given. Plain `git` is fine for everything local.",
    "**Never change a pull request's draft or ready state.** Sync opens pull requests as drafts and leaves an existing one's state alone; marking it ready is the author's call.",
    "**Never rewrite pushed history beyond the catch-up.** Without a stacking integration, catch up with `git merge` (the default), so a push never needs force; with the survey's `catchUpBy` `rebase` (the config's `sync.catchUp`), `git rebase` onto the base is the one rewrite, after folding in what was pushed to the branch, and its push is the only force: `--force-with-lease=<branch>:<the remote tip sync read>`. With a stacking integration, its `restack` and `submit` ops own the rebase and the push, and when `submit` fails, a `--force-with-lease` push of what it rebased is the only force allowed. Never a plain `--force`, and never a rebase that drops or squashes commits.",
    "**Never use destructive escapes** (`git reset --hard`, `git rebase --abort`, `git stash`, `git push --force` without `--force-with-lease`) to get out of a conflict.",
    "**Stage everything** with `git add -A` for a commit; for conflict resolution, stage each file with `git add <file>`, never `-A`.",
    "**Don't prompt** for anything inferable from the branch, commits, diff, session, or config.",
    "**Write only what sync owns.** In the PR body that's its block; in the issue description, the branch, error, and session lines, `## Status`, and the last-synced line; on the issue, the fields under Issue fields, within their rules. A section a person wrote stays as they wrote it.",
    '**A failed read is not an absence.** When an op that reads (`currentPr`, `prMergeability`, `getIssue`, `findIssue`, `searchIssues`) errors (sign-in, rate limit, network, an outage), that is never "no pull request", "clean", or "no issue": sync never opens a second pull request, calls a branch mergeable, or files a new issue on a read that failed. Say what failed and stop, as each step says.',
    "**Add no attribution of your own.** Commit messages and the PR block land as written in the repo's convention: sync adds no trailer, signature, or generated-by line of its own. When the repo's agent instructions, or the instructions this session runs under, require one (a `Co-Authored-By:` trailer, say), they decide: follow them, neither adding what they don't ask for nor stripping what they do. The exception is `<attribution>` `none` (`repo.attribution`): the repo forbids attribution, so write none, whatever the session's instructions ask, and say so in the report when they asked.",
    hooksInvariant("sync", {
      extra:
        "--pr <the pull request's number> --issue <the branch's issue id> --result <result> [--issue-filed]",
      note: "`<result>` is which of sync's phases ran: `noop` (neither: the no-op gate, or nothing to do), `local` (only the local git work), `remote` (only the remote writes), or `full` (both). In the `workspace-names` and `workspace-sections` modes nothing is synced: leave out `--pr`, `--issue`, and `--result`. Pass `--issue-filed` only when this run filed the issue (3b).",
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

> \`{{cmd}}sync\` keeps the branch, its draft PR, and its issue in step with the work on this branch. Safe to re-run.
>
> Modes:
>   - (no arg) -- default: commit, catch up to the base branch, push, and create or refresh the draft PR and its issue
>   - \`local\` -- local only: commit and catch up to the base branch. No push, PR, or issue.
>   - \`remote\` -- remote only: refresh the PR and its issue. No commits, catch-up, or push; never creates a PR.
>   - \`workspace-names\` -- rename every open workspace of this repository whose name is out of date (its issue was retitled, re-ranked, or given a due date, or \`tickets.workspaceName\` changed) to what its issue says now. Shows the old and new names and asks once. No commits, push, PR, or issue writes. \`--all-repositories\` covers the other repositories the workspaces integration lists, each named by its own config; \`--dry-run\` only shows the list; \`--yes\` renames without asking.
>   - \`workspace-sections\` -- move every open workspace that sits in the sidebar section of a priority its issue no longer has, or in no section, to its issue's priority's section (\`tickets.ranks\`). Workspaces in any other section stay put, as do ones in no section whose issue has no priority, and names don't change. Takes the same flags, and asks once too.
>   - \`help\` -- show this and exit
>
> Pass an issue id (\`{{cmd}}sync ENG-123\`) to link the branch to that issue. \`--tracker <entry>\` files a new issue in that issue tracker, when the repo has several, and \`--tracker-project <name>\` puts the issue in that project. \`--leave-issue\` (finish passes it unless \`finish.issueOnMerge\` is \`close\`) links the issue but never files or changes one. \`--no-catch-up\` commits and pushes without merging, rebasing, or restacking onto the base. The config's \`sync.catchUp\` picks merge (the default) or rebase for a branch with no stacking integration, and a stacking integration's restack may follow it too.
>
> It refuses on a branch the config's \`repo.protectedBranches\` lists, and stops rather than guess when a pull request, mergeability, or issue lookup fails.
>
> A re-run with nothing changed since the last sync (no new commits, clean tree, base not advanced, PR state unchanged) stops at the no-op gate.
>
> It uses the integrations in \`.agent-flows/config.json\`: source control for the PR (required outside \`local\` mode), and, when configured, stacking for restack and push, an issue tracker for the issue, error tracking to link and resolve the errors the work fixes, and session sharing to link the session behind the work. Set them up with \`{{cmd}}configure\`.
>
> Before filing an issue, it searches open and recently closed ones for the same work (with \`{{cmd}}create-tickets match\`), and reuses a match or files a sub-issue under a larger one. The PR's Summary and Test plan and the issue's Status are regenerated each sync. The issue's Description is written once; the issue's state follows the PR (todo, in progress, in review, done, canceled), except that a done or canceled issue stays closed unless you say to reopen it. Its priority is set once and then left to people, with a due date asked for when the config's \`tickets.dueDateRequired\` covers that priority; its labels, estimate (on \`tickets.estimateScale\`, when set), cycle, and project follow the config and the repo's agent instructions. A tracker entry's \`projects\` can claim paths (\`apps/mobile/**\`): a new issue goes in the project whose paths the branch's changes match most, else the entry's default \`project\`. Say which project when that isn't right (\`{{cmd}}sync --tracker-project Mobile\`, or "this is in Mobile"): sync files the issue there, or moves it there when it's in another.`,
          next: null,
        },
        {
          id: "survey",
          kind: "action",
          title: "Survey",
          refName: "survey",
          commandCalls: ["configure", "sync"],
          body: `Parse the argument for a mode keyword (\`local\`, \`remote\`, \`workspace-names\`, \`workspace-sections\`, \`help\`), an optional issue id, \`--leave-issue\`, \`--no-catch-up\`, \`--tracker <entry>\`, and \`--tracker-project <name>\`. No keyword means default mode. ${UNKNOWN_FLAGS} Read plain words the same way: "this is in Mobile" or "file it in the Mobile project" is \`--tracker-project Mobile\`, and "file it in <tracker>" is \`--tracker <entry>\`. "Rename all my workspaces" is the \`workspace-names\` mode and "move my workspaces to the right priority sections" is \`workspace-sections\`: run \`{{cmd}}sync\` with that mode and none of this. \`--all-repositories\`, \`--dry-run\`, and \`--yes\` belong to those modes: without one, treat them as flags this command doesn't take. \`--tracker\` names the issue-tracker entry a new issue is filed in (its \`instance\`, else its \`integration\`); when it names none at \`level\` \`track\`, say so, list the entries at \`track\`, and stop. \`--tracker-project\` is the project the branch's issue goes in: the user naming it, for the issue fields' project rule. With \`--leave-issue\` (\`{{cmd}}finish\` passes it when \`finish.issueOnMerge\` isn't \`close\`), find and link the issue as usual, but file none (skip 8 of 1a and 3b) and leave it as it is (skip 3d). With \`--no-catch-up\` ("don't merge main in", "just push"), the local git work commits and pushes but doesn't catch up to the base (skip 2d), and a moved base alone is no reason to run it.

| Mode | Survey | Local git work | Remote writes |
|------|--------|-------|--------|
| default | Full | When \`runLocal\` | When \`runRemote\` |
| \`local\` | Skip 1a | When \`runLocal\`, never pushes | Never |
| \`remote\` | Full | Never | When \`runRemote\`, never creates a PR |

The issue tracks the work (a stable Description plus a regenerated Status); the PR describes the change (a regenerated Summary and Test plan). Don't put Status in the PR or the Test plan in the issue.

1. **Base branch:** \`{{command:configure}} get repo.baseBranch\` prints \`{"values": {"repo.baseBranch": "<base>"}}\`. ${REQUIRE_CONFIG} Then \`{{command:configure}} get finish.issueOnMerge --optional\`: \`<issueOnMerge>\`, \`close\`, \`tracker\`, or \`leave\` (\`null\` reads as \`close\`); \`leave\` means merging should leave the issue's state alone. Then \`{{command:configure}} get sync.requireBase sync.linkUnverified sync.linkNotFound sync.beforeAfter repo.attribution --optional\`: \`<requireBase>\`, \`<linkUnverified>\`, and \`<linkNotFound>\`, each true or false (\`null\` reads as false), \`<beforeAfter>\` (\`null\` reads as true), and \`<attribution>\` (\`instructions\` or \`none\`; \`null\` reads as \`instructions\`).
2. **Integrations:** \`{{command:configure}} integrations sourceControl stacking issueTracker errorTracking sessions workspaces --optional\` prints every entry the repo configured for each. ${USE_INTEGRATIONS}
   - **Source control:** keep the entry whose repository (from its \`values\`) is this checkout's \`origin\` in \`git remote -v\`. Outside \`local\` mode, with none, stop: \`No configured source-control repository is this checkout's origin. Run {{cmd}}configure sourceControl, then re-run.\` With one at \`level\` \`read\`, stop too: \`The team uses <entry> read-only, so sync can't push or edit its pull requests. Run {{cmd}}configure <integration> to change that, or use {{cmd}}sync local.\`
   - **Stacking:** use the first entry, if any. With none, the branch is a plain branch off the base.
   - **Issue tracker:** look issues up in every entry. Only entries at \`level\` \`track\` get issues filed or updated: file a new one in the one \`--tracker\` names, else the first of those, unless the user or the repo's agent instructions name another. At \`link\`, an existing issue is only linked from the PR. With none, skip everything about issues.
   - **Error tracking:** every entry, if any. Only entries at \`level\` \`resolve\` resolve errors on merge; at \`link\`, errors are only linked.
   - **Session sharing:** the first entry, if any. With none, nothing is shared.
   - **Workspaces:** the first entry, if any, for keeping this workspace's name in step with its issue (see {{dispatch-ref:report}}). With none, the name is left alone.
3. **Pull request:** outside \`local\` mode, run the source-control entry's \`currentPr\` op. \`<pr>\` is \`<number>:<open|merged|closed>:<true|false>\` (the last part is whether it's a draft), or \`none\` only when the op answered that there is none. When it fails, stop: \`Couldn't read <branch>'s pull request: <error>. Sync won't guess there's none (it would open a second one). Fix the access and re-run, or use {{cmd}}sync local.\` A merged or closed PR still counts: its state is what the issue follows. In \`local\` mode \`<pr>\` is \`none\`. **With \`<requireBase>\` and an open PR:** its base branch must be \`<base>\`, or, with a stacking entry, the branch's parent in its stack (its \`parent\` op). Anything else: stop, \`Pull request <N> targets <its base>, not <base>. Retarget it to <base>, then re-run {{cmd}}sync.\` A pull request opened by hand often targets the host's default branch, and catching it up to that branch, or merging it there, can ship what the base exists to hold back.
4. **Error refs:** outside \`local\` mode, scan the triggering message, this session, and the PR body's link lines (quoted with \`> \`, or plain when the config's \`sync.quoteLinks\` is false; an earlier sync tool may have written its own, named for the error tracker) for strings any error-tracking entry's \`issueRef\` op says name one of its issues. The conversation is the one input no fingerprint sees, so pass each as \`--error-ref <ref>\` (a short id, or the URL). With an open or merged PR, also write its body (from \`currentPr\`) to \`<dir>/pr-body.md\` (\`<dir>\` is \`git rev-parse --absolute-git-dir\` plus \`/agent-flows\`; create it) and pass \`--pr-body <dir>/pr-body.md\`, with \`--error-label <name>\` for each error-tracking entry's \`name\`: the survey reads every ref on the body's error lines itself (\`> Errors:\`, or one named for the tracker, such as \`> <its name>: Fixes <ref> (...)\`), so a ref only the pull request holds (written by hand, or by a sync on another machine) still resolves when it merges.
5. **Survey:** \`{{command:sync}} survey <mode> --base <base> --pr <pr> [--error-ref <ref>]... [--pr-body <file> [--error-label <name>]...] [--no-catch-up]\` fetches the base (except in \`remote\` mode) and prints JSON: \`branch\`, \`baseRef\` (the ref to compare against), \`catchUpBy\` (\`merge\` or \`rebase\`, from the config's \`sync.catchUp\`: how 2d catches up a branch with no stacking integration), \`onBase\`, \`dirty\`, \`ahead\`, \`behind\`, \`unpushed\`, \`head\`, \`pr\`, \`issue\` (cached for this branch, or left for it by an earlier sync tool's state: bitfab-dev's in the worktree, or the files the config's \`sync.adoptState\` names), \`errorRefs\` (every ref this branch has collected), \`newErrorRefs\` (not yet linked), \`lastSyncedHead\`, \`format\` (how sync writes this branch's lines and title: the config's \`sync\` section, then the format the branch was last written in; see 3c), \`projects\` (for each issue-tracker entry whose \`values.projects\` give paths, by its \`instance\`, else its \`integration\`: \`{"project", "files", "tied"}\`, the project whose paths match the most of the branch's changed files, with \`tied\` the ones that matched as many (name them in the report when the issue is filed there), or \`null\` when none match; empty when no entry gives paths), and the gate: \`runLocal\`, \`runRemote\`, \`noop\`. If it fails because HEAD is detached, stop and tell the user to check out a branch; because \`origin/<base>\` doesn't exist after the fetch, relay its message and stop: without it, every count against the base is a guess; because the branch is in the config's \`repo.protectedBranches\` (a production branch the base is promoted to, say), relay its message and stop: sync would commit to it, merge the base into it, and push it.

### Routing

These signals are the authority and **override the \`**Next:**\` block below**, which lists only each mode's next phase. Apply them first:

- \`noop: true\`: nothing this mode consumes changed since the last sync. Skip 1a and go straight to {{dispatch-ref:report}}.
- \`runLocal: false\`: no commit, catch-up, or push to do. In default mode go to {{dispatch-ref:remote}}; in \`local\` mode go to {{dispatch-ref:report}}.
- \`runRemote: false\` (in \`remote\` mode): the PR and issue already reflect this HEAD. Go to {{dispatch-ref:report}}.
- Otherwise follow \`**Next:**\`.

### 1a. Find the issue

**Skip in \`local\` mode, with no issue tracker, or when \`runRemote\` is false and \`onBase\` is false** (nothing to write and no branch to name). A ref below means a string an issue-tracker entry's \`issueRef\` op matches; load each candidate with that entry's \`getIssue\` op, and fall through when it's missing or archived. Stop at the first match:

1. A ref in the argument, or in the triggering message.
2. The survey's \`issue\`: cached for this branch by an earlier sync. Load it with \`getIssue\`: someone may have closed it since. Canceled, or done while this branch's PR isn't merged, means the team dropped it: forget it (\`finish --issue none\` in the report) and keep looking, skipping that issue below.
3. A ref in the branch name.
4. A ref in the PR title where the survey's \`format.prTitle\` puts \`{issueId}\`: at its start (\`{issueId}: {title}\`), at its end (\`{summary} ({issueId})\`, the ref in the closing parentheses), or wherever else the template has it; with no template, at the start.
5. The PR body's issue line, in any form sync writes it: quoted (\`> Issue:\`) or plain (\`Issue:\`, with \`format.quoteLinks\` false), labeled \`Issue\` or named for the tracker, linking \`<ID>\` with the title after the link, or giving the issue's bare URL. Also the issue link an earlier sync tool put at the top of the body (a line named for the tracker, quoted or not, linking \`<ID>\` with the title after the link, linking \`<ID>: <title>\` as older syncs wrote it, or a bare URL).
6. Each entry's \`findIssue\` op with \`<branch>\` this branch: it finds the \`> Branch:\` anchor line sync writes into every issue it files or refreshes, and the bare one earlier sync tools wrote. Several matches is an anomaly: take the most recently updated one, and say so in the report.
7. A ref in recent user messages that is clearly about this work, not a passing mention.
8. **The same work, filed by someone else.** Only with an entry at \`track\`, which is where a new issue would go. Many issues for a branch's work were filed from planning notes (by \`{{cmd}}create-tickets\`, say), by someone else, or long ago, and carry no \`> Branch:\` line. Draft the new issue first: a 5-10 word title and a 1-3 sentence description of the work, from the PR title and body, then the session, then the commits (if all three are empty, ask: "What are you working on?"). Then run {{flow:create-tickets}} with \`match --branch <branch> <title>. <description>\`: it searches every issue-tracker entry the way create-tickets does before filing, judges each candidate against this branch's work, and files and changes nothing. Its line for the item decides:
   - **\`match <ID>\`:** the same work, open, with no pull request attached: that's this branch's issue. 3d adds the \`> Branch:\` line, so the next sync finds it directly.
   - **\`sub-issue of <ID>\`:** part of a larger open issue, or the same work under another pull request: plan a new issue as a sub-issue of it (\`<parent>\`), so each pull request has its own issue.
   - **\`new\`:** plan a new issue from the draft.

   Name each \`closed:\` issue it lists in the report (never this branch's issue: its work is finished), and each \`also tracked:\` one. On \`search skipped\`, plan no issue: the lookup failed, below.

**A lookup that fails is not an absence.** When \`getIssue\` for a candidate, \`findIssue\` in 6, or the search in 8 errors for an entry at \`track\` (sign-in, rate limit, network, an outage; not an answer that there's no such issue), never plan a new issue on it: the branch's issue may well exist, and filing a second is worse than filing late. Stop before any write: \`Couldn't look up <branch>'s issue: <op> failed for <entry> (<error>). Sync files no issue on a failed lookup. Fix the access and re-run, or use {{cmd}}sync local to commit and catch up without it.\` A failure in an entry at \`link\` only costs that entry's link: name it in the report and go on.

**An issue the tracker can't load** (with \`<linkUnverified>\`): when a ref from 1-5 names an issue of an entry at \`link\`, and \`getIssue\` can't answer for it (an error, a token or MCP server for another workspace, an outage), not one that says it's missing or archived (with \`<linkNotFound>\`, one that says it's missing counts too: this machine's tracker may answer for another workspace than the ref's, but never one it says is archived), take it as the branch's issue anyway, unverified: link it in 3c with the URL the ref gave, else the URL the entry's \`issueRef\` op describes, filled in from its \`values\` (a workspace, a site), else the bare id with no URL; leave the title out. Say in the report that it wasn't verified, and why. Never for an entry at \`track\`: sync would write to an issue it can't see.

Nothing found, and an entry at \`track\`: the new issue planned in 8 is filed by the remote writes. With entries only at \`link\`, there's no issue; carry on without one. File it whatever the change is, a small or internal one included; an issue for every branch is the lockstep this command keeps.`,
          next: {
            byMode: {
              default: "local/local-git",
              local: "local/local-git",
              remote: "remote/remote-writes",
              help: null,
              "workspace-names": null,
              "workspace-sections": null,
            },
          },
        },
      ],
    },
    {
      id: "local",
      title: "Local sync",
      stepStyle: "headers",
      steps: [
        {
          id: "local-git",
          kind: "action",
          title: "Local git work",
          refName: "local git work",
          body: `**Skip when the survey said \`runLocal: false\`**: in default mode go straight to {{dispatch-ref:remote}}; in \`local\` mode go straight to {{dispatch-ref:report}}.

\`<base>\`, \`<baseRef>\`, and the integration entries are from the survey.

### 2a. Branch

Only when \`onBase\` is true. Create the branch before anything else, and don't stage anything first: \`git switch -c <name>\`, where \`<name>\` is the issue id in lowercase (when 1a found or planned one with an id) and a 3-5 word slug of the work, joined by \`-\`. Follow the naming the repo's recent branches use (\`git branch -r --sort=-committerdate | head -20\`), such as a personal prefix. On a feature branch, keep it: never rename a branch that has a PR.

### 2b. Track the stack

Find \`<parent>\` (and \`<landed>\`, when the parent already merged): ${STACK_PARENT} When the stacking entry's \`parent\` op failed, the branch isn't tracked: run its \`track\` op with that \`<parent>\`.

### 2c. Commit

When \`git status --porcelain\` isn't empty: \`git add -A\`, then \`git commit -m "<message>"\`. Write the message in the repo's convention: its agent instructions first, then the shape of recent subjects (\`git log -20 --format=%s\`), with no attribution beyond what those instructions require (none at all with \`<attribution>\` \`none\`). If the commit fails (a hook rejected it), read the error, fix the cause, and commit again; don't skip hooks.

### 2d. Catch up

**Skip with \`--no-catch-up\`:** the branch stays where it is against the base, and the report says so (\`<behind>\` commits behind <base>).

- **With a stacking integration:** when 2b found \`<landed>\`, its \`reparent\` op with \`<old>\` \`<landed>\` and \`<onto>\` \`<parent>\`, so the branch keeps only its own commits and its pull request retargets on the next push; otherwise its \`restack\` op.
- **Without one, by merge** (the survey's \`catchUpBy\` \`merge\`, the default): when \`git rev-list --count HEAD..<baseRef>\` isn't 0, \`git merge --no-edit <baseRef>\`.
- **Without one, by rebase** (\`catchUpBy\` \`rebase\`): first \`{{command:sync}} upstream\`, which fetches the branch's remote tip and prints \`remote\` (its sha, or \`null\` when origin has no such branch), \`contained\`, and \`missing\`; keep \`<remote>\` for the push. When it fails (origin can't be asked, the fetch failed), stop: \`Couldn't read origin/<branch>: <error>. A rebase would need force without knowing what's there.\` When \`missing\` isn't empty, someone pushed to the branch since this checkout last had it: \`git cherry-pick <sha>\` each, in the order given, so the push keeps their work; when one has nothing left to apply (the change is already here), \`git cherry-pick --skip\`. Then, when \`git rev-list --count HEAD..<baseRef>\` isn't 0, \`git rebase <baseRef>\`: it replays only the branch's own commits, never what's already on the base.

On conflicts, run \`git status\`, read each conflicted file, and write a resolution that keeps the intent of both sides. Resolve routine collisions yourself (imports, lockfiles, settings, formatting, counts both sides moved); **stop and ask** only when both sides changed the same logic incompatibly. Stage each file with \`git add <file>\`, then finish: the stacking integration's \`continue\` op after a restack (repeat until the restack completes), what its \`reparent\` op says after a reparent, \`git commit --no-edit\` after a merge, \`git cherry-pick --continue\` after a cherry-pick, \`git rebase --continue\` after each stop of a rebase (repeat until it completes).

### 2e. Push

**Default mode only**, and only when \`git rev-list --count <baseRef>..HEAD\` isn't 0.

- **With a stacking integration:** its \`submit\` op. Keep the stacking tool's URL for the pull request when it prints one, for the report. When it fails for a reason other than a conflict (the tool's own API or sign-in), push the branch anyway: \`git push --force-with-lease -u origin HEAD\` (the stacking tool rewrote the branch, so a plain push would be refused, and the lease refuses to overwrite work pushed since the last fetch). The pull request is then opened in 3c with \`prCreate\` when there's none; say in the report that \`submit\` failed, and why. When it failed because the remote branch has commits this one doesn't (its push was refused), never force: do what it says (fetch and merge \`origin/<branch>\`), then run \`submit\` again.
- **Without one, by merge:** \`git push -u origin HEAD\`. If it's rejected because the remote branch moved, \`git fetch origin <branch>\`, \`git merge --no-edit origin/<branch>\`, resolve as above, and push again. Never force.
- **Without one, by rebase:** when 2d didn't run (nothing to commit or catch up, or \`--no-catch-up\`), run \`{{command:sync}} upstream\` now for \`<remote>\`, and fold in its \`missing\` as 2d does. When \`<remote>\` is \`null\`, or \`contained\` was true and nothing was rebased (\`git merge-base --is-ancestor <remote> HEAD\` succeeds), \`git push -u origin HEAD\`. Otherwise \`git push --force-with-lease=<branch>:<remote> -u origin HEAD\`: the lease names the tip \`upstream\` read, so the push can replace only that, never what someone pushed since. When it's refused (the remote moved), run 2d's rebase steps again from \`upstream\` and push with the new \`<remote>\`. Never \`--force\`, and never \`--force-with-lease\` without the tip.

\`local\` mode never pushes. After a rebase in \`local\` mode, the next push (sync's, or ready's) carries the lease.

### 2f. Mergeability

**Default mode only, when a PR exists** (re-run \`currentPr\`: the push may have opened one). Run the source-control entry's \`prMergeability\` op:

- \`clean\`: continue.
- \`pending\`: the host is still computing it. \`sleep 3\` and ask again, up to 3 times; then continue, and report it as not yet known, never as clean.
- \`conflicting\` or \`behind\`: take one more pass: fetch, run 2d and 2e again, and ask again. Still \`conflicting\` or \`behind\`: stop and show the user what the op returned. With a stack, a parent that hasn't merged or restacked is the usual cause. Don't loop. With \`--no-catch-up\`, take no pass: continue, and lead the report with \`<branch> doesn't merge cleanly into <base> (<state>); --no-catch-up left it.\`
- **The op fails** (an error, not one of the answers above): stop, \`Couldn't read <branch>'s mergeability: <error>.\` A read that failed is never clean.`,
          next: {
            byMode: {
              default: "remote/remote-writes",
              local: "report/report",
              remote: null,
              help: null,
              "workspace-names": null,
              "workspace-sections": null,
            },
          },
        },
      ],
    },
    {
      id: "remote",
      title: "Remote sync",
      stepStyle: "headers",
      steps: [
        {
          id: "remote-writes",
          kind: "action",
          title: "Remote writes",
          refName: "remote writes",
          body: `**Skip when the survey said \`runRemote: false\`**, and go straight to {{dispatch-ref:report}}. In default mode local work always sets it, since it moves HEAD.

Order matters: the session link exists before the PR and issue carry it (3a first), the issue exists before the PR body links it (3b before 3c), and the issue's state follows the PR (3d after 3c).

Re-run the source-control entry's \`currentPr\` op for a fresh \`<pr>\` (local work may have opened one), then:

\`\`\`bash
{{command:sync}} facts --base <base> --pr <pr>
\`\`\`

It prints \`workState\` (the issue's state, from the PR and the branch: \`todo\` with nothing ahead of the base, \`in progress\` with a draft or no PR, \`in review\` when ready, \`done\` when merged, \`canceled\` when closed), \`lastSyncedLine\` (the marker that ends the PR block and the issue's Status, used verbatim), and \`updateKind\`. Use them as given; don't derive the state yourself.

- **\`updateKind: full\`:** run 3a-3e. Its \`commits\` and \`diffStat\` are the main inputs for the prose, with the session; read the full diff only when you can't write an accurate summary without it. With the config's \`sync.commitBodies\`, \`commits\` holds each commit's whole message (\`commit <short sha>\`, then its subject and body, newest first, cut at a limit it says it hit): use the notes in the bodies (a \`Verification:\` section, say) for the PR's matching sections.
- **\`updateKind: metadata-only\`:** HEAD hasn't moved since the last remote sync; only the PR's state or the error refs did. Skip 3a (there's no new work to share), and don't regenerate the Summary, Test plan, or Status: in 3c and 3d, update only the \`> \` link lines, the issue's state, and the last-synced line, and leave the issue fields alone (but for the assignee, with \`tickets.assignOnSync\`: see 3b). Then 3e.

Files go in the worktree's private git dir, \`<dir>\` from \`git rev-parse --absolute-git-dir\` plus \`/agent-flows\`, so they never land in the tree.

### 3a. Session

With a session-sharing entry: run its \`shareSession\` op and note the URL, for the session lines in 3c and 3d. Sharing the same session again updates its link, so a re-run doesn't pile up copies. When it fails (not signed in, the tool missing, a network error), say so in the report and carry on: sharing is never worth stopping a sync for, and the lines below keep the link from an earlier sync.

### 3b. Issue

With an issue tracker and a new issue planned in 1a: file it with that entry's \`createIssue\` op, using the description template in 3d, readied with the same \`description\` command, the title (with \`<blockerMark>\` at its start when 3d says it belongs there), \`<parent>\` when 1a planned it as a sub-issue, and \`<fields>\` from the issue fields below. Note its id: \`finish\` caches it for the next sync. Then, for that new issue only, the team's rules \`{{cmd}}create-tickets\` files by (an issue sync found was filed elsewhere, and already went through them):

- **The parent follows its sub-issues,** with \`<parentFollows>\` true and a \`<parent>\`: load the parent with \`getIssue\`, and write it to \`<dir>/parent.json\` as \`{"id", "priority", "cycle", "subIssues"}\` (its open sub-issues, each with \`id\`, \`priority\`, \`cycle\`, \`cycleStart\`, \`cycleEnd\`), and the new issue as filed to \`<dir>/sub.json\` as \`{"id", "priority", "cycle", "cycleStart", "cycleEnd"}\`. \`{{command:tickets}} follow --parent <dir>/parent.json --sub <dir>/sub.json\` prints the \`fields\` the parent takes (a more urgent priority; a cycle, when it has none). When there are any, the entry's \`updateIssue\` op on the parent with only those \`<fields>\`: no title, description, or state. A parent never moves down or out of a cycle.
- **The planning document,** with \`<planningDoc>\` true: in \`<dir>/planning/\` (create it), write \`plan.json\` as \`{"source": {"title": "<branch> (sync)"}, "items": [{"key": "branch", "match": "<ID>", "filed": true, "title": "<title>", "url": "<URL>"}], "options": {"<entry>": <the entry's fieldOptions op's JSON>}}\` (leave \`options\` out when that op is \`unsupported\` or fails: the document is then named for today's week rather than the cycle's), and \`notes.md\` as \`Filed by sync for branch <branch>.\` then the issue's Description. \`{{command:tickets}} notes --plan <dir>/planning/plan.json --notes <dir>/planning/notes.md --out <dir>/planning/section.md\` prints the document's \`title\` and the section's \`key\`: run the entry's \`recordNotes\` op with \`<title>\`, \`<section-file>\` \`<dir>/planning/section.md\`, and \`<key>\`, and keep the document's title and URL it prints. Then write the new issue's description to \`<dir>/planning/description.md\` and run \`{{command:tickets}} planning-line --plan <dir>/planning/plan.json --notes <dir>/planning/notes.md --description <dir>/planning/description.md --title <doc title> --url <doc URL>\`: its \`> Planning:\` line goes in the description 3d writes. When \`recordNotes\` is \`unsupported\` or fails, carry on without the document, and say so in the report.

#### Issue fields

For an entry at \`track\`, on filing and on every full update; the same rules \`{{cmd}}create-tickets\` files by. Take each field from, in order: the user or this session, the repo's agent instructions (\`AGENTS.md\`, \`CLAUDE.md\`, and the docs they point to for ranking or filing work), then the entry's \`values\` of the same name. With none of those, leave the field out. Pass as \`<fields>\` only the fields that change.

First read the team's rules: \`{{command:configure}} get tickets.dueDateRequired tickets.estimateScale tickets.blockerMark tickets.parentFollowsSubIssues tickets.planningDoc tickets.assignOnSync --optional\`: \`<blockerMark>\`, \`<parentFollows>\`, \`<planningDoc>\`, and \`<assignOnSync>\` for the last four. \`null\` means the team doesn't use that rule.

${ISSUE_FIELD_RULES}

**With \`<assignOnSync>\` true,** the team asks for the reassignment the assignee rule otherwise forbids: on every remote pass, full or metadata-only, an issue assigned to someone else or to no one goes to the person running this sync (found the way the entry's \`createIssue\` op assigns a new issue to them). Pass it as \`assignee\` in \`<fields>\`, unless the user names another person in this session. Not with \`--leave-issue\`, which changes nothing.

**A required due date:** when this write files the issue or sets its priority (an issue with none, or one the user re-ranks), and \`tickets.dueDateRequired\` lists that priority, the issue needs a due date. With none from the user and none on the issue (from \`getIssue\`), ask once before the write: "<ID, or the new issue's title> is <priority>, and the team needs a due date on every <priority> issue. When is it due?" Pass the answer as \`dueDate\`. No answer, or a run nobody can answer, writes everything else, and the report says "<ID> is <priority> with no due date (tickets.dueDateRequired)". An issue whose priority this write leaves alone isn't asked about.

### 3c. Pull request

Sync owns one block of the PR body:

\`\`\`markdown
${PR_BLOCK}
\`\`\`

- **Links:** a \`> Issue:\` line for the issue, its link text the bare id with the title after the link (a tracker reading the PR for the issue takes the link text as the id, so an id with the title inside it doesn't link, and merging doesn't close the issue), an \`> Errors:\` line for each of the survey's \`errorRefs\`, and a session line, named for the session-sharing entry (its \`name\`), with the URL 3a shared. When 3a didn't share one, keep the session line the body already has, from this block or one an earlier sync tool wrote. When there's no issue and the survey's \`format.noIssueLine\` is set, write the issue line anyway, with that text after its label (\`> Issue: none\`; with \`linkLabels\` \`integration\`, named for the first issue-tracker entry, and plain with \`quoteLinks\` false: \`<tracker name>: none\`). When the tracker's \`prLink\` op puts its link in the body, and \`format.prLinkLine\` isn't false, add that line too: the closing form for an entry at \`track\` (merging closes the issue even if sync doesn't run again), the linking-only form at \`link\`, which never changes the issue. With \`<issueOnMerge>\` \`leave\`, write the linking-only form at \`track\` too, since the closing form would have the tracker's own integration move the issue to done on merge; sync still files and updates the issue itself in 3b and 3d.
- **The survey's \`format.linkStyle\`:** \`url\` writes the issue line as the issue's bare URL after its label (\`> Issue: <issue URL>\`), with no id link and no title; an unverified issue with no URL gets its bare id. \`link\` (the default) is the form above.
- **The survey's \`format\`:** with \`linkLabels\` \`integration\`, label the issue and error lines with the \`name\` of the entry each links to (\`> <tracker name>:\` in place of \`> Issue:\`), in this block and in 3d. With an \`errorVerb\`, each error line starts with it (\`> Errors: <errorVerb> <short id> ([<title>](<URL>))\`). \`blockMarkers\` is \`splice\`'s to apply; write the block the same either way. With \`quoteLinks\` false, the block's link lines are plain, without the leading \`> \` (\`Issue: …\`); the issue's own lines in 3d stay quoted, since \`findIssue\` looks for its \`> Branch:\` line.
- **The survey's \`format.prSections\`:** when set, the block's sections are those headings, in that order, in place of the template's or the Summary and Test plan. A summary-like heading gets the Summary's content; a test, testing, or verification heading gets what proves the change works: for a heading like Verification, the commands, queries, or actions run and what each one actually showed, from this session and the commits' own verification notes, never a result nobody produced (say what's still unverified instead); any other heading gets what its name asks for, from the change. The before-and-after, when it applies (and \`<beforeAfter>\` isn't false), goes in the summary-like section.
- **The repo's PR template:** when \`format.prSections\` is unset and the repo has one (\`.github/pull_request_template.md\`, \`.github/PULL_REQUEST_TEMPLATE.md\`, or \`docs/\` or the root with either name), the block follows it instead of the Summary and Test plan headings: the template's sections in its order, filled in from the change. A "what and why" or summary section gets the Summary's content, a test section the Test plan's, and a checklist keeps its items, checked only for what's true and verified, with a short note where an item doesn't apply. Drop the template's HTML comments. The link lines stay on top and the last-synced line at the end.
- **Summary:** regenerated every sync, 1-3 bullets on what the change does and why. Don't restate the issue (the link does) or add progress (that's the issue's Status).
- **Before and after:** skip it when \`<beforeAfter>\` is false. Otherwise, when the change alters behavior that already existed (a fix, or anything that changes what a person sees), add a bolded **Before** (what a person saw happen: the input, the result, whether anything was raised) and a bolded **After**. One or two changes get a short paragraph each; three or more get a table with Before and After columns, one row per change. Say which paths are unchanged. Skip it for a change that only adds something new.
- **Test plan:** regenerated every sync, 2-5 checkboxes from what changed. A single bullet is fine for a tiny change.

- **Last-synced line:** \`lastSyncedLine\` ends the block, unless \`format.footer\` is false: then leave it out (the markers bound the block).

Write the current PR body (from \`currentPr\`; empty when there's no PR) to \`<dir>/pr-body.md\` and the new block to \`<dir>/pr-block.md\`, then:

\`\`\`bash
{{command:sync}} splice --body <dir>/pr-body.md --block <dir>/pr-block.md [--no-markers] [--adopt-header '<format.adoptHeader>'] > <dir>/pr-new.md
\`\`\`

It replaces the old block, or puts the block on top of a body that has none, and keeps everything else. A body an earlier sync tool wrote without the block's markers (link lines on top, a Summary and Test plan, a last-synced line) has those replaced too, so it doesn't end up with two of each. Pass \`--no-markers\` when the survey's \`format.blockMarkers\` is false: it writes the block without markers, the way that tool does, so the two can take turns on one PR. Pass \`--adopt-header\` with \`format.adoptHeader\` when it's set (single-quoted, any \`'\` written as \`'\\''\`): a body whose first line matches it was written by another sync tool the repo moved from, and its header lines and its sections with the block's headings are replaced too.

With \`format.prTitle\`, the title is that template, with \`{issueId}\` and \`{title}\` the issue's id and title, and \`{summary}\` a summary of the change written as the repo's convention below says, minus whatever the template adds around it (an issue id it puts at the end isn't repeated in the summary). A template with \`{issueId}\` or \`{title}\` needs an issue: without one, use the template's \`{summary}\` alone when it has one (\`{summary} ({issueId})\` is then just the summary), else the convention. Otherwise it follows the repo's convention: its agent instructions first, then the shape of recent subjects on the base (\`git log -20 --format=%s <baseRef>\`, which are PR titles when the repo squash-merges). Put the issue id in it only when the tracker's \`prLink\` op says the title is the only place that links them, keeping the rest of the convention. Keep the existing title when it still fits (with a template, only when it matches it). Quote the title for the shell: single quotes, with any \`'\` written as \`'\\''\`.

- **PR exists:** when the body or title changed, the \`prEdit\` op with \`<body-file>\` \`<dir>/pr-new.md\`.
- **No PR, default mode:** the \`prCreate\` op, with \`<base>\` the \`<parent>\` 2b found (\`<base>\` when 2b didn't run).
- **No PR, \`remote\` mode:** skip. Remote mode never creates a PR.

### 3d. Issue

With an issue in an entry at \`track\` (at \`link\`, leave the issue alone; the PR's link is all): build its description from this template:

\`\`\`markdown
${ISSUE_DESCRIPTION}
\`\`\`

- **\`> Branch:\` line:** always, exactly as shown (the backticks keep the tracker from turning an id in the branch name into a link), in place of a bare \`> Branch:\` line an earlier sync tool wrote. It's the anchor 1a's \`findIssue\` looks for.
- **Error lines:** as in the PR block, labeled and worded by the survey's \`format\`.
- **Session line:** as in the PR block: the URL 3a shared, else the session line the description already has.
- **Other \`> \` lines** sync doesn't write (a planning link, say, and the \`> Planning:\` line 3b gave a new issue): keep them, below sync's.
- **Description:** keep the existing one. Write it only when the issue has none (a new issue, or one filed without it).
- **Status:** regenerated every sync, 3-8 plain bullets (no checkboxes) across Done and Remaining, about the implementation only, never review, merge, or deploy. When the implementation is complete, Remaining is \`None. Implementation complete; the rest is tracked on the PR.\`
- Keep any other section a person wrote.

Write the description to \`<dir>/issue-new.md\` and run

\`\`\`bash
{{command:sync}} description --file <dir>/issue-new.md --last-synced '<lastSyncedLine>'
\`\`\`

(\`--last-synced\` left out when this write has no last-synced line). It puts back, in place, each document link the tracker's MCP showed as a tag (\`<document … />\`) as the \`[title](url)\` link the tracker stores, and drops any older last-synced line (\`*Last synced: …*\`, the way a tracker may store it, included). Pass the file's text as the description, whichever variant of the op writes it: through an API, a tag written back as text garbles the link.

Then the entry's \`updateIssue\` op with the title (keep the existing one unless a new one fits strictly better, and keep any mark at its start, such as the team's \`tickets.blockerMark\` (an emoji like 🛑): it flags the issue for the team; with \`<blockerMark>\` set, add it at the start, \`<blockerMark> <title>\`, when the user or this session says the work stops a customer from making progress, never for work that only holds up a teammate), the description, \`<state>\` \`workState\`, and \`<fields>\` from the issue fields in 3b.

**A closed issue stays closed.** When the issue's workflow state (from \`getIssue\` in 1a; load it now when 1a didn't) is done or canceled (a duplicate counts as canceled) and \`workState\` is a different stage, leave \`<state>\` out unless the user says to reopen it. Ask once: "<ID> is <state>. Sync would move it to <workState>. Reopen it?" Only an explicit yes passes \`workState\`. A no, no answer, or a run nobody can answer (a scheduled or unattended sync) leaves the state alone, and the report says "<ID> kept at <state>; sync would have moved it to <workState>". Every other write still runs. Never set a state over a done or canceled one without that yes.

### 3e. Errors

When \`workState\` is \`done\` (the PR merged): resolve each of the survey's \`errorRefs\` with the \`resolveIssue\` op of the error-tracking entry whose \`issueRef\` matches it, when that entry is at \`resolve\`. At \`link\`, leave it for the team, and list it in the report. Resolving is idempotent. Use the op's first variant that works here: an entry reached through its MCP server needs neither the CLI nor a token. A ref no entry matches, a call that fails, or one no variant can reach goes in the report as \`Needs manual resolve: <ref>\`, with what would make it work.`,
          next: "report/report",
        },
      ],
    },
    WORKSPACE_NAMES,
    WORKSPACE_SECTIONS,
    {
      id: "report",
      title: "Report",
      stepStyle: "headers",
      steps: [
        {
          id: "report",
          kind: "action",
          title: "Report",
          refName: "report",
          commandCalls: ["sync", "work"],
          body: `First, on every path (the no-op gate included), record the sync so the next one can skip what's unchanged:

\`\`\`bash
{{command:sync}} finish --base <base> --pr <pr> [--remote] [--issue <id>] [--linked-ref <ref>]...
\`\`\`

- \`<pr>\`: the latest from \`currentPr\` (\`none\` in \`local\` mode).
- \`--remote\`: in default and \`remote\` mode, when the remote writes updated the PR and issue, or the gate said they were already current. Never in \`local\` mode, and not when the remote writes stopped partway.
- \`--issue\`: the issue's id, when there is one; \`none\` when 1a dropped a cached issue the team closed.
- \`--linked-ref\`: each error ref now in the PR's error lines.

**The stacking tool's link:** with a stacking entry and a pull request, when \`submit\` printed no URL in the tool's own app (it pushed nothing, failed, or didn't run), its \`prUrl\` op with \`<url>\` the pull request's URL gives it; \`null\` means there's none.

**The workspace's name:** outside \`local\` mode, on every path (the no-op gate included, since an issue retitled, re-ranked, or given a due date in the tracker moves no git state), with an issue and a workspaces entry, keep the name of the workspace this session runs in the way \`{{cmd}}start-work\` named it. Run the entry's \`workspaces\` op and take the one it marks as this session's; with none marked, or the op failing, skip this and say so. The issue is as 3d left it (its title, priority, and due date as written), or, when the remote writes didn't run, from the tracker entry's \`getIssue\` now (when that fails, skip this and say so). Write \`<dir>/name.json\` as \`{"ticket": {"id", "title", "priority", "category", "dueDate"}, "workspace": {"name", "section"}, "sections": ["<each section>"]}\`: \`sections\` the different ones this repository's workspaces are in, as the op spells them, \`priority\` on the tracker's scale (\`urgent\`, \`high\`, \`medium\`, \`low\`, \`none\`), \`category\` the one of its labels in the set the agent instructions or the tracker entry's \`values.labels\` give (with no set, its only label), else \`null\`, and \`dueDate\` \`YYYY-MM-DD\`, or \`null\`. Then \`{{command:work}} name --input <dir>/name.json\`:

- \`RENAME name="<name>" from="<old>" section=<section>\`: the name follows the config's \`tickets.workspaceName\` and the issue changed it (or, with the config's \`sync.moveWorkspaceSection\`, the workspace sits in another priority's section). Run the entry's \`renameWorkspace\` op with \`<id>\` the workspace's id, \`<name>\`, and \`<section>\` (left out for \`keep\`). The git branch stays as it is. When the op fails, say so in the report and carry on.
- \`KEEP\`: the name already fits. Nothing to do.
- \`LEAVE\`: someone named the workspace by hand (or the template has no \`{id}\` to tell by). Leave it.

**If this run hit the no-op gate:** outside \`local\` mode, with an open PR, run the source-control entry's \`prMergeability\` op once (\`pending\` counts as clean), since the base can move under a branch that didn't change: nothing changed is never the same as safe to merge. When it's \`conflicting\` or \`behind\`, lead with \`<branch> no longer merges cleanly into <base> (<state>). Run {{cmd}}sync local to catch it up.\` When the op fails, lead with \`Couldn't read whether <branch> still merges cleanly into <base>: <error>.\`, never with nothing. Then print only \`Already synced: nothing changed since <short lastSyncedHead>.\` with the PR's URL (and the stacking tool's link) and the issue's URL, plus \`Renamed the workspace to <name>.\` when it was renamed, and stop.

Otherwise lead with anything that needs the user's attention (an unresolved conflict, a mergeability problem, a failed write, an ambiguous issue match, a skipped issue search, a failed session share, errors to resolve by hand), then print:

- **Mode** that ran, and what was skipped and why (the local git work in \`remote\` mode or on \`runLocal: false\`; 1a and the remote writes in \`local\` mode or on \`runRemote: false\`).
- **Branch:** existing or created; what was committed; whether it caught up to the base, or was left behind it with \`--no-catch-up\` (and any conflicts resolved, by file: a resolution nobody sees is one nobody checked); whether it was pushed.
- **PR:** URL (and the stacking tool's link, when there is one), draft or ready, existing or created, and its mergeability; and a \`submit\` that failed, with the push it fell back to.
- **Issue:** id, URL, and state (and, when it was closed and stayed closed, the state sync would have set); existing, found by the search (and which issue matched), created, or created as a sub-issue (of which); updated, or left alone with \`--leave-issue\`; or none, with no issue tracker configured. The fields set or changed (priority, labels, estimate, cycle, project, due date, the assignee with \`tickets.assignOnSync\`, the blocker mark), a priority left without the due date \`tickets.dueDateRequired\` asks for, and a closed issue the search found for the same work; for a new sub-issue, what its parent took from it (\`tickets.parentFollowsSubIssues\`), and the planning document it was recorded in (\`tickets.planningDoc\`), as a link.
- **Workspace:** renamed (from what, to what, and the section it moved to), or why it wasn't (named by hand, no workspace marked as this session's, a failed op). Leave the line out when the name already fit, or there's no workspaces entry.
- **Session:** the shared URL, or skipped or failed, and why.
- **Errors:** refs linked, and any resolved.`,
          next: null,
        },
      ],
    },
  ],
})
