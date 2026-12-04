import type { Flow } from "@agent-flows/core"
import {
  CONFIGURE_GET_AND_INTEGRATIONS,
  DEV_COMMANDS,
  devKit,
  HOOK_RESULTS,
  HOOKS_COMMAND,
  hooksInvariant,
  USE_INTEGRATIONS,
} from "./kit.ts"

export const previewFlow: Flow = devKit.defineFlow({
  schemaVersion: 1,
  id: "preview",
  title: "{{cmd}}preview",
  frontmatter: {
    description:
      "Open the page the current work changed in a browser, on this worktree's dev server (starting it when it isn't running): the workspace app's browser, else this session's browser tools, else the system's. Use it when the person wants to watch the work in a browser (to see, try, check, or test it there), before driving the page any other way (no ad hoc headless browser or script); then it tries what they asked in that same browser. Not for running the test suite or the repo's e2e tests.",
    argumentHint: "[<page path, URL, or description> | help] [<what to try>]",
  },
  commands: DEV_COMMANDS.defineCommands({
    hooks: HOOKS_COMMAND,
    configure: CONFIGURE_GET_AND_INTEGRATIONS,
  }),
  tools: {},
  compile: { mode: { default: "monolith" }, inlinePhases: [] },
  entries: { default: "main/server", help: "main/help" },
  defaultMode: "default",
  modeHints: {
    default:
      "Make sure the dev server runs, open the page the work changed, and try what the person asked on it.",
    help: "Show usage and exit.",
  },
  intro: `Shows the person what this branch's work looks like, running: it gets this checkout's dev server from \`{{cmd}}server\` (which starts it in the background when it isn't running), works out which page the work changed, and opens it. It opens in the browser of the workspace app this session runs in, beside the agent, when the repo configured one (\`{{cmd}}configure browser\`) or this session plainly runs in one it can drive; else with this session's own browser tools; else in the system's default browser. When this session can see that browser, it makes sure the page loaded, reloading while the server finishes starting, rather than leave the person an error page. When the person asked to try, check, or test something, it then does that in the same browser, clicking through as they would and looking after each step, so they watch it happen beside them; never in a headless or separate browser.

It never edits the working tree, commits, or pushes. The server is \`{{cmd}}server\`'s: it stays up for the person to keep using, \`{{cmd}}server stop\` stops it, and a watchdog stops it once its worktree is deleted or nobody uses it.`,
  invariants: [
    "**Only this checkout's server.** Open a page only from a server this checkout runs. Starting, stopping, and restarting it is `{{cmd}}server`'s: never do any of it here.",
    "**The person's browser.** Everything done on the page (looking at it, a hook's sign-in, trying what the person asked) happens in the browser that opened `<target>`, the one the person sees. Never a headless browser, a Playwright or Puppeteer script, or another browser instead: when nothing here drives that one, the person gets the steps.",
    hooksInvariant("preview"),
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
{{cmd}}preview  [<page> | help] [<what to try>]

Opens the page the current work changed on this checkout's dev server
(started by {{cmd}}server when it isn't running): in the workspace app's
browser beside this session, else with this session's browser tools, else
in the system's default browser. Asked to try, check, or test something,
it does that in the same browser, for you to watch.

<page>: what to open instead of the page the work changed: a path
  (/settings/billing), a full URL, or words (the billing settings page)
<what to try>: what to do on the page (sign up with a new email, submit
  the form empty); also taken from what you asked before running it

{{cmd}}server stop stops the dev server; {{cmd}}server list lists them.
\`\`\``,
          next: "main/server",
        },
        {
          id: "server",
          kind: "action",
          title: "The dev server",
          body: `The argument, if any, is \`<page>\`, and what it says to do on the page ("sign up with a new email", "test the empty state") is \`<test>\`. When the person asked to try, check, or test the work in a browser ("test this in a browser", "try the new form"), what they asked is \`<test>\` too, with what the conversation says to check (the change this session made, a bug it fixed). When they only asked to see or open it, there's no \`<test>\`.

Run {{flow:server}} with no arguments: follow it through rather than redoing its steps. It finds this checkout's dev server, or starts one, and may ask the person something on the way (which of several servers, whether to restart one started by hand under its watchdog). It ends with the server's \`<url>\` and how it got there (started now, already running, restarted), for the report. When it ends without a \`<url>\` (the server failed, timed out, or the repo has no dev server), stop here and pass on what it said.`,
          next: "main/page",
        },
        {
          id: "page",
          kind: "action",
          title: "The page",
          commandCalls: ["configure"],
          body: `Work out \`<target>\`, the full URL to open, on the server's \`<url>\`:

1. **\`<page>\` given:** words that only say what to try (\`<test>\`) name no page: go on to 2. A full URL is \`<target>\` as it is (on another host, ask first: it isn't this checkout's server). A path is \`<url>\`'s origin plus that path. Words name a page: find the route that renders it, as in 3.
2. **This session's work:** with no \`<page>\`, the page this session has been working on, when the conversation makes it plain (a route it built, a component the person asked about, a page it was told to change). It takes in uncommitted work, which a diff of the commits alone would miss.
3. **The branch's changes:** otherwise, the files the branch changes: \`git diff --name-only $(git merge-base <base-ref> HEAD)\` plus \`git ls-files --others --exclude-standard\`. \`<base-ref>\` is \`origin/<base>\` for the base branch \`{{command:configure}} get repo.baseBranch\` prints (or, when that exits 2, \`git symbolic-ref --short refs/remotes/origin/HEAD\`). Map them to routes by the framework's own conventions: a file-based router's page and layout files (\`app/\`, \`pages/\`, \`routes/\`, \`src/routes/\`, \`src/pages/\`), or the routes table a server framework keeps (a \`urls.py\`, a \`routes.rb\`, a router module). A changed component, hook, or style counts through the pages that use it: follow its importers up to the nearest page. Prefer the page the change is most about: the one it adds, else the one with the most of its change.

A route with dynamic segments (\`[id]\`, \`:slug\`) needs real values: take them from the session's work, the repo's seed data or fixtures, or a link on the parent page that already answers. When none turns up, use the nearest page without one, and say so. With no page in the change (a back-end change, a config change), \`<target>\` is \`<url>\`, and say which change it serves.

Check it before opening: \`curl -s -o /dev/null -w '%{http_code}' <target>\`. A \`000\` (nothing answered) or a 502, 503, or 504 is the server not ready yet, or restarting after a change: try again every few seconds, for up to a minute, before going on. A 404 means the route was read wrong: look again, once. A 5xx is the page failing: open it anyway (its error is worth seeing), and give the server's log or output in the report. A redirect to a sign-in page is fine: a \`preview.afterOpen\` hook may get past it (step 4); else say the person may need to sign in.

Keep the other pages the change touches, their URLs, for the report.`,
          next: "main/open",
        },
        {
          id: "open",
          kind: "action",
          title: "Open it",
          commandCalls: ["configure"],
          body: `Open \`<target>\` in the first of these that works, saying in the report which:

1. **The workspace app's browser.** \`{{command:configure}} integrations workspaces browser --optional\` (when it exits 2, the repo isn't configured for one). ${USE_INTEGRATIONS} Only a \`browser\` entry this session runs in counts (\`"here": true\`): a browser beside another workspace is no use to the person here. With one, find this session's workspace: the \`workspaces\` op of the \`workspaces\` entry of the same integration, the workspace it marks as this session's, its id \`<workspace>\`. Then that \`browser\` entry's \`openUrl\` op, with \`<url>\` \`<target>\`, \`<origin>\` its scheme, host, and port (\`http://localhost:3000\`), and \`<workspace>\`. With no such entry (exit 2, or none \`"here"\`), when this session plainly runs in a workspace app with a browser beside it (the app's own variables in this terminal's environment, its skills in this session) and has that app's CLI or a skill for its browser, open \`<target>\` there with it, in this workspace, and say in the report that \`{{cmd}}configure browser\` sets it up. Else, or when no way of the op works, go on to 2.
2. **This session's browser tools.** When this session has tools that drive a browser (a built-in one, or a browser extension's; deferred tools count: search for them before deciding there are none), open \`<target>\` in a new tab with them, so you can see the page too.
3. **The system's default browser.** \`open '<target>'\` on macOS, \`xdg-open '<target>'\` on Linux, \`start "" "<target>"\` on Windows. Skip it when there's no display to open one on (a remote shell, a container, CI).

When none works, give the person \`<target>\` to open themselves.`,
          next: "main/loaded",
        },
        {
          id: "loaded",
          kind: "action",
          title: "Make sure it loaded",
          body: `When this session can see the browser that opened \`<target>\` (its own browser tools, or the tools it has for the workspace app's browser pane: its CLI, or a skill for it), look at the page there, as the person sees it, before going on: a screenshot, or the page's text and its console. The page loaded when it shows the app's own content (a sign-in page counts). It didn't when it shows an error instead:

- **The page never arrived:** the browser's own error page (can't connect, connection refused or reset, took too long), a blank page, a proxy's 502, 503, or 504, or the framework's "compiling" or "starting" screen. The server was still starting or rebuilding when the page opened. Wait a few seconds and reload it in that same browser, and look again; keep at it for up to a minute.
- **A stale page:** a failed chunk or module load, or a hot-reload error after the server restarted. Reload once.
- **The page itself fails:** the framework's error overlay or error page (a build error, an uncaught exception), or a 500 with an error in it. Reload it once, to rule out a rebuild that was under way. When it comes back the same, that is what the work does now, so leave the page showing it, for the person to see, and keep for the report the error's message, where it points (file and line), the console errors, and the server's log lines behind it. Never edit the code to make it go away here: preview doesn't.

When it still hasn't loaded after a minute of reloads, say so in the report, with what the page shows and the server's last log lines. When this session can't see that browser (the system's browser, or none opened), the \`curl\` check in 2 is all there is: say in the report that the page wasn't seen.`,
          next: "main/after-open",
        },
        {
          id: "after-open",
          kind: "action",
          title: "The repo's steps on the page",
          commandCalls: ["hooks"],
          body: `Run \`{{command:hooks}} run preview.afterOpen --flow preview --mode <mode> --url <target>\`: the repo's own steps for getting the person onto the page (signing in as a test user, picking an account). ${HOOK_RESULTS} A failure here doesn't stop preview: the page is open, so name it in the report. When a hook's task leaves the browser on another page (where signing in lands), look at that one as in 4 too.

A task a hook hands you is about the page, so do it in the browser that opened \`<target>\`, and only when this session can drive that one: with this session's browser tools when the page opened there, or with the tools this session has for the workspace app's browser pane (its CLI, or a skill for it) when it opened there. Never open another browser to do it: the person sees the one that opened. When nothing here drives that browser (the system's browser, or none opened), don't do the task: put what it asks in the report for the person to do, and go on with \`--after <agent.resume>\`. A secret the task needs (a test user's password) comes from where the task says (an env file, a variable): type it into the page, never print or echo it, and never make one up.`,
          next: "main/try",
        },
        {
          id: "try",
          kind: "action",
          title: "Try it",
          body: `With no \`<test>\`, go on to the report.

Do \`<test>\` in the browser that opened \`<target>\`, the one the person is watching: with the tools this session has for the workspace app's browser pane (its CLI, or a skill for it) when it opened there, or with this session's browser tools when it opened there. Never switch to a headless browser, a Playwright or Puppeteer script, \`curl\`, or another browser to do it: the person sees only this one.

Work through it as the person would: click, type, and pick in the page itself, one step at a time, and after each step look at the page (a screenshot, or its text and its console) before the next. Try what the work changed first, then the cases \`<test>\` names or that plainly go with it (a required field left empty, a second submit). Keep for the report each step and what the page showed: what worked, and what didn't (the message, a console error, the server's log lines behind it). Test data goes in only through the page, into this checkout's dev server; never a real person's details, and a secret comes from where the repo keeps it, never printed or made up. When something fails, don't edit the code to fix it here: preview doesn't. Report it, so the work can go on from there.

When nothing in this session drives that browser (the system's browser, or none opened), don't try it any other way: write \`<test>\` out in the report as steps for the person to follow, each with what they should see.`,
          next: "main/report",
        },
        {
          id: "report",
          kind: "action",
          title: "Report",
          body: `A few lines:

- **Opened:** \`<target>\`, and where (the workspace app's browser, this session's browser tools, the system's browser, or not opened), with why it's the page: the change it shows. Any trouble \`curl\` found (a 5xx and the log lines behind it, a sign-in).
- **Loaded:** whether the page showed the app's content in that browser, how many reloads it took, or the error it shows (its message, where it points, the console errors, and the server's log lines behind it); or that this session couldn't see that browser.
- **On the page:** each \`preview.afterOpen\` hook and what it did (signed in as whom), or what it asks the person to do when this session couldn't drive the browser, and any that failed.
- **Tried:** with a \`<test>\`, what was tested, each step and what the page showed, and whether it did what was asked; or the steps for the person when this session couldn't drive that browser.
- **Server:** what \`{{cmd}}server\` said: its \`<url>\`, started now or already running, whether its watchdog watches it, any servers it reaped, and \`{{cmd}}configure server\` when the command came from the repo rather than the config.
- **Also changed:** the other pages the change touches, as URLs, when there are any.`,
          next: null,
        },
      ],
    },
  ],
})
