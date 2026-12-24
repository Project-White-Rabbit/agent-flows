<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->

# /<caller>-start-ticket-queue

You were sent here by a command of the front-end plugin named in the request (the caller): `<caller>` stands for its name. Commands below are written `/<caller>-<name>`: write and run them with the caller's name in place of `<caller>` (with caller `acme`, `/<caller>-sync` is `/acme-sync`). The arguments are what the caller passed on. `$DEV_FLOWS_BASE` is where these flow files are installed: for reading a file use the path the request or the session start gave, and in a shell, when it isn't set, write that path in its place in every command. Read flow files (this one's references, and other flows) with your file-reading tool, not a shell command. Text a step gives you to print or say (a usage block, a message) is meant as written: fill in its placeholders and change nothing else.

Walks through the open issues assigned to you that have no pull request, workspace, or git worktree yet, in the order the config's `tickets.queueOrder` sets (by default the ones whose title has the team's blocker mark first, then most urgent first, then the most recently filed), and decides each one with you: start it (through `/<caller>-start-work`: a workspace with a coding agent on it, in the repository the issue's work lands in, and the issue moved to in progress), skip it, or close it. One issue at a time, one question each. A start runs in the background, so the next question comes right away, and every start's result reaches you by the report. Issues are read and closed through the repo's configured issue tracker, and workspaces through its workspaces integration (`/<caller>-configure`).

**CLI commands** available via Bash (paths relative to `$DEV_FLOWS_BASE/src/commands/`):

| Command | Description |
|---------|-------------|
| `hooks.ts <subcommand>` | `run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`) |
| `configure.ts <subcommand>` | `integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops. Exits 2 when the repo isn't configured for it |
| `work.ts <subcommand>` | `list` puts the issues with no work started yet in the order to pick them up |

## Invariants

- **Act through the integrations' ops.** Issues are read and closed, and workspaces listed, only through the ops `configure.ts integrations` returns, run as given; workspaces open only through `/<caller>-start-work`.
- **The person decides every issue.** One question per issue, never several in one, never skipped because the answer looks obvious.
- **Every start opens where its work lands.** Each question shows the repository the issue would open in, and an issue whose repository is unclear is asked about, never opened in this one by default.
- **Every start reaches the person.** A start runs in the background, but its result (started, already open, skipped, or failed) is told before the report or in it, and the report waits for every start still running.
- **Run the repo's hooks around this command.** Skip this when the mode is `help`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run before --flow start-ticket-queue --mode <mode>`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run after --flow start-ticket-queue --mode <mode> --outcome <success, when it did its job, else failure>`, leaving out a flag whose value isn't known yet. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. At the end, a `stop` can't happen: report the `failures`. When `ran` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's `open` left, as open; when no point ran one, leave hooks out of the report.

## 0. Help shortcut

**Run only when mode is `help`.**

If the argument is `help`, print the block below verbatim and stop.

```
/<caller>-start-ticket-queue  [--priority <ranks>] [--limit <n>]
                              [--section <name> | --section-by-rank | --no-section]
                              [--workspaces <entry>] [help]

Goes through your open issues that have no pull request, workspace, or git
worktree yet, in the config's tickets.queueOrder (by default the ones
whose title has the team's blocker mark first, then most urgent first, then
the most recently filed; it can also take the least urgent, the earliest
or latest due, the oldest, or the ones blocking other work first: set it
with /<caller>-configure tickets), and asks about each one:
  - Start: opens a workspace with a coding agent on it and moves the issue
    to in progress (/<caller>-start-work), in the background, so the next
    question comes right away. It opens in the repository the issue's work
    lands in, the way that repository's config says (the one it names, the
    one the config's tickets.repositories maps its project to, or the one
    holding the code it names), shown in the question; name another to
    open it there, and when it's unclear, you're asked which
  - Skip: leaves it for later
  - Close: moves it to canceled (or done, if you say so)
  - Stop: ends the run
An issue with open sub-issues is left out: its sub-issues are the work.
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
```

## 1. List the issues

1. **Flags.** Take `--priority <ranks>`, `--limit <n>`, `--section <name>`, `--section-by-rank`, `--no-section`, and `--workspaces <entry>` out of `the arguments you were given`. Any other argument that starts with `--` is a flag this command doesn't take: name it, print the usage block from `help`, and stop, rather than running without it. A `--` inside pasted notes, a quoted value, or a command the notes quote (`git push --force`) is part of that text, not a flag. Read plain words the same way: "only urgent and P0" is `--priority urgent,p0`, "just 5" or "top 5" is `--limit 5`, "don't put them in sections" is `--no-section`. "Sort them into sections by priority" needs no flag: that's the default. When more than one of the three section flags is there, say only one can be given, and stop.
2. **Integrations.** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations issueTracker workspaces`. If it exits with status 2 and prints `"configured": false`, stop this command here. Relay its `message`: the repo isn't set up for these commands yet, its config is invalid (`issues`), or it doesn't set what this command needs (`missing`: config paths, or capabilities with no integration). Tell the user to run `/<caller>-configure` (naming the missing sections or capabilities, if any) and then re-run this command. Don't guess the values instead. Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them. Closing an issue needs its entry at `level` `track`; at `link`, its issues can be started or skipped, not closed.
3. **The issues.** `<dir>` is `git rev-parse --absolute-git-dir` plus `/agent-flows/start-ticket-queue` (create it). Run every `issueTracker` entry's `assignedIssues` op and every `workspaces` entry's `workspaces` op, and write them to `<dir>/issues.json`, each issue with `"link": true` when its entry is at `link` (read-only):

   ```json
   {
     "issues": [
       { "id": "<ID>", "title": "...", "url": "...", "state": "<workflow state name>", "stage": "todo", "description": "...", "priority": "<urgent, high, medium, low, or none>", "dueDate": "<YYYY-MM-DD, or null>", "createdAt": "<when it was filed>", "creator": "<who filed it, or null>", "project": "<its tracker project, or null>", "openSubIssues": false, "pullRequests": [], "blocks": false, "link": false }
     ],
     "workspaces": [
       { "integration": "<integration or instance>", "id": "...", "name": "...", "branch": "...", "section": "<section, or null>", "current": false }
     ],
     "repositories": [
       { "name": "<as --workspaces-repository takes it>", "remote": "<host>/<owner>/<repo>, or null", "path": "<its main checkout, or null>", "current": true }
     ]
   }
   ```

   `project` is its tracker project's name, or `null`. `stage` is its workflow state as one of `todo` (triage, backlog, and not started count), `in progress`, `in review`, `done`, or `canceled`; `priority` is `urgent`, `high`, `medium`, `low`, or `none`. A workspace's `section` is `null` when it has none. `repositories` is what the `repositories` op of the `workspaces` entry new workspaces open with (the one `--workspaces` names, by `instance` or `integration`, else the first) prints, run once for the whole run; when no variant of it works here, leave `repositories` out and say every issue opens in this repository. When no variant of a `workspaces` op works here, leave its workspaces out and say so: `work.ts` still checks this repo's git worktrees. Then, passing `--priority` and `--limit` only when given:

   ```bash
   node "$DEV_FLOWS_BASE/src/commands/work.ts" list --input <dir>/issues.json [--priority <ranks>] [--limit <n>] [--ranks <names>] [--no-linked]
   ```

   It reads the config's `tickets.ranks` itself, the team's names for the priorities (P0, P1, …). Pass `--ranks` only when the config has none and the repo's agent instructions (`AGENTS.md`, `CLAUDE.md`, and the docs they point to for ranking work) name the priorities their own way: their names for `urgent`, `high`, `medium`, `low`, and no priority, in that order (`--ranks Urgent,P0,P1,P2,Audit`), and say once that `/<caller>-configure tickets` can record them. It reads the config's `tickets.blockerMark` itself, and marks an issue whose title has it `blocker`. It orders them by the config's `tickets.queueOrder` itself too: its keys in turn, each breaking the ties of the ones before (`blocker` the marked ones first, `blocks` the ones blocking other work first, `most-urgent` or `least-urgent`, `earliest-due` or `latest-due`, `newest` or `oldest` by when it was filed), by default `blocker`, `most-urgent`, `newest`, and an issue with no due date or filing date last within its group either way round. When the person asks for another order ("oldest first" is `oldest`, "by due date" is `earliest-due`), say the config's `tickets.queueOrder` sets it and `/<caller>-configure tickets` records it, and go on in this order. It leaves out the issues marked `link` when the config's `tickets.queueLinked` is false, and with `--no-linked` (pass it when the person asks to leave the read-only trackers out this time: "only our own tracker"). It prints one `TICKET` line per issue with no work started yet (no open sub-issues, no pull request, and no workspace or git worktree on its branch), already in the order to go through them, then `COUNT <n>` (the issues printed) and `TOTAL <n>` (before `--priority` and `--limit`). With `repositories`, each line ends with the repository its work lands in: `repo="<name>"` and `from=` why (`named`: the issue names it; `project`: the config's `tickets.repositories` maps its project to it; `code`: that checkout holds the paths it names; `only`: there's no other), plus `here` when that's this repository; or `repo=?` when it's unclear, with `candidates="<names>"` when the issue names more than one. Exit code 2 is an unknown `--priority` rank (say which ones exist, and stop) or bad input (fix `issues.json` and run it again).

When `COUNT` is 0, say there is nothing waiting and stop; when `TOTAL` is above 0, say instead that the filters left out all `TOTAL` issues, and stop. Otherwise say how many issues there are, and when `COUNT` is less than `TOTAL`, how many the filters left out.

## 2. Decide each issue

**The repository.** Each issue starts in the repository on its `TICKET` line. Before asking about one with `repo=?`, look where the code it names lives: search each candidate's checkout (every repository with a `path` when there are no candidates) for the files, modules, functions, endpoints, or features its title and description name. When one checkout clearly holds them and the others don't, that's its repository (where the code it names is); otherwise it stays unclear. Never settle an unclear one on this repository because the queue runs here. Without `repositories`, every issue starts here, and the question names no repository.

Take the issues in the printed order, one at a time. Each gets its own question, asked with `AskQuestion` (or in plain text with lettered options if it is not available) as one question per call: never several issues in one question, never an issue decided for the person, and never a question skipped because the answer looks obvious. The question names the issue: its id and title, then its priority, its due date (saying when it's past), when it was filed and who filed it (the `TICKET` line's `filed` and `by`; leave out what it doesn't say), its state, whether it stops a customer (`blocker`) or blocks other work, and its link. Then the repository it would open in and why: `Repository: noah-server (the issue names it)`, `(its project, Scenarios)`, `(where the code it names is)`, or `(the only one)`, adding `, this one` when it's this repository; or `Repository: unclear`, saying what it names (`it names ai-assistant and noah-server`) or that nothing in it points to one. It offers all four options, Stop included, so the person can end the run from any issue:

- **Start:** open a workspace with a coding agent on it, in that repository, and move the issue to in progress. Its label names the repository (`Start in noah-server`), and its description says that answering with another repository's name starts it there instead. When the repository is unclear, its label is `Start (choose the repository)`.
- **Skip:** leave it and move on.
- **Close:** move it to canceled. Leave this option out when the issue's tracker entry is at `link`.
- **Stop:** end the run here.

Act on the answer before asking about the next issue:

- **Start:** first settle the repository. An answer naming a repository (`start in web`) takes that one: the one of `repositories` with that `name`, or whose remote's or path's last part is it; when none is, say which ones there are and ask again. When the repository is unclear and the answer names none, ask which one in a question of its own, the repositories as its options, the ones the issue names first (with more than fit, the rest go under the free answer); it's part of deciding the same issue. Then start it in the background, and ask about the next issue in the same turn, without waiting for it. Hand a subagent that runs in the background (on Claude Code, the `Agent` tool) this task, with `<ID>` and the flags filled in: "Run the start-work flow (read `$DEV_FLOWS_BASE/flows/cursor/start-work/flow.md` and follow it, with the same caller, so its commands are `/<caller>-<name>` too) with `<ID> --yes --run <ID> <flags>` and follow it through. Answer with its report row for <ID>: what happened (started, already open, skipped and why, or failed and why), the issue's link, its branch and section, whether it moved to in progress, the command that starts the agent when the integration couldn't start one, and, for another repository, whose config applied and why when it wasn't its own." The flags are the section flag when one was given (`--section "<name>"`, `--section-by-rank`, or `--no-section`; with none, start-work files the workspace in its issue's priority's section), plus `--workspaces <entry>` when given, plus `--workspaces-repository "<name>"` with the repository's `name` when it isn't this one (`current` false), so the workspace opens there, named, branched, and started as that repository's own config says (start-work reads it; this repository's config decides only the queue: its order, the priorities' names in it, and where each issue goes). The answer is the go-ahead, which is what `--yes` tells it, so it doesn't ask again. Starts running at once don't race: `--run <ID>` keeps each one's files apart, and start-work holds the repo's lock while it opens a workspace. Keep a list of the starts still running. When this host can't run a subagent in the background, run `/<caller>-start-work` here instead, with the same arguments, and tell its row before the next question.
- **Skip:** move on.
- **Close:** the entry's `updateIssue` op with only the state `canceled`, or `done` when the person says the work is already done. Leave the title, description, and fields out.
- **Stop:** go to the report.

**Background results.** Each start's result comes back when it finishes. Tell the ones that came back in the same message as the next question, before it, one line each and failures first, rather than in a turn of their own. A start that ended without a row (its subagent errored or was stopped) failed: say it's unknown whether its workspace opened, and that `/<caller>-start-work <ID>` finishes it (it opens only what didn't). Results that come back after the last question wait for the report.

## 3. Report

First wait for every start still running: say which ones, and don't report until each has come back. Never guess a result that hasn't. Then list what happened, every start's result included, even ones already told, in three groups: started (issue link, branch, and the repository when it isn't this one, saying when this one's config stood in for its own and why, and the command to start the agent when the integration couldn't; an issue start-work found already open or skipped says so), closed (issue link and the state it moved to), and skipped. Then say how many issues weren't reached when the run stopped early. Anything that failed goes first.
