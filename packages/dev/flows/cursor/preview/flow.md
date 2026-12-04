<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->

# /<caller>-preview

You were sent here by a command of the front-end plugin named in the request (the caller): `<caller>` stands for its name. Commands below are written `/<caller>-<name>`: write and run them with the caller's name in place of `<caller>` (with caller `acme`, `/<caller>-sync` is `/acme-sync`). The arguments are what the caller passed on. `$DEV_FLOWS_BASE` is where these flow files are installed: for reading a file use the path the request or the session start gave, and in a shell, when it isn't set, write that path in its place in every command. Read flow files (this one's references, and other flows) with your file-reading tool, not a shell command. Text a step gives you to print or say (a usage block, a message) is meant as written: fill in its placeholders and change nothing else.

Shows the person what this branch's work looks like, running: it gets this checkout's dev server from `/<caller>-server` (which starts it in the background when it isn't running), works out which page the work changed, and opens it. It opens in the browser of the workspace app this session runs in, beside the agent, when the repo configured one (`/<caller>-configure browser`) or this session plainly runs in one it can drive; else with this session's own browser tools; else in the system's default browser. When this session can see that browser, it makes sure the page loaded, reloading while the server finishes starting, rather than leave the person an error page. When the person asked to try, check, or test something, it then does that in the same browser, clicking through as they would and looking after each step, so they watch it happen beside them; never in a headless or separate browser.

It never edits the working tree, commits, or pushes. The server is `/<caller>-server`'s: it stays up for the person to keep using, `/<caller>-server stop` stops it, and a watchdog stops it once its worktree is deleted or nobody uses it.

**CLI commands** available via Bash (paths relative to `$DEV_FLOWS_BASE/src/commands/`):

| Command | Description |
|---------|-------------|
| `hooks.ts <subcommand>` | `run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`) |
| `configure.ts <subcommand>` | `get <path>... [--optional]` prints configured values (`null` for an unset one with `--optional`); `integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops. Both exit 2 when the repo isn't configured for what's asked |

## Invariants

- **Only this checkout's server.** Open a page only from a server this checkout runs. Starting, stopping, and restarting it is `/<caller>-server`'s: never do any of it here.
- **The person's browser.** Everything done on the page (looking at it, a hook's sign-in, trying what the person asked) happens in the browser that opened `<target>`, the one the person sees. Never a headless browser, a Playwright or Puppeteer script, or another browser instead: when nothing here drives that one, the person gets the steps.
- **Run the repo's hooks around this command.** Skip this when the mode is `help`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run before --flow preview --mode <mode>`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run after --flow preview --mode <mode> --outcome <success, when it did its job, else failure>`, leaving out a flag whose value isn't known yet. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. At the end, a `stop` can't happen: report the `failures`. When `ran` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's `open` left, as open; when no point ran one, leave hooks out of the report.

## Modes

Read the arguments you were given first. If its first token is exactly one of the mode names below, run that mode. Otherwise, when this skill documents how to route the remaining arguments (see its intro), follow that; if it doesn't, run `default` and treat the arguments you were given as its input. Run only that mode's section below and skip the others.

| Mode | Trigger | What it does |
|------|---------|--------------|
| `default` | (no argument) | Make sure the dev server runs, open the page the work changed, and try what the person asked on it. |
| `help` | `help` | Show usage and exit. |

## 0. Help shortcut

**Run only when mode is `help`.**

If the argument is `help`, print the block below verbatim and stop.

```
/<caller>-preview  [<page> | help] [<what to try>]

Opens the page the current work changed on this checkout's dev server
(started by /<caller>-server when it isn't running): in the workspace app's
browser beside this session, else with this session's browser tools, else
in the system's default browser. Asked to try, check, or test something,
it does that in the same browser, for you to watch.

<page>: what to open instead of the page the work changed: a path
  (/settings/billing), a full URL, or words (the billing settings page)
<what to try>: what to do on the page (sign up with a new email, submit
  the form empty); also taken from what you asked before running it

/<caller>-server stop stops the dev server; /<caller>-server list lists them.
```

## 1. The dev server

The argument, if any, is `<page>`, and what it says to do on the page ("sign up with a new email", "test the empty state") is `<test>`. When the person asked to try, check, or test the work in a browser ("test this in a browser", "try the new form"), what they asked is `<test>` too, with what the conversation says to check (the change this session made, a bug it fixed). When they only asked to see or open it, there's no `<test>`.

Run the server flow (read `$DEV_FLOWS_BASE/flows/cursor/server/flow.md` and follow it, with the same caller, so its commands are `/<caller>-<name>` too) with no arguments: follow it through rather than redoing its steps. It finds this checkout's dev server, or starts one, and may ask the person something on the way (which of several servers, whether to restart one started by hand under its watchdog). It ends with the server's `<url>` and how it got there (started now, already running, restarted), for the report. When it ends without a `<url>` (the server failed, timed out, or the repo has no dev server), stop here and pass on what it said.

## 2. The page

Work out `<target>`, the full URL to open, on the server's `<url>`:

1. **`<page>` given:** words that only say what to try (`<test>`) name no page: go on to 2. A full URL is `<target>` as it is (on another host, ask first: it isn't this checkout's server). A path is `<url>`'s origin plus that path. Words name a page: find the route that renders it, as in 3.
2. **This session's work:** with no `<page>`, the page this session has been working on, when the conversation makes it plain (a route it built, a component the person asked about, a page it was told to change). It takes in uncommitted work, which a diff of the commits alone would miss.
3. **The branch's changes:** otherwise, the files the branch changes: `git diff --name-only $(git merge-base <base-ref> HEAD)` plus `git ls-files --others --exclude-standard`. `<base-ref>` is `origin/<base>` for the base branch `node "$DEV_FLOWS_BASE/src/commands/configure.ts" get repo.baseBranch` prints (or, when that exits 2, `git symbolic-ref --short refs/remotes/origin/HEAD`). Map them to routes by the framework's own conventions: a file-based router's page and layout files (`app/`, `pages/`, `routes/`, `src/routes/`, `src/pages/`), or the routes table a server framework keeps (a `urls.py`, a `routes.rb`, a router module). A changed component, hook, or style counts through the pages that use it: follow its importers up to the nearest page. Prefer the page the change is most about: the one it adds, else the one with the most of its change.

A route with dynamic segments (`[id]`, `:slug`) needs real values: take them from the session's work, the repo's seed data or fixtures, or a link on the parent page that already answers. When none turns up, use the nearest page without one, and say so. With no page in the change (a back-end change, a config change), `<target>` is `<url>`, and say which change it serves.

Check it before opening: `curl -s -o /dev/null -w '%{http_code}' <target>`. A `000` (nothing answered) or a 502, 503, or 504 is the server not ready yet, or restarting after a change: try again every few seconds, for up to a minute, before going on. A 404 means the route was read wrong: look again, once. A 5xx is the page failing: open it anyway (its error is worth seeing), and give the server's log or output in the report. A redirect to a sign-in page is fine: a `preview.afterOpen` hook may get past it (step 4); else say the person may need to sign in.

Keep the other pages the change touches, their URLs, for the report.

## 3. Open it

Open `<target>` in the first of these that works, saying in the report which:

1. **The workspace app's browser.** `node "$DEV_FLOWS_BASE/src/commands/configure.ts" integrations workspaces browser --optional` (when it exits 2, the repo isn't configured for one). Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them. Only a `browser` entry this session runs in counts (`"here": true`): a browser beside another workspace is no use to the person here. With one, find this session's workspace: the `workspaces` op of the `workspaces` entry of the same integration, the workspace it marks as this session's, its id `<workspace>`. Then that `browser` entry's `openUrl` op, with `<url>` `<target>`, `<origin>` its scheme, host, and port (`http://localhost:3000`), and `<workspace>`. With no such entry (exit 2, or none `"here"`), when this session plainly runs in a workspace app with a browser beside it (the app's own variables in this terminal's environment, its skills in this session) and has that app's CLI or a skill for its browser, open `<target>` there with it, in this workspace, and say in the report that `/<caller>-configure browser` sets it up. Else, or when no way of the op works, go on to 2.
2. **This session's browser tools.** When this session has tools that drive a browser (a built-in one, or a browser extension's; deferred tools count: search for them before deciding there are none), open `<target>` in a new tab with them, so you can see the page too.
3. **The system's default browser.** `open '<target>'` on macOS, `xdg-open '<target>'` on Linux, `start "" "<target>"` on Windows. Skip it when there's no display to open one on (a remote shell, a container, CI).

When none works, give the person `<target>` to open themselves.

## 4. Make sure it loaded

When this session can see the browser that opened `<target>` (its own browser tools, or the tools it has for the workspace app's browser pane: its CLI, or a skill for it), look at the page there, as the person sees it, before going on: a screenshot, or the page's text and its console. The page loaded when it shows the app's own content (a sign-in page counts). It didn't when it shows an error instead:

- **The page never arrived:** the browser's own error page (can't connect, connection refused or reset, took too long), a blank page, a proxy's 502, 503, or 504, or the framework's "compiling" or "starting" screen. The server was still starting or rebuilding when the page opened. Wait a few seconds and reload it in that same browser, and look again; keep at it for up to a minute.
- **A stale page:** a failed chunk or module load, or a hot-reload error after the server restarted. Reload once.
- **The page itself fails:** the framework's error overlay or error page (a build error, an uncaught exception), or a 500 with an error in it. Reload it once, to rule out a rebuild that was under way. When it comes back the same, that is what the work does now, so leave the page showing it, for the person to see, and keep for the report the error's message, where it points (file and line), the console errors, and the server's log lines behind it. Never edit the code to make it go away here: preview doesn't.

When it still hasn't loaded after a minute of reloads, say so in the report, with what the page shows and the server's last log lines. When this session can't see that browser (the system's browser, or none opened), the `curl` check in 2 is all there is: say in the report that the page wasn't seen.

## 5. The repo's steps on the page

Run `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run preview.afterOpen --flow preview --mode <mode> --url <target>`: the repo's own steps for getting the person onto the page (signing in as a test user, picking an account). It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. A failure here doesn't stop preview: the page is open, so name it in the report. When a hook's task leaves the browser on another page (where signing in lands), look at that one as in 4 too.

A task a hook hands you is about the page, so do it in the browser that opened `<target>`, and only when this session can drive that one: with this session's browser tools when the page opened there, or with the tools this session has for the workspace app's browser pane (its CLI, or a skill for it) when it opened there. Never open another browser to do it: the person sees the one that opened. When nothing here drives that browser (the system's browser, or none opened), don't do the task: put what it asks in the report for the person to do, and go on with `--after <agent.resume>`. A secret the task needs (a test user's password) comes from where the task says (an env file, a variable): type it into the page, never print or echo it, and never make one up.

## 6. Try it

With no `<test>`, go on to the report.

Do `<test>` in the browser that opened `<target>`, the one the person is watching: with the tools this session has for the workspace app's browser pane (its CLI, or a skill for it) when it opened there, or with this session's browser tools when it opened there. Never switch to a headless browser, a Playwright or Puppeteer script, `curl`, or another browser to do it: the person sees only this one.

Work through it as the person would: click, type, and pick in the page itself, one step at a time, and after each step look at the page (a screenshot, or its text and its console) before the next. Try what the work changed first, then the cases `<test>` names or that plainly go with it (a required field left empty, a second submit). Keep for the report each step and what the page showed: what worked, and what didn't (the message, a console error, the server's log lines behind it). Test data goes in only through the page, into this checkout's dev server; never a real person's details, and a secret comes from where the repo keeps it, never printed or made up. When something fails, don't edit the code to fix it here: preview doesn't. Report it, so the work can go on from there.

When nothing in this session drives that browser (the system's browser, or none opened), don't try it any other way: write `<test>` out in the report as steps for the person to follow, each with what they should see.

## 7. Report

A few lines:

- **Opened:** `<target>`, and where (the workspace app's browser, this session's browser tools, the system's browser, or not opened), with why it's the page: the change it shows. Any trouble `curl` found (a 5xx and the log lines behind it, a sign-in).
- **Loaded:** whether the page showed the app's content in that browser, how many reloads it took, or the error it shows (its message, where it points, the console errors, and the server's log lines behind it); or that this session couldn't see that browser.
- **On the page:** each `preview.afterOpen` hook and what it did (signed in as whom), or what it asks the person to do when this session couldn't drive the browser, and any that failed.
- **Tried:** with a `<test>`, what was tested, each step and what the page showed, and whether it did what was asked; or the steps for the person when this session couldn't drive that browser.
- **Server:** what `/<caller>-server` said: its `<url>`, started now or already running, whether its watchdog watches it, any servers it reaped, and `/<caller>-configure server` when the command came from the repo rather than the config.
- **Also changed:** the other pages the change touches, as URLs, when there are any.
