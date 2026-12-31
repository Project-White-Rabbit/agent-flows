import type { Flow } from "@agent-flows/core"
import {
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  flowDir,
  HOOKS_COMMAND,
  hooksInvariant,
  REQUIRE_CONFIG,
  RUN_FROM_ROOT,
  UNKNOWN_FLAGS,
  USE_INTEGRATIONS,
} from "./kit.ts"

// What start-work hands work.ts: each ticket as getIssue read it, and every
// open workspace, so a ticket someone already has open isn't started twice.
const INPUT_EXAMPLE = `{
  "tickets": [
    { "id": "<ID>", "title": "...", "url": "...", "description": "...", "stage": "todo", "priority": "<urgent, high, medium, low, or none>", "category": "<its label by the kind of work, or null>", "dueDate": "<YYYY-MM-DD, or null>", "branchName": "<suggested branch, or null>", "pullRequests": ["<url>"], "pulls": [<what prAuthors printed, one per pull request>] },
    { "id": "<ID>", "missing": true }
  ],
  "me": <what currentUser printed>,
  "workspaces": [
    { "integration": "<integration or instance>", "id": "...", "name": "...", "branch": "...", "section": "<section, or null>", "current": false }
  ],
  "repositories": [
    { "name": "<as --workspaces-repository takes it>", "remote": "<host>/<owner>/<repo>, or null", "path": "<its main checkout, or null>", "current": false }
  ]
}`

/** How the flow reads a priority scale the repo names its own way. */
export const RANKS =
  "It reads the config's `tickets.ranks` itself, the team's names for the priorities (P0, P1, …). Pass `--ranks` only when the config has none and the repo's agent instructions (`AGENTS.md`, `CLAUDE.md`, and the docs they point to for ranking work) name the priorities their own way: their names for `urgent`, `high`, `medium`, `low`, and no priority, in that order (`--ranks Urgent,P0,P1,P2,Audit`), and say once that `{{cmd}}configure tickets` can record them"

/** How a tracker's workflow state reads as the stages updateIssue takes. */
export const STAGES =
  "`stage` is its workflow state as one of `todo` (triage, backlog, and not started count), `in progress`, `in review`, `done`, or `canceled`; `priority` is `urgent`, `high`, `medium`, `low`, or `none`"

export const startWorkFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "start-work",
  title: "{{cmd}}start-work",
  frontmatter: {
    description:
      "File issues from notes and open a workspace with a coding agent on each, or start work on issues already filed. Not for syncing a branch.",
    argumentHint:
      "[issue ids | notes URL | pasted notes] [--start-only] [--reuse] [--no-ticket] [--confirm] [--section <name> | --section-by-rank | --no-section] [--workspaces <entry>] [--workspaces-repository <name>] [--pr <n> [--pr-branch <stack|push>]] [--yes] [--run <name>] [help]",
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
    work: {
      description:
        "`plan` decides which tickets to start, on which branch, and by which repository's config, and writes each agent's prompt; `branch-line` adds a `> Branch:` line to a description; `lock` and `unlock` take and release the repo's lock on opening workspaces",
      args: "<subcommand>",
    },
    tickets: {
      description:
        "`ids` lists the issues a create-tickets plan filed or matched",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: { mode: { default: "monolith" }, inlinePhases: [] },
  entries: { default: "main/tickets", help: "main/help" },
  defaultMode: "default",
  intro: `Starts work on issues: one new workspace per issue, on its own branch, with a coding agent already working from the issue's title, link, and description. Give it planning notes and it files them first with \`{{cmd}}create-tickets\`, then starts work on every issue that run filed or updated. Work that matching finds is part of a larger open issue is filed as a sub-issue of it, unless the config's \`tickets.subIssues\` says to ask first (\`ask\`) or to file it on its own (\`never\`). Give it issue ids and it starts work on those. \`--start-only\` files nothing: it starts the ids given, the open issues the notes already match, or, with neither, the issues the last \`{{cmd}}create-tickets\` run filed. To only file, run \`{{cmd}}create-tickets\` instead.

\`--no-ticket\` files nothing and touches no tracker: it opens a workspace on work with no issue, named after a short title for it, with the agent working from the notes. It's what happens on its own when the repo has no issue tracker configured, so start-work works without one. \`--reuse\` works on one issue (or, with \`--no-ticket\`, on the untracked work) in this workspace instead of opening a new one: it renames this workspace and its branch after it, and this session goes on to do the work.

Workspaces open through the repo's configured workspaces integration (\`{{cmd}}configure workspaces\`): a workspace app that starts the agent itself, or plain git worktrees, where you hand the person the command that starts it. Issues are read and moved through the configured issue tracker, when there is one.

Invoking it is the go-ahead, so it asks nothing before filing or starting, except what only the person can answer (create-tickets' open questions). \`--confirm\` brings the question back: one look at what will be filed and started, and one yes for all of it. \`--pr <n>\` starts one issue off a teammate's pull request instead of the base branch: on a branch of your own stacked on theirs (the default, or the config's \`tickets.teammatePrBranch\`), or with \`--pr-branch push\` on their branch itself, its agent told whose pull request it is and to read its description, reviews, and CI before changing anything. An issue started without it whose pull requests are all a teammate's is asked about first (with \`--yes\`, started fresh, and the report says \`--pr\` works off it). Work opened in another repository (\`--workspaces-repository\`) starts the way that repository's config says: its workspace names, priority names, base branch, and agent. Which issues there are, where they're filed, and how they change stay this repository's.

The \`work.ts\` command decides which issues to start and on which branch; you read the issues and workspaces, run the ops, and report.`,
  invariants: [
    "**Act through the integrations' ops.** Issues are read and updated, and workspaces listed and opened, only through the ops `configure.ts integrations` returns, run as given.",
    "**Never start an issue twice.** An issue with a workspace on its branch, in any workspaces integration or any git worktree of this repo, gets no new one.",
    "**A teammate's branch changes only when the person says.** Work off a teammate's pull request goes on a branch of its own stacked on theirs, unless `--pr-branch push` or the config's `tickets.teammatePrBranch` says to push to their branch; a merged, closed, or fork's pull request is never worked off.",
    "**Change only an issue's branch line and state.** Its title, the rest of its description, and its fields stay as they are.",
    hooksInvariant("start-work"),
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
          body: `If the argument is \`help\`, print the block below verbatim and stop.

\`\`\`
{{cmd}}start-work  [issue ids | notes URL | pasted notes]
                         [--start-only] [--reuse] [--no-ticket] [--confirm]
                         [--section <name> | --section-by-rank | --no-section]
                         [--workspaces <entry>] [--workspaces-repository <name>]
                         [--pr <n> [--pr-branch <stack|push>]]
                         [--yes] [--run <name>] [help]

Opens one workspace per issue, each on its own branch with a coding agent
already working on it, without asking first.
  - notes, a link to them, or a sentence: files them with
    {{cmd}}create-tickets, then starts work on every issue it filed or updated.
    New work the notes don't rank follows the config's
    tickets.priorityGuidance, where it covers the work. Otherwise work that
    comes out of an issue (this branch's, or one the notes name) takes its
    priority, even when that issue is closed, unless it's clearly minor
    (low) or the work itself plainly calls for another
  - issue ids (ENG-12 ENG-15): starts work on those issues
  - --start-only: files nothing; starts the ids given, the open issues the
    notes already match, or with neither, the issues the last
    {{cmd}}create-tickets run filed
  - --reuse: works on one issue in this workspace instead of opening a new
    one: renames this branch and workspace after the issue, starts no new
    agent, and this session goes on to do it. Refused when this branch is
    already pushed
  - --no-ticket: files no issue and changes nothing in the tracker: opens
    a workspace named after a short title for the work, its agent working
    from the notes (with --reuse, renames this one instead, and this
    session does it). Used on its own when no issue tracker is set up
  - --confirm: shows what it will file and start, and asks once first
  - --section <name>: puts the workspaces in that sidebar section. Without
    a section flag, each goes in the one named after its issue's priority
    (Urgent, High, …, or the config's tickets.ranks), made if needed. With
    no issue, it goes in this workspace's section, if any, and --reuse
    leaves this workspace in the section it's in
  - --section-by-rank: the default, and an issue with no priority goes in
    a section of its own too (No priority), rather than in none; with
    --reuse, moves this workspace to its issue's priority's section
  - --no-section: puts the workspaces in no section
  - --workspaces <entry>: opens them with that workspaces integration (its
    instance or integration name), when the repo configured more than one
  - --workspaces-repository <name>: opens them in another repository the
    workspaces integration manages (what some call a project), for work
    tracked here that lands there. They are named, branched, and started
    the way that repository's .agent-flows/config.json says, or, when it
    has none (or no checkout here), this one's, from its default branch
  - --pr <n>: works on one issue off pull request <n>, a teammate's: on a
    branch of your own made from theirs, with its own pull request onto
    it, so theirs changes only when they take your work (stacked, the
    default), or with --pr-branch push (or the config's
    tickets.teammatePrBranch push) on their branch, so what you push lands
    in their pull request. The agent is told whose it is and to read its
    description, reviews, and CI first. Not for a merged, closed, or
    fork's pull request. An issue whose pull requests are all teammates'
    is asked about without it: work off one, or start fresh
  - --yes: the caller already has the go-ahead; never asks, even with
    --confirm (an issue with a teammate's pull request starts fresh)
  - --run <name>: keeps this run's files apart from other runs', so
    several can run at once (start-ticket-queue starts each issue this way)
Skips closed issues and issues that already have a workspace. Adds a
"> Branch:" line to each issue so sync finds it, and moves each issue not
started yet to in progress. Workspaces open through the repo's workspaces
integration (a workspace app, or plain git worktrees); set it up with
{{cmd}}configure workspaces.
\`\`\``,
          next: "main/tickets",
        },
        {
          id: "tickets",
          kind: "action",
          title: "Find the issues",
          commandCalls: ["configure", "tickets"],
          body: `1. **Flags.** Take \`--start-only\`, \`--reuse\`, \`--no-ticket\`, \`--confirm\`, \`--section <name>\`, \`--section-by-rank\`, \`--no-section\`, \`--workspaces <entry>\`, \`--workspaces-repository <name>\`, \`--pr <n>\`, \`--pr-branch <stack|push>\`, \`--yes\`, and \`--run <name>\` out of \`{{argsToken}}\`, and keep them for the later steps. ${UNKNOWN_FLAGS} Read plain words the same way: "don't file anything" or "only start them" is \`--start-only\`; "ask me first" is \`--confirm\`; "do it here", "in this workspace", or "reuse this worktree" is \`--reuse\`; "no ticket" or "don't file it" is \`--no-ticket\`, and "just rename this" is \`--no-ticket --reuse\`; "put them in Bugs" is \`--section Bugs\`; "open it in the web repo" or "in the <name> repository" is \`--workspaces-repository <name>\`; "don't put them in a section" is \`--no-section\`; "sort them into sections by priority" needs no flag, except with \`--reuse\`, where it is \`--section-by-rank\`; "work off alice's PR #12" or "continue #12" is \`--pr 12\`, and "push to their branch" adds \`--pr-branch push\` ("stack on it" is \`--pr-branch stack\`). "Just file them" means this isn't the command: run \`{{cmd}}create-tickets\` with the notes instead, and stop. When more than one of the three section flags is there, say only one can be given, and stop. \`--no-ticket\` can't be combined with issue ids, \`--start-only\`, or \`--section-by-rank\` (there's no issue to rank), and \`--reuse\` can't be combined with \`--workspaces-repository\` (this workspace is in this repository): say so and stop. \`--pr\` works on exactly one issue, given by its id, so it can't be combined with notes, \`--no-ticket\`, \`--reuse\`, or more than one id, and \`--pr-branch\` goes only with \`--pr\`: say so and stop. \`--yes\` means the caller (such as \`{{cmd}}start-ticket-queue\`) already has the person's go-ahead: ignore \`--confirm\` and ask nothing.
2. **Integrations.** \`{{command:configure}} integrations workspaces\`, \`{{command:configure}} integrations issueTracker --optional\` (with \`--reuse\`, also \`{{command:configure}} integrations stacking --optional\`: its first entry, if any, renames the branch; with \`--pr\`, the same, for its first entry to track a stacked branch), \`{{command:configure}} integrations sourceControl --optional\` (its first entry reads the issues' pull requests), and \`{{command:configure}} get repo.baseBranch\`. ${REQUIRE_CONFIG} ${USE_INTEGRATIONS}
   - New workspaces open with the \`workspaces\` entry \`--workspaces\` names (by \`instance\` or \`integration\`), else the first one: the entry this session runs in (\`"here": true\`, listed first), so a repo set up in more than one workspace app opens new workspaces in the app it's being worked in. Every \`workspaces\` entry is read for workspaces already open.
   - **With \`--workspaces-repository <name>\`,** run that entry's \`repositories\` op now, before filing anything, and find the repository: the one with that \`name\`, else the only one whose remote's or path's last part is it. When there is none, or more than one, say which there are and stop. From here on \`<name>\` is its \`name\`, and \`<repository>\` in an op is that name. When it's \`current\`, it's this repository: say so, and go on as without the flag. When no variant of the op works here, go on with the name as given.
   - An issue belongs to the \`issueTracker\` entry whose \`issueRef\` it matches. Only an entry at \`level\` \`track\` gets its issues' branch line and state changed; at \`link\` they are only read.
   - **No issue tracker** (\`issueTracker\` is an empty list): there is no issue to read or file, so the work goes untracked. Issue ids or \`--start-only\` can't run without one: say the repo has no issue tracker, that \`{{cmd}}configure issueTracker\` adds one, and that \`{{cmd}}start-work --no-ticket <notes>\` opens a workspace on the work without an issue, and stop. Otherwise go on as \`--no-ticket\` without asking, and say in the report that no issue was filed because no issue tracker is configured, and that \`{{cmd}}configure issueTracker\` adds one.
3. **Where its files go:** \`<dir>\` is ${flowDir("start-work")}, plus \`/<name>\` with \`--run <name>\`, so runs going at once don't write over each other's files (create it), and create-tickets' plans are in ${flowDir("create-tickets")}. ${RUN_FROM_ROOT}
4. **The issues**, from what is left of the arguments:
   - **Issue ids** (any case), and nothing else: use them as given. There is nothing to file.
   - **Notes, a link to them, or a sentence,** without \`--start-only\`: run {{flow:create-tickets}} with the text and \`--yes\`, so it files without its confirmation question and asks only what only the person can answer. With \`--confirm\` (and no \`--yes\`), leave \`--yes\` off and put its question as "file these and start a workspace on each?", so one yes covers both. If the person stops before filing, stop here too. Once it has filed, \`{{command:tickets}} ids --plan <create-tickets dir>/plan.json\` lists every issue it filed, updated, or left as is: those are the issues.
   - **Notes, a link, or a sentence, with \`--start-only\`:** file nothing. Run {{flow:create-tickets}} with \`match\` and the text: it finds the open issues the notes already describe, and files and changes nothing. Then \`{{command:tickets}} ids --plan <create-tickets dir>/match.json\` lists the issues it matched (its \`<key>: match <ID>\` lines): those are the issues. List each \`new\` or \`sub-issue of\` item as not started, and say \`{{cmd}}start-work\` without \`--start-only\` files and starts them.
   - **Nothing, with \`--start-only\`:** \`{{command:tickets}} ids --plan <create-tickets dir>/plan.json\`, the issues the last create-tickets run filed. When the file is missing or it prints \`NONE\`, ask for issue ids and stop.
   - **Nothing:** ask for issue ids or notes, and stop.

   **With \`--reuse\`,** this workspace takes exactly one issue. Issue ids: there must be one. From notes: when create-tickets filed or matched more than one, ask which one this workspace takes (the rest stay filed, and \`{{cmd}}start-work --start-only <ids>\` opens workspaces on them). With \`--confirm\`, put create-tickets' question as "file this and work on it here?" instead.

   **With \`--no-ticket\`,** skip the issues above and never run create-tickets: write a short title for the work from the arguments, the way an issue title reads (one plain sentence, under about 70 characters), and keep the arguments as the notes for the work, written to \`<dir>/notes.md\` as given (a link's page read into it). When the notes plainly hold separate pieces of work, ones create-tickets would file as separate issues, write a title for each and its part of the notes to \`<dir>/notes-<n>.md\`, so each opens its own workspace; with \`--reuse\` there is one. With nothing to go on, ask what the work is and stop.`,
          next: "main/plan",
        },
        {
          id: "plan",
          kind: "action",
          title: "Decide what starts",
          commandCalls: ["work", "configure"],
          body: `1. **Read each issue** with its tracker entry's \`getIssue\` op, and **every open workspace** with each \`workspaces\` entry's \`workspaces\` op (with \`--workspaces-repository\`, also the chosen entry's \`workspaces\` op with \`<repository>\`, so an issue already open there isn't started twice). Write them to \`<dir>/start.json\`:

   \`\`\`json
   ${INPUT_EXAMPLE.split("\n").join("\n   ")}
   \`\`\`

   ${STAGES}; \`category\` is the one of its labels in the set the agent instructions or the tracker entry's \`values.labels\` give (with no set, its only label), else \`null\`; \`dueDate\` is its due date, or \`null\`; \`branchName\` is the branch the tracker suggests for it, or \`null\`. An issue \`getIssue\` doesn't find is \`"missing": true\`. A workspace's \`section\` is \`null\` when it has none, and \`current\` is true for the one this session runs in. When no variant of a \`workspaces\` op works here, leave its workspaces out and say so: \`work.ts\` still checks this repo's git worktrees. \`repositories\` is what the \`repositories\` op printed, with \`--workspaces-repository\` only; leave it out otherwise, or when the op didn't work. **Pull requests:** with a \`sourceControl\` entry, \`pullRequests\` is the pull requests \`getIssue\` lists attached, and \`pulls\` what the entry's \`prAuthors\` op prints for each that its \`prRef\` matches (with \`--pr <n>\`, read \`<n>\` too, attached or not); when any ticket has \`pulls\`, \`me\` is what its \`currentUser\` op prints, run once. Without a \`sourceControl\` entry, leave all three out, and \`--pr\` can't run: say a source-control integration is needed to read the pull request (\`{{cmd}}configure sourceControl\`), and stop.
2. **Decide.** Run it with the section flag when one was given:

   \`\`\`bash
   {{command:work}} plan --input <dir>/start.json [--section "<name>" | --section-by-rank | --no-section] [--workspaces-repository "<name>"] [--pr <n> [--pr-branch <stack|push>]] [--ranks <names>]
   \`\`\`

   ${RANKS}. It writes nothing to any tracker. Exit code 2 is bad input: fix \`start.json\` and run it again. It prints one line per issue:
   - \`START\`: a new workspace named \`name\` (the config's \`tickets.workspaceName\` filled in) on \`branch\` (\`exact=yes\` when the issue's own \`> Branch:\` line named it; \`no\` lets the integration put it under its prefix), in \`section\` (without a section flag, the one named for the issue's priority), with the agent's prompt in \`prompt\`. \`state=move\` means the issue hasn't started yet, so it moves to in progress. With \`--pr\`, it adds \`pr=<n> pr-branch=<stack|push> pr-head=<their branch>\` (\`pr-branch\` is \`--pr-branch\`, else the config's \`tickets.teammatePrBranch\`, else \`stack\`): \`stack\` is a branch of the person's own, made from \`pr-head\`; \`push\` is \`pr-head\` itself (\`exact=yes\`). Either way the prompt says whose pull request it is, and to read its description, reviews, and CI before changing anything.
   - \`PR <ID> #<n> state=<...> work-off=<yes|merged|closed|fork> author="<login>" updated=<date> head=<branch> "<title>" <url>\`, after a \`START\` without \`--pr\`: one per pull request on the issue, when they're all a teammate's (none opened by \`me\` or with a commit of theirs, and no workspace on one, nor a local branch of that name with commits no remote has).
   - \`EXISTS\`: a workspace is already on the issue's branch. \`branch-line=add\` means the issue has no \`> Branch:\` line yet, and \`state=move\` that it moves to in progress.
   - \`SKIP\`: done, canceled, or not found; with \`--pr\`, \`pr-merged #<n>\`, \`pr-closed #<n>\`, or \`pr-fork #<n>\` when that pull request is merged, closed without merging, or from a fork (its branch is in another repository, which this one can't branch from or push to): say so, and that \`{{cmd}}start-work <ID>\` without \`--pr\` starts it fresh.

   **With \`--workspaces-repository\`,** it reads that repository's own config from its checkout (so "the config" and "the repo's agent instructions" above, for \`--ranks\` too, are that repository's, never this one's), and without a section flag the workspaces go in that repository's section for each issue's priority (with \`--no-ticket\`, in none, since this one's sections aren't that repository's). A first line says which config applies: \`REPOSITORY "<name>" path=<"checkout"|none> config=<own|this> base=<branch|default>\`.
   - \`config=own\`: its own. Run \`{{command:configure}} integrations workspaces --repository "<path>"\` and use the chosen entry's \`createWorkspace\` op from there, which starts the agent, and puts worktrees, as that repository says. When \`repository.valuesFor\` doesn't list that entry's integration, that repository doesn't configure it, and the op has this repository's values: say so in the report.
   - \`config=this\`: it has none to read (\`reason\` says why), so this repository's config names the workspaces and fills the op. Say so before starting, and in the report, with the reason, and, when its checkout has no config or an invalid one, that running \`{{cmd}}configure\` there fixes it.
   - \`base\` is the branch new ones are made from, as its config's \`repo.baseBranch\` sets it; \`default\` means its default branch.

   **With \`--reuse\`,** run \`{{command:work}} reuse --input <dir>/start.json [--section "<name>" | --section-by-rank | --no-section] [--ranks <names>]\` instead, with the one issue. **With \`--no-ticket\`,** there are no issues to read: read only the workspaces, and write them to \`<dir>/start.json\` with no \`tickets\`. Then, for each piece of work, \`{{command:work}} plan --input <dir>/start.json --title "<title>" --notes <its notes file> [--section "<name>" | --no-section] [--workspaces-repository "<name>"]\`. It prints a \`START\` line as above with the title in place of the issue (\`state=keep\`, since there's no issue to move), or \`EXISTS\` when a workspace is already on that branch. **With \`--no-ticket --reuse\`,** run \`{{command:work}} reuse --title "<title>" [--section "<name>" | --no-section]\` instead. Neither \`reuse\` changes anything yet. Each prints a \`REUSE\` line: this workspace's branch now and the one it becomes (\`->\`), its new \`name\`, its \`section\` (\`keep\` without a section flag), and for an issue, \`branch-line\` and \`state\` as for \`EXISTS\`. An issue may instead print \`EXISTS\` (another workspace is already on it: report it and stop) or \`SKIP\`.
3. **A teammate's pull request.** For a \`START\` followed by a \`PR\` line with \`work-off=yes\`, ask the person, without \`--yes\`, in one question per issue (it names each pull request, its author, state, and when it last changed): work off it (\`#<n>, stacked\` or \`#<n>, pushing to <author>'s branch\`, as the config's \`tickets.teammatePrBranch\` says, \`stack\` when unset; "push to their branch" or "stack on it" takes the other), or start fresh from the base. To work off it, write that ticket alone to \`<dir>/start-<ID>.json\` and run \`plan\` again on it with \`--pr <n> --pr-branch <stack|push>\`: its \`START\` line replaces the first. With \`--yes\`, start it fresh and say in the report that \`{{cmd}}start-work <ID> --pr <n>\` works off it instead.
4. **With \`--confirm\`** (and no \`--yes\`), unless create-tickets' "file these and start a workspace on each?" just covered it: show the lines as a short table (issue, title, branch, section) and ask once: start these? A \`REUSE\` line is asked as "work on this here?" (or, with \`--no-ticket\`, "rename this workspace and branch to that?"), and a \`START\` line with no issue as "open a workspace on this, with no issue?". Stop on a no. When there is no \`START\` or \`REUSE\` line and no \`EXISTS\` line with something to add or move, say so and stop.`,
          next: "main/start",
        },
        {
          id: "start",
          kind: "action",
          title: "Start and report",
          commandCalls: ["work"],
          body: `Go through the lines in order, without asking (with \`--confirm\`, after the yes). When an op fails, note it and carry on with the next issue.

1. **\`START\`:** first \`{{command:work}} lock\`, so starts running side by side (\`{{cmd}}start-ticket-queue\` starts each issue in the background) don't fetch, branch, or make the same section at once. It prints \`LOCKED <token>\` once no other start holds it; \`BUSY\` (exit code 1) means another start held it for 5 minutes: note it as failed and go on. Then the chosen \`workspaces\` entry's \`createWorkspace\` op, with \`<name>\`, \`<branch>\`, and \`<exact>\` from the line, \`<base>\` the configured \`repo.baseBranch\` (with \`--workspaces-repository\`, the op as the \`REPOSITORY\` line settled it, \`<repository>\` its name, and \`<base>\` the line's \`base\`, or none given for \`default\`, so the op takes that repository's default branch), \`<section>\` the line's (leave it out for \`none\`, and, when the person gave no section flag, for an app with no sidebar sections, without mentioning it), and \`<prompt-file>\` the line's \`prompt\`. With \`pr-branch=push\`, also \`<pr>\` the line's \`pr\`, and no \`<base>\`: the workspace opens on their branch as it is. With \`pr-branch=stack\`, \`<base>\` is the line's \`pr-head\` instead, so the new branch is made from theirs; then, with a stacking entry and a workspace on this machine (the op printed a local path), run its \`track\` op in that path with \`<parent>\` the \`pr-head\`, so sync opens its pull request onto their branch (with none, say in the report that its pull request should target \`pr-head\`, not the base). Note the branch it prints: that's the issue's branch from now on, prefix and all. A \`START\` with no issue (\`--no-ticket\`) opens the same way, and there is no issue to update after it. When it prints a command that starts the agent instead of starting one, keep that command for the report. Then \`{{command:work}} unlock --token <token>\`, whether the op worked or failed, so the next start goes ahead.
2. **The issue** (a \`START\` that opened, or an \`EXISTS\` with \`branch-line=add\` or \`state=move\`), when its tracker entry is at \`track\`: write the description \`getIssue\` returned to \`<dir>/<ID>.md\`, then

   \`\`\`bash
   {{command:work}} branch-line --description <dir>/<ID>.md --branch <branch>
   \`\`\`

   with the workspace's branch. It prints \`ADDED\` when it added a \`> Branch:\` line, so sync finds the issue from the branch, or \`UNCHANGED\` when there was one. Then, when it added one or the line says \`state=move\`, the entry's \`updateIssue\` op with only what changes: the description from the file (when \`ADDED\`) and the state \`in progress\` (when \`state=move\`). Leave the title and every field out. At \`link\`, change nothing on the issue, and say so in the report.

3. **\`REUSE\`:** run the same \`{{command:work}} reuse\` command again with \`--yes\`, and with a stacking entry also \`--rename '<its rename op's cli variant, with <name> left in>'\`, so the stacking tool's record follows the branch. It renames this worktree's git branch and prints \`RENAMED branch=<branch>\`, or \`KEPT branch=<branch>\` when the branch already fits. Then the \`renameWorkspace\` op of the \`workspaces\` entry this session runs in, with \`<id>\` its id, \`<name>\` and \`<section>\` from the line (leave \`<section>\` out for \`keep\`); when no entry marks a workspace as this session's, skip it and say so. Then the issue as in 2, with the new branch. It starts no agent. \`FAILED\` (exit code 1) when the branch is already pushed means renaming it would leave its remote branch and pull request behind: report it, and say \`{{cmd}}start-work --start-only <ID>\` opens a new workspace on the issue instead (or, with \`--no-ticket\`, that \`{{cmd}}start-work --no-ticket\` without \`--reuse\` opens a new workspace on the work). After the rename, report it in one line (the issue's link, or the title, and the new branch), then start the work in this session: from the issue's title and description, or from the notes with \`--no-ticket\`.

**Report** a short table: one row per issue (or piece of work with no issue), with its link (none for untracked work), title, what happened (started, already open, skipped and why, or failed and why), branch, section (when the app has them), whether it moved to in progress, and with \`--pr\`, the pull request it works off and how (stacked on it, or pushing to its author's branch). For an issue create-tickets just filed with a \`priorityFrom\` in its plan, add its priority and where it came from (\`high, from ENG-12\`; \`none, guidance: audits are the lowest rank\`; \`low, minor\`; \`urgent, judged: loses saved data\`). Failures go first. With \`--workspaces-repository\`, name the repository and whose config applied. For each workspace the integration couldn't start an agent in, give the command that starts it. Running the same command again after fixing a failure starts only what didn't start, since the started ones now show as \`EXISTS\`, and fixes any issue whose workspace opened but whose update failed.`,
          next: null,
        },
      ],
    },
  ],
})
