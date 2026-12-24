import type { Flow } from "@agent-flows/core"
import {
  CONFIGURE_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  flowDir,
  HOOKS_COMMAND,
  hooksInvariant,
  REQUIRE_CONFIG,
  UNKNOWN_FLAGS,
  USE_INTEGRATIONS,
} from "./kit.ts"
import { RANKS, STAGES } from "./start-work.ts"

const INPUT_EXAMPLE = `{
  "issues": [
    { "id": "<ID>", "title": "...", "url": "...", "state": "<workflow state name>", "stage": "todo", "description": "...", "priority": "<urgent, high, medium, low, or none>", "dueDate": "<YYYY-MM-DD, or null>", "createdAt": "<when it was filed>", "creator": "<who filed it, or null>", "project": "<its tracker project, or null>", "openSubIssues": false, "pullRequests": ["<url>"], "pulls": [<what prAuthors printed, one per pull request>], "blocks": false, "link": false }
  ],
  "me": <what currentUser printed>,
  "workspaces": [
    { "integration": "<integration or instance>", "id": "...", "name": "...", "branch": "...", "section": "<section, or null>", "current": false }
  ],
  "repositories": [
    { "name": "<as --workspaces-repository takes it>", "remote": "<host>/<owner>/<repo>, or null", "path": "<its main checkout, or null>", "current": true }
  ]
}`

export const startTicketQueueFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "start-ticket-queue",
  title: "{{cmd}}start-ticket-queue",
  frontmatter: {
    description:
      "Go through your open issues that have no pull request or workspace yet, or only a teammate's pull request, in the team's order (customer blockers, then most urgent, by default), and start, skip, or close each one, or work off the teammate's pull request.",
    argumentHint:
      "[--priority <ranks>] [--limit <n>] [--section <name> | --section-by-rank | --no-section] [--workspaces <entry>] [--no-linked] [--no-teammate-prs] [help]",
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_INTEGRATIONS,
    work: {
      description:
        "`list` puts the issues with no work started yet in the order to pick them up",
      args: "<subcommand>",
    },
  }),
  tools: {},
  compile: { mode: { default: "monolith" }, inlinePhases: [] },
  entries: { default: "main/list", help: "main/help" },
  defaultMode: "default",
  intro: `Walks through the open issues assigned to you that have no pull request, workspace, or git worktree yet, in the order the config's \`tickets.queueOrder\` sets (by default the ones whose title has the team's blocker mark first, then most urgent first, then the most recently filed), and decides each one with you: start it (through \`{{cmd}}start-work\`: a workspace with a coding agent on it, in the repository the issue's work lands in, and the issue moved to in progress), skip it, or close it. One issue at a time, one question each. A start runs in the background, so the next question comes right away, and every start's result reaches you by the report. An issue whose pull requests were all opened and worked on by other people (none with a commit of yours, and no workspace of yours on one) is listed too, unless the config's \`tickets.queueTeammatePrs\` is false: its question says whose pull request it is and where it stands, and offers to work off it, on a branch of your own stacked on theirs or, when you say so (or the config's \`tickets.teammatePrBranch\` is \`push\`), on their branch itself. Issues are read and closed through the repo's configured issue tracker, pull requests read through its source-control integration, and workspaces through its workspaces integration (\`{{cmd}}configure\`).`,
  invariants: [
    "**Act through the integrations' ops.** Issues are read and closed, and workspaces listed, only through the ops `configure.ts integrations` returns, run as given; workspaces open only through `{{cmd}}start-work`.",
    "**The person decides every issue.** One question per issue, never several in one, never skipped because the answer looks obvious.",
    "**A teammate's branch changes only when the person says.** Work off a teammate's pull request goes on a branch of its own stacked on theirs, unless the person's answer or the config's `tickets.teammatePrBranch` says to push to their branch; a pull request that's merged, closed, or from a fork is never offered.",
    "**Every start opens where its work lands.** Each question shows the repository the issue would open in, and an issue whose repository is unclear is asked about, never opened in this one by default.",
    "**Every start reaches the person.** A start runs in the background, but its result (started, already open, skipped, or failed) is told before the report or in it, and the report waits for every start still running.",
    hooksInvariant("start-ticket-queue"),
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
{{cmd}}start-ticket-queue  [--priority <ranks>] [--limit <n>]
                              [--section <name> | --section-by-rank | --no-section]
                              [--workspaces <entry>] [--no-linked]
                              [--no-teammate-prs] [help]

Goes through your open issues that have no pull request, workspace, or git
worktree yet, or whose pull requests are only teammates' (opened and worked
on by others, none with a commit of yours), in the config's tickets.queueOrder (by default the ones
whose title has the team's blocker mark first, then most urgent first, then
the most recently filed; it can also take the least urgent, the earliest
or latest due, the oldest, or the ones blocking other work first: set it
with {{cmd}}configure tickets), and asks about each one:
  - Start: opens a workspace with a coding agent on it and moves the issue
    to in progress ({{cmd}}start-work), in the background, so the next
    question comes right away. It opens in the repository the issue's work
    lands in, the way that repository's config says (the one it names, the
    one the config's tickets.repositories maps its project to, or the one
    holding the code it names), shown in the question; name another to
    open it there, and when it's unclear, you're asked which
  - Work off #<n>, for an issue with a teammate's open pull request: opens
    the workspace on a branch of your own made from theirs, with its own
    pull request onto it (stacked), or, when you say "push to their branch"
    (or the config's tickets.teammatePrBranch is push), on their branch,
    so what you push lands in their pull request. Its agent is told whose
    it is, and to read its description, reviews, and CI before changing
    anything. A merged, closed, or fork's pull request isn't offered, and
    the question says why
  - Skip: leaves it for later
  - Close: moves it to canceled (or done, if you say so)
  - Stop: ends the run
An issue with open sub-issues is left out: its sub-issues are the work. So
is one with a pull request of yours, or with a workspace on it.
--no-linked: leaves out the issues in read-only trackers this time
--no-teammate-prs: leaves out the issues with a teammate's pull request
  this time (the config's tickets.queueTeammatePrs false always does)
--priority <ranks>: only these priorities: urgent, high, medium, low, none,
  or the names the config's tickets.ranks gives them (--priority urgent,p0)
--limit <n>: only the first n issues, after --priority
Each started workspace goes in the sidebar section named after its issue's
priority, made when there is none yet. To put them elsewhere:
--section <name>: puts them all in that section
--section-by-rank: the default, and an issue with no priority goes in a
  section of its own too (No priority), rather than in none
--no-section: puts them in no section
--workspaces <entry>: opens them with that workspaces integration (its
  instance or integration name), when the repo configured more than one
\`\`\``,
          next: "main/list",
        },
        {
          id: "list",
          kind: "action",
          title: "List the issues",
          commandCalls: ["configure", "work"],
          body: `1. **Flags.** Take \`--priority <ranks>\`, \`--limit <n>\`, \`--section <name>\`, \`--section-by-rank\`, \`--no-section\`, \`--workspaces <entry>\`, \`--no-linked\`, and \`--no-teammate-prs\` out of \`{{argsToken}}\`. ${UNKNOWN_FLAGS} Read plain words the same way: "only urgent and P0" is \`--priority urgent,p0\`, "just 5" or "top 5" is \`--limit 5\`, "don't put them in sections" is \`--no-section\`, "only our own tracker" is \`--no-linked\`, "leave out the ones with someone else's PR" is \`--no-teammate-prs\`. "Sort them into sections by priority" needs no flag: that's the default. When more than one of the three section flags is there, say only one can be given, and stop.
2. **Integrations.** \`{{command:configure}} integrations issueTracker workspaces\` and \`{{command:configure}} integrations sourceControl --optional\` (its first entry reads teammates' pull requests). ${REQUIRE_CONFIG} ${USE_INTEGRATIONS} Closing an issue needs its entry at \`level\` \`track\`; at \`link\`, its issues can be started or skipped, not closed. Then \`{{command:configure}} get tickets.queueTeammatePrs tickets.teammatePrBranch --optional\`: \`<teammatePrs>\` (\`null\` reads as true; \`--no-teammate-prs\` makes it false for this run) and \`<prBranch>\`, \`stack\` or \`push\` (\`null\` reads as \`stack\`).
3. **The issues.** \`<dir>\` is ${flowDir("start-ticket-queue")} (create it). Run every \`issueTracker\` entry's \`assignedIssues\` op and every \`workspaces\` entry's \`workspaces\` op, and write them to \`<dir>/issues.json\`, each issue with \`"link": true\` when its entry is at \`link\` (read-only):

   \`\`\`json
   ${INPUT_EXAMPLE.split("\n").join("\n   ")}
   \`\`\`

   \`project\` is its tracker project's name, or \`null\`. ${STAGES}. **Teammates' pull requests:** with \`<teammatePrs>\` and a \`sourceControl\` entry, read every pull request in an issue's \`pullRequests\` that the entry's \`prRef\` matches with its \`prAuthors\` op, and put what each printed in that issue's \`pulls\`; one it can't read (another host's, or the op failed) is left out, which keeps that issue out of the queue as before. When any issue has \`pulls\`, run the entry's \`currentUser\` op once and write what it printed as \`me\`. Otherwise leave \`pulls\` and \`me\` out; with \`<teammatePrs>\` but no \`sourceControl\` entry, say once that issues with a pull request stay out, since no source-control integration is configured to tell whose they are. A workspace's \`section\` is \`null\` when it has none. \`repositories\` is what the \`repositories\` op of the \`workspaces\` entry new workspaces open with (the one \`--workspaces\` names, by \`instance\` or \`integration\`, else the first) prints, run once for the whole run; when no variant of it works here, leave \`repositories\` out and say every issue opens in this repository. When no variant of a \`workspaces\` op works here, leave its workspaces out and say so: \`work.ts\` still checks this repo's git worktrees. Then, passing \`--priority\` and \`--limit\` only when given:

   \`\`\`bash
   {{command:work}} list --input <dir>/issues.json [--priority <ranks>] [--limit <n>] [--ranks <names>] [--no-linked] [--no-teammate-prs]
   \`\`\`

   ${RANKS}. It reads the config's \`tickets.blockerMark\` itself, and marks an issue whose title has it \`blocker\`. It orders them by the config's \`tickets.queueOrder\` itself too: its keys in turn, each breaking the ties of the ones before (\`blocker\` the marked ones first, \`blocks\` the ones blocking other work first, \`most-urgent\` or \`least-urgent\`, \`earliest-due\` or \`latest-due\`, \`newest\` or \`oldest\` by when it was filed), by default \`blocker\`, \`most-urgent\`, \`newest\`, and an issue with no due date or filing date last within its group either way round. When the person asks for another order ("oldest first" is \`oldest\`, "by due date" is \`earliest-due\`), say the config's \`tickets.queueOrder\` sets it and \`{{cmd}}configure tickets\` records it, and go on in this order. It leaves out the issues marked \`link\` when the config's \`tickets.queueLinked\` is false, and with \`--no-linked\` (pass it when the person asks to leave the read-only trackers out this time: "only our own tracker"). It prints one \`TICKET\` line per issue with no work started yet (no open sub-issues, no workspace or git worktree on its branch, and no pull request, or only teammates': \`pulls\` read for every one, none opened by \`me\` or with a commit of theirs, by login or email, and none with a workspace or git worktree on its branch, or a local branch of that name holding commits of yours no remote has, in this repository or another of \`repositories\` with a checkout here; pass \`--no-teammate-prs\` when \`<teammatePrs>\` is false), already in the order to go through them, each followed by one \`PR <ID> #<n> state=<draft|open|approved|changes-requested|closed|merged> work-off=<yes|merged|closed|fork> author="<login>" updated=<date|unknown> head=<branch> "<title>" <url>\` line per pull request it has, then \`COUNT <n>\` (the issues printed) and \`TOTAL <n>\` (before \`--priority\` and \`--limit\`). With \`repositories\`, each line ends with the repository its work lands in: \`repo="<name>"\` and \`from=\` why (\`named\`: the issue names it; \`project\`: the config's \`tickets.repositories\` maps its project to it; \`code\`: that checkout holds the paths it names; \`only\`: there's no other), plus \`here\` when that's this repository; or \`repo=?\` when it's unclear, with \`candidates="<names>"\` when the issue names more than one. Exit code 2 is an unknown \`--priority\` rank (say which ones exist, and stop) or bad input (fix \`issues.json\` and run it again).

When \`COUNT\` is 0, say there is nothing waiting and stop; when \`TOTAL\` is above 0, say instead that the filters left out all \`TOTAL\` issues, and stop. Otherwise say how many issues there are, and when \`COUNT\` is less than \`TOTAL\`, how many the filters left out.`,
          next: "main/decide",
        },
        {
          id: "decide",
          kind: "action",
          title: "Decide each issue",
          body: `**The repository.** Each issue starts in the repository on its \`TICKET\` line. Before asking about one with \`repo=?\`, look where the code it names lives: search each candidate's checkout (every repository with a \`path\` when there are no candidates) for the files, modules, functions, endpoints, or features its title and description name. When one checkout clearly holds them and the others don't, that's its repository (where the code it names is); otherwise it stays unclear. Never settle an unclear one on this repository because the queue runs here. Without \`repositories\`, every issue starts here, and the question names no repository.

Take the issues in the printed order, one at a time. Each gets its own question, asked {{askUser}}as one question per call: never several issues in one question, never an issue decided for the person, and never a question skipped because the answer looks obvious. The question names the issue: its id and title, then its priority, its due date (saying when it's past), when it was filed and who filed it (the \`TICKET\` line's \`filed\` and \`by\`; leave out what it doesn't say), its state, whether it stops a customer (\`blocker\`) or blocks other work, and its link. Then the repository it would open in and why: \`Repository: noah-server (the issue names it)\`, \`(its project, Scenarios)\`, \`(where the code it names is)\`, or \`(the only one)\`, adding \`, this one\` when it's this repository; or \`Repository: unclear\`, saying what it names (\`it names ai-assistant and noah-server\`) or that nothing in it points to one. For an issue with \`PR\` lines, the question then names each pull request: its number and title, whose it is (\`author\`), where it stands (\`state\`: a draft, open, approved, changes requested, closed, or merged), and when it last changed (\`updated\`), and says why one whose \`work-off\` isn't \`yes\` can't be worked off: \`merged\` (its work already landed), \`closed\` (closed without merging), or \`fork\` (its branch is in another repository, which this one can't branch from or push to). It offers all four options, Stop included, so the person can end the run from any issue:

- **Start:** open a workspace with a coding agent on it, in that repository, and move the issue to in progress. Its label names the repository (\`Start in noah-server\`), and its description says that answering with another repository's name starts it there instead. When the repository is unclear, its label is \`Start (choose the repository)\`.
- **Skip:** leave it and move on.
- **Close:** move it to canceled. Leave this option out when the issue's tracker entry is at \`link\`.
- **Stop:** end the run here.

**An issue with a pull request to work off** (a \`PR\` line with \`work-off=yes\`; with several, the most recently \`updated\`) puts **Work off #<n>** first, in place of Close, so there are still four options: its label says how (\`Work off #12, stacked\` for \`<prBranch>\` \`stack\`, \`Work off #12, pushing to alice's branch\` for \`push\`), and its description says what that means and how to take the other way. Stacked is a branch of your own made from theirs, with its own pull request onto theirs, which stays as it is until they take it ("push to their branch" instead); pushing puts your commits on their branch, in their pull request ("stack on it" instead). With several, it says answering "work off #15" takes another. Start reads \`Start fresh in noah-server\` (a new branch from the base, leaving their pull request aside), and Skip's description says that answering \`close\` still closes the issue (unless its entry is at \`link\`).

Act on the answer before asking about the next issue:

- **Start:** first settle the repository. An answer naming a repository (\`start in web\`) takes that one: the one of \`repositories\` with that \`name\`, or whose remote's or path's last part is it; when none is, say which ones there are and ask again. When the repository is unclear and the answer names none, ask which one in a question of its own, the repositories as its options, the ones the issue names first (with more than fit, the rest go under the free answer); it's part of deciding the same issue. Then start it in the background, and ask about the next issue in the same turn, without waiting for it. Hand a subagent that runs in the background (on Claude Code, the \`Agent\` tool) this task, with \`<ID>\` and the flags filled in: "Run {{flow:start-work}} with \`<ID> --yes --run <ID> <flags>\` and follow it through. Answer with its report row for <ID>: what happened (started, already open, skipped and why, or failed and why), the issue's link, its branch and section, whether it moved to in progress, the command that starts the agent when the integration couldn't start one, and, for another repository, whose config applied and why when it wasn't its own." The flags are the section flag when one was given (\`--section "<name>"\`, \`--section-by-rank\`, or \`--no-section\`; with none, start-work files the workspace in its issue's priority's section), plus \`--workspaces <entry>\` when given, plus \`--workspaces-repository "<name>"\` with the repository's \`name\` when it isn't this one (\`current\` false), so the workspace opens there, named, branched, and started as that repository's own config says (start-work reads it; this repository's config decides only the queue: its order, the priorities' names in it, and where each issue goes). The answer is the go-ahead, which is what \`--yes\` tells it, so it doesn't ask again. Starts running at once don't race: \`--run <ID>\` keeps each one's files apart, and start-work holds the repo's lock while it opens a workspace. Keep a list of the starts still running. When this host can't run a subagent in the background, run \`{{cmd}}start-work\` here instead, with the same arguments, and tell its row before the next question.
- **Work off #<n>:** settle the repository as for Start, then start it the same way, with \`--pr <n> --pr-branch <stack|push>\` added to the flags: \`<prBranch>\`, or the other way when the answer asks for it. Pushing to a teammate's branch changes their pull request, so it's \`push\` only when the config or this answer says so. The subagent's row also names the pull request it works off, and how.
- **Skip:** move on.
- **Close:** the entry's \`updateIssue\` op with only the state \`canceled\`, or \`done\` when the person says the work is already done. Leave the title, description, and fields out.
- **Stop:** go to the report.

**Background results.** Each start's result comes back when it finishes. Tell the ones that came back in the same message as the next question, before it, one line each and failures first, rather than in a turn of their own. A start that ended without a row (its subagent errored or was stopped) failed: say it's unknown whether its workspace opened, and that \`{{cmd}}start-work <ID>\` finishes it (it opens only what didn't). Results that come back after the last question wait for the report.`,
          next: "main/report",
        },
        {
          id: "report",
          kind: "action",
          title: "Report",
          body: `First wait for every start still running: say which ones, and don't report until each has come back. Never guess a result that hasn't. Then list what happened, every start's result included, even ones already told, in three groups: started (issue link, branch, the pull request it works off and how, stacked or pushing to its author's branch, when it does, and the repository when it isn't this one, saying when this one's config stood in for its own and why, and the command to start the agent when the integration couldn't; an issue start-work found already open or skipped says so), closed (issue link and the state it moved to), and skipped. Then say how many issues weren't reached when the run stopped early. Anything that failed goes first.`,
          next: null,
        },
      ],
    },
  ],
})
