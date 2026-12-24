<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->

# /<caller>:start-work

You were sent here by a command of the front-end plugin named in the request (the caller): `<caller>` stands for its name. Commands below are written `/<caller>:<name>`: write and run them with the caller's name in place of `<caller>` (with caller `acme`, `/<caller>:sync` is `/acme:sync`). The arguments are what the caller passed on. `$DEV_FLOWS_BASE` is where these flow files are installed: for reading a file use the path the request or the session start gave, and in a shell, when it isn't set, write that path in its place in every command. Read flow files (this one's references, and other flows) with your file-reading tool, not a shell command. Text a step gives you to print or say (a usage block, a message) is meant as written: fill in its placeholders and change nothing else.

Starts work on issues: one new workspace per issue, on its own branch, with a coding agent already working from the issue's title, link, and description. Give it planning notes and it files them first with `/<caller>:create-tickets`, then starts work on every issue that run filed or updated. Work that matching finds is part of a larger open issue is filed as a sub-issue of it, unless the config's `tickets.subIssues` says to ask first (`ask`) or to file it on its own (`never`). Give it issue ids and it starts work on those. `--start-only` files nothing: it starts the ids given, the open issues the notes already match, or, with neither, the issues the last `/<caller>:create-tickets` run filed. To only file, run `/<caller>:create-tickets` instead.

`--no-ticket` files nothing and touches no tracker: it opens a workspace on work with no issue, named after a short title for it, with the agent working from the notes. It's what happens on its own when the repo has no issue tracker configured, so start-work works without one. `--reuse` works on one issue (or, with `--no-ticket`, on the untracked work) in this workspace instead of opening a new one: it renames this workspace and its branch after it, and this session goes on to do the work.

Workspaces open through the repo's configured workspaces integration (`/<caller>:configure workspaces`): a workspace app that starts the agent itself, or plain git worktrees, where you hand the person the command that starts it. Issues are read and moved through the configured issue tracker, when there is one.

Invoking it is the go-ahead, so it asks nothing before filing or starting, except what only the person can answer (create-tickets' open questions). `--confirm` brings the question back: one look at what will be filed and started, and one yes for all of it. Work opened in another repository (`--workspaces-repository`) starts the way that repository's config says: its workspace names, priority names, base branch, and agent. Which issues there are, where they're filed, and how they change stay this repository's.

The `work.ts` command decides which issues to start and on which branch; you read the issues and workspaces, run the ops, and report.

**CLI commands** available via Bash (paths relative to `$DEV_FLOWS_BASE/src/commands/`):

| Command | Description |
|---------|-------------|
| `hooks.ts <subcommand>` | `run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`) |
| `configure.ts <subcommand>` | `get <path>... [--optional]` prints configured values (`null` for an unset one with `--optional`); `integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops. Both exit 2 when the repo isn't configured for what's asked |
| `work.ts <subcommand>` | `plan` decides which tickets to start, on which branch, and by which repository's config, and writes each agent's prompt; `branch-line` adds a `> Branch:` line to a description; `lock` and `unlock` take and release the repo's lock on opening workspaces |
| `tickets.ts <subcommand>` | `ids` lists the issues a create-tickets plan filed or matched |

## Invariants

- **Act through the integrations' ops.** Issues are read and updated, and workspaces listed and opened, only through the ops `configure.ts integrations` returns, run as given.
- **Never start an issue twice.** An issue with a workspace on its branch, in any workspaces integration or any git worktree of this repo, gets no new one.
- **Change only an issue's branch line and state.** Its title, the rest of its description, and its fields stay as they are.
- **Run the repo's hooks around this command.** Skip this when the mode is `help`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run before --flow start-work --mode <mode>`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run after --flow start-work --mode <mode> --outcome <success, when it did its job, else failure>`, leaving out a flag whose value isn't known yet. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. At the end, a `stop` can't happen: report the `failures`. When `ran` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's `open` left, as open; when no point ran one, leave hooks out of the report.

## 0. Help shortcut

**Run only when mode is `help`.**

If the argument is `help`, print the block below verbatim and stop.

```
/<caller>:start-work  [issue ids | notes URL | pasted notes]
                         [--start-only] [--reuse] [--no-ticket] [--confirm]
                         [--section <name> | --section-by-rank | --no-section]
                         [--workspaces <entry>] [--workspaces-repository <name>]
                         [--yes] [--run <name>] [help]

Opens one workspace per issue, each on its own branch with a coding agent
already working on it, without asking first.
  - notes, a link to them, or a sentence: files them with
    /<caller>:create-tickets, then starts work on every issue it filed or updated
  - issue ids (ENG-12 ENG-15): starts work on those issues
  - --start-only: files nothing; starts the ids given, the open issues the
    notes already match, or with neither, the issues the last
    /<caller>:create-tickets run filed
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
  - --yes: the caller already has the go-ahead; never asks, even with
    --confirm
  - --run <name>: keeps this run's files apart from other runs', so
    several can run at once (start-ticket-queue starts each issue this way)
Skips closed issues and issues that already have a workspace. Adds a
"> Branch:" line to each issue so sync finds it, and moves each issue not
started yet to in progress. Workspaces open through the repo's workspaces
integration (a workspace app, or plain git worktrees); set it up with
/<caller>:configure workspaces.
```

## 1. Find the issues

1. **Flags.** Take `--start-only`, `--reuse`, `--no-ticket`, `--confirm`, `--section <name>`, `--section-by-rank`, `--no-section`, `--workspaces <entry>`, `--workspaces-repository <name>`, `--yes`, and `--run <name>` out of `the arguments you were given`, and keep them for the later steps. Any other argument that starts with `--` is a flag this command doesn't take: name it, print the usage block from `help`, and stop, rather than running without it. A `--` inside pasted notes, a quoted value, or a command the notes quote (`git push --force`) is part of that text, not a flag. Read plain words the same way: "don't file anything" or "only start them" is `--start-only`; "ask me first" is `--confirm`; "do it here", "in this workspace", or "reuse this worktree" is `--reuse`; "no ticket" or "don't file it" is `--no-ticket`, and "just rename this" is `--no-ticket --reuse`; "put them in Bugs" is `--section Bugs`; "open it in the web repo" or "in the <name> repository" is `--workspaces-repository <name>`; "don't put them in a section" is `--no-section`. "Sort them into sections by priority" needs no flag, except with `--reuse`, where it is `--section-by-rank`. "Just file them" means this isn't the command: run `/<caller>:create-tickets` with the notes instead, and stop. When more than one of the three section flags is there, say only one can be given, and stop. `--no-ticket` can't be combined with issue ids, `--start-only`, or `--section-by-rank` (there's no issue to rank), and `--reuse` can't be combined with `--workspaces-repository` (this workspace is in this repository): say so and stop. `--yes` means the caller (such as `/<caller>:start-ticket-queue`) already has the person's go-ahead: ignore `--confirm` and ask nothing.
2. **Integrations.** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations workspaces`, `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations issueTracker --optional` (with `--reuse`, also `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations stacking --optional`: its first entry, if any, renames the branch) and `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get repo.baseBranch`. If it exits with status 2 and prints `"configured": false`, stop this command here. Relay its `message`: the repo isn't set up for these commands yet, its config is invalid (`issues`), or it doesn't set what this command needs (`missing`: config paths, or capabilities with no integration). Tell the user to run `/<caller>:configure` (naming the missing sections or capabilities, if any) and then re-run this command. Don't guess the values instead. Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them.
   - New workspaces open with the `workspaces` entry `--workspaces` names (by `instance` or `integration`), else the first one: the entry this session runs in (`"here": true`, listed first), so a repo set up in more than one workspace app opens new workspaces in the app it's being worked in. Every `workspaces` entry is read for workspaces already open.
   - **With `--workspaces-repository <name>`,** run that entry's `repositories` op now, before filing anything, and find the repository: the one with that `name`, else the only one whose remote's or path's last part is it. When there is none, or more than one, say which there are and stop. From here on `<name>` is its `name`, and `<repository>` in an op is that name. When it's `current`, it's this repository: say so, and go on as without the flag. When no variant of the op works here, go on with the name as given.
   - An issue belongs to the `issueTracker` entry whose `issueRef` it matches. Only an entry at `level` `track` gets its issues' branch line and state changed; at `link` they are only read.
   - **No issue tracker** (`issueTracker` is an empty list): there is no issue to read or file, so the work goes untracked. Issue ids or `--start-only` can't run without one: say the repo has no issue tracker, that `/<caller>:configure issueTracker` adds one, and that `/<caller>:start-work --no-ticket <notes>` opens a workspace on the work without an issue, and stop. Otherwise go on as `--no-ticket` without asking, and say in the report that no issue was filed because no issue tracker is configured, and that `/<caller>:configure issueTracker` adds one.
3. **Where its files go:** `<dir>` is `git rev-parse --absolute-git-dir` plus `/agent-flows/start-work`, plus `/<name>` with `--run <name>`, so runs going at once don't write over each other's files (create it), and create-tickets' plans are in `git rev-parse --absolute-git-dir` plus `/agent-flows/create-tickets`.
4. **The issues**, from what is left of the arguments:
   - **Issue ids** (any case), and nothing else: use them as given. There is nothing to file.
   - **Notes, a link to them, or a sentence,** without `--start-only`: run the create-tickets flow (read `$DEV_FLOWS_BASE/flows/claude/create-tickets/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the text and `--yes`, so it files without its confirmation question and asks only what only the person can answer. With `--confirm` (and no `--yes`), leave `--yes` off and put its question as "file these and start a workspace on each?", so one yes covers both. If the person stops before filing, stop here too. Once it has filed, `node "$DEV_FLOWS_BASE/src/commands/tickets.ts" ids --plan <create-tickets dir>/plan.json` lists every issue it filed, updated, or left as is: those are the issues.
   - **Notes, a link, or a sentence, with `--start-only`:** file nothing. Run the create-tickets flow (read `$DEV_FLOWS_BASE/flows/claude/create-tickets/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with `match` and the text: it finds the open issues the notes already describe, and files and changes nothing. Then `node "$DEV_FLOWS_BASE/src/commands/tickets.ts" ids --plan <create-tickets dir>/match.json` lists the issues it matched (its `<key>: match <ID>` lines): those are the issues. List each `new` or `sub-issue of` item as not started, and say `/<caller>:start-work` without `--start-only` files and starts them.
   - **Nothing, with `--start-only`:** `node "$DEV_FLOWS_BASE/src/commands/tickets.ts" ids --plan <create-tickets dir>/plan.json`, the issues the last create-tickets run filed. When the file is missing or it prints `NONE`, ask for issue ids and stop.
   - **Nothing:** ask for issue ids or notes, and stop.

   **With `--reuse`,** this workspace takes exactly one issue. Issue ids: there must be one. From notes: when create-tickets filed or matched more than one, ask which one this workspace takes (the rest stay filed, and `/<caller>:start-work --start-only <ids>` opens workspaces on them). With `--confirm`, put create-tickets' question as "file this and work on it here?" instead.

   **With `--no-ticket`,** skip the issues above and never run create-tickets: write a short title for the work from the arguments, the way an issue title reads (one plain sentence, under about 70 characters), and keep the arguments as the notes for the work, written to `<dir>/notes.md` as given (a link's page read into it). When the notes plainly hold separate pieces of work, ones create-tickets would file as separate issues, write a title for each and its part of the notes to `<dir>/notes-<n>.md`, so each opens its own workspace; with `--reuse` there is one. With nothing to go on, ask what the work is and stop.

## 2. Decide what starts

1. **Read each issue** with its tracker entry's `getIssue` op, and **every open workspace** with each `workspaces` entry's `workspaces` op (with `--workspaces-repository`, also the chosen entry's `workspaces` op with `<repository>`, so an issue already open there isn't started twice). Write them to `<dir>/start.json`:

   ```json
   {
     "tickets": [
       { "id": "<ID>", "title": "...", "url": "...", "description": "...", "stage": "todo", "priority": "<urgent, high, medium, low, or none>", "category": "<its label by the kind of work, or null>", "dueDate": "<YYYY-MM-DD, or null>", "branchName": "<suggested branch, or null>" },
       { "id": "<ID>", "missing": true }
     ],
     "workspaces": [
       { "integration": "<integration or instance>", "id": "...", "name": "...", "branch": "...", "section": "<section, or null>", "current": false }
     ],
     "repositories": [
       { "name": "<as --workspaces-repository takes it>", "remote": "<host>/<owner>/<repo>, or null", "path": "<its main checkout, or null>", "current": false }
     ]
   }
   ```

   `stage` is its workflow state as one of `todo` (triage, backlog, and not started count), `in progress`, `in review`, `done`, or `canceled`; `priority` is `urgent`, `high`, `medium`, `low`, or `none`; `category` is the one of its labels in the set the agent instructions or the tracker entry's `values.labels` give (with no set, its only label), else `null`; `dueDate` is its due date, or `null`; `branchName` is the branch the tracker suggests for it, or `null`. An issue `getIssue` doesn't find is `"missing": true`. A workspace's `section` is `null` when it has none, and `current` is true for the one this session runs in. When no variant of a `workspaces` op works here, leave its workspaces out and say so: `work.ts` still checks this repo's git worktrees. `repositories` is what the `repositories` op printed, with `--workspaces-repository` only; leave it out otherwise, or when the op didn't work.
2. **Decide.** Run it with the section flag when one was given:

   ```bash
   node "$DEV_FLOWS_BASE/src/commands/work.ts" plan --input <dir>/start.json [--section "<name>" | --section-by-rank | --no-section] [--workspaces-repository "<name>"] [--ranks <names>]
   ```

   It reads the config's `tickets.ranks` itself, the team's names for the priorities (P0, P1, …). Pass `--ranks` only when the config has none and the repo's agent instructions (`AGENTS.md`, `CLAUDE.md`, and the docs they point to for ranking work) name the priorities their own way: their names for `urgent`, `high`, `medium`, `low`, and no priority, in that order (`--ranks Urgent,P0,P1,P2,Audit`), and say once that `/<caller>:configure tickets` can record them. It writes nothing to any tracker. Exit code 2 is bad input: fix `start.json` and run it again. It prints one line per issue:
   - `START`: a new workspace named `name` (the config's `tickets.workspaceName` filled in) on `branch` (`exact=yes` when the issue's own `> Branch:` line named it; `no` lets the integration put it under its prefix), in `section` (without a section flag, the one named for the issue's priority), with the agent's prompt in `prompt`. `state=move` means the issue hasn't started yet, so it moves to in progress.
   - `EXISTS`: a workspace is already on the issue's branch. `branch-line=add` means the issue has no `> Branch:` line yet, and `state=move` that it moves to in progress.
   - `SKIP`: done, canceled, or not found.

   **With `--workspaces-repository`,** it reads that repository's own config from its checkout (so "the config" and "the repo's agent instructions" above, for `--ranks` too, are that repository's, never this one's), and without a section flag the workspaces go in that repository's section for each issue's priority (with `--no-ticket`, in none, since this one's sections aren't that repository's). A first line says which config applies: `REPOSITORY "<name>" path=<"checkout"|none> config=<own|this> base=<branch|default>`.
   - `config=own`: its own. Run `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations workspaces --repository "<path>"` and use the chosen entry's `createWorkspace` op from there, which starts the agent, and puts worktrees, as that repository says. When `repository.valuesFor` doesn't list that entry's integration, that repository doesn't configure it, and the op has this repository's values: say so in the report.
   - `config=this`: it has none to read (`reason` says why), so this repository's config names the workspaces and fills the op. Say so before starting, and in the report, with the reason, and, when its checkout has no config or an invalid one, that running `/<caller>:configure` there fixes it.
   - `base` is the branch new ones are made from, as its config's `repo.baseBranch` sets it; `default` means its default branch.

   **With `--reuse`,** run `node "$DEV_FLOWS_BASE/src/commands/work.ts" reuse --input <dir>/start.json [--section "<name>" | --section-by-rank | --no-section] [--ranks <names>]` instead, with the one issue. **With `--no-ticket`,** there are no issues to read: read only the workspaces, and write them to `<dir>/start.json` with no `tickets`. Then, for each piece of work, `node "$DEV_FLOWS_BASE/src/commands/work.ts" plan --input <dir>/start.json --title "<title>" --notes <its notes file> [--section "<name>" | --no-section] [--workspaces-repository "<name>"]`. It prints a `START` line as above with the title in place of the issue (`state=keep`, since there's no issue to move), or `EXISTS` when a workspace is already on that branch. **With `--no-ticket --reuse`,** run `node "$DEV_FLOWS_BASE/src/commands/work.ts" reuse --title "<title>" [--section "<name>" | --no-section]` instead. Neither `reuse` changes anything yet. Each prints a `REUSE` line: this workspace's branch now and the one it becomes (`->`), its new `name`, its `section` (`keep` without a section flag), and for an issue, `branch-line` and `state` as for `EXISTS`. An issue may instead print `EXISTS` (another workspace is already on it: report it and stop) or `SKIP`.
3. **With `--confirm`** (and no `--yes`), unless create-tickets' "file these and start a workspace on each?" just covered it: show the lines as a short table (issue, title, branch, section) and ask once: start these? A `REUSE` line is asked as "work on this here?" (or, with `--no-ticket`, "rename this workspace and branch to that?"), and a `START` line with no issue as "open a workspace on this, with no issue?". Stop on a no. When there is no `START` or `REUSE` line and no `EXISTS` line with something to add or move, say so and stop.

## 3. Start and report

Go through the lines in order, without asking (with `--confirm`, after the yes). When an op fails, note it and carry on with the next issue.

1. **`START`:** first `node "$DEV_FLOWS_BASE/src/commands/work.ts" lock`, so starts running side by side (`/<caller>:start-ticket-queue` starts each issue in the background) don't fetch, branch, or make the same section at once. It prints `LOCKED <token>` once no other start holds it; `BUSY` (exit code 1) means another start held it for 5 minutes: note it as failed and go on. Then the chosen `workspaces` entry's `createWorkspace` op, with `<name>`, `<branch>`, and `<exact>` from the line, `<base>` the configured `repo.baseBranch` (with `--workspaces-repository`, the op as the `REPOSITORY` line settled it, `<repository>` its name, and `<base>` the line's `base`, or none given for `default`, so the op takes that repository's default branch), `<section>` the line's (leave it out for `none`, and, when the person gave no section flag, for an app with no sidebar sections, without mentioning it), and `<prompt-file>` the line's `prompt`. Note the branch it prints: that's the issue's branch from now on, prefix and all. A `START` with no issue (`--no-ticket`) opens the same way, and there is no issue to update after it. When it prints a command that starts the agent instead of starting one, keep that command for the report. Then `node "$DEV_FLOWS_BASE/src/commands/work.ts" unlock --token <token>`, whether the op worked or failed, so the next start goes ahead.
2. **The issue** (a `START` that opened, or an `EXISTS` with `branch-line=add` or `state=move`), when its tracker entry is at `track`: write the description `getIssue` returned to `<dir>/<ID>.md`, then

   ```bash
   node "$DEV_FLOWS_BASE/src/commands/work.ts" branch-line --description <dir>/<ID>.md --branch <branch>
   ```

   with the workspace's branch. It prints `ADDED` when it added a `> Branch:` line, so sync finds the issue from the branch, or `UNCHANGED` when there was one. Then, when it added one or the line says `state=move`, the entry's `updateIssue` op with only what changes: the description from the file (when `ADDED`) and the state `in progress` (when `state=move`). Leave the title and every field out. At `link`, change nothing on the issue, and say so in the report.

3. **`REUSE`:** run the same `node "$DEV_FLOWS_BASE/src/commands/work.ts" reuse` command again with `--yes`, and with a stacking entry also `--rename '<its rename op's cli variant, with <name> left in>'`, so the stacking tool's record follows the branch. It renames this worktree's git branch and prints `RENAMED branch=<branch>`, or `KEPT branch=<branch>` when the branch already fits. Then the `renameWorkspace` op of the `workspaces` entry this session runs in, with `<id>` its id, `<name>` and `<section>` from the line (leave `<section>` out for `keep`); when no entry marks a workspace as this session's, skip it and say so. Then the issue as in 2, with the new branch. It starts no agent. `FAILED` (exit code 1) when the branch is already pushed means renaming it would leave its remote branch and pull request behind: report it, and say `/<caller>:start-work --start-only <ID>` opens a new workspace on the issue instead (or, with `--no-ticket`, that `/<caller>:start-work --no-ticket` without `--reuse` opens a new workspace on the work). After the rename, report it in one line (the issue's link, or the title, and the new branch), then start the work in this session: from the issue's title and description, or from the notes with `--no-ticket`.

**Report** a short table: one row per issue (or piece of work with no issue), with its link (none for untracked work), title, what happened (started, already open, skipped and why, or failed and why), branch, section (when the app has them), and whether it moved to in progress. Failures go first. With `--workspaces-repository`, name the repository and whose config applied. For each workspace the integration couldn't start an agent in, give the command that starts it. Running the same command again after fixing a failure starts only what didn't start, since the started ones now show as `EXISTS`, and fixes any issue whose workspace opened but whose update failed.
